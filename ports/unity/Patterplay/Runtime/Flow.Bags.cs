// A flow's own property bags, registered in the game's registry: its not-shared @patter globals, and its
// not-shared @scene props, one bag per scene, kept across re-entries. The shared halves are the host's; a flow
// makes a scene's shared bag the first time any flow needs it.

using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    public sealed partial class Flow
    {
        private PropertyBag _local;
        private readonly Dictionary<string, PropertyBag> _sceneBags = new Dictionary<string, PropertyBag>();
        /// <summary>The registry keys this flow has registered (its globals and each scene bag).</summary>
        private readonly List<string> _registered = new List<string>();

        /// <summary>A fresh, unregistered bag for the not-shared @patter globals.</summary>
        private PropertyBag NewLocal() => new PropertyBag(_host.PatterLocalDecls.Select(Scopes.ToScopeDecl), null, "@patter.");

        /// <summary>Register a fresh globals bag under this flow's key; it claims any values waiting there.</summary>
        private void MountLocal()
        {
            _local = NewLocal();
            var key = PatterKeys.FlowGlobals(Id);
            Scopes.Mount(_host, key, _local);
            _registered.Add(key);
        }

        /// <summary>The bag a @scene property of scene <paramref name="s"/> lives in (the shared one or this flow's),
        /// made if missing.</summary>
        private PropertyBag SceneBagFor(string s, string name)
        {
            if (s == null || !_host.Bundle.Scenes.ContainsKey(s)) return null;
            EnsureSceneBags(s);
            bool shared = _host.SceneSharedNames.TryGetValue(s, out var names) && names.Contains(name.ToLowerInvariant());
            if (shared) return _host.SharedSceneBags.TryGetValue(s, out var sb) ? sb : null;
            return _sceneBags.TryGetValue(s, out var fb) ? fb : null;
        }

        /// <summary>Make and register scene <paramref name="s"/>'s shared bag and this flow's bag for it, if not made
        /// yet. A bag made here claims whatever values the registry holds for its key: that's how a loaded save
        /// reaches it.</summary>
        private void EnsureSceneBags(string s)
        {
            if (!_host.Bundle.Scenes.ContainsKey(s)) return;
            if (!_sceneBags.ContainsKey(s)) MountFlowSceneBag(s);
            if (!_host.SharedSceneBags.ContainsKey(s)) MountSharedSceneBag(s);
        }

        /// <summary>Inside a checkpoint a rollback unmakes the bag, so the scene seeds afresh on its next real entry;
        /// values the mount claimed go back to the registry rather than away.</summary>
        private void MountFlowSceneBag(string s)
        {
            var journal = _host.Journal;
            var bag = SceneBag(s, shared: false);
            var key = PatterKeys.FlowScene(Id, s);
            bool claimed = Scopes.MountClaims(_host, key, bag, journal != null);
            _registered.Add(key);
            _sceneBags[s] = bag;
            Journal.OnRollback(journal, () =>
            {
                if (!_sceneBags.TryGetValue(s, out var now) || now != bag) return; // already released with the flow
                _host.Registry.Remove(key, keep: claimed);
                _registered.Remove(key);
                _sceneBags.Remove(s);
            });
        }

        private void MountSharedSceneBag(string s)
        {
            var journal = _host.Journal;
            var bag = SceneBag(s, shared: true);
            var key = PatterKeys.SharedScene(s);
            bool claimed = Scopes.MountClaims(_host, key, bag, journal != null);
            _host.SharedSceneBags[s] = bag;
            Journal.OnRollback(journal, () =>
            {
                if (!_host.SharedSceneBags.TryGetValue(s, out var now) || now != bag) return;
                _host.Registry.Remove(key, keep: claimed);
                _host.SharedSceneBags.Remove(s);
            });
        }

        /// <summary>A fresh bag for scene <paramref name="s"/>'s shared or not-shared props, seeded from their
        /// declared defaults.</summary>
        private PropertyBag SceneBag(string s, bool shared)
        {
            var sharedNames = _host.SceneSharedNames.TryGetValue(s, out var names) ? names : new HashSet<string>();
            return new PropertyBag(Scopes.SceneDecls(_host.Bundle.Scenes[s].SceneProps, sharedNames, shared), null, "@scene.");
        }

        /// <summary>Seed a scene's @scene props on entry. The not-shared props seed this flow's bag the first time it
        /// enters; the shared ones seed the shared bag the first time any flow does; both persist after that.
        /// `temporary` props are the exception: back to their default on every entry.</summary>
        private void SeedScene(Scene scene)
        {
            var shared = _host.SceneSharedNames.TryGetValue(scene.Id, out var names) ? names : new HashSet<string>();
            EnsureSceneBags(scene.Id);
            foreach (var decl in scene.SceneProps ?? new List<PropertyDecl>())
            {
                if (!decl.Temporary) continue;
                string name = decl.Name.ToLowerInvariant();
                var bag = shared.Contains(name) ? (_host.SharedSceneBags.TryGetValue(scene.Id, out var sb) ? sb : null)
                                                : (_sceneBags.TryGetValue(scene.Id, out var fb) ? fb : null);
                if (bag == null) continue;
                // Through Set, so the reset is audited: a temporary snapping back to its default is a state change.
                Journal.RecordBagValue(_host.Journal, bag, name);
                bag.Set(name, Scopes.PropDefault(decl));
            }
        }

        /// <summary>Remove every bag this flow registered; with <paramref name="keep"/>, their values wait in the
        /// registry for the flow that replaces this one. Engine-driven (Close, LoadGame, HotSwap).</summary>
        internal void ReleaseBags(bool keep)
        {
            foreach (var key in _registered) _host.Registry.Remove(key, keep);
            _registered.Clear();
            _sceneBags.Clear();
        }
    }
}
