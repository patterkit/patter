// A flow: one playable cursor through the story, with its own PRNG, visits, selector cursors, and not-shared
// property bags. An engine opens and owns its flows and hands each the same FlowHost. Mirrors the JS
// runtime's flow.ts.
#pragma once

#include <algorithm>
#include <cstdint>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>
#include "Kernel.h"         // the shared kernel, its names in `patter`, and kernelCall
#include "Mulberry32.h"     // ToUint32: the shared JS seed coercion
#include "Bundle.h"
#include "Ast.h"
#include "Dialect.h"        // the Patter dialect, and the shared evaluator it configures
#include "Expr/Specificity.h"
#include "Expr/PropertyBag.h"
#include "Expr/ScopeRegistry.h"
#include "Expr/StateLogger.h"   // LogMount: what listBags() hands a state logger
#include "Interp.h"
#include "StepResult.h"
#include "Types.h"
#include "SaveState.h"
#include "Checkpoint.h"
#include "FlowHost.h"
#include "Keys.h"
#include "Addresses.h"
#include "Scopes.h"
#include "Properties.h"
#include "BundleIndex.h"
#include "Steps.h"
#include "Selectors.h"

namespace patter
{
    class Engine;

    /** Truthiness for a bare condition: the shared value type's rule. */
    inline bool truthy(const PatterValue& v) { return v.truthy(); }

    // Matched specificity: how many atomic constraints are holding this condition true against the live
    // state, walked with a De Morgan polarity flag. The scorer is the shared kernel's (Expr/Specificity.h).
    // A part that fails to evaluate scores as false (a content error played through, see PlayError) and,
    // when `onFail` is given, is reported through it with the evaluator's message. The scorer walks every
    // part, including an `or` branch eligibility never evaluated, so a part can fail here that did not
    // fail there.
    inline int matchedSpec(const AstPtr& nodePtr, EvalContext& ctx, bool want,
                           const std::function<void(const std::string&)>& onFail = nullptr)
    {
        return MatchedSpecificity(nodePtr, [&ctx, &onFail](const AstPtr& n)
        {
            try { return truthy(Evaluate(n, ctx, PatterDialect())); }
            catch (const std::exception& ex)
            {
                if (onFail) onFail(ex.what());
                return false;   // an eval error scores as false
            }
        }, want);
    }

    class Flow : public std::enable_shared_from_this<Flow>
    {
    public:

        // ----- Lifetime -----

        Flow(std::string id, FlowHost* host, double seed) : id_(std::move(id)), host_(host)
        {
            rngState_ = Mulberry32::ToUint32(seed);
            local_ = newLocal(); // registered by begin() / restore()
            // FnScope wraps a lambda as the shared IScopeSource. `get` returns an
            // optional rather than a pointer, because the Storylet Engine's scopes
            // compose values on the fly and cannot hand back a stable address.
            auto fnScope = [](std::function<const PatterValue*(const std::string&)> f)
            {
                return std::make_shared<FnScope>([f](const std::string& n) -> std::optional<PatterValue>
                {
                    const PatterValue* v = f(n);
                    return v ? std::optional<PatterValue>(*v) : std::nullopt;
                });
            };
            // @patter and @scene each span a shared bag and this flow's own, split by each property's
            // `shared` flag, so the flow composes those two tokens itself over registered bags. Every
            // other token comes from the registry's context (see context()).
            patterScope_ = fnScope([this](const std::string& n) { return patterGet(n); });
            sceneScope_ = fnScope([this](const std::string& n) { return sceneGet(n); });
            // The dialect's host hooks. The shared EvalContext carries them as an
            // opaque `const void*`; PatterDialect casts it back to PatterHost.
            evalHost_.nextRandom = [this]() { return rng(); };
            evalHost_.visits = [this](const std::string& id) { auto it = visitCounts_.find(id); return it != visitCounts_.end() ? it->second : 0; };
            evalHost_.patterVisits = [this](const std::string& id) { auto it = host_->sharedVisits.find(id); return it != host_->sharedVisits.end() ? it->second : 0; };
            evalCtx_.host = &evalHost_;
            // The quality channel: a property's stage ladder, from wherever the declaration lives -
            // @patter decls, the CURRENT scene's decls (they move with the flow), or a host scope.
            evalCtx_.qualities = [this](const std::string& scope, const std::string& name) { return stagesFor(scope, name); };
        }

        Flow(const Flow&) = delete;

        Flow& operator=(const Flow&) = delete;

        /** This flow's id, as the engine knows it. */
        const std::string& id() const { return id_; }

        /** Forget everything in this flow and begin again: its per-flow state (not-shared @patter globals and
         *  @scene props), cursor, call stack, selector cursors, visit counts, and anything waiting to be
         *  delivered. Shared state is untouched. The one public way to begin a flow again (openFlow begins a
         *  new one), as Flow.reset is on every runtime. */
        void reset(const std::string& sceneId = std::string(), const std::string& blockId = std::string())
        {
            begin(sceneId, blockId);
        }

        // Send this flow's cursor to an ADDRESS, exactly as an authored `go` jump would: the target scene's
        // onEntry runs, entering counts as a visit, and the callstack is REPLACED (pending call-returns
        // discarded). `scene`/`block` are host-facing gameIds (spec §6) or internal ids; `block` is
        // scene-scoped. "END" ends the flow. HOST navigation, so it lands IMMEDIATELY: the rest of the
        // snippet being delivered is abandoned and a pending choice dropped. An unstarted flow starts here;
        // an ended one resumes. Returns false - cursor untouched - if the address does not resolve.
        // MOVES, never resets.
        bool gotoAddress(const std::string& scene, const std::string& block = "")
        {
            if (closed_) return false; // closed is terminal: unlike "ended", a goto cannot revive it
            touch();
            if (scene == "END")
            {
                started_ = true; clearPending();
                activeSnippet_ = nullptr; beatIndex_ = 0;
                flowEnded_ = true; stack_.clear();
                dryChoice_.clear(); ranDry_.clear(); // the host ended it: Ended, whatever ran dry before
                return true;
            }
            // Resolve BOTH addresses before touching state, so a bad one is a no-op, not a half-move.
            const std::string sceneId = resolveScene(*host_, scene);
            if (sceneId.empty()) return false;

            std::string blockId;
            if (!block.empty())
            {
                blockId = resolveBlock(*host_, sceneId, block);
                if (blockId.empty()) return false; // a block address is scene-scoped: unknown HERE is unknown
            }
            if (!started_) { begin(sceneId, blockId); return true; }

            clearPending();
            activeSnippet_ = nullptr; beatIndex_ = 0; // abandon the rest of the snippet being delivered
            flowEnded_ = false;                       // an ended flow resumes at the target
            dryChoice_.clear(); ranDry_.clear();
            enterTarget(blockId.empty() ? sceneId : blockId, "jump"); // replace the stack, like an authored goto
            settle();
            return true;
        }

        // Finish this flow for good. Engine-managed (closeFlow, reset, and the openFlow replace path).
        // Closing makes a reference a host still holds inert, so it can't move shared state. Never revived.
        void close()
        {
            releaseBags(false);
            closed_ = true;
            flowEnded_ = true;
            stack_.clear();
            activeSnippet_ = nullptr;
            beatIndex_ = 0;
            clearPending();
        }

        bool isClosed() const { return closed_; }

        const std::string& currentScene() const { return currentSceneId_; }

        bool isEnded() const { return flowEnded_; }

        // ----- Running -----

        StepResult advance()
        {
            if (closed_) return StepResult::End(); // a stale reference drives nothing: plain Ended
            if (!started_) throw std::runtime_error("flow has not been started");
            touch();
            if (pendingPromptBeat_)
            {
                const Beat* b = pendingPromptBeat_; std::shared_ptr<ChoicePrompt> shown = pendingPromptShown_;
                pendingPromptBeat_ = nullptr; pendingPromptShown_.reset(); pendingPromptOwnerId_.clear();
                return shown ? replayedStep(*host_, *b, *shown, interpolator()) : stepOf(*host_, *b, interpolator());
            }
            settle();
            if (!flowEnded_ && !activeSnippet_ && !hasPendingChoice_) flowEnded_ = true;
            if (flowEnded_) return endResult();
            dryChoice_.clear(); // a choice or a beat comes after it: play carried on past the dry choice
            if (hasPendingChoice_)
            {
                StepResult r; r.type = StepType::Choice; r.groupId = pendingGroupId_; r.options = offer(); return r;
            }
            return stepOf(*host_, activeSnippet_->beats[beatIndex_++], interpolator());
        }

