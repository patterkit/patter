// Checkpoints. While one is open, each piece of state records how to undo its own change in the journal (a
// value, a count, a cursor), never a copy of everything, so a checkpoint costs what the steps inside it do.
// Every static helper here does nothing when no checkpoint is open (the journal is null).

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    /// <summary>An open checkpoint, from <see cref="Engine.Checkpoint()"/>. Opaque: hand it back to
    /// <see cref="Engine.Rollback"/> or <see cref="Engine.Commit"/>.</summary>
    public sealed class Checkpoint
    {
        internal readonly Journal Journal;
        internal Checkpoint(Journal journal) { Journal = journal; }
    }

    /// <summary>What an open checkpoint records: how to undo each change, newest last.</summary>
    internal sealed class Journal
    {
        public List<Action> Undo = new List<Action>();
        /// <summary>Flows already snapshotted (or opened inside the checkpoint, so closed on rollback).</summary>
        public readonly HashSet<Flow> Flows = new HashSet<Flow>();
        /// <summary>Flows opened inside the checkpoint.</summary>
        public readonly HashSet<Flow> Opened = new HashSet<Flow>();
        /// <summary>Selector cursors already copied: shared ones by group id, a flow's own in FlowSelectors.</summary>
        public readonly HashSet<string> Selectors = new HashSet<string>();
        public readonly Dictionary<Flow, HashSet<string>> FlowSelectors = new Dictionary<Flow, HashSet<string>>();

        /// <summary>Run every undo, newest first.</summary>
        public void RollBack()
        {
            for (int i = Undo.Count - 1; i >= 0; i--) Undo[i]();
        }

        /// <summary>Let go of what a closed checkpoint recorded, so a handle the game keeps holds nothing.</summary>
        public void Forget()
        {
            Undo = new List<Action>();
            Flows.Clear();
            Opened.Clear();
            Selectors.Clear();
            FlowSelectors.Clear();
        }

        /// <summary>Record how to undo a change.</summary>
        public static void OnRollback(Journal journal, Action undo) => journal?.Undo.Add(undo);

        /// <summary>Before a change, record how to put back the value <paramref name="read"/> gives now (nothing
        /// when it gives none).</summary>
        public static void RecordValue(Journal journal, Func<ExprValue> read, Action<ExprValue> restore)
        {
            if (journal == null) return;
            var prev = read();
            if (prev != null) journal.Undo.Add(() => restore(prev));
        }

        /// <summary>Before a write to <paramref name="bag"/>, record how to put back its current value of
        /// <paramref name="name"/>.</summary>
        public static void RecordBagValue(Journal journal, PropertyBag bag, string name)
            => RecordValue(journal, () => bag.Get(name), prev => bag.Set(name, prev));

        /// <summary>Before a change to <paramref name="map"/>, record how to put back its entry for
        /// <paramref name="key"/> (or remove it, if it has none).</summary>
        public static void RecordMapEntry<TKey, TValue>(Journal journal, Dictionary<TKey, TValue> map, TKey key)
        {
            if (journal == null) return;
            bool had = map.TryGetValue(key, out var prev);
            journal.Undo.Add(() => { if (had) map[key] = prev; else map.Remove(key); });
        }

        /// <summary>Write a registry value, then record how to put the old one back (with host authority). Recorded
        /// only once the write lands: a write a read-only scope refused never happened.</summary>
        public static void SetRecorded(Journal journal, ScopeRegistry registry, string scope, string name, ExprValue value, bool asGame)
        {
            var prev = journal != null ? registry.Get(scope, name) : null;
            registry.Set(scope, name, value, asGame);
            if (journal != null && prev != null) journal.Undo.Add(() => registry.Set(scope, name, prev, host: true));
        }

        /// <summary>A flow opened inside the checkpoint: it needs no snapshot, and its bags may be made and dropped
        /// freely. <paramref name="undo"/>, when given, is how a rollback forgets it.</summary>
        public static void RecordOpenedFlow(Journal journal, Flow flow, Action undo = null)
        {
            if (journal == null) return;
            journal.Flows.Add(flow);
            journal.Opened.Add(flow);
            if (undo != null) journal.Undo.Add(undo);
        }

        /// <summary>The selector cursors the checkpoint has already copied: the shared ones, or the flow's own.</summary>
        public static HashSet<string> CopiedSelectors(Journal journal, Flow flow, bool shared)
        {
            if (shared) return journal.Selectors;
            if (!journal.FlowSelectors.TryGetValue(flow, out var seen)) { seen = new HashSet<string>(); journal.FlowSelectors[flow] = seen; }
            return seen;
        }
    }
}
