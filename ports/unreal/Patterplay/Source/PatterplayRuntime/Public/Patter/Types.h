// The public types: problems the engine plays through, the decision log, steering, host scopes, the
// engine's options, the outline, and advanceToStop's result. Mirrors the JS runtime's types.ts.
#pragma once

#include <functional>
#include <map>
#include <memory>
#include <string>
#include <utility>
#include <vector>
#include "Kernel.h"
#include "Bundle.h"
#include "StepResult.h"

namespace patter
{
    /// A problem the engine reported and carried on past. Content can fail at run time in ways the
    /// compiler cannot see: a division by zero, a host value of the wrong type, a story write to a
    /// read-only `@world` value. The story never stops for one. A condition that fails counts as false; an
    /// effect that fails is skipped and the rest of its list still runs; a part of a Best-match condition
    /// that fails scores as false. The engine also reports how it was set up (`setup`: a locale the bundle
    /// doesn't have, a host scope it doesn't declare), a load whose place has gone from the build
    /// (`save`), and a choice that ran dry and so ended the flow (`dry-choice`: a hub whose options were
    /// all used, say). Each is reported through EngineOptions::onError and, when the log or a trace handler is
    /// on, as a `diagnostic` LogEntry; a report made while the engine is being built reaches them as the
    /// constructor ends. Parity with the JS runtime's PlayError.
    struct PlayError
    {
        /// The flow it happened in; "" for a `setup` report, which belongs to no flow.
        std::string flow;
        /// What it was: "condition", "effect", or "best-match" (a part of a condition being scored) that
        /// failed; "setup" (how the engine was set up); "save" (a load whose saved place has gone); or
        /// "dry-choice" (a choice that ran dry with nothing delivered after it, so the flow ended there,
        /// whose `node` is the choice group).
        std::string kind;
        /// The snippet, group, or option whose condition failed, or that owns the effect (a scene, for
        /// its onEntry). For `setup`, the locale or host-scope token at fault. For `save`, the saved
        /// snippet (or, at a pending choice, its group) that has gone.
        std::string node;
        /// The expression's source text, when the bundle carries it; empty when it does not.
        std::string source;
        std::string message;
    };

    /// One retained decision: what the engine CHOSE, not what it produced. The JS runtime's LogEntry,
    /// under the same field names: `type` says which of them an entry carries, and the rest are empty.
    /// `seq` is monotonic across the flow and survives clearLog.
    ///   select:     group, selector, order and exhaust (a sequence's), children, picked (empty when
    ///               nothing was takeable)
    ///   choice:     group, options
    ///   chose:      group, option
    ///   dry:        group
    ///   jump:       to, mode
    ///   write:      target, value, prev (hasPrev false when there was none)
    ///   diagnostic: a problem reported and played through (see PlayError): kind, node, source, message
    ///   steered:    a steerer's answer that overruled the engine (see Steerer), logged before the entry it
    ///               changed: node (the gated node, or for a pick the group), kind ("gate" or "pick"), def and
    ///               answer (booleans for a gate; child ids for a pick, "" for none)
    struct LogEntry
    {
        std::string type;
        int seq = 0;
        std::string scene;
        /// The flow this happened in. Set on the ENGINE's stream, where a run is several
        /// flows in one order; empty on a flow's own log, which already says whose it is.
        std::string flow;

        std::string group;
        std::string selector, order, exhaust;
        /// Every child a select considered, WITH ITS VERDICT: the reasoning, not just the outcome.
        /// "Why is my line missing" is only answerable from this.
        std::vector<std::pair<std::string, bool>> children;
        std::string picked;
        /// Every option a choice offered, with the ones a condition greyed out marked.
        std::vector<std::pair<std::string, bool>> options;
        std::string option;
        std::string to, mode;
        std::string target;
        PatterValue value;
        bool hasPrev = false;
        PatterValue prev;
        /// A diagnostic's PlayError kind: condition | effect | best-match | setup | save | dry-choice.
        std::string kind;
        std::string node;
        /// A diagnostic's expression source text, when the bundle carries it.
        std::string source;
        std::string message;
        /// A steered entry's default and answer (JS `default` and `answer`): a Bool for a gate, a Str for a pick.
        PatterValue def;
        PatterValue answer;
    };

    /// A condition the flow has reached (see Steerer::gate).
    struct GatePoint
    {
        /// The flow's id.
        std::string flow;
        /// The snippet, group, or option whose condition this is.
        std::string node;
        /// "run" (a run's child, skipped if false), "option" (a choice's option, greyed or hidden), or
        /// "fallback" (a choice's fallback).
        std::string where;
        /// The condition's text, as authored ("" when the bundle doesn't carry it).
        std::string source;
        /// What the condition says now (JS `default`): false if it failed to evaluate (reported to onError as ever).
        bool def = false;
    };