        // Advance repeatedly, collecting every played beat, until a choice or the end - the "play to the
        // next stop" a host's play UI / tooling wants. The terminal choice / end is returned as `stop`;
        // `played` holds the line / text / game-event results walked on the way to it. Termination is
        // guaranteed (each advance makes progress, or settle throws on a contentless jump cycle).
        AdvanceToStopResult advanceToStop()
        {
            AdvanceToStopResult res;
            for (;;)
            {
                StepResult r = advance();
                if (r.type == StepType::Choice || r.type == StepType::End) { res.stop = r; return res; }
                res.played.push_back(r);
            }
        }

        /**
         * The step this flow would deliver for beat `beatId` right now, as advance() would give it: its text in
         * the active locale, interpolated against this flow's values (unless the project is voiced), closed
         * captions applied, and the speaker's names and label, its pause, Game Data, and tags. Built by the same
         * function that builds a delivered step, so the two can't differ. It doesn't move the flow, count a
         * visit, or run an effect. Empty for an id that is neither a beat nor an option's prompt. For a game
         * that keeps lines by id and shows them again (after a load, or a language switch).
         */
        std::optional<StepResult> stepFor(const std::string& beatId)
        {
            auto it = host_->beatIndex.find(beatId);
            if (it == host_->beatIndex.end()) return std::nullopt;
            return stepOf(*host_, *it->second, interpolator());
        }

        // The options of the choice currently waiting for the player, empty when none is pending. The same
        // list the `choice` step carries, its prompts built now in the language in use and against the
        // current values - re-readable, e.g. after restoring a save or switching language.
        std::vector<ChoiceOption> getChoices() { return hasPendingChoice_ ? offer() : std::vector<ChoiceOption>{}; }

        void choose(const std::string& id)
        {
            if (!hasPendingChoice_) throw std::runtime_error("no choice is pending");
            const PendingOption* option = nullptr;
            for (auto& o : pendingOptions_) if (o.id == id) { option = &o; break; }
            if (!option) throw std::runtime_error("unknown choice option: " + id);
            if (!option->eligible) throw std::runtime_error("choice option is not eligible: " + id);
            touch();
            const Node* picked = pendingById_[id];
            if (host_->tracing) { LogEntry e; e.type = "chose"; e.group = pendingGroupId_; e.option = id; emit(std::move(e)); }
            // Speak the chosen option's prompt back as its first beat (spec 5): only an AUTHORED prompt, and
            // exactly as the choice showed it (the one prompt that doesn't follow the language: a documented
            // exception). A prompt borrowed from the option's own first content line is not replayed, since
            // that line is about to play as content anyway. A choice never delivered since a load shows its
            // prompt as it would be now, before the option's onEnter runs. (Worked out before
            // clearPendingChoice() drops what was shown.)
            const Beat* authored = host_->replayPromptOnChoose ? authoredPromptOf(picked) : nullptr;
            std::shared_ptr<ChoicePrompt> shownPrompt;
            if (authored)
            {
                auto was = pendingShown_.find(id);
                std::shared_ptr<ChoicePrompt> shown = was != pendingShown_.end() ? was->second : promptOf(*host_, picked, interpolator());
                if (shown) shownPrompt = std::make_shared<ChoicePrompt>(*shown);
            }
            clearPendingChoice();
            pendingPromptBeat_ = shownPrompt ? authored : nullptr;
            pendingPromptShown_ = shownPrompt;
            pendingPromptOwnerId_ = pendingPromptBeat_ ? picked->id : "";
            enterChild(picked);
        }

        // ----- Properties -----

        // Read a property by ref: @patter and @scene through this flow's halves, anything else (host
        // scopes, other engines' scopes) from the registry. The pointer is valid until the next call.
        const PatterValue* getProperty(const std::string& ref) const
        {
            auto sp = splitHostRef(*host_, ref);
            if (sp.first == "patter") return patterGet(sp.second);
            if (sp.first == "scene") return sceneGet(sp.second);
            std::optional<PatterValue> v = host_->registry->get(sp.first, sp.second);
            if (!v) return nullptr;
            slot_ = std::move(*v);
            return &slot_;
        }

        // Write a property by ref. The GAME's surface, so a host declaration's `writable: false` binds
        // the story, not the game that owns the value. Effects use writeProperty(.., false). THROWS
        // EvalError, changing nothing, on a value that doesn't fit the declaration, or a name the content
        // doesn't declare (an @scene name in the scene this flow is in), as Engine::setProperty does.
        void setProperty(const std::string& ref, const PatterValue& value) { writeProperty(ref, value, true); }

        const std::vector<std::string>& ladderOf(const std::string& ref)
        {
            auto sp = splitHostRef(*host_, ref);
            context(); // the registry's quality lookup, for a scope another engine or the game declares
            const std::vector<std::string>* ladder = stagesFor(sp.first, sp.second);
            if (!ladder) throw EvalError("'" + ref + "' is not a quality");
            return *ladder;
        }

        // A quality's ladder, for game code holding one of its values: the position of `value` on the ladder of
        // the quality `ref` names (@patter, @scene in the scene this flow is in, or a host scope), or -1 when it
        // isn't one of the stages. Throws EvalError when `ref` isn't a quality.
        int stageIndex(const std::string& ref, const PatterValue& value) { return StageIndex(ladderOf(ref), value); }

        // -1, 0 or 1 as stage `a` is below, at or above stage `b` on that ladder. Throws EvalError when either
        // isn't a stage, or `ref` isn't a quality.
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

        // The stage ladder of `@scope.name` when it is a declared quality, else null. Names compare
        // lowercase, as the compiler emits references. Mirrors the JS Flow.stagesFor.
        const std::vector<std::string>* stagesFor(const std::string& scope, const std::string& name) const
        {
            const std::string key = toLower(name);
            if (scope == "patter")
                return ladders("patter", [&](auto add) { for (const auto& d : host_->patterSharedDecls) add(d); for (const auto& d : host_->patterLocalDecls) add(d); }, key);
            if (scope == "scene")
            {
                auto it = host_->bundle->scenes.find(currentSceneId_);
                if (it == host_->bundle->scenes.end()) return nullptr;
                return ladders("scene/" + currentSceneId_, [&](auto add) { for (const auto& d : it->second.sceneProps) add(d); }, key);
            }
            // Any other scope's ladder is the registry's (another engine's @story, the game's @world),
            // with the bundle's own host-scope declarations behind it for a game that registered
            // @world undeclared.
            if (registryQualities_)
            {
                if (const auto* s = registryQualities_(scope, name)) return s;
            }
            return ladders("host/" + scope, [&](auto add)
            {
                for (const auto& spec : host_->bundle->scopeRegistry.scopes)
                    if (spec.token == scope) for (const auto& d : spec.declarations) add(d);
            }, key);
        }

        template <typename Each>
        const std::vector<std::string>* ladders(const std::string& cacheKey, Each each, const std::string& key) const
        {
            return qualityLadder(*host_, cacheKey, each, key);
        }

        // Expand {@ref} slots against this flow's CURRENT state. An IDs-only game calls this on a string it
        // looked up in its OWN loc system for a beat id the engine emitted, to apply property replacement.
        std::string interpolate(const std::string& text) { return interp(text); }

        // Apply the project's caption rule UNCONDITIONALLY. Public so an IDs-only game can match the
        // embedded runtime: stripCaptions(interpolate(text)) when its captions are off.
        std::string stripCaptions(const std::string& text) { return stripCaptionsFor(*host_, text); }

        // -- save / restore --
        /** THIS flow's own kernel bags: its not-shared @patter half and its per-scene @scene
         *  props, each prefixed with the flow id so one path space holds every flow. The shared
         *  halves are the Engine's listBags. */
        std::vector<LogMount> listBags()
        {
            std::vector<LogMount> mounts;
            mounts.push_back(LogMount{local_, id_ + "/@patter."});
            for (auto& kv : sceneBags_)
            {
                mounts.push_back(LogMount{kv.second, id_ + "/@scene:" + kv.first + "."});
            }
            return mounts;
        }

        // ----- Decision log -----

        /// This flow's decisions, in order. Empty unless the run was opened with
        /// EngineOptions::log. The engine's log carries the same events tagged with the flow.
        const std::vector<LogEntry>& log() const { return log_; }

