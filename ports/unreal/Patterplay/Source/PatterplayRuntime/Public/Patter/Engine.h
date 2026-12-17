// The Patterplay runtime, a C++ port of the JS runtime (@patterkit/runtime). Engine is the world and the flow
// manager; Flow is one playable cursor. std-only (no Unreal types), so it compiles on its own for the clang
// TestHost and inside the UE plugin alike. Header-only.
//
// This is the umbrella header: including it brings in the whole runtime. Every property bag lives in the
// game's one ScopeRegistry: `@patter` under `patter`, and the per-flow and per-scene bags under keys starting
// `patter/` (Keys.h), which no expression can name. saveGame() and loadGame() keep what isn't a property
// (cursors, PRNGs, visits, and selectors), plus the registry's values when the engine made the registry.
#pragma once

#include <algorithm>
#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>
#include "Kernel.h"
#include "Bundle.h"
#include "Types.h"
#include "SaveState.h"
#include "Checkpoint.h"
#include "FlowHost.h"
#include "Keys.h"
#include "Addresses.h"
#include "Scopes.h"
#include "Properties.h"
#include "BundleIndex.h"
#include "Locale.h"
#include "Steps.h"
#include "Selectors.h"
#include "Outline.h"
#include "Flow.h"

namespace patter
{
    /** The id of Engine::runText's throwaway flow, as the trace names it. Never registered as a flow. */
    inline constexpr const char* RUN_TEXT_FLOW = "(runText)";

    // ----- Engine --------------------------------------------------------------

    class Engine
    {
    public:
        Engine(const Bundle& bundle, const EngineOptions& options = EngineOptions())
            : Engine(bundle, options, HotSwapTag{ !options.registry }) {}

        // Engines are not copied: flows point at their engine's host, and bags are registered once.
        Engine(const Engine&) = delete;
        Engine& operator=(const Engine&) = delete;

        // An engine that goes away hands its bags back to the registry with their values kept (the
        // same as a live reload does), and closes its flows, so a wrapper still holding one reads as
        // finished rather than reaching into a freed engine. A game's registry keeps saving those
        // values, and the next engine built on it claims them. Nothing to do after hotSwap, whose
        // replacement already holds the bags.
        ~Engine()
        {
            if (released_) return;
            try { release(true); } catch (...) { /* a destructor never throws */ }
        }

    private:
        // Internal: the constructor hotSwap uses. A hotSwap replacement of a standalone engine shares
        // its predecessor's registry but is still its own game (it self-backs host scopes and saves the
        // registry's values); that is not a choice a caller makes, so it is not public API.
        // setupReported is set only on the engine a refused hotSwap load falls back on, which stands in for a
        // replacement that has already made its set-up reports, so it makes none.
        struct HotSwapTag { bool ownsRegistry; bool setupReported = false; };

        Engine(const Bundle& bundle, const EngineOptions& options, HotSwapTag tag)
        {
            creationOptions_ = options; // reused by hotSwap (same seed source and settings)
            allStrings_ = &bundle.strings;
            // Set-up problems found while building, reported as the constructor ends, when the engine can report.
            std::vector<std::pair<std::string, std::string>> setup;
            chooseLocale(bundle, options, setup);
            takeOptions(bundle, options);
            indexSpeakers(bundle);
            defaultSeed_ = options.hasSeed ? Mulberry32::ToUint32(options.seed) : 0x9e3779b9u;
            buildSceneIndexes(host_, bundle);
            splitPatterProperties(host_, bundle);
            sharedSceneNames(host_, bundle);
            takeSettings(bundle, options);

            // The registry: the game's, or the engine's own, when it acts as its own game.
            host_.registry = options.registry ? options.registry : std::make_shared<ScopeRegistry>();
            host_.ownsRegistry = tag.ownsRegistry;
            host_.patterBag = makeSharedPatter(host_.patterSharedDecls);
            registerScopes(bundle, options, setup);
            // The `patter` bag (and any self-backed host scope) claimed values the game may have loaded first.
            host_.reportRefits();
            // Last, so the game's handler and the decision log hear about an engine that is ready to be asked.
            // The engine a refused hotSwap load falls back on makes none: the replacement before it already did.
            if (!tag.setupReported) for (const auto& s : setup) reportSetup(s.first, s.second);
        }

        // ----- The constructor's steps -----

        // The locale asked for, resolved by the one locale rule; anything but an exact match is a set-up problem.
        void chooseLocale(const Bundle& bundle, const EngineOptions& options, std::vector<std::pair<std::string, std::string>>& setup)
        {
            if (!options.locale.empty()) requestedLocale_ = options.locale;
            currentLocale_ = resolveLocale(bundle, requestedLocale_ ? &*requestedLocale_ : nullptr);
            if (!currentLocale_.problem.empty()) setup.emplace_back(options.locale, currentLocale_.problem);
        }

        // The log, the callbacks, and the localisation mode (spec 11: "ids" without source-debug emits beat IDs
        // and omits character names), with the string tables they read.
        void takeOptions(const Bundle& bundle, const EngineOptions& options)
        {
            host_.logEnabled = options.log;
            host_.tracing = options.log;
            host_.engineLog = &engineLog_;
            host_.onDryChoice = options.onDryChoice;
            host_.steer = options.steer;
            host_.onError = options.onError;
            host_.onRefit = options.onRefit;
            host_.emitIds = bundle.localisation.mode == "ids" && !bundle.localisation.sourceDebug;
            sourceDebug_ = bundle.localisation.mode == "ids" && bundle.localisation.sourceDebug;
            if (sourceDebug_) std::cerr << "[Patterplay] source-only DEBUG build: strings are the source language for debugging, not a shippable localised build.\n";
            host_.strings = tableOf(currentLocale_);
            auto ds = bundle.strings.find(bundle.locales.defaultLocale);
            if (ds != bundle.strings.end()) host_.defaultStrings = &ds->second;
        }

        // Each speaker's and qualifier's shown name, the overridden pairs' labels, and the project's pattern.
        void indexSpeakers(const Bundle& bundle)
        {
            for (const auto& c : bundle.cast) if (!c.displayName.empty()) host_.castDisplay[c.name] = c.displayName;
            // A nameless qualifier gives no shown name of its own (a locale string still can).
            for (const auto& q : bundle.qualifiers) if (!q.gameId.empty() && q.hasName) host_.qualifierDisplay[q.gameId] = q.name;
            for (const auto& c : bundle.cast) for (const auto& kv : c.qualifierLabels) host_.speakerLabels[{c.name, kv.first}] = kv.second;
            host_.speakerPattern = bundle.hasSpeakerPattern ? bundle.speakerPattern : DEFAULT_SPEAKER_PATTERN;
        }

