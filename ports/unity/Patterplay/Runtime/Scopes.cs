// Scopes in the registry: turning the bundle's declarations into the registry's, and mounting the engine's own
// scopes (@patter, and the host scopes it binds or backs itself) as it's built.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    /// <summary>An <see cref="IHostScope"/> as the registry takes a foreign scope. The registry hands it names
    /// folded to lower case, as the compiler emits every reference.</summary>
    internal sealed class HostScopeResolver : IScopeResolver
    {
        private readonly IHostScope _scope;
        public HostScopeResolver(IHostScope scope) { _scope = scope; }
        public bool CanSet => true;
        public ExprValue Get(string name) => _scope.Get(name);
        public void Set(string name, ExprValue value) => _scope.Set(name, value);
    }

    /// <summary>A bound host scope's resolver, reading a declared name the game hasn't set (null) as its declared
    /// default (the declaration's own, else its type's), so binding a World never turns a default into unset.
    /// Writes, and every name the game has set, go straight through. Names match case-insensitively.</summary>
    internal sealed class DeclaredDefaultsResolver : IScopeResolver
    {
        private readonly IScopeResolver _inner;
        private readonly Dictionary<string, ScopeDeclaration> _byName;

        private DeclaredDefaultsResolver(IScopeResolver inner, Dictionary<string, ScopeDeclaration> byName)
        {
            _inner = inner; _byName = byName;
        }

        /// <summary>The resolver with its declared defaults; with no declarations, the resolver as given.</summary>
        public static IScopeResolver For(IScopeResolver inner, IReadOnlyCollection<ScopeDeclaration> decls)
        {
            if (decls == null || decls.Count == 0) return inner;
            var byName = new Dictionary<string, ScopeDeclaration>(StringComparer.OrdinalIgnoreCase);
            foreach (var d in decls) if (d?.Name != null && !byName.ContainsKey(d.Name)) byName[d.Name] = d;
            return new DeclaredDefaultsResolver(inner, byName);
        }

        public bool CanSet => _inner.CanSet;
        public ExprValue Get(string name)
        {
            var v = _inner.Get(name);
            if (v != null || name == null) return v;
            return _byName.TryGetValue(name, out var d) ? d.DefaultOrTypeDefault() : null;
        }
        public void Set(string name, ExprValue value) => _inner.Set(name, value);
    }

    internal static class Scopes
    {
        /// <summary>A bundle PropertyDecl as a registry ScopeDeclaration (same type vocabulary). `Temporary` and
        /// `Shared` are the engine's business, not the bag's.</summary>
        public static ScopeDeclaration ToScopeDecl(PropertyDecl d) => new ScopeDeclaration
        {
            Name = d.Name, Type = d.Type, Values = d.Values, Stages = d.Stages, Default = d.Default,
        };

        /// <summary>A host-scope declaration (`@world.x`) as a registry declaration.</summary>
        public static ScopeDeclaration ToForeignDecl(HostScopeDecl d) => new ScopeDeclaration
        {
            Name = d.Name, Type = d.Type, Values = d.Values, Stages = d.Stages, Default = d.Default, Writable = d.Writable,
        };

        /// <summary>A self-backed host scope's declaration (the standalone `@world`): the scope's own `writable`
        /// default folded in, since an owned bag reads writability per declaration.</summary>
        public static ScopeDeclaration SelfBackedDecl(HostScopeDecl d, bool? scopeWritable)
        {
            var decl = ToForeignDecl(d);
            decl.Writable = d.Writable ?? scopeWritable;
            return decl;
        }

        /// <summary>A property's default: its declared one, else its type's.</summary>
        public static ExprValue PropDefault(PropertyDecl d) => ToScopeDecl(d).DefaultOrTypeDefault();

        /// <summary>The @patter globals split by their `shared` flag (default shared): the shared ones live in the
        /// engine's bag, the per-flow ones seed each flow's own.</summary>
        public static (List<PropertyDecl> shared, List<PropertyDecl> local, HashSet<string> sharedNames) SplitPatterProperties(Bundle bundle)
        {
            var props = bundle.Properties ?? new List<PropertyDecl>();
            var shared = props.Where(p => p.Shared ?? true).ToList();
            var local = props.Where(p => !(p.Shared ?? true)).ToList();
            return (shared, local, new HashSet<string>(shared.Select(d => d.Name.ToLowerInvariant())));
        }

        /// <summary>Per scene, the lowercase names of its shared @scene props (default per-flow).</summary>
        public static Dictionary<string, HashSet<string>> SharedSceneNames(Bundle bundle)
        {
            var names = new Dictionary<string, HashSet<string>>();
            foreach (var kv in bundle.Scenes)
                names[kv.Key] = new HashSet<string>((kv.Value.SceneProps ?? new List<PropertyDecl>())
                    .Where(p => p.Shared ?? false).Select(p => p.Name.ToLowerInvariant()));
            return names;
        }

        /// <summary>One half of a scene's props as bag declarations: the shared ones, or the rest.</summary>
        public static List<ScopeDeclaration> SceneDecls(List<PropertyDecl> props, HashSet<string> shared, bool wantShared)
        {
            var decls = new List<ScopeDeclaration>();
            foreach (var d in props ?? new List<PropertyDecl>())
                if (shared.Contains(d.Name.ToLowerInvariant()) == wantShared) decls.Add(ToScopeDecl(d));
            return decls;
        }

        /// <summary>
        /// Register the engine's own scopes: @patter (<paramref name="patterBag"/>, which claims any values the game
        /// loaded first), each host scope the game binds, and, for a standalone engine, each declared host scope
        /// nobody bound. Returns the tokens it bound and the ones it backed itself. A clash throws, leaving the
        /// registry as it was.
        /// </summary>
        public static (List<string> bound, List<string> selfBacked) MountEngineScopes(ScopeRegistry registry, Bundle bundle,
            Dictionary<string, IHostScope> hostScopes, bool ownsRegistry, PropertyBag patterBag, List<(string node, string message)> setup)
        {
            var registered = new List<string>();
            try
            {
                registry.MountOwned("patter", patterBag, PatterKeys.Owner);
                registered.Add("patter");
                var bound = BindHostScopes(registry, bundle, hostScopes, registered, setup);
                var selfBacked = ownsRegistry ? SelfBackHostScopes(registry, bundle, bound, registered) : new List<string>();
                return (bound, selfBacked);
            }
            catch (Exception e)
            {
                foreach (var k in registered) registry.Remove(k, keep: true);
                if (KernelErrors.Is(e)) throw KernelErrors.As(e);
                throw;
            }
        }

        /// <summary>Each scope the game binds is external: the game keeps the values and the registry never saves
        /// them. Its declarations (types, read-only) come from the bundle. Tokens are case-sensitive, so a near miss
        /// is reported, never folded. Another engine's scope the content names is that engine's to declare.</summary>
        private static List<string> BindHostScopes(ScopeRegistry registry, Bundle bundle, Dictionary<string, IHostScope> hostScopes,
            List<string> registered, List<(string node, string message)> setup)
        {
            var bound = new List<string>();
            if (hostScopes == null) return bound;
            var declared = bundle.ScopeRegistry?.Scopes?.Where(s => s != null && s.Token != null).ToList() ?? new List<HostScopeSpec>();
            foreach (var kv in hostScopes)
            {
                if (kv.Value == null || string.IsNullOrEmpty(kv.Key)) continue;
                var spec = declared.Find(s => s.Token == kv.Key);
                if (spec == null && (bundle.ExternalScopes == null || !bundle.ExternalScopes.Contains(kv.Key)))
                {
                    var near = declared.Find(s => string.Equals(s.Token, kv.Key, StringComparison.OrdinalIgnoreCase));
                    setup.Add((kv.Key, near != null
                        ? $"HostScopes binds \"{kv.Key}\", which this bundle doesn't declare: it declares \"{near.Token}\", and a scope's token is case-sensitive"
                        : $"HostScopes binds \"{kv.Key}\", which this bundle doesn't declare"));
                }
                var decls = (spec?.Declarations ?? new List<HostScopeDecl>())
                    .Where(d => d != null && d.Name != null).Select(ToForeignDecl).ToList();
                registry.DefineForeign(kv.Key, DeclaredDefaultsResolver.For(new HostScopeResolver(kv.Value), decls), decls,
                    new ForeignScopeOptions { Writable = spec?.Writable ?? true, Owner = PatterKeys.Owner });
                registered.Add(kv.Key);
                bound.Add(kv.Key);
            }
            return bound;
        }

        /// <summary>A standalone engine is its own game, so it backs each declared host scope nobody bound with a
        /// property bag seeded from the declarations, stored and saved like any other. On the game's registry it
        /// backs none: those tokens are the game's, or another engine's, and backing one would clash with its real
        /// owner.</summary>
        private static List<string> SelfBackHostScopes(ScopeRegistry registry, Bundle bundle, List<string> bound, List<string> registered)
        {
            var selfBacked = new List<string>();
            if (bundle.ScopeRegistry?.Scopes == null) return selfBacked;
            foreach (var spec in bundle.ScopeRegistry.Scopes)
            {
                if (spec == null || string.IsNullOrEmpty(spec.Token)) continue;
                if (bound.Contains(spec.Token) || registry.Has(spec.Token)) continue;
                var decls = (spec.Declarations ?? new List<HostScopeDecl>())
                    .Where(d => d != null && d.Name != null).Select(d => SelfBackedDecl(d, spec.Writable)).ToList();
                registry.DefineOwned(spec.Token, decls, new OwnedScopeOptions { Owner = PatterKeys.Owner });
                registered.Add(spec.Token);
                selfBacked.Add(spec.Token);
            }
            return selfBacked;
        }

        /// <summary>Register one of this engine's bags (a clash is Patterplay's EvalError), and say what it put back
        /// if it claimed values a refitting load parked.</summary>
        public static void Mount(FlowHost host, string key, PropertyBag bag)
        {
            try { host.Registry.MountOwned(key, bag, PatterKeys.Owner); }
            catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
            host.ReportRefits();
        }

        /// <summary>Mount <paramref name="bag"/> at <paramref name="key"/> and say whether the mount claimed values a
        /// load had parked there. Only asked inside a checkpoint (<paramref name="ask"/>), whose rollback must hand
        /// claimed values back to the registry. A fresh bag holds only its defaults, so a change across the mount is
        /// a claim; parked values equal to the defaults needn't be told apart.</summary>
        public static bool MountClaims(FlowHost host, string key, PropertyBag bag, bool ask)
        {
            string before = ask ? BagValues(bag) : null;
            Mount(host, key, bag);
            return ask && BagValues(bag) != before;
        }

        private static string BagValues(PropertyBag bag)
        {
            var sb = new System.Text.StringBuilder();
            foreach (var kv in bag.Save()) sb.Append(kv.Key).Append('=').Append(kv.Value.ToJsonString()).Append(';');
            return sb.ToString();
        }

        /// <summary>Content that names another engine's scope (`@story.act`) runs only where that engine is on this
        /// registry, so a flow is refused as it opens (or a save as it loads), before anything changes.</summary>
        public static void AssertExternalScopes(FlowHost host)
        {
            if (host.Bundle.ExternalScopes == null) return;
            foreach (var token in host.Bundle.ExternalScopes)
            {
                if (!host.Registry.Has(token))
                    throw new Exception($"this content names @{token}, which no engine on this registry registered: "
                        + "give every engine the game's one registry");
            }
        }
    }
}