        /// Drop the retained entries. `seq` keeps counting, so order survives a clear.
        void clearLog() { log_.clear(); }

        /** How many times this flow has entered each node, by node id: a copy, the game's to keep. */
        std::map<std::string, int> getVisitCounts() const { return visitCounts_; }

        // ----- Saving and restoring -----

        /** @internal Snapshot this flow's cursor + PRNG + visits. Its properties are the registry's. */
        FlowSnapshot snapshot() const
        {
            FlowSnapshot s;
            s.rngState = rngState_;
            s.visits = visitCounts_;
            s.flowEnded = flowEnded_;
            s.ranDry = ranDry_;   // why it ended, when a choice running dry ended it: a loaded game ends the same way
            s.currentSceneId = currentSceneId_;
            // Stamp each frame with the id of the child it would run next, so a restore against an
            // EDITED bundle re-finds the position by id instead of trusting the raw index (spec 9.8). A frame
            // an option's content runs in carries its choice (choiceId), to be offered again if the option
            // has gone.
            s.stack = stack_;
            for (auto& frame : s.stack)
            {
                const std::vector<NodePtr>* children = childrenOf(frame.containerId);
                if (children && frame.index >= 0 && frame.index < static_cast<int>(children->size()))
                    frame.nextId = (*children)[frame.index]->id;
                auto choice = host_->optionChoice.find(frame.containerId);
                if (choice != host_->optionChoice.end()) frame.choiceId = choice->second;
            }
            s.activeSnippetId = activeSnippet_ ? activeSnippet_->id : "";
            // The next beat by id, so an edit to the snippet can't move it; none once every beat is delivered.
            if (activeSnippet_ && beatIndex_ >= 0 && beatIndex_ < static_cast<int>(activeSnippet_->beats.size()))
                s.beatId = activeSnippet_->beats[beatIndex_].id;
            if (hasPendingChoice_)
            {
                // Which options, never their text: a prompt is built again in the language in use whenever the
                // choice is delivered. The gameData is the save's own copy.
                s.hasPendingChoice = true;
                s.pendingGroupId = pendingGroupId_;
                for (const PendingOption& o : pendingOptions_) s.pendingOptions.push_back({ o.id, o.eligible, copyGameData(o.gameData) });
            }
            s.pendingPromptOwnerId = pendingPromptOwnerId_;
            if (pendingPromptShown_) s.pendingPrompt = std::make_shared<ChoicePrompt>(*pendingPromptShown_);
            s.selectors = selectors_;
            return s;
        }

        /** @internal Restore this flow from a snapshot: its cursor, PRNG, visits, and selector cursors.
         *  Its property values are the registry's and stay as they are (a load puts the saved ones there
         *  first). A place that has gone from the build resumes at the nearest safe point, reported (`save`). */
        void restore(const FlowSnapshot& snap)
        {
            if (host_->journal) throw std::runtime_error("a flow can't be restored while a checkpoint is open");
            const Drift drift = restoreCursor(snap);
            // Register this flow's bags: each claims the values the registry holds for it (loaded by the
            // game, by loadGame from the save, or handed back by the engine this one replaces), laid over
            // fresh defaults. Released KEEPING their values, so a live flow restored in place keeps its
            // property values (a fresh one, made by a load, is claiming the loaded values either way). The
            // scenes the cursor stands in are registered now; any other scene's bag is claimed on entry.
            releaseBags(true);
            mountLocal();
            {
                std::vector<std::string> scenes;
                auto note = [&scenes](const std::string& s)
                {
                    if (!s.empty() && std::find(scenes.begin(), scenes.end(), s) == scenes.end()) scenes.push_back(s);
                };
                note(currentSceneId_);
                for (const auto& frame : stack_) note(frame.sceneId);
                for (const auto& s : scenes) if (host_->bundle->scenes.count(s)) ensureSceneBags(s);
            }
            // Only now, with the values back, can a choice be offered again: its conditions read them.
            if (drift.gone)
            {
                PlayError err;
                err.flow = id_; err.kind = "save"; err.node = drift.node;
                err.message = "the save's place has gone from this build: " + drift.instead;
                report(err);
                if (drift.reoffer) setupChoice(drift.reoffer);
            }
        }

        /** @internal Remove every bag this flow registered; with `keep`, their values wait in the
         *  registry for the flow that replaces this one. Engine-driven (close, loadGame, hotSwap). */
        void releaseBags(bool keep)
        {
            ScopeRegistry& reg = *host_->registry;
            for (const auto& key : registered_) if (reg.has(key)) reg.remove(key, keep);
            registered_.clear();
            sceneBags_.clear();
        }

    private:
        friend class Engine;

        /** Begin this flow at a scene (empty: the bundle's start, else the first authored scene), and
         *  optionally a block within it. The engine's own entry point: openFlow and a goto on an unstarted flow
         *  begin a flow here. A game calls reset(). */
        void begin(std::string sceneId, std::string blockId)
        {
            // No scene named: the project's start, when the bundle carries one; else the first scene, below.
            const BundleStart& start = host_->bundle->start;
            // A start naming a scene, or block, the bundle doesn't have (only a hand-edited bundle can) is passed over.
            if (sceneId.empty() && blockId.empty() && start.present && host_->bundle->scenes.count(start.scene))
            {
                sceneId = start.scene;
                if (!start.block.empty())
                {
                    auto owner = host_->blockToScene.find(start.block);
                    if (owner != host_->blockToScene.end() && owner->second == start.scene) blockId = start.block;
                }
            }
            // Starting resets this flow's property bags, which a rollback can't put back: only a flow opened
            // inside the checkpoint may start in one.
            if (host_->journal && !host_->journal->opened.count(this))
                throw std::runtime_error("a flow can't be started or reset while a checkpoint is open");
            // A start is a reset: this flow's bags go, and so does anything a load left waiting for them.
            releaseBags(false);
            host_->registry->discardParked(registrykeys::flow(id_));
            mountLocal();
            selectors_.clear();
            visitCounts_.clear();
            stack_.clear();
            currentSceneId_.clear();
            flowEnded_ = false;
            dryChoice_.clear(); ranDry_.clear();
            activeSnippet_ = nullptr;
            beatIndex_ = 0;
            clearPending();
            started_ = true;

            if (!blockId.empty())
            {
                auto it = host_->blockToScene.find(blockId);
                if (it == host_->blockToScene.end()) throw std::runtime_error("unknown block: " + blockId);
                enterSceneSetup(it->second);
                stack_.push_back({ it->second, blockId, 0, "", "" });
                enter(blockId);
            }
            else
            {
                std::string id = sceneId;
                if (id.empty() && !host_->bundle->scenes.empty()) id = host_->bundle->scenesInOrder().front()->id;
                auto it = host_->bundle->scenes.find(id);
                if (it == host_->bundle->scenes.end()) throw std::runtime_error(id.empty() ? "no scenes in bundle" : ("unknown scene: " + id));
                enterSceneSetup(id);
                if (!it->second.blocks.empty())
                {
                    const Block& first = it->second.blocks.front();
                    stack_.push_back({ id, first.id, 0, "", "" });
                    enter(first.id);
                }
            }
            settle();
        }

        /** The End step. The first time a flow reports its end straight after a choice ran dry, that choice is
         *  why it ended: say so through onError, once. An explicit END reached after it still counts; a block
         *  simply ending, with nothing dry, is just the end. */
        StepResult endResult()
        {
            if (!dryChoice_.empty())
            {
                const std::string group = dryChoice_;
                dryChoice_.clear();
                ranDry_ = group;
                PlayError err;
                err.flow = id_; err.kind = "dry-choice"; err.node = group;
                err.message = "choice '" + group + "' ran dry (no option left to take, and no fallback) with nothing after it, so the flow ended there";
                report(err);
            }
            return StepResult::End(ranDry_.empty() ? FlowEndReason::Ended : FlowEndReason::RanDry);
        }

