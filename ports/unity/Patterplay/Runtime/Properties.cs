// Properties by ref, for Engine and Flow alike: reading, writing, checking a game's write, and quality ladders.
//
// @patter and @scene each have a shared half and a per-flow half, and a ref routes by the property's `shared`
// flag. The engine reaches only the shared halves and refuses @scene (which needs a current scene); a flow passes
// its own view (FlowScopes) to reach its halves too.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    /// <summary>What a flow adds to a property lookup.</summary>
    internal sealed class FlowScopes
    {
        /// <summary>The scene the flow is in; null before it enters one.</summary>
        public Func<string> SceneId;
        /// <summary>The flow's own (not-shared) @patter bag.</summary>
        public Func<PropertyBag> Local;
        /// <summary>The bag a @scene property of a scene lives in, the shared one or the flow's, made if missing.</summary>
        public Func<string, string, PropertyBag> SceneBag;
        /// <summary>The registry's quality lookup, as the flow's evaluation context last read it.</summary>
        public Func<Func<string, string, List<string>>> RegistryQualities;
    }

    internal static class Properties
    {
        /// <summary>A ref the engine itself reads or writes: @scene is refused, since it needs a flow's current scene.</summary>
        public static (string scope, string name) SplitGameRef(FlowHost host, string refStr)
        {
            var split = Addresses.SplitHostRef(host, refStr);
            if (split.scope == "scene") throw new Exception($"'{refStr}': @scene properties are scene-scoped - read/write them on a Flow, not the Engine");
            return split;
        }

        private static (string scope, string name) Split(FlowHost host, string refStr, FlowScopes flow)
            => flow != null ? Addresses.SplitHostRef(host, refStr) : SplitGameRef(host, refStr);

        public static ExprValue ReadProperty(FlowHost host, string refStr, FlowScopes flow = null)
        {
            var (scope, name) = Split(host, refStr, flow);
            if (flow != null && scope == "patter") return ReadPatter(host, flow, name);
            if (flow != null && scope == "scene") return ReadScene(flow, name);
            return host.Registry.Get(scope, name); // the engine's @patter, host scopes, other engines' scopes
        }

        /// <summary>Write a property by ref. <paramref name="asGame"/> says who is writing, which is all
        /// `writable: false` cares about: the story is refused, the game is not. The game's value must also fit what
        /// the content declared. Inside a checkpoint, each write records how to undo itself against the bag it
        /// actually landed in. The kernel's errors are thrown as EvalError.</summary>
        public static void WriteProperty(FlowHost host, string refStr, ExprValue value, bool asGame, FlowScopes flow = null)
        {
            try { WriteTo(host, refStr, value, asGame, flow); }
            catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
        }

        private static void WriteTo(FlowHost host, string refStr, ExprValue value, bool asGame, FlowScopes flow)
        {
            var (scope, name) = Split(host, refStr, flow);
            string sceneId = flow?.SceneId();
            if (asGame)
            {
                if (flow != null && scope == "scene" && sceneId == null) throw new Exception($"'{refStr}': the flow has not entered a scene yet");
                CheckHostWrite(host, scope, name, value, sceneId);
            }
            if (flow != null && scope == "patter") { WritePatter(host, flow, name, value); return; }
            if (flow != null && scope == "scene")
            {
                // Reads with no scene are graceful (for expressions), but a write with nowhere to land is an error.
                if (sceneId == null) throw new Exception($"'{refStr}': the flow has not entered a scene yet");
                WriteScene(host, flow, sceneId, name, value);
                return;
            }
            Journal.SetRecorded(host.Journal, host.Registry, scope, name, value, asGame);
        }

        /// <summary>A flow's merged @patter view: a shared global from the engine's bag, the rest from the flow's.</summary>
        public static ExprValue ReadPatter(FlowHost host, FlowScopes flow, string name)
            => host.PatterSharedNames.Contains(name) ? host.PatterBag.Get(name) : flow.Local().Get(name);

        private static void WritePatter(FlowHost host, FlowScopes flow, string name, ExprValue value)
        {
            if (host.PatterSharedNames.Contains(name))
            {
                Journal.RecordValue(host.Journal, () => host.PatterBag.Get(name), prev => host.Registry.Set("patter", name, prev));
                host.Registry.Set("patter", name, value);
            }
            else
            {
                var bag = flow.Local();
                Journal.RecordBagValue(host.Journal, bag, name);
                bag.Set(name, value);
            }
        }

        /// <summary>A flow's @scene view, in the scene it's in now: null before it enters one.</summary>
        public static ExprValue ReadScene(FlowScopes flow, string name)
        {
            var sceneId = flow.SceneId();
            if (sceneId == null) return null;
            return flow.SceneBag(sceneId, name)?.Get(name);
        }

        private static void WriteScene(FlowHost host, FlowScopes flow, string sceneId, string name, ExprValue value)
        {
            var bag = flow.SceneBag(sceneId, name);
            if (bag == null) return;
            Journal.RecordBagValue(host.Journal, bag, name);
            bag.Set(name, value); // the engine's own write, so it notifies subscribers
        }

        /// <summary>
        /// Refuse a game's write that doesn't fit what the content declared: a string for a number, a value an enum
        /// or a quality doesn't list, a flag a flags property doesn't, or a name the content doesn't declare. The rule
        /// is the kernel's ValueFit, the one a load checks saved values with, so a value the game may set is exactly
        /// one a save may carry; an enum whose own default is "" (none chosen) takes "" back. A scope the bundle
        /// doesn't declare (another engine's, or one the game keeps), and an opaque one, are their owners' to check.
        /// </summary>
        public static void CheckHostWrite(FlowHost host, string scope, string name, ExprValue value, string sceneId)
        {
            string type = null; IReadOnlyList<string> values = null, stages = null; ExprValue def = null;
            bool found = false;
            if (scope == "patter" || scope == "scene")
            {
                var props = scope == "patter" ? host.Bundle.Properties
                    : sceneId != null && host.Bundle.Scenes.TryGetValue(sceneId, out var scene) ? scene.SceneProps : null;
                var d = props?.Find(p => p?.Name != null && p.Name.ToLowerInvariant() == name);
                if (d != null) { found = true; type = d.Type; values = d.Values; stages = d.Stages; def = d.Default; }
            }
            else
            {
                var spec = host.Bundle.ScopeRegistry?.Scopes?.Find(s => s != null && s.Token == scope);
                // An opaque scope declares no names: any name and value is the game's.
                if (spec == null || spec.Declarations == null) return;
                var d = spec.Declarations.Find(x => x?.Name != null && x.Name.ToLowerInvariant() == name);
                if (d != null) { found = true; type = d.Type; values = d.Values; stages = d.Stages; def = d.Default; }
            }
            string path = "@" + scope + "." + name;
            if (!found) throw new Exception($"no property at \"{path}\": the content declares no {path}");
            bool noneChosen = type == PropertyTypes.Enum && def != null && def.IsString && def.AsString == "";
            if (!ValueFit.Fits(type, values, stages, value, noneChosen))
                throw new Exception($"\"{path}\" takes {WhatItTakes(type, values, stages)}; {(value == null ? "null" : value.ToJsonString())} doesn't fit");
        }

        /// <summary>What a declared property takes, in words, for a refused write.</summary>
        private static string WhatItTakes(string type, IReadOnlyList<string> values, IReadOnlyList<string> stages)
        {
            string Quoted(IReadOnlyList<string> xs) => string.Join(", ", (xs ?? new List<string>()).Select(x => ExprValue.Str(x).ToJsonString()));
            switch (type)
            {
                case "number": return "a number";
                case "boolean": return "true or false";
                case "enum": return $"one of {Quoted(values)}";
                case "flags": return values != null && values.Count > 0 ? $"a list of flags from {Quoted(values)}" : "a list of flags";
                case "quality": return $"one of its stages {Quoted(stages)}";
                default: return "text";
            }
        }

        // --- Quality ladders ---------------------------------------------------------

        /// <summary>The ladder of the quality <paramref name="refStr"/> names, or an EvalError when it isn't one.
        /// Without a flow, @scene is refused.</summary>
        public static List<string> LadderOf(FlowHost host, string refStr, FlowScopes flow = null)
        {
            var (scope, name) = Split(host, refStr, flow);
            var ladder = flow != null
                ? QualityLadder(host, scope, name, flow.SceneId(), flow.RegistryQualities())
                : QualityLadder(host, scope, name, null, (s, n) => host.Registry.ToEvalContext().Qualities?.Invoke(s, n));
            return ladder ?? throw new EvalError($"'{refStr}' is not a quality");
        }

        /// <summary>
        /// The stage ladder of `@scope.name` when it's a declared quality, else null. @scene reads the scene
        /// <paramref name="sceneId"/> (none when null). Any other scope's ladder is the registry's (another engine's
        /// `@story`, the game's `@world`), with the bundle's own host-scope declarations behind it for a game that
        /// registered `@world` undeclared. Names compare lowercase, as the compiler emits references.
        /// </summary>
        public static List<string> QualityLadder(FlowHost host, string scope, string name, string sceneId,
            Func<string, string, List<string>> registryQualities)
        {
            if (name == null) return null;
            var key = name.ToLowerInvariant();
            if (scope == "patter")
                return Ladders(host, "patter", () => host.PatterSharedDecls.Concat(host.PatterLocalDecls).Select(d => (d.Name, d.Type, d.Stages)), key);
            if (scope == "scene")
            {
                if (sceneId == null || !host.Bundle.Scenes.TryGetValue(sceneId, out var scene)) return null;
                return Ladders(host, "scene/" + sceneId, () => scene.SceneProps.Select(d => (d.Name, d.Type, d.Stages)), key);
            }
            return registryQualities?.Invoke(scope, name)
                ?? Ladders(host, "host/" + scope, () =>
                {
                    var spec = host.Bundle.ScopeRegistry?.Scopes?.Find(s => s != null && s.Token == scope);
                    return (spec?.Declarations ?? new List<HostScopeDecl>()).Select(d => (d.Name, d.Type, d.Stages));
                }, key);
        }

        /// <summary>The ladder of each declared quality in one set of declarations, by lowercased name (the first
        /// declaration of a name wins). Built once per set and kept on the host, since a comparison asks every time
        /// it runs.</summary>
        private static List<string> Ladders(FlowHost host, string cacheKey, Func<IEnumerable<(string Name, string Type, List<string> Stages)>> decls, string key)
        {
            if (!host.QualityLadders.TryGetValue(cacheKey, out var found))
            {
                found = new Dictionary<string, List<string>>();
                foreach (var d in decls())
                {
                    if (d.Type != "quality" || d.Name == null || d.Stages == null) continue;
                    var k = d.Name.ToLowerInvariant();
                    if (!found.ContainsKey(k)) found[k] = d.Stages;
                }
                host.QualityLadders[cacheKey] = found;
            }
            return found.TryGetValue(key, out var stages) ? stages : null;
        }

        /// <summary>-1, 0 or 1 as stage <paramref name="a"/> is below, at or above <paramref name="b"/>.</summary>
        public static int CompareStages(List<string> ladder, ExprValue a, ExprValue b)
        {
            try { return Stages.Compare(ladder, a, b); }
            catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
        }

        /// <summary>The stage after <paramref name="value"/>, staying on the top rung.</summary>
        public static string NextStage(List<string> ladder, ExprValue value)
        {
            try { return Stages.Next(ladder, value); }
            catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
        }

        /// <summary>The bags a state logger mounts: a @patter bag and one bag per scene, with the path each answers
        /// to in a log. A scene bag's log path names its scene ("@scene:&lt;sceneId&gt;."), since a log spans
        /// scenes.</summary>
        public static List<LogMount> LogMounts(PropertyBag patter, string patterPrefix, Dictionary<string, PropertyBag> sceneBags, string flowPrefix)
        {
            var mounts = new List<LogMount> { new LogMount { Bag = patter, PathPrefix = patterPrefix } };
            foreach (var pair in sceneBags)
                mounts.Add(new LogMount { Bag = pair.Value, PathPrefix = $"{flowPrefix}@scene:{pair.Key}." });
            return mounts;
        }
    }
}
