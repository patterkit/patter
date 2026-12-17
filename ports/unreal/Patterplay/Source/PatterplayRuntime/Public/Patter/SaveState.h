// The save records: one flow's cursor, PRNG, and visits, a flow taken out to be put back later, and a whole
// game's save. Save.h writes and reads them. Mirrors the records the JS runtime's save-state.ts reads.
#pragma once

#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>
#include "Kernel.h"
#include "Bundle.h"
#include "StepResult.h"

namespace patter
{
    // `nextId` is SNAPSHOT-ONLY (never set on a live frame): the id of the child at `index` when the
    // save was taken. Restore re-finds the child by this id, so a save survives siblings inserted /
    // removed / reordered before the cursor (live bundle refresh / patched-game saves, spec 9.8);
    // empty falls back to the raw index. Mirrors the JS runtime's StackFrame.nextId.
    // `choiceId` is SNAPSHOT-ONLY too: on a frame whose container is an option of a choice, that choice
    // group's id, so a load whose option has gone offers the choice again. Empty on every other frame, and
    // in a version 3 save.
    struct StackFrame { std::string sceneId, containerId; int index = 0; std::string nextId; std::string choiceId; };

    struct SelectorState
    {
        int seq = 0;                  // sequential cursor (0 = unstarted; matches `?? 0`)
        bool bagInit = false;         // false = the shuffle bag has not been filled
        std::vector<std::string> bag;
        bool hasLast = false; std::string last;
    };

    // One option of a pending choice, as a save keeps it: which option, whether it could be taken, and its
    // gameData, saved VERBATIM, since re-deriving on load would re-evaluate conditions. Its prompt is not
    // kept: it is built again, in the language in use and against the current values, each time the choice
    // is delivered. (A version 3 save's option also has a prompt, which a load discards.)
    struct PendingOption
    {
        std::string id;
        bool eligible = false;
        std::shared_ptr<GameData> gameData;   // null = none
    };

    // The serialised cursor + PRNG + visits of a single flow. Its properties are the registry's.
    struct FlowSnapshot
    {
        uint32_t rngState = 0;
        std::map<std::string, int> visits;
        bool flowEnded = false;
        // The choice group whose running dry ended the flow (its End step's reason RanDry); "" = it didn't.
        // Written only when set, and honoured on a load only when flowEnded.
        std::string ranDry;
        std::string currentSceneId;                                                 // "" = none
        std::vector<StackFrame> stack;
        std::string activeSnippetId;                                                // "" = none
        // The id of the next beat the active snippet delivers, so a load against an edited bundle finds
        // its place by id. Empty when no snippet is active or the active one has delivered every beat.
        std::string beatId;
        // Version 3 only, read and never written: the index of the next beat in the active snippet. -1 = absent.
        int beatIndex = -1;
        bool hasPendingChoice = false;                                              // the flow is stopped at a choice
        std::string pendingGroupId;
        std::vector<PendingOption> pendingOptions;
        std::string pendingPromptOwnerId;                                           // chosen option owning a prompt still to replay (save in the choose->advance window)
        std::shared_ptr<ChoicePrompt> pendingPrompt;                                // that prompt as the choice SHOWED it (the one prompt a save keeps as text); null when none, or in a save written before it was carried
        std::map<std::string, SelectorState> selectors;
    };

    /** The save version saveGame() writes. Bumped only when a reader would MISREAD an older save. Version 4
     *  (Patterplay 1.0): a pending choice keeps its options' ids, not their text; the cursor names the next
     *  beat by id; a frame inside an option carries its choice's id. Versions 3 and 4 are read. */
    inline constexpr int SAVE_VERSION = 4;

    // One flow taken out of an engine (Engine::captureFlow) to be put back later (Engine::restoreFlow),
    // under the same id or another: its snapshot as a save writes it, plus its own property values
    // without its id (`scopes`, its NOT-shared @patter globals, and `sceneBags`, its per-scene NOT-shared
    // @scene props). Plain data in the save's spelling (Save.h writes and reads it), so a game saves it as
    // it saves anything else. Shared state (shared properties, shared visit counts, shared selectors) is
    // never in it, so restoring one rewinds nothing else.
    struct FlowState : FlowSnapshot
    {
        int version = SAVE_VERSION;   // SAVE_VERSION when written; a version 3 state still restores
        std::map<std::string, PatterValue> scopes;
        std::map<std::string, std::map<std::string, PatterValue>> sceneBags;
    };

    // A full resumable save-game (version 4): everything that is not a property, plus the registry's
    // values when the engine made its own registry. loadGame reads versions 3 and 4.
    struct SaveGame
    {
        int version = SAVE_VERSION;
        // The engine's own registry's values, keyed by registry key: present only when the engine
        // made the registry itself (a standalone game). A game that passed a registry saves it once,
        // beside this.
        std::optional<ScopeRegistry::SaveBlob> registry;
        std::map<std::string, int> sharedVisits;
        std::map<std::string, SelectorState> sharedSelectors;
        std::map<std::string, FlowSnapshot> flows;
    };
}
