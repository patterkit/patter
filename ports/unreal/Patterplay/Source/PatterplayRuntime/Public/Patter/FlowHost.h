// The FlowHost: what an engine shares with every flow it owns. Mostly read only (the bundle and the indexes
// built from it); the rest is shared state flows change as they play (shared visits and selector cursors,
// the shared @scene bags, the caches) and settings the engine changes live. Mirrors the JS runtime's
// flow-host.ts.
#pragma once

#include <algorithm>
#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>
#include "Kernel.h"
#include "Bundle.h"
#include "Types.h"
#include "SaveState.h"
#include "Checkpoint.h"

namespace patter
{
    // A line or text beat's pause (line padding): its own `padAfter` when it sets one, and the resolved one.
    struct BeatPad
    {
        bool hasOwn = false; double own = 0;
        double resolved = DEFAULT_PAD_AFTER;
    };

    struct FlowHost
    {
        /// True when the run asked for a log.
        bool logEnabled = false;
        /// True when anything takes the decisions: the log, or an Engine::onTrace handler. Flows skip
        /// building entries otherwise.
        bool tracing = false;
        /// The engine's live taps, each under the id its unsubscribe removes.
        std::vector<std::pair<int, TraceHandler>> traceHandlers;
        int nextTraceHandler = 0;
        /// The engine's ordered stream, shared by pointer so a flow appends without holding
        /// the engine.
        std::vector<LogEntry>* engineLog = nullptr;
        int engineLogSeq = 0;   // the next engine-log seq: its own counter, since the log's size restarts after a clear
        /// Called with the group id when a choice runs dry - no takeable option and no
        /// eligible fallback - so the silent fall-through is observable, as on every runtime
        /// (onDryChoice in JS). Live feedback, distinct from the log's `dry` entry.
        std::function<void(const std::string&)> onDryChoice;
        /// The tooling steerer (EngineOptions::steer); each empty function answers the default.
        Steerer steer;
        /// Where a problem the engine carried on past is reported (see PlayError). Unset: nowhere but the
        /// log, as a std-only core has no console of its own to warn on.
        std::function<void(const PlayError&)> onError;
        /// Where the saved values a load put back to their defaults are reported (EngineOptions::onRefit).
        std::function<void(const std::vector<LoadMisfit>&)> onRefit;
        /// Hand an entry to every live tap. A copy of the list: a handler may unsubscribe itself, or another,
        /// while being called.
        void callTraceHandlers(const std::string& flow, const LogEntry& entry) const
        {
            if (traceHandlers.empty()) return;
            const auto handlers = traceHandlers;
            for (const auto& h : handlers) h.second(flow, entry);
        }
        /// Say what the registry's refitting loads have put back since it last said: after a load, a
        /// flow's restore, and each bag that claims saved values.
        void reportRefits()
        {
            if (!registry) return;
            // This engine's own keys only: the game's registry may hold other engines' and the game's misfits.
            std::vector<LoadMisfit> misfits = registry->takeMisfits([this](const std::string& scope)
            {
                if (scope == "patter" || scope.rfind("patter/", 0) == 0) return true;
                return std::find(hostScopes.begin(), hostScopes.end(), scope) != hostScopes.end();
            });
            if (!misfits.empty() && onRefit) onRefit(misfits);
        }
        const Bundle* bundle = nullptr;
        bool emitIds = false; // IDs-only build: emit beat IDs + omit character names (the game localises)
        // The active locale's string table and the default locale's, pointing into the bundle the engine
        // plays (or the one replaceStrings pushed), which outlives it. Pointers, not copies: a locale switch
        // or a live string refresh re-points them rather than copying every line.
        const std::map<std::string, std::string>* strings = &noStrings();
        const std::map<std::string, std::string>* defaultStrings = &noStrings();
        static const std::map<std::string, std::string>& noStrings() { static const std::map<std::string, std::string> none; return none; }
        std::map<std::string, std::string> castDisplay;
        // Speaker qualifier gameId -> authored name: the fallback for its shown name, as castDisplay is for a speaker's.
        std::map<std::string, std::string> qualifierDisplay;
        // (character, qualifier gameId) -> that character's own label with that qualifier, for the overridden
        // pairs only (the unlocalised fallback). A pair not here follows the pattern, whatever a loc file holds for it.
        std::map<std::pair<std::string, std::string>, std::string> speakerLabels;
        // The project's speaker pattern (the unlocalised fallback for the `speaker:pattern` string).
        std::string speakerPattern = DEFAULT_SPEAKER_PATTERN;

