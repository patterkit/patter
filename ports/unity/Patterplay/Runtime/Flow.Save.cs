// A flow's snapshot and restore, driven by the engine's save and load. The restore steps are in SaveState.cs.

using System;
using System.Collections.Generic;
using System.Linq;

namespace Patterkit.Patterplay
{
    public sealed partial class Flow
    {
        /// <summary>Snapshot this flow's cursor, PRNG, and visits. Its properties are the registry's.</summary>
        public FlowSnapshot Snapshot() => SnapshotInto(new FlowSnapshot());

        /// <summary>The snapshot written onto <paramref name="snap"/>: a plain FlowSnapshot, or the FlowState
        /// Engine.CaptureFlow builds round it. Places are named by id (each frame's next child, the next beat), so a
        /// restore against an edited bundle finds them.</summary>
        internal T SnapshotInto<T>(T snap) where T : FlowSnapshot
        {
            snap.RngState = _rngState;
            snap.Visits = new Dictionary<string, int>(_visitCounts);
            snap.FlowEnded = _flowEnded;
            snap.RanDry = _ranDry;
            snap.CurrentSceneId = _currentSceneId;
            snap.Stack = SaveState.StampedStack(_host, _stack);
            snap.ActiveSnippetId = _activeSnippet?.Id;
            var beats = _activeSnippet?.Beats;
            snap.BeatId = beats != null && _beatIndex < beats.Count ? beats[_beatIndex].Id : null;
            snap.BeatIndex = null;
            // Which options, never their text: a prompt is built again in the language in use when it's delivered.
            snap.PendingOptions = _pendingChoice?.Options.Select(o => new SavedChoiceOption
            {
                Id = o.Id, Eligible = o.Eligible, GameData = GameDataHelpers.CopyGameData(o.GameData),
            }).ToList();
            snap.PendingGroupId = _pendingChoice?.GroupId;
            snap.PendingPromptOwnerId = _pendingPromptOwnerId;
            snap.PendingPrompt = Steps.ClonePrompt(_pendingPrompt?.Shown);
            snap.Selectors = SaveState.CloneSelectors(_selectors);
            return snap;
        }

        /// <summary>Restore this flow from a snapshot: its cursor, PRNG, visits, and selector cursors. Its property
        /// values are the registry's and stay as they are (a load puts the saved ones there first). A place that has
        /// gone from the build resumes at the nearest safe point, reported ("save").</summary>
        public void Restore(FlowSnapshot snap)
        {
            if (_host.Journal != null) throw new Exception("a flow can't be restored while a checkpoint is open");
            var drift = RestoreCursor(snap);
            // Register this flow's bags, each claiming the values the registry holds for it. Released keeping their
            // values, so a live flow restored in place keeps them. The scenes the cursor stands in are registered
            // now; any other scene's bag is claimed on entry.
            ReleaseBags(true);
            MountLocal();
            var standing = new List<string>();
            if (_currentSceneId != null) standing.Add(_currentSceneId);
            foreach (var f in _stack) if (f.SceneId != null && !standing.Contains(f.SceneId)) standing.Add(f.SceneId);
            foreach (var s in standing) EnsureSceneBags(s);
            // Only now, with the values back, can a choice be offered again: its conditions read them.
            if (drift != null)
            {
                Report(new PlayError { Flow = Id, Kind = "save", Node = drift.Node, Message = "the save's place has gone from this build: " + drift.Instead });
                if (drift.Reoffer != null) SetupChoice(drift.Reoffer);
            }
        }

        /// <summary>The cursor half of Restore, without touching the bags: the stack, the active snippet, the pending
        /// choice, and the pending prompt, in that order, each saying where the saved place had gone, if it had.</summary>
        private Drift RestoreCursor(FlowSnapshot snap)
        {
            _rngState = snap.RngState;
            _visitCounts = new Dictionary<string, int>(snap.Visits ?? new Dictionary<string, int>());
            _started = true;
            _flowEnded = snap.FlowEnded;
            _dryChoice = null;
            _ranDry = snap.FlowEnded ? snap.RanDry : null; // honoured only on an ended flow; a load never re-reports
            _currentSceneId = snap.CurrentSceneId;

            var (stack, drift) = SaveState.RestoreStack(_host, snap);
            _stack = stack;
            bool reoffered = drift?.Reoffer != null; // the stack ends at a choice to offer again

            var snippet = reoffered ? (null, 0, null) : SaveState.RestoreActiveSnippet(_host, snap);
            _activeSnippet = snippet.snippet;
            _beatIndex = snippet.beatIndex;
            drift = snippet.drift ?? drift;

            _selectors = SaveState.CloneSelectors(snap.Selectors ?? new Dictionary<string, SelectorState>());

            var choice = reoffered ? (null, null) : SaveState.RestorePendingChoice(_host, snap);
            _pendingChoice = choice.choice;
            drift = choice.drift ?? drift;

            var prompt = drift?.Reoffer != null ? (null, null) : SaveState.RestorePendingPrompt(_host, snap);
            _pendingPrompt = prompt.prompt;
            _pendingPromptOwnerId = prompt.ownerId;
            return drift;
        }
    }
}