        // The write itself. `host` says WHO is writing, which is all `writable: false` cares about: the
        // registry refuses a story's write to a read-only declaration, bound or self-backed alike. A
        // refusal is the kernel's RegistryError, rethrown as Patterplay's EvalError.
        void writeProperty(const std::string& ref, const PatterValue& value, bool host)
        {
            kernelCall([&]
            {
                auto sp = splitHostRef(*host_, ref);
                const std::string& name = sp.second;
                // The game's value must fit what the content declared; the story's own writes were checked as
                // they compiled.
                if (host)
                {
                    if (sp.first == "scene" && currentSceneId_.empty()) throw std::runtime_error("'" + ref + "': the flow has not entered a scene yet");
                    checkHostWrite(*host_, sp.first, name, value, currentSceneId_);
                }
                if (sp.first == "patter") writePatter(name, value);
                else if (sp.first == "scene")
                {
                    if (currentSceneId_.empty()) throw std::runtime_error("'" + ref + "': the flow has not entered a scene yet");
                    writeScene(name, value);
                }
                else setRecorded(host_->journal.get(), host_->registry, sp.first, name, value, host); // host scopes, other engines' scopes
            });
        }

        // A @patter write, recorded inside a checkpoint against the bag it lands in: the shared one, through
        // the registry, or this flow's own.
        void writePatter(const std::string& name, const PatterValue& value)
        {
            if (Journal* journal = host_->journal.get())
            {
                if (host_->patterSharedNames.count(name) > 0)
                {
                    std::optional<PatterValue> prev = host_->patterBag->get(name);
                    std::shared_ptr<ScopeRegistry> reg = host_->registry;
                    if (prev) journal->undo.push_back([reg, name, was = *prev] { reg->set("patter", name, was); });
                }
                else recordBagValue(journal, local_, name);
            }
            patterSet(name, value);
        }

        // A @scene write, recorded inside a checkpoint against the bag it lands in (which depends on the scene
        // the flow is in).
        void writeScene(const std::string& name, const PatterValue& value)
        {
            if (Journal* journal = host_->journal.get())
            {
                std::shared_ptr<PropertyBag> bag = sceneBagShared(name);
                if (bag) recordBagValue(journal, bag, name);
            }
            sceneSet(name, value);
        }

        /// Record one decision, on this flow's log and the engine's. Cheap with logging off:
        /// the entry is never built. The engine's vector is appended to through a pointer -
        /// nothing captures the engine, which is the shape Godot's weak debug registry forced.
        void emit(LogEntry e)
        {
            if (!host_->tracing) return;
            e.scene = currentSceneId_;
            LogEntry wide = e;
            wide.flow = id_;
            if (host_->logEnabled)
            {
                e.seq = seq_++;
                log_.push_back(std::move(e));
                wide.seq = host_->engineLogSeq++;
                if (host_->engineLog) host_->engineLog->push_back(wide);
            }
            host_->callTraceHandlers(id_, wide);
        }

        /** Where a load found its saved place gone from the build (spec 9.8), to resume from once the flow's
         *  bags are back. */
        struct Drift
        {
            bool gone = false;
            /** The report's node: the saved snippet, or at a pending choice its group. */
            std::string node;
            /** What has gone and what the flow does instead, for the report's message. */
            std::string instead;
            /** The choice to offer again: the one the gone option belonged to, or a pending choice none of whose
             *  options survive. */
            const Node* reoffer = nullptr;
        };

        /** The cursor half of restore(), without touching the bags. Says where the saved place had gone, if it had. */
        Drift restoreCursor(const FlowSnapshot& snap)
        {
            rngState_ = snap.rngState;
            visitCounts_ = snap.visits;
            started_ = true;
            flowEnded_ = snap.flowEnded;
            dryChoice_.clear();
            ranDry_ = snap.flowEnded ? snap.ranDry : std::string(); // honoured only on an ended flow; never re-reported
            currentSceneId_ = snap.currentSceneId;
            Drift drift;
            restoreStack(snap, drift);
            restoreActiveSnippet(snap, drift);
            selectors_ = snap.selectors;
            restorePendingChoice(snap, drift);
            restorePendingPrompt(snap, drift);
            return drift;
        }

        // Re-bind each frame to the CURRENT bundle: prefer the saved next-child id (survives
        // siblings inserted / removed / reordered before the cursor); fall back to the raw index
        // when absent (at the container's end) or its node drifted out of the bundle (spec 9.8
        // best-effort). A frame whose OPTION has gone, with its choice still there, ends the stack:
        // the choice is offered again.
        void restoreStack(const FlowSnapshot& snap, Drift& drift)
        {
            stack_.clear();
            for (const StackFrame& saved : snap.stack)
            {
                const std::vector<NodePtr>* children = childrenOf(saved.containerId);
                if (!children && !saved.choiceId.empty())
                {
                    auto choice = host_->nodeIndex.find(saved.choiceId);
                    if (choice != host_->nodeIndex.end() && choice->second->isGroup() && choice->second->selector == "choice")
                    {
                        drift.gone = true;
                        drift.node = !snap.activeSnippetId.empty() ? snap.activeSnippetId
                            : snap.hasPendingChoice ? snap.pendingGroupId : saved.containerId;
                        drift.instead = "option " + saved.containerId + " has gone, so choice " + saved.choiceId + " is offered again";
                        drift.reoffer = choice->second;
                        break;
                    }
                }
                StackFrame frame{ saved.sceneId, saved.containerId, saved.index, "", "" };   // live frames carry no stamps
                if (!saved.nextId.empty() && children)
                    for (size_t i = 0; i < children->size(); i++)
                        if ((*children)[i]->id == saved.nextId) { frame.index = static_cast<int>(i); break; }
                stack_.push_back(std::move(frame));
            }
        }

        // Content-drift policy (spec 9.8): if a saved position points at content deleted since the save,
        // resume at the nearest safe point rather than throwing. A gone snippet is skipped: play carries on
        // from the surviving stack. A gone NEXT beat in a surviving snippet finishes the snippet (its onExit
        // and jump run), so nothing plays twice. A version 3 save names the beat by its raw index, trusted
        // as it always was.
        void restoreActiveSnippet(const FlowSnapshot& snap, Drift& drift)
        {
            activeSnippet_ = nullptr;
            beatIndex_ = 0;
            if (!drift.reoffer && !snap.activeSnippetId.empty())
            {
                auto it = host_->nodeIndex.find(snap.activeSnippetId);
                if (it != host_->nodeIndex.end() && it->second->isSnippet())
                {
                    const std::vector<Beat>& beats = it->second->beats;
                    activeSnippet_ = it->second;
                    if (!snap.beatId.empty())
                    {
                        int at = -1;
                        for (size_t i = 0; i < beats.size(); i++) if (beats[i].id == snap.beatId) { at = static_cast<int>(i); break; }
                        beatIndex_ = at >= 0 ? at : static_cast<int>(beats.size());
                        if (at < 0)
                        {
                            drift.gone = true; drift.node = snap.activeSnippetId;
                            drift.instead = "beat " + snap.beatId + " has gone from snippet " + snap.activeSnippetId + ", so the snippet ends there";
                        }
                    }
                    // Version 4 writes no beat once every one is delivered; version 3 writes its index.
                    else beatIndex_ = snap.beatIndex >= 0 ? snap.beatIndex : static_cast<int>(beats.size());
                }
                else
                {
                    drift.gone = true; drift.node = snap.activeSnippetId;
                    drift.instead = "snippet " + snap.activeSnippetId + " has gone, so play carries on after it";
                }
            }
        }

        // Replay the saved option set VERBATIM (schema 9.3) - re-deriving would re-evaluate conditions
        // (double-consuming PRNG draws) and could change the choice under the player. Prompts are not in
        // the save (a version 3 save's are discarded): they are built when the choice is delivered.
        // Options whose nodes drifted out of the bundle are dropped. A choice with no surviving option is
        // offered again, when its group is still there, or dissolves (9.8).
        void restorePendingChoice(const FlowSnapshot& snap, Drift& drift)
        {
            clearPendingChoice();
            if (!drift.reoffer && snap.hasPendingChoice)
            {
                std::vector<PendingOption> options;
                std::map<std::string, const Node*> byId;
                for (const auto& o : snap.pendingOptions)
                {
                    auto it = host_->nodeIndex.find(o.id);
                    if (it == host_->nodeIndex.end()) continue;
                    byId[o.id] = it->second;
                    options.push_back({ o.id, o.eligible, copyGameData(o.gameData) });
                }
                if (!options.empty()) { hasPendingChoice_ = true; pendingGroupId_ = snap.pendingGroupId; pendingOptions_ = std::move(options); pendingById_ = std::move(byId); }
                else
                {
                    auto group = host_->nodeIndex.find(snap.pendingGroupId);
                    const bool isChoice = group != host_->nodeIndex.end() && group->second->isGroup() && group->second->selector == "choice";
                    drift.gone = true; drift.node = snap.pendingGroupId; drift.reoffer = isChoice ? group->second : nullptr;
                    drift.instead = isChoice ? "none of choice " + snap.pendingGroupId + "'s options is left, so it's offered again"
                                             : "choice " + snap.pendingGroupId + " has gone, so play carries on after it";
                }
            }
        }