        // The bundle, the PRNG source, and the presentation settings: captions shown by default, in square
        // brackets, with SFX as the caption character, unless the project says otherwise.
        void takeSettings(const Bundle& bundle, const EngineOptions& options)
        {
            host_.bundle = &bundle;
            host_.customRng = options.rng;
            host_.replayPromptOnChoose = options.replayPromptOnChoose;
            host_.captionsOn = options.closedCaptions;
            host_.captionOpen = bundle.closedCaptions.present ? bundle.closedCaptions.open : "[";
            host_.captionClose = bundle.closedCaptions.present ? bundle.closedCaptions.close : "]";
            host_.captionCharacter = (bundle.closedCaptions.present && !bundle.closedCaptions.character.empty()) ? bundle.closedCaptions.character : "SFX";
        }

        // Report a set-up problem (a `setup` PlayError, which belongs to no flow): to the game's onError, and to
        // the decision log and the live tap, under no flow.
        void reportSetup(const std::string& node, const std::string& message)
        {
            if (host_.onError)
            {
                PlayError err;
                err.flow = ""; err.kind = "setup"; err.node = node; err.message = message;
                host_.onError(err);
            }
            if (!host_.tracing) return;
            LogEntry e; e.type = "diagnostic"; e.kind = "setup"; e.node = node; e.message = message;
            host_.callTraceHandlers("", e);
            if (host_.logEnabled) { e.seq = host_.engineLogSeq++; engineLog_.push_back(std::move(e)); }
        }

        // The string table a resolved locale reads: none when it fell back to the default (see resolveLocale).
        const std::map<std::string, std::string>* tableOf(const LocaleChoice& choice) const
        {
            if (!choice.hasTable) return &FlowHost::noStrings();
            auto it = allStrings_->find(choice.table);
            return it != allStrings_->end() ? &it->second : &FlowHost::noStrings();
        }

        // Use a resolved locale: re-point the active strings off the live table source (the bundle's, unless
        // replaceStrings re-pointed it at a pushed bundle's) - no whole-table copy.
        void useLocale(LocaleChoice choice)
        {
            currentLocale_ = std::move(choice);
            host_.strings = tableOf(currentLocale_);
        }

    public:

        // ----- Flows -----

        // Open (and start) a named flow; re-opening a name replaces it. Throws on an address that does not
        // resolve (an unknown scene, or a block that is not in the named scene), before anything changes:
        // nothing is opened, and a flow already open under `id` carries on exactly as it was.
        Flow* openFlow(const std::string& id, const std::string& scene = "", const std::string& block = "", const int64_t* seed = nullptr)
        {
            assertExternalScopes();
            std::string sceneId, blockId;
            resolveOpenAddress(scene, block, sceneId, blockId);
            // Re-opening a name REPLACES it: finish the old flow so a host still holding it cannot keep
            // driving the shared world. Replacing is a reset - contrast runFlow, which reuses.
            std::shared_ptr<Flow> prior;
            { auto prev = flows_.find(id); if (prev != flows_.end()) prior = prev->second; }
            std::shared_ptr<Journal> journal = host_.journal;
            if (journal && prior && !prior->isClosed())
                throw std::runtime_error("openFlow would replace the open flow '" + id + "', which can't be undone while a checkpoint is open");
            if (prior) prior->close(); // finish the flow this name used to mean
            auto flow = std::make_shared<Flow>(id, &host_, seed ? *seed : static_cast<int64_t>(defaultSeed_));
            Flow* raw = flow.get();
            if (journal)
            {
                // Opened inside the checkpoint: rolling back closes it and puts back whatever the name meant.
                journal->flows.insert(raw);
                journal->opened.insert(raw);
                journal->undo.push_back([this, id, flow, prior]
                {
                    flow->close();
                    if (prior) flows_[id] = prior; else flows_.erase(id);
                });
            }
            flows_[id] = std::move(flow);
            raw->begin(sceneId, blockId);
            return raw;
        }

        // "Play this address and give me everything it produced" - the one-call bark form. The NAMED flow
        // is reused if it exists (moved with gotoAddress) and opened at the address if not, then run to its
        // next stop. Reuse is the point: a flow owns its selector cursors, so a shuffle keeps its bag and an
        // "once each" list keeps its place across calls. Empty vector = nothing left to play. Throws if the
        // address does not resolve.
        std::vector<StepResult> runFlow(const std::string& flow, const std::string& scene, const std::string& block = "")
        {
            Flow* f = getFlow(flow);
            if (f)
            {
                if (!f->gotoAddress(scene, block))
                    throw std::runtime_error("runFlow: address not found: " + scene + (block.empty() ? "" : " / " + block));
            }
            else f = openFlow(flow, scene, block);

            return f->advanceToStop().played;
        }

        // "Give me just the text at this address": the one-call form for a letter, a book page, a sign, or any
        // other block of prose with no dialogue in it. Plays the address and returns the text of every text
        // beat it delivers, interpolated and in the shown language, joined with `separator` (a newline by
        // default). Game events on the way are skipped. Empty string = the address had nothing to give.
        //
        // With no `flow` it plays on a throwaway flow ("(runText)") that is never registered, never saved,
        // and closed before the call returns, so reading the same address twice gives the same text unless
        // the state behind it has changed (a shuffle draws from the engine's seed afresh, and a "once each"
        // list starts again). Its writes to shared properties and shared selectors stay, as any play's do.
        // Name a `flow` to play on that flow instead, reused exactly as runFlow reuses it, so variations move
        // on from call to call.
        //
        // Throws when the address does not resolve, and when the content reaches a line of dialogue or a
        // choice: a text block holds neither, so either is an authoring mistake. It stops there, so nothing
        // after the offending beat runs. A named flow is left where it stopped; a throwaway one is closed.
        std::string runText(const std::string& scene, const std::string& block = "", const std::string& flow = "", const std::string& separator = "\n")
        {
            const std::string where = scene + (block.empty() ? "" : " / " + block);
            Flow* f = nullptr;
            std::shared_ptr<Flow> throwaway;
            std::string sceneId, blockId;
            if (!flow.empty())
            {
                f = getFlow(flow);
                if (!f) f = openFlow(flow, scene, block); // openFlow throws on a bad address
                else if (!f->gotoAddress(scene, block))
                    throw std::runtime_error("runText: address not found: " + where);
            }
            else
            {
                assertExternalScopes();
                resolveOpenAddress(scene, block, sceneId, blockId); // throws on a bad address
                throwaway = std::make_shared<Flow>(RUN_TEXT_FLOW, &host_, static_cast<int64_t>(defaultSeed_));
                f = throwaway.get();
                // Inside a checkpoint it counts as opened there, so it may begin; it adds no undo entry.
                if (host_.journal) { host_.journal->flows.insert(f); host_.journal->opened.insert(f); }
            }
            // Closing the throwaway also takes it out of the journal: once this call returns its address may be
            // reused, and a later flow must not inherit its entries.
            auto closeThrowaway = [this, &throwaway]
            {
                if (!throwaway) return;
                throwaway->close();
                if (Journal* j = host_.journal.get())
                {
                    j->flows.erase(throwaway.get());
                    j->opened.erase(throwaway.get());
                    j->flowSelectors.erase(throwaway.get());
                }
            };
            std::string out;
            bool first = true;
            try
            {
                if (throwaway) throwaway->begin(sceneId, blockId);
                for (;;)
                {
                    StepResult r = f->advance();
                    if (r.type == StepType::End) break;
                    if (r.type == StepType::Text)
                    {
                        if (!first) out += separator;
                        out += r.text;
                        first = false;
                    }
                    else if (r.type == StepType::Line)
                        throw std::runtime_error("runText: " + where + " has a line of dialogue (" + r.id + "): runText plays text only, so use runFlow for dialogue");
                    else if (r.type == StepType::Choice)
                        throw std::runtime_error("runText: " + where + " reaches a choice (" + r.groupId + "): runText plays text only, so use runFlow for choices");
                }
            }
            catch (...)
            {
                closeThrowaway();
                throw;
            }
            closeThrowaway();
            return out;
        }

