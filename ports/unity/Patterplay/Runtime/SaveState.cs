// Save state: the save records, a flow's cursor as a snapshot, and back again against the bundle now loaded. A
// save keeps what isn't a property (cursors, PRNGs, visits, selectors); property values are the registry's.
//
// Against an edited bundle, a place that has gone resumes at the nearest safe point: each restore step says what
// it found gone as a Drift, which the flow reports once its bags are back.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    /// <summary>A full resumable save (version 4): everything that isn't a property, plus the registry's values when
    /// the engine made its own registry. The shape is the family's (`patter/save@0`, written by PatterSave).</summary>
    public sealed class SaveGame
    {
        public int Version;
        /// <summary>The engine's own registry's values, keyed by registry key (`patter`,
        /// `patter/flow/&lt;flow&gt;/scene/&lt;scene&gt;`, `world`, and so on): present only when the engine made
        /// the registry itself. A game that passed a registry saves it once, beside this.</summary>
        public OrderedMap<string, OrderedMap<string, ExprValue>> Registry;
        /// <summary>Per-node entry counts across every flow (node id -> times entered).</summary>
        public Dictionary<string, int> SharedVisits;
        /// <summary>The cursors of `shared` selectors (group id -> state).</summary>
        public Dictionary<string, SelectorState> SharedSelectors;
        /// <summary>Each open flow's snapshot, keyed by flow id.</summary>
        public Dictionary<string, FlowSnapshot> Flows;
    }

    /// <summary>One flow's cursor, PRNG, and visits. Its properties are the registry's; a <see cref="FlowState"/>
    /// carries a flow's own values beside it.</summary>
    public class FlowSnapshot
    {
        public uint RngState;
        public Dictionary<string, int> Visits;
        public bool FlowEnded;
        /// <summary>The choice group whose running dry ended the flow; null otherwise. Honoured on a load only when
        /// FlowEnded.</summary>
        public string RanDry;
        public string CurrentSceneId;
        public List<StackFrame> Stack;
        public string ActiveSnippetId;
        /// <summary>The id of the next beat the active snippet delivers. Null when no snippet is active or the active
        /// one has delivered every beat.</summary>
        public string BeatId;
        /// <summary>Version 3 only, read and never written: the index of the next beat in the active snippet.</summary>
        public int? BeatIndex;
        /// <summary>The options of the pending choice, without their prompts; null = no pending choice.</summary>
        public List<SavedChoiceOption> PendingOptions;
        public string PendingGroupId;
        /// <summary>The chosen option owning a prompt still to be replayed (a save between Choose and Advance).</summary>
        public string PendingPromptOwnerId;
        /// <summary>That prompt as the choice showed it; null when none, or in an older save that didn't carry it.</summary>
        public ChoicePrompt PendingPrompt;
        public Dictionary<string, SelectorState> Selectors;
    }

    /// <summary>One flow taken out of an engine (<see cref="Engine.CaptureFlow"/>) to be put back later
    /// (<see cref="Engine.RestoreFlow"/>), under the same id or another: its snapshot, and its own property values
    /// without its id. Plain data in the save's spelling (PatterSave.SaveFlowState and ReadFlowState write and read
    /// it). Shared state is never in it, so restoring one rewinds nothing else.</summary>
    public sealed class FlowState : FlowSnapshot
    {
        /// <summary>The save version it was written at (<see cref="Engine.SaveVersion"/>); version 3 still restores.</summary>
        public int Version;
        /// <summary>The flow's not-shared @patter globals.</summary>
        public Dictionary<string, ExprValue> Scopes;
        /// <summary>The flow's per-scene @scene bags (scene id -> name -> value).</summary>
        public Dictionary<string, Dictionary<string, ExprValue>> SceneBags;
    }

    /// <summary>One frame of a flow's call stack: a position within a block's (or run group's) children.</summary>
    public sealed class StackFrame
    {
        public string SceneId;
        public string ContainerId;
        public int Index;
        /// <summary>In a snapshot only: the id of the child at Index, so a load finds the place by id when siblings
        /// before it were added, removed, or reordered. Absent, the raw Index is used.</summary>
        public string NextId;
        /// <summary>In a snapshot only: on a frame whose container is an option of a choice, that choice's id, so a
        /// load whose option has gone offers the choice again. Null in a version 3 save.</summary>
        public string ChoiceId;
        public StackFrame Clone() => new StackFrame { SceneId = SceneId, ContainerId = ContainerId, Index = Index, NextId = NextId, ChoiceId = ChoiceId };
    }

    /// <summary>One option of a pending choice as a save keeps it: which option, whether it could be taken, and its
    /// gameData, saved as it was, since working it out again on load would re-evaluate conditions. Its prompt is
    /// built again in the language in use each time the choice is delivered.</summary>
    public sealed class SavedChoiceOption
    {
        public string Id;
        public bool Eligible;
        public GameData GameData;
    }

    /// <summary>A prompt waiting to be replayed (ReplayPromptOnChoose): the chosen option's authored prompt beat, and
    /// the prompt as the choice showed it. Shown is null only after loading a save from before saves carried it: the
    /// beat is then resolved when it's delivered.</summary>
    internal sealed class PendingPrompt
    {
        public Beat Beat;
        public ChoicePrompt Shown;
    }

    internal static class SaveState
    {
        // --- Checking before loading ---------------------------------------------------

        /// <summary>Throw unless a save is one this engine reads (versions 3 and 4) with its flows in place.</summary>
        public static void CheckSave(SaveGame save)
        {
            if (save.Version != 3 && save.Version != Engine.SaveVersion) throw new Exception($"unsupported save version: {save.Version}");
            if (save.Flows == null) throw new Exception("malformed save: no flows");
        }

        /// <summary>Throw unless a captured flow state is one this engine reads. (A state with no cursor can't reach
        /// here: PatterSave.ReadFlowState refuses it as it reads.)</summary>
        public static void CheckFlowState(FlowState state)
        {
            if (state.Version != 3 && state.Version != Engine.SaveVersion) throw new Exception($"unsupported flow state version: {state.Version}");
        }

        // --- Snapshot ------------------------------------------------------------------

        /// <summary>A flow's stack as a snapshot: each frame stamped with the id of the child it runs next (none at
        /// its container's end), and, in an option's content, with its choice.</summary>
        public static List<StackFrame> StampedStack(FlowHost host, List<StackFrame> stack)
            => stack.Select(f =>
            {
                var clone = f.Clone();
                var children = BundleIndex.ChildrenOf(host, f.ContainerId);
                clone.NextId = children != null && f.Index < children.Count ? children[f.Index].Id : null;
                clone.ChoiceId = host.OptionChoice.TryGetValue(f.ContainerId, out var choiceId) ? choiceId : null;
                return clone;
            }).ToList();

        public static Dictionary<string, SelectorState> CloneSelectors(Dictionary<string, SelectorState> m)
            => m.ToDictionary(k => k.Key, k => k.Value.Clone());

        // --- Restore, step by step -----------------------------------------------------

        /// <summary>Re-bind each saved frame to the current bundle: by the saved next-child id when it's still there,
        /// else by the raw index. A frame whose option has gone, with its choice still there, ends the stack: the
        /// choice is offered again.</summary>
        public static (List<StackFrame> stack, Drift drift) RestoreStack(FlowHost host, FlowSnapshot snap)
        {
            var stack = new List<StackFrame>();
            foreach (var f in snap.Stack ?? new List<StackFrame>())
            {
                var children = BundleIndex.ChildrenOf(host, f.ContainerId);
                Node choice = null;
                if (children == null && f.ChoiceId != null) host.NodeIndex.TryGetValue(f.ChoiceId, out choice);
                if (choice != null && choice.IsGroup && choice.Selector == "choice")
                {
                    return (stack, new Drift
                    {
                        Node = snap.ActiveSnippetId ?? (snap.PendingOptions != null ? snap.PendingGroupId : null) ?? f.ContainerId,
                        Instead = $"option {f.ContainerId} has gone, so choice {choice.Id} is offered again",
                        Reoffer = choice,
                    });
                }
                var frame = f.Clone();
                frame.NextId = null; frame.ChoiceId = null; // live frames never carry them
                int at = f.NextId != null ? children?.FindIndex(ch => ch.Id == f.NextId) ?? -1 : -1;
                if (at >= 0) frame.Index = at;
                stack.Add(frame);
            }
            return (stack, null);
        }

        /// <summary>The snippet being delivered. A gone snippet is skipped (play carries on from the stack); a gone
        /// next beat in a surviving snippet finishes it (its onExit and jump run), so nothing plays twice. A version
        /// 3 save names the beat by its raw index.</summary>
        public static (Node snippet, int beatIndex, Drift drift) RestoreActiveSnippet(FlowHost host, FlowSnapshot snap)
        {
            if (snap.ActiveSnippetId == null) return (null, 0, null);
            if (!host.NodeIndex.TryGetValue(snap.ActiveSnippetId, out var node) || !node.IsSnippet)
                return (null, 0, new Drift { Node = snap.ActiveSnippetId, Instead = $"snippet {snap.ActiveSnippetId} has gone, so play carries on after it" });
            var beats = node.Beats ?? new List<Beat>();
            if (snap.BeatId == null) return (node, snap.BeatIndex ?? beats.Count, null); // none saved once every beat is delivered
            int at = beats.FindIndex(b => b.Id == snap.BeatId);
            if (at >= 0) return (node, at, null);
            return (node, beats.Count, new Drift { Node = snap.ActiveSnippetId, Instead = $"beat {snap.BeatId} has gone from snippet {snap.ActiveSnippetId}, so the snippet ends there" });
        }

        /// <summary>The pending choice, its saved option set replayed as it was: working it out again would
        /// re-evaluate conditions (drawing from the PRNG twice) and could change the choice under the player. Options
        /// gone from the bundle are dropped; a choice with none left is offered again if its group is still there, or
        /// dissolves.</summary>
        public static (ChoiceState choice, Drift drift) RestorePendingChoice(FlowHost host, FlowSnapshot snap)
        {
            if (snap.PendingOptions == null) return (null, null);
            var byId = new Dictionary<string, Node>();
            var options = new List<SavedChoiceOption>();
            foreach (var o in snap.PendingOptions)
            {
                if (o?.Id == null || !host.NodeIndex.TryGetValue(o.Id, out var n)) continue;
                byId[o.Id] = n;
                options.Add(new SavedChoiceOption { Id = o.Id, Eligible = o.Eligible, GameData = o.GameData });
            }
            if (options.Count > 0) return (new ChoiceState { GroupId = snap.PendingGroupId, Options = options, ById = byId }, null);
            string groupId = snap.PendingGroupId;
            return (null, groupId != null && host.NodeIndex.TryGetValue(groupId, out var group) && group.IsGroup && group.Selector == "choice"
                ? new Drift { Node = groupId, Instead = $"none of choice {groupId}'s options is left, so it's offered again", Reoffer = group }
                : new Drift { Node = groupId, Instead = $"choice {groupId} has gone, so play carries on after it" });
        }

        /// <summary>A prompt still to be replayed, from a save taken between Choose and the next Advance: the chosen
        /// option's authored prompt found again by its owner, shown as the save carries it. Dropped when the option
        /// has gone or has no authored prompt.</summary>
        public static (PendingPrompt prompt, string ownerId) RestorePendingPrompt(FlowHost host, FlowSnapshot snap)
        {
            string ownerId = snap.PendingPromptOwnerId;
            Beat beat = ownerId != null && host.NodeIndex.TryGetValue(ownerId, out var owner) ? Steps.AuthoredPromptOf(owner) : null;
            if (beat == null) return (null, null);
            var shown = Steps.ClonePrompt(snap.PendingPrompt);
            if (shown != null && shown.PadAfter == null) shown.PadAfter = Steps.PadOf(host, beat.Id);
            // A save from before prompts carried a speaker's label works it out again.
            if (shown != null && shown.Kind == "line" && shown.SpeakerLabel == null)
                shown.SpeakerLabel = Steps.SpeakerLabelOf(host, shown.Character, shown.Qualifier);
            return (new PendingPrompt { Beat = beat, Shown = shown }, ownerId);
        }
    }
}