        // A save taken between choose() and the next advance() left a prompt still to be replayed: the
        // chosen option's authored prompt beat, found again by its owner, and the prompt as the choice
        // showed it, carried by the save. A save from before pendingPrompt existed has only the owner, and
        // its beat is resolved when delivered, as it was then. Dropped if the option drifted out of the
        // bundle or has no authored prompt (spec 9.8): the live choose() would replay nothing.
        void restorePendingPrompt(const FlowSnapshot& snap, Drift& drift)
        {
            pendingPromptBeat_ = nullptr;
            pendingPromptShown_.reset();
            pendingPromptOwnerId_ = drift.reoffer ? std::string() : snap.pendingPromptOwnerId;
            if (!pendingPromptOwnerId_.empty())
            {
                auto it = host_->nodeIndex.find(pendingPromptOwnerId_);
                if (it != host_->nodeIndex.end()) pendingPromptBeat_ = authoredPromptOf(it->second);
            }
            if (!pendingPromptBeat_) pendingPromptOwnerId_.clear();
            else if (snap.pendingPrompt)
            {
                pendingPromptShown_ = std::make_shared<ChoicePrompt>(*snap.pendingPrompt);
                if (!pendingPromptShown_->hasPadAfter) { pendingPromptShown_->hasPadAfter = true; pendingPromptShown_->padAfter = padOf(*host_, pendingPromptBeat_->id); }
                // A save from before prompts carried a speaker's label works it out again.
                std::string label;
                if (pendingPromptShown_->kind == "line" && !pendingPromptShown_->hasSpeakerLabel
                    && speakerLabelOf(*host_, pendingPromptShown_->hasCharacter, pendingPromptShown_->character,
                                      pendingPromptShown_->hasQualifier, pendingPromptShown_->qualifier, label))
                { pendingPromptShown_->hasSpeakerLabel = true; pendingPromptShown_->speakerLabel = label; }
            }
        }

        /** Inside a checkpoint, the first change to this flow records its cursor and PRNG, so a rollback
         *  can put them back: a handful of fields and a copy of the call stack (a few frames), never its
         *  history. Its visits, selector cursors, and property values are recorded change by change as
         *  they happen. */
        void touch()
        {
            Journal* journal = host_->journal.get();
            if (!journal || journal->flows.count(this)) return;
            journal->flows.insert(this);
            struct Cursor
            {
                uint32_t rngState; bool started, flowEnded; std::string dryChoice, ranDry, currentSceneId;
                const Node* activeSnippet; int beatIndex;
                bool hasPendingChoice; std::string pendingGroupId; std::vector<PendingOption> pendingOptions;
                std::map<std::string, const Node*> pendingById; std::map<std::string, std::shared_ptr<ChoicePrompt>> pendingShown;
                const Beat* pendingPromptBeat; std::shared_ptr<ChoicePrompt> pendingPromptShown; std::string pendingPromptOwnerId;
                std::vector<StackFrame> stack;   // a copy of the frames: they advance in place (index++)
            };
            Cursor c{ rngState_, started_, flowEnded_, dryChoice_, ranDry_, currentSceneId_, activeSnippet_, beatIndex_,
                      hasPendingChoice_, pendingGroupId_, pendingOptions_, pendingById_, pendingShown_,
                      pendingPromptBeat_, pendingPromptShown_, pendingPromptOwnerId_, stack_ };
            std::shared_ptr<Flow> self = shared_from_this();
            journal->undo.push_back([self, c = std::move(c)]
            {
                Flow& f = *self;
                f.rngState_ = c.rngState; f.started_ = c.started; f.flowEnded_ = c.flowEnded;
                f.dryChoice_ = c.dryChoice; f.ranDry_ = c.ranDry;
                f.currentSceneId_ = c.currentSceneId; f.activeSnippet_ = c.activeSnippet; f.beatIndex_ = c.beatIndex;
                f.hasPendingChoice_ = c.hasPendingChoice; f.pendingGroupId_ = c.pendingGroupId;
                f.pendingOptions_ = c.pendingOptions; f.pendingById_ = c.pendingById; f.pendingShown_ = c.pendingShown;
                f.pendingPromptBeat_ = c.pendingPromptBeat; f.pendingPromptShown_ = c.pendingPromptShown; f.pendingPromptOwnerId_ = c.pendingPromptOwnerId;
                f.stack_ = c.stack;
            });
        }

        std::string id_;
        FlowHost* host_;
        std::vector<LogEntry> log_;
        /// Monotonic across the flow's life; survives clearLog so order is stable.
        int seq_ = 0;
        std::shared_ptr<PropertyBag> local_;   // this flow's not-shared @patter half, registrykeys::flowGlobals
        std::map<std::string, std::shared_ptr<PropertyBag>> sceneBags_;
        /// The registry keys this flow has registered (its globals and each scene bag), in order.
        std::vector<std::string> registered_;
        /// The read slot getProperty hands out for a registry scope's value.
        mutable PatterValue slot_;
        std::shared_ptr<const IScopeSource> patterScope_;
        std::shared_ptr<const IScopeSource> sceneScope_;
        /// The registry revision evalCtx_'s scopes were built at; -1 = never.
        int ctxRevision_ = -1;
        /// The registry's quality ladders, from the context last built.
        std::function<const std::vector<std::string>*(const std::string&, const std::string&)> registryQualities_;
        uint32_t rngState_ = 0;
        bool started_ = false, flowEnded_ = false;
        // The choice that last ran dry, while nothing has been delivered since: if the flow ends with it set,
        // it ended because that choice ran dry. "" = none.
        std::string dryChoice_;
        // The choice whose running dry ended this flow, once it has (the End step's RanDry); saved. "" = none.
        std::string ranDry_;
        // Closed by the engine (see close()). Terminal, and distinct from flowEnded_: an ENDED flow is
        // merely out of content and goto revives it; a CLOSED one is finished for good.
        bool closed_ = false;
        std::string currentSceneId_;
        std::vector<StackFrame> stack_;
        const Node* activeSnippet_ = nullptr;
        int beatIndex_ = 0;
        bool hasPendingChoice_ = false;
        std::string pendingGroupId_;
        // The options offered, without their prompts: those are built again, in the language in use, each time
        // the choice is delivered (offer()).
        std::vector<PendingOption> pendingOptions_;
        std::map<std::string, const Node*> pendingById_;
        // Each option's prompt as it was last delivered (null: none), for a replay to speak exactly what the player saw.
        std::map<std::string, std::shared_ptr<ChoicePrompt>> pendingShown_;
        const Beat* pendingPromptBeat_ = nullptr;                                   // replayPromptOnChoose: the chosen option's authored prompt beat
        std::shared_ptr<ChoicePrompt> pendingPromptShown_;                          // ...as the choice showed it; null only after loading a save that did not carry it
        std::string pendingPromptOwnerId_;                                          // owner of pendingPromptBeat_, found again across a save in the choose->advance window
        std::map<std::string, SelectorState> selectors_;
        std::map<std::string, int> visitCounts_;
        EvalContext evalCtx_;
        // The dialect's host hooks, held by the flow so evalCtx_.host stays valid.
        PatterHost evalHost_;

        void clearPendingChoice() { hasPendingChoice_ = false; pendingGroupId_.clear(); pendingOptions_.clear(); pendingById_.clear(); pendingShown_.clear(); }

        /** The pending choice's options as the game is handed them: each prompt built now, in the language in
         *  use and against the current values (and remembered, for a replay to speak as shown), and the game's
         *  own copy of each option's gameData. */
        std::vector<ChoiceOption> offer()
        {
            std::vector<ChoiceOption> out;
            out.reserve(pendingOptions_.size());
            for (const PendingOption& o : pendingOptions_)
            {
                const Node* node = pendingById_[o.id];
                ChoiceOption opt;
                opt.id = o.id;
                opt.prompt = promptOf(*host_, node, interpolator());
                pendingShown_[o.id] = opt.prompt;
                opt.eligible = o.eligible;
                opt.gameData = copyGameData(o.gameData);
                opt.extensions = node->extensions;   // the bundle's, read-only by contract
                out.push_back(std::move(opt));
            }
            return out;
        }