        Flow* getFlow(const std::string& id) { auto it = flows_.find(id); return it != flows_.end() ? it->second.get() : nullptr; }

        /** Every currently-open flow. Parity with the JS runtime's flows() and the Godot / C#
         *  ports: a state logger mounts each flow's own bags, so it has to be able to ask. */
        std::vector<Flow*> flows()
        {
            std::vector<Flow*> out;
            out.reserve(flows_.size());
            for (const auto& kv : flows_) out.push_back(kv.second.get());
            return out;
        }

        /** The same flow as an OWNING handle, for a wrapper that outlives the map entry (see `flows_`).
         *  Empty for an id that is not open, which is the honest answer: the wrapper reads as closed. */
        std::shared_ptr<Flow> flowPtr(const std::string& id)
        {
            auto it = flows_.find(id);
            return it != flows_.end() ? it->second : std::shared_ptr<Flow>();
        }

        // Close (remove) a flow. The flow object is FINISHED, not merely unregistered, so a host still
        // holding it cannot keep advancing it into the shared world.
        void closeFlow(const std::string& id)
        {
            refuseInCheckpoint("closeFlow");
            auto it = flows_.find(id);
            if (it != flows_.end()) it->second->close();
            flows_.erase(id);
        }

        void reset()
        {
            refuseInCheckpoint("reset");
            for (auto& kv : flows_) kv.second->close(); // finish them, don't just forget them
            flows_.clear();
            std::vector<ScopeDeclaration> decls;
            for (const auto& d : host_.patterSharedDecls) decls.push_back(toScopeDecl(d));
            host_.patterBag->reseed(&decls); // in place: it stays registered under `patter`
            host_.sharedVisits.clear();
            host_.sharedSelectors.clear();
            dropSharedSceneBags(false);
            // Values loaded for bags nobody has claimed yet are the old game's too: a flow opened after
            // the reset must not pick them up. Other engines' parked values are theirs, and stay.
            host_.registry->discardParked(std::string("patter/"));
        }

        // ----- Locale, captions, and steering -----

        // The locale in use (string + character-name lookups resolve in it): the one the game asked for, or the
        // one it fell back to (`fr` for `fr-FR`, the default for a locale the bundle doesn't have).
        const std::string& locale() const { return currentLocale_.locale; }

        // The bundle's locales: its default, and every locale it includes. A fresh copy each call.
        Locales locales() const { return host_.bundle->locales; }

        // True for a source-only DEBUG build: the embedded strings are the source language (for debugging),
        // not a shippable localised build. An IDs-only ship build is false.
        bool isSourceDebug() const { return sourceDebug_; }

        // The bundle's build identity (its content hash), the one a debug link handshakes with.
        const std::string& buildId() const { return host_.bundle->contentHash; }

        // Switch the active locale LIVE - subsequent string lookups (new beats, a pending choice's options,
        // character names, {@ref}) render in it; flow position / state / visits / rng are untouched. All open
        // flows share host_, so the swap reaches them at once.
        //
        // The locale resolves by one rule, the same for EngineOptions::locale: case and `_` / `-` don't
        // matter, so an exact match wins, then the language alone (`fr` for `fr-FR`), then the bundle's
        // default, whose text then keeps the `<Untranslated: id>` marker so the gap shows. Anything but an
        // exact match is reported (`setup`). `fr` never looks for `fr-FR`. An IDs-only bundle takes the
        // locale as given, unreported.
        void setLocale(const std::string& locale)
        {
            requestedLocale_ = locale;
            useLocale(resolveLocale(*host_.bundle, &locale));
            if (!currentLocale_.problem.empty()) reportSetup(locale, currentLocale_.problem);
        }

        // Whether closed captions are currently shown (full dialogue text).
        bool closedCaptions() const { return host_.captionsOn; }

        // Turn closed captions on/off LIVE. When OFF, subsequent dialogue lines have their caption
        // cues + surrounding whitespace stripped; narration / prompts / etc. untouched. A presentation
        // toggle reaching every open flow at once; not save state.
        void setClosedCaptions(bool on) { host_.captionsOn = on; }

        /// Tooling only (a bake, a test): set or clear the steerer (see Steerer) on an engine that's already made,
        /// as EngineOptions::steer does at construction. It takes effect from the next decision any of its flows
        /// makes; hotSwap's replacement keeps it. An empty Steerer (`{}`) clears it. Never call it in a shipped
        /// game. The C++ engine only: there's no Blueprint form. Parity with the JS runtime's setSteer.
        void setSteer(Steerer steerer) { host_.steer = std::move(steerer); }

        // Live bundle refresh, tier 1 (strings only): swap every locale's string table in place from a
        // freshly compiled bundle whose STRUCTURE is unchanged (same content.structureHash). Like
        // setLocale, nothing restarts and no flow is touched: the next delivered beat reads the new text.
        // The caller keeps `bundle` alive for this engine's lifetime (same contract as the constructor).
        // Structural edits need hotSwap() instead (a structure change here simply won't show).
        void replaceStrings(const Bundle& bundle)
        {
            allStrings_ = &bundle.strings;
            // The requested locale resolves again against the new tables; a fallback is reported only when it
            // changed, so a live text edit doesn't repeat what the game has already heard.
            const std::string was = currentLocale_.problem;
            useLocale(resolveLocale(bundle, requestedLocale_ ? &*requestedLocale_ : nullptr));
            auto ds = allStrings_->find(host_.bundle->locales.defaultLocale);
            host_.defaultStrings = ds != allStrings_->end() ? &ds->second : &FlowHost::noStrings();
            const std::string& now = currentLocale_.problem;
            if (!now.empty() && now != was) reportSetup(requestedLocale_ ? *requestedLocale_ : std::string(), now);
        }