        std::map<std::string, const Node*> nodeIndex;
        std::map<std::string, std::string> blockToScene;
        std::map<std::string, const Block*> blockById;
        // Host-facing addresses (spec §6), shared with the engine: scene gameId -> internal id, and
        // per-scene block gameId -> internal id. A flow needs them to resolve goto by address.
        std::map<std::string, std::string> sceneGameIdToId;
        std::map<std::string, std::map<std::string, std::string>> blockGameIdToId;
        std::map<std::string, std::vector<std::string>> tagIndex;   // author tags: node id -> accumulated
        // Line padding: every line and text beat's resolved pause, worked out once per bundle (indexPads).
        std::map<std::string, BeatPad> padIndex;
        // Every beat by its id (a snippet's beats and an option's prompt), for Flow::stepFor; built once per
        // bundle with the indexes above.
        std::map<std::string, const Beat*> beatIndex;
        // Each option of a choice, by its id, to the id of the choice it belongs to: a save stamps the frame an
        // option's content runs in with its choice (StackFrame::choiceId).
        std::map<std::string, std::string> optionChoice;
        /** The game's one registry: @patter (the SHARED globals), host scopes, every instance bag. */
        std::shared_ptr<ScopeRegistry> registry;
        /** True when the engine made the registry (a standalone game): saveGame() then carries its values. */
        bool ownsRegistry = true;
        /** The SHARED @patter globals' bag, registered under `patter`. A bag, not a map: it carries
         *  the audit hook a state logger pushes from, and the clone guard on a mutable default. */
        std::shared_ptr<PropertyBag> patterBag;
        /** Host scopes this engine self-backed and registered (the game bound none, nobody else had). */
        std::vector<std::string> hostScopes;
        /** Host scopes the embedder bound (EngineOptions::hostScopes), registered as external scopes. */
        std::vector<std::string> boundScopes;
        std::vector<PropertyDecl> patterSharedDecls;
        /// Each declaration set's quality ladders, built on first use (see Flow::ladders). They point into the
        /// bundle and these declarations, which live as long as the host.
        std::unordered_map<std::string, std::unordered_map<std::string, const std::vector<std::string>*>> qualityLadders;
        std::vector<PropertyDecl> patterLocalDecls;
        std::set<std::string> patterSharedNames;
        std::map<std::string, std::set<std::string>> sceneSharedNames;
        std::map<std::string, int> sharedVisits;
        std::map<std::string, SelectorState> sharedSelectors;
        /** Per-scene SHARED scene props, each registered under registrykeys::sharedScene(sceneId). Made the
         *  first time any flow needs the scene, so a bag loaded before then waits in the registry and
         *  is claimed here. */
        std::map<std::string, std::shared_ptr<PropertyBag>> sharedSceneBags;
        /** The open checkpoint's undo journal, or null when none is open (see Engine::checkpoint). */
        std::shared_ptr<Journal> journal;
        /** Memoised splitRef results (ref -> {scope, name}). The split depends only on the registry's
         *  set of scopes, so the memo is dropped whenever that moves (refSplitRevision). */
        mutable std::map<std::string, std::pair<std::string, std::string>> refSplitCache;
        mutable int refSplitRevision = -1;
        std::function<double()> customRng;
        bool replayPromptOnChoose = false;
        // Closed captions: captionsOn shows cues in dialogue lines (default true); when false the
        // engine strips captionOpen..captionClose spans from line text. Mutable via setClosedCaptions.
        bool captionsOn = true;
        std::string captionOpen = "[";  // default: square brackets
        std::string captionClose = "]";
        std::string captionCharacter = "SFX"; // a cast member whose whole lines are captions (silent when off)
    };
}