        /** Drop everything waiting to be delivered: an open choice, and a chosen option's prompt still to be
         *  replayed. Every move that abandons the flow's place (start and reset, goto, close) does this, so none
         *  leaves a stale prompt behind. start() cleared only the choice, so a restart between choose() and the
         *  next advance() replayed the abandoned run's prompt, and close() left the shown prompt behind. */
        void clearPending()
        {
            clearPendingChoice();
            pendingPromptBeat_ = nullptr;
            pendingPromptShown_.reset();
            pendingPromptOwnerId_.clear();
        }

        // -- scope resolvers --
        const PatterValue* patterGet(const std::string& n) const
        {
            if (host_->patterSharedNames.count(n))
            {
                return host_->patterBag->values().get(n);
            }
            return local_->values().get(n);
        }
        void patterSet(const std::string& n, const PatterValue& v)
        {
            if (host_->patterSharedNames.count(n)) host_->registry->set("patter", n, v); else local_->set(n, v);
        }
        // The bag a @scene property of the current scene lives in (stage or this flow's), made if
        // missing. A closed flow makes nothing: it must not register bags after it has let them go.
        PropertyBag* sceneBagFor(const std::string& n) { return sceneBagShared(n).get(); }
        // The same bag as an owning handle, for a checkpoint's undo to hold.
        std::shared_ptr<PropertyBag> sceneBagShared(const std::string& n)
        {
            if (currentSceneId_.empty()) return nullptr;
            if (!closed_ && host_->bundle->scenes.count(currentSceneId_)) ensureSceneBags(currentSceneId_);
            auto sn = host_->sceneSharedNames.find(currentSceneId_);
            bool shared = sn != host_->sceneSharedNames.end() && sn->second.count(n);
            if (shared) { auto it = host_->sharedSceneBags.find(currentSceneId_); return it != host_->sharedSceneBags.end() ? it->second : nullptr; }
            auto it = sceneBags_.find(currentSceneId_); return it != sceneBags_.end() ? it->second : nullptr;
        }

        // The eval context, its scopes refreshed if the registry's set of scopes has moved since it was
        // built: every constituent resolves live state at call time, but another engine registering
        // @story after this flow opened must still be readable. Rebuilding it per evaluation was the
        // engine's hottest allocation, so it is rebuilt only when the revision moves.
        EvalContext& context()
        {
            const ScopeRegistry& reg = *host_->registry;
            if (reg.revision() != ctxRevision_)
            {
                EvalContext base = reg.toEvalContext();
                evalCtx_.scopes = std::move(base.scopes);  // every registered scope: other engines' too
                evalCtx_.scopes["patter"] = patterScope_;  // overridden with the merged shared+per-flow views
                evalCtx_.scopes["scene"] = sceneScope_;
                registryQualities_ = std::move(base.qualities);
                ctxRevision_ = reg.revision();
            }
            return evalCtx_;
        }

        /** A fresh, unregistered bag for the NOT-shared @patter globals (the shared ones live on the host). */
        std::shared_ptr<PropertyBag> newLocal() const
        {
            std::vector<ScopeDeclaration> decls;
            for (const auto& d : host_->patterLocalDecls) decls.push_back(toScopeDecl(d));
            return std::make_shared<PropertyBag>(&decls, nullptr, "@patter.");
        }

        /** Register a fresh globals bag under this flow's key; it claims any values waiting there. */
        void mountLocal()
        {
            local_ = newLocal();
            const std::string key = registrykeys::flowGlobals(id_);
            mount(key, local_);
            registered_.push_back(key);
        }

        /** Register one of this flow's bags. A clash is the kernel's RegistryError, naming the
         *  holder, rethrown as Patterplay's EvalError. */
        void mount(const std::string& key, const std::shared_ptr<PropertyBag>& bag)
        {
            kernelCall([&] { host_->registry->mountOwned(key, bag, std::string(PATTER_OWNER)); });
            host_->reportRefits();   // a bag that claimed values a refitting load parked says what it put back
        }

        /** Mount, and say whether the mount CLAIMED values a load had parked at `key`. Only asked while a
         *  checkpoint is open (`ask`), since only a rollback needs to know: it must hand claimed values back
         *  to the registry, or a scene first entered inside the checkpoint loses its saved values. A fresh
         *  bag holds only its defaults, so a change across the mount is a claim. Parked values equal to the
         *  defaults are not told apart, and need not be: dropping them changes nothing a story can read. */
        bool mountClaims(const std::string& key, const std::shared_ptr<PropertyBag>& bag, bool ask)
        {
            const std::string before = ask ? bagValues(*bag) : std::string();
            mount(key, bag);
            return ask && bagValues(*bag) != before;
        }

        static std::string bagValues(const PropertyBag& bag)
        {
            std::string out;
            for (const auto& kv : bag.save()) { out += kv.first; out += '='; out += kv.second.toJsonString(); out += ';'; }
            return out;
        }

        /** Make (and register) scene `s`'s shared @scene bag and this flow's bag for it, if not made yet. A bag
         *  made here claims whatever values the registry holds for its key: that is how a loaded save
         *  reaches it. The bag's constructor seeds each declared default (the type's when none),
         *  normalises the name, and copies the default so two bags never share a flags vector. */
        void ensureSceneBags(const std::string& s)
        {
            auto sc = host_->bundle->scenes.find(s);
            if (sc == host_->bundle->scenes.end()) return;
            const std::set<std::string>* shared = nullptr;
            auto sn = host_->sceneSharedNames.find(s);
            if (sn != host_->sceneSharedNames.end()) shared = &sn->second;
            Journal* journal = host_->journal.get();
            if (!sceneBags_.count(s))
            {
                std::vector<ScopeDeclaration> decls = declsFor(sc->second.sceneProps, shared, false);
                auto bag = std::make_shared<PropertyBag>(&decls, nullptr, "@scene.");
                const std::string key = registrykeys::flowScene(id_, s);
                const bool claimed = mountClaims(key, bag, journal != nullptr);
                registered_.push_back(key);
                sceneBags_.emplace(s, bag);
                // Made inside a checkpoint: a rollback unmakes it, so the scene seeds afresh on its next
                // real entry, unless the mount claimed values a load had parked, which go back to the registry.
                if (journal)
                {
                    std::shared_ptr<Flow> self = shared_from_this();
                    journal->undo.push_back([self, s, key, bag, claimed]
                    {
                        auto it = self->sceneBags_.find(s);
                        if (it == self->sceneBags_.end() || it->second != bag) return; // already released with the flow
                        ScopeRegistry& reg = *self->host_->registry;
                        if (reg.has(key)) reg.remove(key, claimed);
                        self->registered_.erase(std::remove(self->registered_.begin(), self->registered_.end(), key), self->registered_.end());
                        self->sceneBags_.erase(it);
                    });
                }
            }
            if (!host_->sharedSceneBags.count(s))
            {
                std::vector<ScopeDeclaration> decls = declsFor(sc->second.sceneProps, shared, true);
                auto bag = std::make_shared<PropertyBag>(&decls, nullptr, "@scene.");
                const bool claimed = mountClaims(registrykeys::sharedScene(s), bag, journal != nullptr);
                host_->sharedSceneBags.emplace(s, bag);
                if (journal)
                {
                    FlowHost* host = host_;
                    journal->undo.push_back([host, s, bag, claimed]
                    {
                        auto it = host->sharedSceneBags.find(s);
                        if (it == host->sharedSceneBags.end() || it->second != bag) return;
                        const std::string key = registrykeys::sharedScene(s);
                        if (host->registry->has(key)) host->registry->remove(key, claimed);
                        host->sharedSceneBags.erase(it);
                    });
                }
            }
        }
        const PatterValue* sceneGet(const std::string& n) const
        {
            return const_cast<Flow*>(this)->sceneGetMut(n);
        }
        const PatterValue* sceneGetMut(const std::string& n)
        {
            auto* bag = sceneBagFor(n);
            if (!bag) return nullptr;
            // Through values(), not get(): get() hands back an optional by value, and a
            // pointer into a temporary is a dangling read. values() is the bag's storage.
            return bag->values().get(n);
        }
        void sceneSet(const std::string& n, const PatterValue& v)
        {
            auto* bag = sceneBagFor(n);
            // Not silent: an engine write notifies subscribers and is audited, where a host
            // write is silent but still audited. This is the engine's own write.
            if (bag) bag->set(n, v);
        }

