// Saving and loading the game, and taking one flow out and putting it back. The save records and the restore
// steps are in SaveState.cs.

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    public sealed partial class Engine
    {
        /// <summary>The save version SaveGame writes. Version 3 saves (which named the next beat by its index and kept
        /// a pending choice's prompt text) still load.</summary>
        public const int SaveVersion = 4;

        /// <summary>Snapshot the game's non-property state: visit counts, shared selector cursors, and every open
        /// flow's cursor and PRNG. Property values are the registry's: a standalone engine carries them here under
        /// Registry; a game that passed a registry saves it once itself, beside each engine's SaveGame.</summary>
        public SaveGame SaveGame()
        {
            var flows = new Dictionary<string, FlowSnapshot>();
            foreach (var kv in _flows) flows[kv.Key] = kv.Value.Snapshot();
            return new SaveGame
            {
                Version = SaveVersion,
                Registry = _host.OwnsRegistry ? _host.Registry.Save() : null,
                SharedVisits = new Dictionary<string, int>(_host.SharedVisits),
                SharedSelectors = SaveState.CloneSelectors(_host.SharedSelectors),
                Flows = flows,
            };
        }

        /// <summary>Restore a SaveGame: visit counts, shared selector cursors, and every flow. A save that carries
        /// property values (a standalone engine's) has them loaded into the registry here; otherwise the game loads its
        /// registry itself, before or after this call, since the restored flows claim their values as they register.
        /// Reads versions 3 and 4. A flow whose saved place has gone from this build resumes at the nearest safe
        /// point, reported ("save"). Everything is checked before anything changes.</summary>
        public void LoadGame(SaveGame save)
        {
            RefuseInCheckpoint("LoadGame");
            SaveState.CheckSave(save);
            Scopes.AssertExternalScopes(_host);
            HandBackForLoad(save);
            LoadRegistryValues(save.Registry);
            LoadSharedCounters(save);
            foreach (var kv in save.Flows) RestoreInto(kv.Key, kv.Value);
            _host.ReportRefits();
        }

        /// <summary>Flows the save doesn't have are over, and their bags go. The rest, and the shared @scene bags, are
        /// handed back to the registry with their values: what a game that loaded its registry first has just laid
        /// the save's values over.</summary>
        private void HandBackForLoad(SaveGame save)
        {
            foreach (var kv in _flows) { kv.Value.ReleaseBags(save.Flows.ContainsKey(kv.Key)); kv.Value.Close(); }
            _flows.Clear();
            DropSharedSceneBags(true);
        }

        /// <summary>The engine's own registry takes a save's values wholesale. A game's registry may hold values loaded
        /// for other engines, still waiting to be claimed: add to those, never replace them.</summary>
        private void LoadRegistryValues(OrderedMap<string, OrderedMap<string, ExprValue>> values)
        {
            if (values == null) return;
            if (_host.OwnsRegistry) _host.Registry.Load(values, refit: true);
            else _host.Registry.Load(values, keepParked: true, refit: true);
        }

        private void LoadSharedCounters(SaveGame save)
        {
            _host.SharedVisits.Clear();
            foreach (var kv in save.SharedVisits ?? new Dictionary<string, int>()) _host.SharedVisits[kv.Key] = kv.Value;
            _host.SharedSelectors.Clear();
            foreach (var kv in save.SharedSelectors ?? new Dictionary<string, SelectorState>()) _host.SharedSelectors[kv.Key] = kv.Value.Clone();
        }

        /// <summary>A new flow restored from <paramref name="snap"/> and registered under <paramref name="id"/>.</summary>
        private Flow RestoreInto(string id, FlowSnapshot snap)
        {
            var flow = new Flow(id, _host, _defaultSeed);
            flow.Restore(snap);
            _flows[id] = flow;
            return flow;
        }

        /// <summary>Take flow <paramref name="id"/> out of the engine as plain data, to put back later with
        /// <see cref="RestoreFlow"/>: its snapshot, and its own property values without its id (so it can come back
        /// under another). Shared state isn't in it. Doesn't close the flow: close it with <see cref="CloseFlow"/>
        /// after capturing, since closing drops its values. Allowed while a checkpoint is open. PatterSave.SaveFlowState
        /// writes it as JSON.</summary>
        public FlowState CaptureFlow(string id)
        {
            if (!_flows.TryGetValue(id, out var flow)) throw new Exception($"no open flow '{id}' to capture");
            var state = flow.SnapshotInto(new FlowState { Version = SaveVersion });
            PatterKeys.FlowValuesFrom(id, _host.Registry.Save(), state);
            return state;
        }

        /// <summary>Open flow <paramref name="id"/> from a <see cref="CaptureFlow"/> state, the per-flow half of
        /// LoadGame: its values go into the registry, and the flow is restored as a load restores one.
        /// <paramref name="id"/> needn't be the id it was captured from. Refused if a flow of that id is open, or while
        /// a checkpoint is. A state that won't restore leaves nothing behind.</summary>
        public Flow RestoreFlow(string id, FlowState state)
        {
            RefuseInCheckpoint("RestoreFlow");
            SaveState.CheckFlowState(state);
            if (_flows.ContainsKey(id)) throw new Exception($"a flow '{id}' is already open; close it before restoring another under that id");
            Scopes.AssertExternalScopes(_host);
            // Anything a load left waiting under this id belonged to a flow that has gone, as when a flow starts.
            string parked = PatterKeys.Flow(id);
            _host.Registry.DiscardParked(parked);
            _host.Registry.Load(PatterKeys.FlowSections(id, state), keepParked: true, refit: true);
            var flow = new Flow(id, _host, _defaultSeed);
            try
            {
                flow.Restore(state);
            }
            catch
            {
                flow.Close();
                _host.Registry.DiscardParked(parked);
                throw;
            }
            _flows[id] = flow;
            _host.ReportRefits();
            return flow;
        }
    }
}