        // Live bundle refresh (full swap): rebuild on an edited bundle with the whole run carried over, plus
        // the locale asked for (resolved again, and reported again if it falls back) and the captions toggle.
        // Content drift resolves per spec 9.8: frames find their next child and beat by id, drifted options
        // drop, and a place that has gone resumes at the nearest safe point, reported (`save`).
        //
        // Returns the replacement engine, on the same registry: the caller owns it and keeps `bundle` alive
        // for its lifetime. This one hands its bags over, closes its flows, and should be discarded; find
        // flows again with next->getFlow(id). If the restore throws, the swap falls back to a fresh engine
        // with each saved flow restarted from the top of its scene, and the shared properties carry over.
        std::unique_ptr<Engine> hotSwap(const Bundle& bundle)
        {
            refuseInCheckpoint("hotSwap");
            SaveGame snapshot = saveGame();
            EngineOptions options = replacementOptions();
            const HotSwapTag tag{ host_.ownsRegistry };
            ScopeRegistry::SaveBlob own = ownRegistryValues();
            release(true);
            if (!host_.ownsRegistry) host_.registry->load(own, /*keepParked=*/true, /*refit=*/true);
            std::unique_ptr<Engine> next(new Engine(bundle, options, tag));
            try
            {
                next->loadGame(snapshot);
            }
            catch (const std::exception&)
            {
                next = fallbackReplacement(bundle, options, tag, snapshot, own, std::move(next));
            }
            next->setClosedCaptions(host_.captionsOn);
            return next;
        }

        // ----- Addresses and structure -----

        // The host-facing address (gameId) of a scene by internal id, empty if unknown. The inverse of the
        // address resolution openFlow / gotoAddress do - for a host that wants to display, log, or pass
        // back the address of where it currently is.
        std::string sceneAddress(const std::string& sceneId) const
        {
            return patter::sceneAddress(host_, sceneId);
        }

        // The host-facing address (gameId) of a block by internal id, empty if unknown.
        std::string blockAddress(const std::string& blockId) const
        {
            return patter::blockAddress(host_, blockId);
        }

        // The authored tree: scenes -> blocks -> children (groups + snippets, groups preserved) -> a
        // snippet's beats. Static; per-beat data at the source locale. Scenes in authored order.
        std::vector<OutlineScene> getOutline() const
        {
            return outlineOf(host_);
        }

        // Every beat in document order, flattened through groups, with its scene/block/snippet + data.
        std::vector<FlatBeat> getBeatSequence() const
        {
            return beatSequenceOf(host_);
        }

        // Every cast member the PROJECT declares, in authored order - the same list describeBundle
        // counts. A superset of any scene's cast: a beat's character must be a declared member, so
        // castForScene / castForBlock only ever return names from here.
        std::vector<std::string> getCast() const
        {
            return projectCast(host_);
        }

        // A scene's cast: the character ID of every speaker with a line anywhere in it, deduped, in
        // first-appearance order. Static, like getOutline: it walks the authored structure, so a speaker
        // behind a condition, inside any group, or voicing a choice prompt counts - this is who CAN speak
        // in the scene, not who a given playthrough heard. Empty for an unknown ref or a scene with no
        // dialogue. Character IDs, not character names: read those off a delivered step.
        // Kept once worked out, by scene id: Blueprint's CastForScene is a pure node, so it is asked again for
        // every pin wired to it, and the walk is the whole scene. An engine's structure never changes (a hot
        // swap builds a new engine), so the answer can't go stale.
        std::vector<std::string> castForScene(const std::string& sceneRef)
        {
            const std::string sceneId = lookupScene(host_, sceneRef);
            auto cached = sceneCast_.find(sceneId);
            if (cached != sceneCast_.end()) return cached->second;
            std::vector<std::string> cast;
            auto it = host_.bundle->scenes.find(sceneId);
            if (it == host_.bundle->scenes.end()) return cast;
            std::set<std::string> seen;
            for (const auto& block : it->second.blocks) collectCast(block.children, seen, cast);
            sceneCast_.emplace(sceneId, cast);
            return cast;
        }

        // One block's cast, by scene + block ref (id or gameId). castForScene, block-scoped.
        std::vector<std::string> castForBlock(const std::string& sceneRef, const std::string& blockRef)
        {
            const std::string blockId = lookupBlock(host_, lookupScene(host_, sceneRef), blockRef);
            auto cached = blockCast_.find(blockId);
            if (cached != blockCast_.end()) return cached->second;
            std::vector<std::string> cast;
            auto it = host_.blockById.find(blockId);
            if (it == host_.blockById.end()) return cast;
            std::set<std::string> seen;
            collectCast(it->second->children, seen, cast);
            blockCast_.emplace(blockId, cast);
            return cast;
        }

        // Author tags: a beat's accumulated tags (own + every ancestor's), the same value its step
        // carries. Empty for an unknown id or a beat with no tags anywhere up the chain.
        std::vector<std::string> tagsForBeat(const std::string& beatId) const
        {
            return tagsOf(host_, beatId);
        }

        // A scene's own tags, by internal id or gameId address.
        std::vector<std::string> tagsForScene(const std::string& sceneRef)
        {
            return patter::tagsForScene(host_, sceneRef);
        }

        // A block's accumulated tags (scene + block), by scene + block ref (id or gameId).
        std::vector<std::string> tagsForBlock(const std::string& sceneRef, const std::string& blockRef)
        {
            return patter::tagsForBlock(host_, sceneRef, blockRef);
        }

        // A scene's own author gameData, by internal id or gameId address: the RAW sparse overrides, exactly
        // as a beat's step carries its own. Not merged with the project's declared field defaults (resolve
        // those with effectiveGameData(gameDataFields(bundle, "scene"), ...)), and not inherited by the
        // scene's blocks. A fresh copy each call; empty when the scene sets none or the ref is unknown.
        GameData gameDataForScene(const std::string& sceneRef)
        {
            return patter::gameDataForScene(host_, sceneRef);
        }

        // A block's own author gameData, by scene + block ref (id or gameId). Raw overrides, like
        // gameDataForScene (merge defaults with gameDataFields(bundle, "block")); the scene's gameData
        // is not folded in. A fresh copy each call; empty when the block sets none or the ref is unknown.
        GameData gameDataForBlock(const std::string& sceneRef, const std::string& blockRef)
        {
            return patter::gameDataForBlock(host_, sceneRef, blockRef);
        }

        // A scene's own Patter extension values (by internal id or gameId address), by extension id: raw and
        // sparse, exactly as the bundle carries them, any JSON, never read by the engine (fill in defaults with
        // effectiveGameData(extensionDecls(bundle, id, "scene"), ...)). Not inherited by its blocks. A fresh
        // copy each call; empty when the scene has none or the ref is unknown.
        NodeExtensions extensionsForScene(const std::string& sceneRef)
        {
            return patter::extensionsForScene(host_, sceneRef);
        }