        // -- settle / entry --
        void settle()
        {
            int transitions = 0;
            for (;;)
            {
                if (++transitions > 10000) throw std::runtime_error("flow did not settle after 10000 transitions - likely a jump cycle with no deliverable content");
                if (flowEnded_ || hasPendingChoice_) return;

                if (activeSnippet_)
                {
                    if (beatIndex_ < static_cast<int>(activeSnippet_->beats.size())) return;
                    runEffects(activeSnippet_->onExit, activeSnippet_->id);
                    const Jump* jump = activeSnippet_->jump.get();
                    activeSnippet_ = nullptr;
                    beatIndex_ = 0;
                    resolveJump(jump);
                    continue;
                }

                if (stack_.empty()) { flowEnded_ = true; return; }
                StackFrame& frame = stack_.back();
                if (frame.sceneId != currentSceneId_) currentSceneId_ = frame.sceneId;
                const std::vector<NodePtr>* children = childrenOf(frame.containerId);
                if (!children) { stack_.pop_back(); continue; }
                // A `run` container walks its children in order, skipping the ones whose
                // condition does not hold. That skip IS the decision an author asks about.
                const int from = frame.index;
                while (frame.index < static_cast<int>(children->size()) && !eligible((*children)[frame.index].get(), "run")) frame.index++;
                if (host_->tracing && frame.index != from)
                {
                    LogEntry e; e.type = "select"; e.group = frame.containerId; e.selector = "run";
                    for (int i = from; i <= frame.index && i < static_cast<int>(children->size()); i++)
                        e.children.emplace_back((*children)[i]->id, i == frame.index);
                    if (frame.index < static_cast<int>(children->size())) e.picked = (*children)[frame.index]->id;
                    emit(std::move(e));
                }
                if (frame.index >= static_cast<int>(children->size())) { stack_.pop_back(); continue; }
                const Node* child = (*children)[frame.index++].get();
                enterChild(child);
            }
        }

        void enterSceneSetup(const std::string& sceneId)
        {
            auto it = host_->bundle->scenes.find(sceneId);
            if (it == host_->bundle->scenes.end()) throw std::runtime_error("unknown scene: " + sceneId);
            currentSceneId_ = sceneId;
            enter(sceneId);
            seedScene(it->second);
            runEffects(it->second.onEntry, it->second.id);
        }

        void enterChild(const Node* node)
        {
            enter(node->id);
            if (node->isSnippet()) { beginSnippet(node); return; }
            std::string selector = node->selector.empty() ? "run" : node->selector;
            if (selector == "run") { stack_.push_back({ currentSceneId_, node->id, 0, "", "" }); return; }
            if (selector == "choice") { setupChoice(node); return; }
            const Node* pick = selectChild(node);
            if (pick) enterChild(pick);
        }

        const std::vector<NodePtr>* childrenOf(const std::string& containerId) const
        {
            auto b = host_->blockById.find(containerId);
            if (b != host_->blockById.end()) return &b->second->children;
            auto n = host_->nodeIndex.find(containerId);
            if (n != host_->nodeIndex.end() && n->second->isGroup()) return &n->second->children;
            return nullptr;
        }

        void beginSnippet(const Node* snippet)
        {
            runEffects(snippet->onEnter, snippet->id);
            activeSnippet_ = snippet;
            beatIndex_ = 0;
        }

        void setupChoice(const Node* group)
        {
            std::vector<PendingOption> options;
            std::map<std::string, const Node*> byId;
            std::vector<const Node*> fallbacks;
            for (const auto& childPtr : group->children)
            {
                const Node* child = childPtr.get();
                if (child->fallback) { fallbacks.push_back(child); continue; }
                if (!child->sticky)
                {
                    auto it = visitCounts_.find(child->id);
                    if (it != visitCounts_.end() && it->second >= 1) continue;
                }
                bool elig = eligible(child, "option");
                if (!elig && child->secretUntilEligible) continue;
                options.push_back({ child->id, elig, child->gameData });   // prompts are built as it's delivered
                byId[child->id] = child;
            }
            // A choice is offered only when the player can take something. One whose every remaining option
            // is greyed out left the player stuck in front of it, so it runs dry instead, as a choice with no
            // options does: the fallback follows if there is one, otherwise the flow moves on.
            bool takeable = false;
            for (const auto& o : options) if (o.eligible) { takeable = true; break; }
            if (takeable)
            {
                // Including options a condition left ineligible: "why is that greyed out" is a
                // question about the moment the choice was built.
                if (host_->tracing)
                {
                    LogEntry e; e.type = "choice"; e.group = group->id;
                    for (const auto& o : options) e.options.emplace_back(o.id, o.eligible);
                    emit(std::move(e));
                }
                hasPendingChoice_ = true; pendingGroupId_ = group->id; pendingOptions_ = options; pendingById_ = byId;
                pendingShown_.clear();
                return;
            }
            // No normal option can be taken. Auto-follow the fallback if it is eligible (its own condition
            // still applies).
            for (const Node* f : fallbacks) if (eligible(f, "fallback")) { enterChild(f); return; }
            // Nothing takeable and no eligible fallback: the choice runs dry and the flow walks
            // past it. The behaviour is unchanged; this makes the silent fall-through observable.
            if (host_->tracing) { LogEntry e; e.type = "dry"; e.group = group->id; emit(std::move(e)); }
            // Beside the log, not instead of it: live feedback a host acts on, against an audit
            // read afterwards. A shipped game runs with the log off and this still wired.
            if (host_->onDryChoice) host_->onDryChoice(group->id);
            dryChoice_ = group->id; // if the flow ends before anything else plays, this is why
        }

        // -- jumps --
        void resolveJump(const Jump* jump)
        {
            if (!jump) return;
            enterTarget(jump->to, jump->mode == "call" ? "call" : "jump");
        }
        void enterTarget(const std::string& to, const std::string& mode)
        {
            if (host_->tracing) { LogEntry e; e.type = "jump"; e.to = to; e.mode = mode; emit(std::move(e)); }
            if (to == "END") { flowEnded_ = true; stack_.clear(); return; }
            std::string sceneId, containerId;
            auto sc = host_->bundle->scenes.find(to);
            if (sc != host_->bundle->scenes.end())
            {
                enterSceneSetup(to);
                if (sc->second.blocks.empty()) { if (mode == "jump") stack_.clear(); return; }
                sceneId = to; containerId = sc->second.blocks.front().id;
            }
            else
            {
                auto loc = host_->blockToScene.find(to);
                if (loc == host_->blockToScene.end()) throw std::runtime_error("jump target not found: " + to);
                if (loc->second != currentSceneId_) enterSceneSetup(loc->second);
                sceneId = loc->second; containerId = to;
            }
            enter(containerId);
            StackFrame frame{ sceneId, containerId, 0, "", "" };
            if (mode == "call") stack_.push_back(frame); else { stack_.clear(); stack_.push_back(frame); }
        }

