// Addresses and refs: a scene or block address to its internal id, and a property ref to its scope and name.
// One rule each, used by OpenFlow, Goto, and every engine lookup alike.

using System;
using System.Collections.Generic;

namespace Patterkit.Patterplay
{
    internal static class Addresses
    {
        /// <summary>A scene address to its internal id: its gameId first, then its internal id; null when neither.</summary>
        public static string ResolveScene(FlowHost host, string r)
        {
            if (host.SceneGameIdToId.TryGetValue(r, out var id)) return id;
            return host.Bundle.Scenes.ContainsKey(r) ? r : null;
        }

        /// <summary>A block address, always within a scene: its gameId there first, then the internal id of a block
        /// in that scene; null when neither. A real block of another scene does not resolve.</summary>
        public static string ResolveBlock(FlowHost host, string sceneId, string r)
        {
            if (host.BlockGameIdToId.TryGetValue(sceneId, out var m) && m.TryGetValue(r, out var id)) return id;
            return host.BlockToScene.TryGetValue(r, out var owner) && owner == sceneId ? r : null;
        }

        /// <summary>OpenFlow's address as internal ids, or a throw when it doesn't resolve. With a scene, the block is
        /// scene-scoped exactly as Flow.Goto resolves it. With no scene, the block is an internal id from any scene.
        /// Neither: the bundle's first scene.</summary>
        public static (string sceneId, string blockId) ResolveOpenAddress(FlowHost host, string scene, string block)
        {
            if (scene != null)
            {
                string sceneId = ResolveScene(host, scene);
                if (sceneId == null) throw new Exception($"unknown scene: {scene}");
                if (block == null) return (sceneId, null);
                string blockId = ResolveBlock(host, sceneId, block);
                if (blockId == null) throw new Exception($"unknown block: {block}");
                return (sceneId, blockId);
            }
            if (block != null)
            {
                if (!host.BlockToScene.ContainsKey(block)) throw new Exception($"unknown block: {block}");
                return (null, block);
            }
            if (host.Bundle.Scenes.Count == 0) throw new Exception("no scenes in bundle");
            return (null, null);
        }

        /// <summary>A scene reference for a lookup: resolved by the address rule, an unknown one passed through, for
        /// the caller to find nothing.</summary>
        public static string LookupScene(FlowHost host, string r)
        {
            if (r == null) return null;
            return ResolveScene(host, r) ?? r;
        }

        /// <summary>A block reference for a lookup, within its scene. With no scene, only an internal id resolves,
        /// since a block's gameId is only unique within its scene.</summary>
        public static string LookupBlock(FlowHost host, string sceneId, string r)
        {
            if (r == null) return null;
            if (sceneId == null) return r;
            return ResolveBlock(host, sceneId, r);
        }

        /// <summary>A scene's host-facing address (gameId) by internal id, or null if unknown.</summary>
        public static string SceneAddress(FlowHost host, string sceneId)
            => host.Bundle.Scenes.TryGetValue(sceneId, out var scene) ? EffectiveGameId(scene.GameId, scene.Name) : null;

        /// <summary>A block's host-facing address (gameId) by internal id, or null if unknown.</summary>
        public static string BlockAddress(FlowHost host, string blockId)
            => host.BlockById.TryGetValue(blockId, out var block) ? EffectiveGameId(block.GameId, block.Name) : null;

        /// <summary>A node's address: its gameId when it sets one, else its name made into one.</summary>
        public static string EffectiveGameId(string gameId, string name)
        {
            var g = gameId?.Trim();
            return !string.IsNullOrEmpty(g) ? g : GameIdify(name);
        }

        /// <summary>A name as a gameId: lower case, apostrophes dropped, and every run of other characters a
        /// single hyphen.</summary>
        public static string GameIdify(string text)
        {
            string s = (text ?? "").ToLowerInvariant();
            var sb = new System.Text.StringBuilder();
            foreach (char c in s)
            {
                if (c == '\'' || c == '’') continue;
                sb.Append((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' ? c : '-');
            }
            var parts = sb.ToString().Split(new[] { '-' }, StringSplitOptions.RemoveEmptyEntries);
            return string.Join("-", parts);
        }

        /// <summary>Split a property ref into scope and lowercase name against the registry's current tokens:
        /// `@scene`, a registered token, or a scope the content names for another engine; anything else is
        /// `@patter` (bare `@name` too). Another engine's scope is a scope even before that engine registers it, so
        /// a write to `@story.act` fails naming it rather than landing in @patter as `story.act`.</summary>
        public static (string scope, string name) SplitHostRef(FlowHost host, string refStr)
            => SplitRef(refStr, t => t == "scene" || host.Registry.Has(t)
                || (host.Bundle.ExternalScopes != null && host.Bundle.ExternalScopes.Contains(t)));

        /// <summary>Split a ref ("@name" / "@scope.name") into (scope, lowercased name).</summary>
        private static (string scope, string name) SplitRef(string refStr, Func<string, bool> isScope)
        {
            var body = refStr.StartsWith("@") ? refStr.Substring(1) : refStr;
            var parts = body.Split('.');
            if (parts.Length == 2 && isScope(parts[0])) return (parts[0], parts[1].ToLowerInvariant());
            return ("patter", string.Join(".", parts).ToLowerInvariant());
        }
    }
}