        // A block's own Patter extension values, by scene + block ref (id or gameId). Raw, like
        // extensionsForScene; the scene's are not folded in. Empty when the block has none or the ref is unknown.
        NodeExtensions extensionsForBlock(const std::string& sceneRef, const std::string& blockRef)
        {
            return patter::extensionsForBlock(host_, sceneRef, blockRef);
        }

        // A snippet's own Patter extension values, by snippet id (as a beat sequence or a step names it). Raw,
        // like extensionsForScene; its scene's and block's are not folded in. Empty when the snippet has none,
        // the id is unknown, or it names a node that isn't a snippet.
        NodeExtensions extensionsForSnippet(const std::string& snippetId)
        {
            return patter::extensionsForSnippet(host_, snippetId);
        }

        // ----- Properties -----

        // Read a shared (@patter, host scope, or another engine's) property by ref. @scene refs are
        // rejected (flow-level). The pointer is valid until the next call on this engine.
        const PatterValue* getProperty(const std::string& ref) const
        {
            auto sp = splitHostRef(host_, ref);
            if (sp.first == "scene") throw std::runtime_error("'" + ref + "': @scene properties are scene-scoped - read/write them on a Flow, not the Engine");
            if (sp.first == "patter") return host_.patterBag->values().get(host_.patterBag->normalise(sp.second));
            std::optional<PatterValue> v = host_.registry->get(sp.first, sp.second);
            if (!v) return nullptr;
            slot_ = std::move(*v);
            return &slot_;
        }

        // Write a shared property by ref. The GAME's surface: a host declaration's `writable: false` is
        // the story's promise about the story's writes, never a lock on the value's owner.
        //
        // Throws EvalError, changing nothing, on a value that doesn't fit the property's declaration (a string
        // for a number, a value an enum or a quality doesn't list, a flag a flags property doesn't), and on a
        // name the content doesn't declare in @patter or a host scope the bundle declares. An opaque host scope
        // takes anything, and another engine's scope is that engine's to check.
        void setProperty(const std::string& ref, const PatterValue& value)
        {
            auto sp = splitHostRef(host_, ref);
            if (sp.first == "scene") throw std::runtime_error("'" + ref + "': @scene properties are scene-scoped - read/write them on a Flow, not the Engine");
            checkHostWrite(host_, sp.first, sp.second, value, std::string());
            kernelCall([&] { setRecorded(host_.journal.get(), host_.registry, sp.first, sp.second, value, /*host=*/true); });
        }

        // A quality's ladder, for game code holding one of its values: the position of `value` on the ladder of
        // the quality `ref` names (@patter or a host scope such as @world), or -1 when it isn't one of the
        // stages. Throws EvalError when `ref` isn't a quality. @scene qualities are read on a Flow.
        int stageIndex(const std::string& ref, const PatterValue& value) { return StageIndex(ladderOf(ref), value); }

        // -1, 0 or 1 as stage `a` is below, at or above stage `b` on that ladder, the order a condition compares
        // them in. Throws EvalError when either isn't a stage, or `ref` isn't a quality.
        int compareStages(const std::string& ref, const PatterValue& a, const PatterValue& b)
        {
            const auto& ladder = ladderOf(ref);
            return kernelCall([&] { return CompareStages(ladder, a, b); });
        }

        // The stage after `value` on that ladder, staying on the top rung, as advance() does. Throws EvalError
        // when `value` isn't a stage, or `ref` isn't a quality.
        std::string nextStage(const std::string& ref, const PatterValue& value)
        {
            const auto& ladder = ladderOf(ref);
            return kernelCall([&] { return NextStage(ladder, value); });
        }

        // The ladder of a quality outside any flow: a @patter global's, or another scope's (the registry's, as
        // another engine or the game declares it, then the bundle's own host-scope declarations).
        // Flow::stagesFor without @scene, which belongs to a flow's current scene.
        const std::vector<std::string>& ladderOf(const std::string& ref)
        {
            auto sp = splitHostRef(host_, ref);
            if (sp.first == "scene") throw std::runtime_error("'" + ref + "': @scene properties are scene-scoped - read/write them on a Flow, not the Engine");
            const std::string key = toLower(sp.second);
            const std::vector<std::string>* ladder = nullptr;
            if (sp.first == "patter")
                ladder = qualityLadder(host_, "patter", [&](auto add) { for (const auto& d : host_.patterSharedDecls) add(d); for (const auto& d : host_.patterLocalDecls) add(d); }, key);
            else
            {
                // Kept on the engine: the ladder the lookup hands back lives as long as the lookup does.
                stageCtx_ = host_.registry->toEvalContext();
                if (stageCtx_.qualities) ladder = stageCtx_.qualities(sp.first, sp.second);
                if (!ladder)
                    ladder = qualityLadder(host_, "host/" + sp.first, [&](auto add)
                    {
                        for (const auto& spec : host_.bundle->scopeRegistry.scopes)
                            if (spec.token == sp.first) for (const auto& d : spec.declarations) add(d);
                    }, key);
            }
            if (!ladder) throw EvalError("'" + ref + "' is not a quality");
            return *ladder;
        }

        // The shared @patter properties for a live state inspector: each with its ref, type, current
        // value, declared default, and enum options. Per-flow (@local) properties are excluded, matching
        // JS engine.listProperties(). Values read fresh, so a live setProperty is reflected next call.
        std::vector<PropertyRow> listProperties() const
        {
            std::vector<PropertyRow> rows;
            rows.reserve(host_.patterSharedDecls.size());
            for (const auto& d : host_.patterSharedDecls)
            {
                PropertyRow r;
                r.name = d.name;
                // The QUALIFIED address, matching what the shared bag composes for every other
                // scope. `@gold` still resolves on input - splitRef defaults an unqualified name to
                // the patter scope - but it is the shorthand, not the address a row reports.
                r.path = "@patter." + d.name;
                r.type = d.type;
                if (!d.values.empty()) r.values = d.values;
                if (!d.stages.empty()) r.stages = d.stages;
                r.defaultValue = propDefault(d);
                const PatterValue* held = host_.patterBag->values().get(toLower(d.name));
                r.value = held ? *held : r.defaultValue;
                rows.push_back(std::move(r));
            }
            return rows;
        }

        /** The SHARED kernel bags with the path each answers to in a log: the @patter globals,
         *  and one per scene for the shared @scene props. Parity with the Storylet Engine's
         *  listBags - it is what a state logger mounts.
         *
         *  A shared @scene bag's log path is `@scene:<sceneId>.` where its address is `@scene.`: a
         *  property is addressed relative to a flow's current scene, but a log spans scenes.
         *  loadGame() replaces every bag, so re-enumerate after a load. */
        std::vector<LogMount> listBags()
        {
            std::vector<LogMount> mounts;
            mounts.push_back(LogMount{host_.patterBag, std::nullopt});
            for (auto& kv : host_.sharedSceneBags)
            {
                mounts.push_back(LogMount{kv.second, "@scene:" + kv.first + "."});
            }
            return mounts;
        }