    /// A branch or sequence about to pick (see Steerer::pick).
    struct PickPoint
    {
        /// The flow's id.
        std::string flow;
        /// The branch or sequence.
        std::string group;
        /// "branch" or "sequence".
        std::string selector;
        /// Every child, in authored order, with its condition's real verdict (id, eligible).
        std::vector<std::pair<std::string, bool>> children;
        /// The child the engine would pick (JS `default`), or "" for none.
        std::string def;
    };

    /// A tool's hand on the flow's decisions (EngineOptions::steer): for a bake or a test that has to reach
    /// content whatever the game's data says, never for play. Every decision on game data is one of two kinds,
    /// and each has a function. Every answer is explicit: a steerer that only listens returns `point.def`, and a
    /// function left empty answers the default for its kind. Steering changes no values: effects run as written,
    /// and a later condition reads whatever the story has set. The same hook on every runtime (JS's Steerer).
    /// The C++ engine only: there's no Blueprint form.
    struct Steerer
    {
        /// A node's condition, as a run, a choice, or a fallback reaches it: return whether it holds. Asked only
        /// for a node that has a condition. An option answered true is offered as eligible (a hidden one
        /// included), and choose() takes it.
        std::function<bool(const GatePoint&)> gate;
        /// A branch or sequence about to pick one child: return the child's id to play, or "" for none. Asked
        /// once per pick (its children's conditions aren't also asked as gates), after the selector has run, so
        /// its cursor moves as it would have. An id that isn't one of the group's children throws
        /// std::runtime_error, as choose() with an unknown id does.
        std::function<std::string(const PickPoint&)> pick;
    };

    /// The engine-level live tap (Engine::onTrace): every flow's decisions, each with the flow it happened in.
    using TraceHandler = std::function<void(const std::string& flow, const LogEntry& entry)>;

    // A host scope the story reads and writes, whose values the GAME keeps: an embedder binds one per
    // token through EngineOptions::hostScopes, and the engine registers it in the game's registry as an
    // EXTERNAL (foreign) scope, never stored or saved there. A declared scope nobody binds is
    // self-backed by a standalone engine, as a property the registry stores and saves.
    struct HostScope
    {
        // Returns nullptr when the game hasn't set the name: a declared name then reads its declared
        // default (DeclaredDefaultsResolver), anything else a graceful false. The
        // pointer must stay valid until the next call on this scope: the registry copies immediately,
        // and a binding that computes values should hold its own slot.
        std::function<const PatterValue*(const std::string&)> get;
        std::function<void(const std::string&, const PatterValue&)> set;
    };