        // -- selectors --
        const Node* selectChild(const Node* group)
        {
            std::vector<const Node*> elig;
            std::vector<std::pair<std::string, bool>> considered;
            // A pick is one steering point, so its children's conditions are read here, not asked as gates.
            for (const auto& c : group->children)
            {
                const bool ok = holds(c.get());
                considered.emplace_back(c->id, ok);
                if (ok) elig.push_back(c.get());
            }
            // The reasoning goes in the entry: every child looked at, with its verdict.
            const auto trace = [&](const Node* picked) -> const Node*
            {
                if (!host_->tracing) return picked;
                LogEntry e; e.type = "select"; e.group = group->id;
                e.selector = group->selector.empty() ? "default" : group->selector;
                if (group->selector == "sequence")
                {
                    e.order = group->options && !group->options->order.empty() ? group->options->order : "sequential";
                    e.exhaust = group->options && !group->options->exhaust.empty() ? group->options->exhaust : "once";
                }
                e.children = considered;
                if (picked) e.picked = picked->id;
                emit(std::move(e));
                return picked;
            };
            const bool picks = group->selector == "branch" || group->selector == "sequence";
            const Node* picked = nullptr;
            if (!elig.empty())
            {
                if (!picks) return nullptr;   // run / choice / default are handled in enterChild, not here
                SelectorState& st = selectorStateFor(group);
                if (group->selector == "branch") picked = elig.front();
                else
                {
                    std::string order = group->options && !group->options->order.empty() ? group->options->order : "sequential";
                    std::string exhaust = group->options && !group->options->exhaust.empty() ? group->options->exhaust : "once";
                    const auto draw = [this] { return rng(); };
                    picked = order == "shuffle" ? pickShuffle(elig, exhaust, st, draw)
                        : order == "specificity" ? pickSpecificity(elig, exhaust, st, [this](const Node* c) { return specScore(c); }, draw)
                        : pickSequential(elig, exhaust, st);
                }
            }
            // Asked even when nothing is eligible: a bake may want a child whose condition is false.
            if (picks && host_->steer.pick) picked = steerPick(group, considered, picked);
            return trace(picked);
        }
        // The steerer's answer to a pick, which replaces the selector's (it has already run, so its cursor moved).
        const Node* steerPick(const Node* group, const std::vector<std::pair<std::string, bool>>& verdicts, const Node* picked)
        {
            PickPoint point;
            point.flow = id_; point.group = group->id; point.selector = group->selector;
            point.children = verdicts;
            point.def = picked ? picked->id : std::string();
            const std::string fallback = point.def;
            const std::string answer = host_->steer.pick(point);
            if (answer == fallback) return picked;
            const Node* child = nullptr;
            if (!answer.empty())
            {
                for (const auto& c : group->children) if (c->id == answer) { child = c.get(); break; }
                if (!child) throw std::runtime_error("steer: pick for " + group->id + " answered \"" + answer + "\", which isn't one of its children");
            }
            if (host_->tracing)
            {
                LogEntry e; e.type = "steered"; e.node = group->id; e.kind = "pick";
                e.def = PatterValue::Str(fallback); e.answer = PatterValue::Str(answer);
                emit(std::move(e));
            }
            return child;
        }
        // A child's Best-match score: 0 with no condition (the filler tier), else its (passing) condition's
        // specificity. Scored against this flow's live eval context via the free matchedSpec.
        int specScore(const Node* node)
        {
            if (!node->condition) return 0;
            return matchedSpec(node->condition->ast, context(), true, [this, node](const std::string& message)
            {
                reportError("best-match", node->id, node->condition.get(), message);
            });
        }
        SelectorState& selectorStateFor(const Node* group)
        {
            Journal* journal = host_->journal.get();
            if (group->shared) return cursorFor(host_->sharedSelectors, group->id, journal, this, true, nullptr);
            // The flow's own map, by its owner, so it outlives a rollback that replaces the flow.
            return cursorFor(selectors_, group->id, journal, this, false, journal ? shared_from_this() : nullptr);
        }

        // -- effects / expressions --
        // Run an effect list. `owner` is the snippet or scene it belongs to, for an error report.
        void runEffects(const std::vector<Effect>& effects, const std::string& owner)
        {
            for (const auto& ef : effects)
            {
                try
                {
                    PatterValue value = evalExpr(ef.value);
                    // `prev` read before the write, so a reader can say "0 -> 7" in one pass.
                    const bool tracing = host_->tracing;
                    LogEntry e;
                    if (tracing)
                    {
                        e.type = "write"; e.target = ef.target; e.value = value;
                        if (const PatterValue* pv = getProperty(ef.target)) { e.prev = *pv; e.hasPrev = true; }
                    }
                    writeProperty(ef.target, value, false);   // the STORY writes: a read-only host property refuses it
                    if (tracing) emit(std::move(e));
                }
                catch (const std::exception& ex)
                {
                    // Skipped, reported, and the rest of the list still runs (see PlayError). No `write`
                    // entry: nothing was written.
                    reportError("effect", owner, &ef.value, ex.what());
                }
            }
        }
        // Whether a node's condition holds. A condition that fails to evaluate counts as false (see PlayError).
        bool holds(const Node* node)
        {
            if (!node->condition) return true;
            try { return truthy(evalExpr(*node->condition)); }
            catch (const std::exception& ex)
            {
                reportError("condition", node->id, node->condition.get(), ex.what());
                return false;
            }
        }
        // Whether a run's child, a choice's option, or a choice's fallback is taken: its condition, unless a
        // steerer answers otherwise (asked only for a node that has a condition).
        bool eligible(const Node* node, const char* where)
        {
            const bool verdict = holds(node);
            if (!host_->steer.gate || !node->condition) return verdict;
            GatePoint point;
            point.flow = id_; point.node = node->id; point.where = where; point.source = node->condition->src; point.def = verdict;
            const bool answer = host_->steer.gate(point);
            if (answer != verdict && host_->tracing)
            {
                LogEntry e; e.type = "steered"; e.node = node->id; e.kind = "gate";
                e.def = PatterValue::Bool(verdict); e.answer = PatterValue::Bool(answer);
                emit(std::move(e));
            }
            return answer;
        }
        // Report a content error the engine is playing through: to the host's onError, and to the log.
        void reportError(const std::string& kind, const std::string& node, const Expression* expr, const std::string& message)
        {
            PlayError err;
            err.flow = id_; err.kind = kind; err.node = node; err.source = expr ? expr->src : std::string(); err.message = message;
            report(err);
        }
        // Report a problem this flow carried on past: to the host's onError, and to the log.
        void report(const PlayError& err)
        {
            if (host_->onError) host_->onError(err);
            if (!host_->tracing) return;
            LogEntry e; e.type = "diagnostic"; e.kind = err.kind; e.node = err.node; e.source = err.source; e.message = err.message;
            emit(std::move(e));
        }
        // A refusal from the evaluator is the kernel's ExprError, rethrown as Patterplay's EvalError.
        PatterValue evalExpr(const Expression& expr)
        {
            return kernelCall([&] { return Evaluate(expr.ast, context(), PatterDialect()); });
        }
        void enter(const std::string& id)
        {
            auto ownBefore = visitCounts_.find(id);
            const bool ownHad = ownBefore != visitCounts_.end();
            const int ownWas = ownHad ? ownBefore->second : 0;
            visitCounts_[id] = ownWas + 1;
            auto before = host_->sharedVisits.find(id);
            const bool had = before != host_->sharedVisits.end();
            const int was = had ? before->second : 0;
            host_->sharedVisits[id] = was + 1;
            // Inside a checkpoint, one undo puts both counts back: the flow's own and the world's.
            if (host_->journal)
            {
                std::shared_ptr<Flow> self = shared_from_this();
                host_->journal->undo.push_back([self, id, ownHad, ownWas, had, was]
                {
                    if (ownHad) self->visitCounts_[id] = ownWas; else self->visitCounts_.erase(id);
                    std::map<std::string, int>& shared = self->host_->sharedVisits;
                    if (had) shared[id] = was; else shared.erase(id);
                });
            }
        }
        double rng()
        {
            if (host_->customRng) return host_->customRng();
            // The shared Mulberry32; rngState_ is the position a save keeps.
            Mulberry32 prng(rngState_);
            const double draw = prng.next();
            rngState_ = prng.state();
            return draw;
        }

        // ----- Interpolation -----

        std::string interp(const std::string& raw)
        {
            return patter::interpolate(raw, [this](const std::string& ref, PatterValue& out) {
                const PatterValue* v = getProperty(ref);
                if (!v) return false;
                out = *v; return true;
            });
        }
        Interpolate interpolator() { return [this](const std::string& raw) { return interp(raw); }; }

        void seedScene(const Scene& scene)
        {
            const std::set<std::string>* shared = nullptr;
            auto sn = host_->sceneSharedNames.find(scene.id);
            if (sn != host_->sceneSharedNames.end()) shared = &sn->second;
            auto isShared = [&](const std::string& name) { return shared && shared->count(name); };

            ensureSceneBags(scene.id);
            for (const auto& decl : scene.sceneProps)
            {
                if (!decl.temporary) continue;
                std::string name = toLower(decl.name);
                std::shared_ptr<PropertyBag> bag = isShared(name) ? host_->sharedSceneBags[scene.id] : sceneBags_[scene.id];
                if (!bag) continue;
                recordBagValue(host_->journal.get(), bag, name);
                // Through set, so the reset is audited: a temporary snapping back to its
                // default is a state change, and a log that omits it is wrong.
                bag->set(name, propDefault(decl));
            }
        }

    };
}
