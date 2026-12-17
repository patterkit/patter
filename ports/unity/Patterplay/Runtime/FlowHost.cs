// The FlowHost: everything an engine shares with the flows it owns, and the internal types a flow keeps.
//
// The engine builds one host as it's constructed and hands the same object to every flow. Most of it is read
// only: the bundle and the indexes built from it. The rest is shared state flows change as they play, and a few
// settings the engine changes live (the string table, captions, the steerer, tracing, the journal).

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    internal sealed class FlowHost
    {
        public Bundle Bundle;

        // --- Strings and speakers ---
        /// <summary>An IDs-only build: emit each beat's ID as its text and omit character names.</summary>
        public bool EmitIds;
        /// <summary>The active locale's string table.</summary>
        public Dictionary<string, string> Strings;
        /// <summary>The default locale's string table: the fallback for a key the active locale is missing.</summary>
        public Dictionary<string, string> DefaultStrings;
        /// <summary>Cast name -> authored display name (the fallback when no loc string exists).</summary>
        public Dictionary<string, string> CastDisplay;
        /// <summary>Speaker qualifier gameId -> authored name (the fallback when no loc string exists).</summary>
        public Dictionary<string, string> QualifierDisplay;
        /// <summary>`name\0gameId` -> a character's own label with that qualifier, for the overridden pairs only. A
        /// pair not here follows the speaker pattern, whatever a loc file holds for it.</summary>
        public Dictionary<string, string> SpeakerLabels;
        /// <summary>The project's speaker pattern (the fallback for the `speaker:pattern` string).</summary>
        public string SpeakerPattern;
        /// <summary>Show caption cues in dialogue lines; when false they're stripped. Changed by SetClosedCaptions.</summary>
        public bool CaptionsOn;
        public string CaptionOpen;
        public string CaptionClose;
        /// <summary>A cast member whose lines are wholly captions, silent when captions are off.</summary>
        public string CaptionCharacter;

        // --- Indexes over the bundle ---
        public Dictionary<string, Node> NodeIndex;
        /// <summary>Block id -> the id of its scene.</summary>
        public Dictionary<string, string> BlockToScene;
        public Dictionary<string, Block> BlockById;
        /// <summary>Host-facing addresses: scene gameId -> internal id, and per scene, block gameId -> internal id.</summary>
        public Dictionary<string, string> SceneGameIdToId;
        public Dictionary<string, Dictionary<string, string>> BlockGameIdToId;
        /// <summary>Author tags: node id -> accumulated tags (own + every ancestor's, deduped).</summary>
        public Dictionary<string, List<string>> TagIndex;
        /// <summary>Every line and text beat's resolved pause (Pads.cs).</summary>
        public Dictionary<string, BeatPad> PadIndex;
        /// <summary>Every beat by id: each snippet's beats and each option's prompt.</summary>
        public Dictionary<string, Beat> BeatIndex;
        /// <summary>Each option of a choice, by its id, to the id of its choice: a save stamps the frame an option's
        /// content runs in with its choice (StackFrame.ChoiceId).</summary>
        public Dictionary<string, string> OptionChoice;

        // --- Properties ---
        /// <summary>The game's one registry: @patter (the shared globals), host scopes, every instance bag.</summary>
        public ScopeRegistry Registry;
        /// <summary>True when the engine made the registry (a standalone game): SaveGame then carries its values.</summary>
        public bool OwnsRegistry;
        /// <summary>The shared @patter globals' bag, registered under `patter`.</summary>
        public PropertyBag PatterBag;
        /// <summary>Host scopes this engine backed itself and registered (nobody bound them).</summary>
        public List<string> SelfBackedTokens = new List<string>();
        /// <summary>Host scopes this engine registered from EngineOptions.HostScopes bindings.</summary>
        public List<string> BoundTokens = new List<string>();
        /// <summary>Declarations of the shared @patter globals (reseeded by Engine.Reset).</summary>
        public List<PropertyDecl> PatterSharedDecls;
        /// <summary>Declarations of the per-flow @patter globals (seed each flow's own bag).</summary>
        public List<PropertyDecl> PatterLocalDecls;
        /// <summary>Lowercase names of the shared globals: routes a @patter ref to the engine's bag or the flow's.</summary>
        public HashSet<string> PatterSharedNames;
        /// <summary>Per scene, the lowercase names of its shared @scene props: routes a @scene ref the same way.</summary>
        public Dictionary<string, HashSet<string>> SceneSharedNames;
        /// <summary>Per scene, the shared @scene props' bag, registered under PatterKeys.SharedScene(sceneId). Made
        /// the first time any flow needs the scene, so a bag loaded before then waits in the registry.</summary>
        public Dictionary<string, PropertyBag> SharedSceneBags = new Dictionary<string, PropertyBag>();
        /// <summary>Each declaration set's quality ladders, built on first use (see Properties.Ladders).</summary>
        public readonly Dictionary<string, Dictionary<string, List<string>>> QualityLadders = new Dictionary<string, Dictionary<string, List<string>>>();

        // --- Shared play state ---
        /// <summary>Per-node entry counts across every flow.</summary>
        public Dictionary<string, int> SharedVisits = new Dictionary<string, int>();
        /// <summary>Selector cursors of `shared` groups.</summary>
        public Dictionary<string, SelectorState> SharedSelectors = new Dictionary<string, SelectorState>();
        /// <summary>The open checkpoint's journal, or null when none is open.</summary>
        public Journal Journal;
        public Func<double> CustomRng;
        public bool ReplayPromptOnChoose;

        // --- Reporting ---
        /// <summary>True when the run asked for a log.</summary>
        public bool LogEnabled;
        /// <summary>True when anything takes the decisions: the log, or an Engine.OnTrace handler. Flows skip
        /// building entries otherwise.</summary>
        public bool Tracing;
        /// <summary>The engine's live taps (Engine.OnTrace), each called with the flow id and the entry.</summary>
        public readonly List<Action<string, LogEntry>> TraceHandlers = new List<Action<string, LogEntry>>();
        /// <summary>The engine's ordered stream, shared so a flow appends to it without holding the engine.</summary>
        public List<LogEntry> EngineLog;
        /// <summary>The next engine-log Seq: its own counter, since the log's length restarts after a clear.</summary>
        public int EngineLogSeq;
        public Action<string> OnDryChoice;
        /// <summary>The tooling steerer, or null.</summary>
        public ISteerer Steer;
        /// <summary>The game's OnError, or null to report through Engine.DefaultOnError.</summary>
        public Action<PlayError> OnError;
        /// <summary>The game's OnRefit, or null to report through Engine.DefaultOnRefit.</summary>
        public Action<List<LoadMisfit>> OnRefit;

        /// <summary>Report a problem the engine carried on past.</summary>
        public void ReportError(PlayError error) => (OnError ?? Engine.DefaultOnError)?.Invoke(error);

        /// <summary>A decision that belongs to no flow (a "setup" diagnostic), on the engine's stream only.</summary>
        public void EmitEngine(LogEntry e)
        {
            if (!Tracing) return;
            e.Flow = "";
            if (LogEnabled) { e.Seq = EngineLogSeq++; EngineLog.Add(e); }
            if (TraceHandlers.Count > 0)
                foreach (var h in TraceHandlers.ToArray()) h("", e);
        }

        /// <summary>Say what the registry's refitting loads have put back since it last said, for this engine's
        /// own keys only: the game's registry may hold other engines' misfits.</summary>
        public void ReportRefits()
        {
            var misfits = Registry.TakeMisfits(scope => scope == "patter" || scope.StartsWith("patter/", StringComparison.Ordinal)
                || SelfBackedTokens.Contains(scope));
            if (misfits.Count == 0) return;
            if (OnRefit != null) OnRefit(misfits);
            else foreach (var m in misfits) Engine.DefaultOnRefit?.Invoke(m);
        }
    }

    /// <summary>A selector's cursor: a sequential walk's position, a shuffle or Best-match bag, and the last pick.</summary>
    public sealed class SelectorState
    {
        public int? Seq;
        public List<string> Bag;     // null = not started
        public string Last;
        public SelectorState Clone() => new SelectorState { Seq = Seq, Bag = Bag == null ? null : new List<string>(Bag), Last = Last };
    }

    /// <summary>A pending choice.</summary>
    internal sealed class ChoiceState
    {
        public string GroupId;
        /// <summary>The options offered, without their prompts: those are built again, in the language in use,
        /// each time the choice is delivered.</summary>
        public List<SavedChoiceOption> Options;
        public Dictionary<string, Node> ById;
        /// <summary>Each option's prompt as it was last delivered (null for none), for a replay to speak exactly
        /// what the player saw.</summary>
        public Dictionary<string, ChoicePrompt> Shown = new Dictionary<string, ChoicePrompt>();
    }

    /// <summary>Where a load found its saved place gone from the build, to resume from once the flow's bags are back.</summary>
    internal sealed class Drift
    {
        /// <summary>The report's node: the saved snippet, or at a pending choice its group.</summary>
        public string Node;
        /// <summary>What has gone and what the flow does instead, for the report's message.</summary>
        public string Instead;
        /// <summary>The choice to offer again: the one the gone option belonged to, or a pending choice none of
        /// whose options survive.</summary>
        public Node Reoffer;
    }
}