    struct EngineOptions
    {
        std::function<double()> rng;                  // shared custom PRNG (runtime corpus cases)
        bool hasSeed = false; double seed = 0;        // per-flow built-in PRNG (scripted corpus cases)
        // The locale to play (embedded localisation); empty = the bundle's default. A locale the bundle
        // doesn't have resolves by the one locale rule (see Engine::setLocale) and is reported (`setup`).
        // An IDs-only bundle takes it as given.
        std::string locale;
        bool replayPromptOnChoose = false;
        bool closedCaptions = true;                   // #214: show caption cues in dialogue lines (default)
        /// Retain a trace of the engine's DECISIONS, readable through log(). Off by default:
        /// a shipped game pays nothing for a debugging surface it never reads.
        bool log = false;
        /// Fired with the choice's group id whenever a choice runs dry. Unaffected by `log`
        /// and useful with it off: live feedback, not an audit read afterwards.
        std::function<void(const std::string&)> onDryChoice;
        /// Tooling only (a bake, a test): steer every decision the flow makes on game data, its conditions and
        /// its branch and sequence picks, and hear each one as it's passed (see Steerer). Never set it in a
        /// shipped game. Left empty, nothing changes. Kept by hotSwap; set or clear it later with setSteer. The
        /// C++ engine only: no Blueprint form.
        Steerer steer;
        /// Called with each problem the engine reported and carried on past (see PlayError): a condition
        /// that failed and counted as false, an effect that failed and was skipped, a Best-match part that
        /// failed and scored as false, a set-up problem (reported as the constructor ends), a load whose
        /// place has gone. The story carries on either way. Unaffected by `log`, which also records each as
        /// a `diagnostic` entry. Unset, the core reports nothing: the UE wrapper sets it (a Warning in the
        /// log and UPatterEngine::OnError), and so should any other host.
        std::function<void(const PlayError&)> onError;
        /// Called with the saved values a load put back to their defaults because they no longer fit their
        /// declarations: a stage, an enum value or a flag deleted since the save was taken, or a value of
        /// another type. Each LoadMisfit says where it was (`scope`, the registry key), its `name`, and what
        /// the save held. Loads refit, so a stage the build no longer has never reaches a gate that orders
        /// it. Called after loadGame, restoreFlow, hotSwap and each bag a flow makes that claims saved values;
        /// a game that loads its own registry passes refit too, and hears those here as the engine's bags
        /// claim them. Unset, the core reports nothing, as for onError: the UE wrapper sets it (a Warning in
        /// the log and UPatterEngine::OnRefit). JS's onRefit.
        std::function<void(const std::vector<LoadMisfit>&)> onRefit;
        // Live game state per host-scope token ("world" -> your resolver): values the GAME keeps. Each
        // binding is registered in the registry as an external scope (read and written through, never
        // stored or saved there). A declared name your resolver hasn't set reads its declared default
        // (the declaration's own, else its type's); the fallback never writes your store. Declared
        // tokens you do not bind are self-backed by a standalone
        // engine, as properties the registry stores and saves; given the game's registry, the engine
        // self-backs nothing, since those tokens are the game's to register (or another engine's).
        // Tokens are case-sensitive: a token the bundle doesn't declare is reported (`setup`), naming the
        // declared spelling when only the case differs, and never folded onto it.
        std::map<std::string, HostScope> hostScopes;
        // The game's registry: ONE per game, holding every engine's properties except those the game
        // keeps itself, saved once. Given one, the engine registers its own scopes in it (@patter under
        // `patter`, its per-flow and per-scene bags under keys starting `patter/`, and each bound host
        // scope), reads every other scope from it, and saveGame() leaves the property values to the
        // game. Leave it null and the engine makes its own registry and acts as its own game: it
        // self-backs declared host scopes, and saveGame() carries the registry's values too.
        std::shared_ptr<ScopeRegistry> registry;
    };

    // Static structure introspection (editor / dev tooling): a read-only view of the AUTHORED tree
    // (scenes -> blocks -> groups/snippets -> beats), mirroring the JS BeatInfo / OutlineNode / etc.
    struct BeatInfo
    {
        std::string id, kind, character, characterName, direction, text;
        std::string qualifier, qualifierName;   // speaker qualifier gameId (`vo`) and shown name (source locale)
        std::string speakerLabel;               // the speaker's label (source locale): `You (V.O.)`, a pair's own, or the name
        // Line padding (line and text only): the resolved pause after the beat, in seconds, what a delivered
        // step carries (0 for a game event); and the beat's own value, when it sets one.
        double padAfter = 0;
        bool hasOwnPadAfter = false; double ownPadAfter = 0;
        std::vector<std::pair<std::string, PatterValue>> gameData;   // author overrides (raw)
        NodeExtensions extensions;                                   // Patter extension values (raw); empty = none
        std::vector<std::string> tags;                               // accumulated
    };
    struct OutlineNode
    {
        std::string type, id;                     // "group" | "snippet"
        std::vector<std::string> tags;
        // group
        std::string selector;
        bool hasPrompt = false;
        BeatInfo prompt;
        std::vector<OutlineNode> children;
        // snippet
        std::vector<BeatInfo> beats;
        std::string jumpTo, jumpMode;
    };
    struct OutlineBlock
    {
        std::string id, gameId, name;
        std::vector<std::pair<std::string, PatterValue>> gameData;   // the block's own overrides (raw, not merged)
        NodeExtensions extensions;                                   // the block's own Patter extension values (raw)
        std::vector<std::string> tags;
        std::vector<OutlineNode> children;
    };
    struct OutlineScene
    {
        std::string id, gameId, name;
        std::vector<std::pair<std::string, PatterValue>> gameData;   // the scene's own overrides (raw, not merged)
        NodeExtensions extensions;                                   // the scene's own Patter extension values (raw)
        std::vector<std::string> tags;
        std::vector<OutlineBlock> blocks;
    };
    struct FlatBeat { std::string sceneId, blockId, snippetId; BeatInfo beat; };

    // The result of advanceToStop: every beat played on the way to a stop, plus the terminal
    // choice / end that stopped it.
    struct AdvanceToStopResult
    {
        std::vector<StepResult> played;
        StepResult stop;
    };
}