        /** How many times each node has been entered across every flow, by node id: the shared count. With a
         *  flow's own getVisitCounts, every visit count the run keeps, read without a save. A copy, the game's to
         *  keep. */
        std::map<std::string, int> getVisitCounts() const { return host_.sharedVisits; }

        // ----- Checkpoints -----

        // Open a checkpoint: from here until rollback() or commit(), the engine keeps what it needs to undo
        // every change the story makes. rollback() puts the game back exactly as it was at the checkpoint:
        // property values (every scope, including a host's `@world`, which is written back through the
        // game), visit counts, shuffle and sequence positions, `@scene` bags made since, every flow's cursor
        // and PRNG, and any flow opened since (closed and forgotten). commit() keeps everything and stops
        // recording.
        //
        // The use is asking "would this say anything?" without consequences: move a flow to an address,
        // advance it, and roll back if it had nothing to give, so its scene's onEntry effects, its visits,
        // and its shuffle draws never happened.
        //
        // One checkpoint at a time. Inside one, the calls that replace or drop flows or their bags wholesale
        // (reset, loadGame, hotSwap, closeFlow, restoreFlow, openFlow on the name of an open flow, and a
        // flow's own reset and restore) throw. Not undone: log entries already recorded, and draws from a
        // custom `rng` the game supplied.
        Checkpoint checkpoint()
        {
            if (host_.journal) throw std::runtime_error("a checkpoint is already open: roll it back or commit it first");
            host_.journal = std::make_shared<Journal>();
            return Checkpoint(host_.journal);
        }

        // Undo everything since checkpoint() (see there), and close it.
        void rollback(const Checkpoint& cp)
        {
            endCheckpoint(cp);
            // Taken out first, so the journal lets go of the flows and bags its undos hold once they've run.
            std::vector<std::function<void()>> undo = std::move(cp.journal_->undo);
            *cp.journal_ = Journal();
            for (auto it = undo.rbegin(); it != undo.rend(); ++it) (*it)();
        }

        // Keep everything since checkpoint(), and close it.
        void commit(const Checkpoint& cp)
        {
            endCheckpoint(cp);
            *cp.journal_ = Journal(); // nothing left to undo: let go of what the undos held
        }

        // True while a checkpoint is open.
        bool inCheckpoint() const { return host_.journal != nullptr; }

        // ----- Saving and loading -----

        // Snapshot the whole game's NON-property state: visit counts, shared selector cursors, and every
        // live flow's cursor and PRNG. The property values are the registry's: a standalone engine (one
        // that made its own registry) carries them here under `registry`; a game that passed a registry
        // saves it once itself, beside each engine's saveGame().
        SaveGame saveGame()
        {
            SaveGame s;
            s.version = SAVE_VERSION;
            if (host_.ownsRegistry) s.registry = host_.registry->save();
            s.sharedVisits = host_.sharedVisits;
            s.sharedSelectors = host_.sharedSelectors;
            for (auto& kv : flows_) s.flows[kv.first] = kv.second->snapshot();
            return s;
        }

        // Restore a saveGame(): visit counts, shared selector cursors, and every flow. Property values
        // come from the registry. A save that carries them (a standalone engine's) has them moved into the
        // registry here; otherwise the game loads its registry itself, before or after this call. Either
        // order works: this engine's bags are handed back to the registry (values kept) and the restored
        // flows claim them as they register. Reads versions 3 and 4. A flow whose saved place has gone from
        // this build resumes at the nearest safe point, reported (`save`).
        void loadGame(const SaveGame& save)
        {
            refuseInCheckpoint("loadGame");
            if (save.version != 3 && save.version != SAVE_VERSION)
                throw std::runtime_error("unsupported save version: " + std::to_string(save.version));
            assertExternalScopes();
            handBackForLoad(save);
            if (save.registry) loadRegistryValues(*save.registry);
            host_.sharedVisits = save.sharedVisits;
            host_.sharedSelectors = save.sharedSelectors;
            for (const auto& kv : save.flows)
            {
                auto flow = std::make_shared<Flow>(kv.first, &host_, static_cast<int64_t>(defaultSeed_));
                flow->restore(kv.second);
                flows_[kv.first] = std::move(flow);
            }
            host_.reportRefits();
        }

        // Take flow `id` out of the engine as plain data, to be put back later with restoreFlow: its
        // snapshot as saveGame writes it, and its own property values without its id (so it can come back
        // under another). Shared state is never in it. Doesn't close the flow; close it with closeFlow
        // AFTER capturing, since closing drops its values. Only reads, so it is allowed while a checkpoint
        // is open. Throws for an id that is not open.
        FlowState captureFlow(const std::string& id)
        {
            auto it = flows_.find(id);
            if (it == flows_.end()) throw std::runtime_error("no open flow '" + id + "' to capture");
            FlowState state;
            static_cast<FlowSnapshot&>(state) = it->second->snapshot();
            state.version = SAVE_VERSION;
            flowValuesFrom(id, host_.registry->save(), state);
            return state;
        }

        // Open flow `id` from a captureFlow state, the per-flow half of loadGame: its values go into the
        // registry as a load's do, and the flow is restored as a load restores each flow (a scene the
        // cursor isn't in claims its values when the flow enters it). `id` needn't be the id it was
        // captured from. Against an edited bundle it re-finds its place by id, as a load does. Refused
        // (throws, before anything changes) while a checkpoint is open, for a version a save reader would
        // refuse, or if a flow of that id is open. A state that won't restore throws too, leaving nothing
        // behind under the id.
        Flow* restoreFlow(const std::string& id, const FlowState& state)
        {
            refuseInCheckpoint("restoreFlow");
            if (state.version != 3 && state.version != SAVE_VERSION)
                throw std::runtime_error("unsupported flow state version: " + std::to_string(state.version));
            if (flows_.count(id))
                throw std::runtime_error("a flow '" + id + "' is already open; close it before restoring another under that id");
            assertExternalScopes();
            // Anything a load left waiting under this id belonged to a flow that has gone, as when a flow starts.
            const std::string parked = registrykeys::flow(id);
            host_.registry->discardParked(parked);
            host_.registry->load(flowSections(id, state), /*keepParked=*/true, /*refit=*/true);
            auto flow = std::make_shared<Flow>(id, &host_, static_cast<int64_t>(defaultSeed_));
            try
            {
                flow->restore(state);
            }
            catch (...)
            {
                flow->close();   // a state that won't restore leaves nothing behind
                host_.registry->discardParked(parked);
                throw;
            }
            Flow* raw = flow.get();
            flows_[id] = std::move(flow);
            host_.reportRefits();
            return raw;
        }

        // ----- Decision log -----

        /// The run's decisions, in order, each naming the flow it happened in. Empty unless
        /// the engine was built with EngineOptions::log. A flow's own log stays flow-local;
        /// this is the only place a story spanning several flows reads as one sequence.
        const std::vector<LogEntry>& log() const { return engineLog_; }

        /// Drop the retained entries. `seq` does NOT restart, so two reads either side of a
        /// clear still agree about what came first.
        void clearLog() { engineLog_.clear(); }

        /// Live tap on the run's decisions, for tooling that wants them as they happen rather than retained:
        /// each is handed over with the flow it happened in, with the log on or off. Returns its own
        /// unsubscribe, which must not outlive the engine.
        std::function<void()> onTrace(TraceHandler handler)
        {
            const int id = host_.nextTraceHandler++;
            host_.traceHandlers.emplace_back(id, std::move(handler));
            host_.tracing = true;
            FlowHost* host = &host_;
            return [host, id]
            {
                auto& v = host->traceHandlers;
                v.erase(std::remove_if(v.begin(), v.end(), [id](const auto& h) { return h.first == id; }), v.end());
                host->tracing = host->logEnabled || !v.empty();
            };
        }

    private:
        // ----- loadGame's steps -----

        // Flows the save doesn't have are over: their bags go. The rest are handed back with their values,
        // which is what a game that loaded its registry first has just laid the save's values over.
        void handBackForLoad(const SaveGame& save)
        {
            for (auto& kv : flows_) { kv.second->releaseBags(save.flows.count(kv.first) > 0); kv.second->close(); }
            flows_.clear();
            dropSharedSceneBags(true);
        }

        // A save's registry values. The engine's own registry takes them wholesale. A game's registry may hold
        // values the game loaded for other engines, still waiting to be claimed: add to those, never replace them.
        void loadRegistryValues(const ScopeRegistry::SaveBlob& values)
        {
            host_.registry->load(values, /*keepParked=*/!host_.ownsRegistry, /*refit=*/true);
        }

        // ----- Checkpoints and refusals -----

        void endCheckpoint(const Checkpoint& cp)
        {
            if (!host_.journal || host_.journal != cp.journal_) throw std::runtime_error("that checkpoint is not the open one");
            host_.journal.reset();
        }

        void refuseInCheckpoint(const std::string& what) const
        {
            if (host_.journal) throw std::runtime_error(what + " can't be undone, so it isn't allowed while a checkpoint is open");
        }

        // Content that names another engine's scope (`@story.act`) runs only where that engine is on this
        // registry: without it every read would answer false and every write fail, so the flow is refused
        // as it opens (or the save as it loads), before anything changes. By then a game has built all of
        // its engines, whatever order it built them in. The same message on every runtime.
        void assertExternalScopes() const
        {
            for (const std::string& token : host_.bundle->externalScopes)
            {
                if (!host_.registry->has(token))
                    throw std::runtime_error("this content names @" + token
                        + ", which no engine on this registry registered: give every engine the game's one registry");
            }
        }

        // Register this engine's game-wide scopes: @patter, every bound host scope (external), and, for a
        // standalone engine only, a self-backed bag for each declared host scope nobody bound. On any throw,
        // remove (keeping values) whatever this constructor registered, so a clash leaves the game's registry
        // as it was, then rethrow the kernel's RegistryError as Patterplay's EvalError.
        void registerScopes(const Bundle& bundle, const EngineOptions& options, std::vector<std::pair<std::string, std::string>>& setup)
        {
            ScopeRegistry& reg = *host_.registry;
            std::vector<std::string> registered;
            try
            {
                reg.mountOwned("patter", host_.patterBag, std::string(PATTER_OWNER)); // claims values the game loaded first
                registered.push_back("patter");
                const std::set<std::string> bound = bindHostScopes(bundle, options, setup, registered);
                if (host_.ownsRegistry) selfBackHostScopes(bundle, bound, registered);
            }
            catch (...)
            {
                for (const auto& k : registered) if (reg.has(k)) reg.remove(k, true);
                rethrowKernelError();
            }
        }

        // The game's bindings are external scopes: the game keeps the values, the registry never saves them.
        // Declarations (types, read-only) come from the bundle. Tokens are case-sensitive everywhere, so a near
        // miss is reported, never folded. Another engine's scope the content names is that engine's to declare.
        std::set<std::string> bindHostScopes(const Bundle& bundle, const EngineOptions& options,
                                             std::vector<std::pair<std::string, std::string>>& setup, std::vector<std::string>& registered)
        {
            ScopeRegistry& reg = *host_.registry;
            std::set<std::string> bound;
            for (const auto& kv : options.hostScopes)
            {
                const HostScopeSpec* spec = nullptr;
                for (const auto& sp : bundle.scopeRegistry.scopes) if (sp.token == kv.first) { spec = &sp; break; }
                const auto& external = bundle.externalScopes;
                if (!spec && std::find(external.begin(), external.end(), kv.first) == external.end())
                {
                    const HostScopeSpec* near = nullptr;
                    for (const auto& sp : bundle.scopeRegistry.scopes) if (toLower(sp.token) == toLower(kv.first)) { near = &sp; break; }
                    setup.emplace_back(kv.first, near
                        ? "hostScopes binds \"" + kv.first + "\", which this bundle doesn't declare: it declares \"" + near->token + "\", and a scope's token is case-sensitive"
                        : "hostScopes binds \"" + kv.first + "\", which this bundle doesn't declare");
                }
                std::vector<ScopeDeclaration> decls;
                if (spec) for (const auto& d : spec->declarations) decls.push_back(toForeignDecl(d));
                ForeignScopeOptions fo;
                fo.writable = spec && spec->hasWritable ? spec->writable : true;
                fo.owner = PATTER_OWNER;
                reg.defineForeign(kv.first, withDeclaredDefaults(std::make_shared<HostScopeResolver>(kv.second), decls), &decls, fo);
                registered.push_back(kv.first);
                host_.boundScopes.push_back(kv.first);
                bound.insert(kv.first);
            }
            return bound;
        }

        // A standalone engine is its own game, so it backs each declared host scope nobody bound with a bag
        // seeded from the declarations, stored and saved like any other. On the game's registry it backs none:
        // those tokens are the game's, or another engine's (a bundle compiled against the Storylet Engine's spec
        // declares @story), and backing one would clash with its real owner.
        void selfBackHostScopes(const Bundle& bundle, const std::set<std::string>& bound, std::vector<std::string>& registered)
        {
            ScopeRegistry& reg = *host_.registry;
            for (const HostScopeSpec& spec : bundle.scopeRegistry.scopes)
            {
                if (spec.token.empty() || bound.count(spec.token) || reg.has(spec.token)) continue;
                std::vector<ScopeDeclaration> decls;
                for (const auto& d : spec.declarations) decls.push_back(selfBackedDecl(d, spec));
                OwnedScopeOptions oo;
                oo.owner = PATTER_OWNER;
                reg.defineOwned(spec.token, decls, oo);
                registered.push_back(spec.token);
                host_.hostScopes.push_back(spec.token);
            }
        }

        // ----- hotSwap's steps -----

        // The options a replacement is built with: this engine's, on the same registry, in the locale this one
        // was asked for, with the steerer in use now (setSteer may have changed the option's).
        EngineOptions replacementOptions() const
        {
            EngineOptions options = creationOptions_;
            options.registry = host_.registry;
            if (requestedLocale_) options.locale = *requestedLocale_;
            options.steer = host_.steer;
            return options;
        }

        // On a game's registry, this engine's own values, to park again so the replacement refits them as it
        // claims them: the edit may have deleted a stage, an enum value, or a flag one of them holds. Empty for
        // a standalone engine, whose snapshot carries its registry for the replacement's load to refit.
        ScopeRegistry::SaveBlob ownRegistryValues() const
        {
            ScopeRegistry::SaveBlob own;
            if (host_.ownsRegistry) return own;
            std::set<std::string> tokens(host_.hostScopes.begin(), host_.hostScopes.end());
            tokens.insert("patter");
            for (const auto& kv : host_.registry->save())
                if (tokens.count(kv.first) || kv.first.rfind("patter/", 0) == 0) own.set(kv.first, kv.second);
            return own;
        }

        // A replacement whose load threw (it may have changed `failed`): hand its bags back, park the save's
        // values again, refitted, and build a third engine with each flow restarted at the top of the scene it
        // was in (dropped when that scene is gone too). It stands in for the replacement, which has made the
        // set-up reports, so it makes none.
        std::unique_ptr<Engine> fallbackReplacement(const Bundle& bundle, const EngineOptions& options, HotSwapTag tag,
                                                    const SaveGame& snapshot, const ScopeRegistry::SaveBlob& own,
                                                    std::unique_ptr<Engine> failed)
        {
            failed->release(true);
            if (host_.ownsRegistry) { if (snapshot.registry) host_.registry->load(*snapshot.registry, true, true); }
            else host_.registry->load(own, /*keepParked=*/true, /*refit=*/true);
            failed.reset();
            std::unique_ptr<Engine> next(new Engine(bundle, options, HotSwapTag{ tag.ownsRegistry, true }));
            for (const auto& kv : snapshot.flows)
            {
                try { next->openFlow(kv.first, kv.second.currentSceneId); }
                catch (const std::exception&) { /* scene deleted: drop the flow */ }
            }
            return next;
        }

        // ----- Releasing -----

        // Take every scene's shared @scene bag out of the registry; `keep` hands its values back to wait for
        // the next engine.
        void dropSharedSceneBags(bool keep)
        {
            for (const auto& kv : host_.sharedSceneBags)
            {
                const std::string key = registrykeys::sharedScene(kv.first);
                if (host_.registry->has(key)) host_.registry->remove(key, keep);
            }
            host_.sharedSceneBags.clear();
        }

        // Remove every bag this engine registered, keeping the values parked when `keep` (a live reload
        // handing its state to a replacement), and close its flows. The engine is inert afterwards.
        void release(bool keep)
        {
            released_ = true;
            for (auto& kv : flows_) { kv.second->releaseBags(keep); kv.second->close(); }
            flows_.clear();
            ScopeRegistry& reg = *host_.registry;
            dropSharedSceneBags(keep);
            if (reg.has("patter")) reg.remove("patter", keep);
            for (const auto& t : host_.hostScopes) if (reg.has(t)) reg.remove(t, keep);
            for (const auto& t : host_.boundScopes) if (reg.has(t)) reg.remove(t);
        }

    private:
        FlowHost host_;
        /// Set once release() has handed this engine's bags back: the engine is inert.
        bool released_ = false;
        /// The read slot getProperty hands out for a registry scope's value.
        mutable PatterValue slot_;
        EvalContext stageCtx_;      // the registry's quality lookup, held while a ladder it handed back is read
        std::vector<LogEntry> engineLog_;
        std::unordered_map<std::string, std::vector<std::string>> sceneCast_, blockCast_;   // see castForScene
        uint32_t defaultSeed_ = 0x9e3779b9u;
        // SHARED, not unique: a wrapper (UPatterFlow, and any host object of that shape) outlives the
        // core object by design, and three paths destroy a flow underneath one - loadGame rebuilds the
        // map, closeFlow erases an entry, reset clears the lot. Holding a shared_ptr means a wrapper
        // that misses a re-bind keeps its flow ALIVE and reads as closed, rather than reading freed
        // memory. The other three runtimes are reference counted; this brings C++ into line.
        // The public accessors still hand out `Flow*` (`.get()`), so existing C++ is unaffected;
        // `flowPtr` is the handle for anything that needs to OUTLIVE the map entry.
        std::map<std::string, std::shared_ptr<Flow>> flows_;
        // The locale in use, as the resolver found it, and the one the game asked for (the option, or the last
        // setLocale), which hotSwap and replaceStrings resolve again against the bundle they take.
        LocaleChoice currentLocale_;
        std::optional<std::string> requestedLocale_;
        // The live string-table source: the constructor's bundle, unless replaceStrings re-pointed it at a
        // pushed bundle's tables (whose lifetime the caller guarantees, same as the constructor's bundle).
        const std::map<std::string, std::map<std::string, std::string>>* allStrings_ = nullptr;
        EngineOptions creationOptions_; // reused by hotSwap, on the same registry
        bool sourceDebug_ = false; // source-only DEBUG build: strings are the source language, not shippable

        // openFlow's address as internal ids, or a throw when it does not resolve. By the one address rule
        // Flow::gotoAddress follows too (resolveScene / resolveBlock): a scene by its gameId first, then its
        // internal id; with a scene, the block within that scene only, so a block from another scene does not
        // resolve. With no scene, the block is an internal id from any scene. Neither: the first scene. The
        // same rule on every runtime.
        void resolveOpenAddress(const std::string& scene, const std::string& block, std::string& sceneId, std::string& blockId)
        {
            sceneId.clear(); blockId.clear();
            if (!scene.empty())
            {
                sceneId = resolveScene(host_, scene);
                if (sceneId.empty()) throw std::runtime_error("unknown scene: " + scene);
                if (block.empty()) return;
                blockId = resolveBlock(host_, sceneId, block);
                if (blockId.empty()) throw std::runtime_error("unknown block: " + block);
                return;
            }
            if (!block.empty())
            {
                if (!host_.blockToScene.count(block)) throw std::runtime_error("unknown block: " + block);
                blockId = block;
                return;
            }
            if (host_.bundle->scenes.empty()) throw std::runtime_error("no scenes in bundle");
        }
    };
}
