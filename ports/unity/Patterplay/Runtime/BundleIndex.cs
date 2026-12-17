// Indexes over a bundle's structure, and copies of what a game is handed from it.

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    /// <summary>The engine's lookups by id and by address.</summary>
    internal sealed class SceneIndexes
    {
        public readonly Dictionary<string, Node> NodeIndex = new Dictionary<string, Node>();
        public readonly Dictionary<string, string> BlockToScene = new Dictionary<string, string>();
        public readonly Dictionary<string, Block> BlockById = new Dictionary<string, Block>();
        public readonly Dictionary<string, string> SceneGameIdToId = new Dictionary<string, string>();
        public readonly Dictionary<string, Dictionary<string, string>> BlockGameIdToId = new Dictionary<string, Dictionary<string, string>>();
    }

    internal static class BundleIndex
    {
        public static SceneIndexes BuildSceneIndexes(Bundle bundle)
        {
            var ix = new SceneIndexes();
            foreach (var kv in bundle.Scenes)
            {
                string sceneId = kv.Key; var scene = kv.Value;
                ix.SceneGameIdToId[Addresses.EffectiveGameId(scene.GameId, scene.Name)] = sceneId;
                var blockAddrs = new Dictionary<string, string>();
                foreach (var block in scene.Blocks)
                {
                    ix.BlockToScene[block.Id] = sceneId;
                    ix.BlockById[block.Id] = block;
                    blockAddrs[Addresses.EffectiveGameId(block.GameId, block.Name)] = block.Id;
                    WalkNodes(block.Children, n => ix.NodeIndex[n.Id] = n);
                }
                ix.BlockGameIdToId[sceneId] = blockAddrs;
            }
            return ix;
        }

        /// <summary>Each option of a choice, by its id, to the id of the choice it belongs to.</summary>
        public static Dictionary<string, string> BuildOptionChoice(Bundle bundle)
        {
            var index = new Dictionary<string, string>();
            foreach (var scene in bundle.Scenes.Values)
                foreach (var block in scene.Blocks)
                    WalkNodes(block.Children, n =>
                    {
                        if (n.IsGroup && n.Selector == "choice" && n.Children != null)
                            foreach (var option in n.Children) index[option.Id] = n.Id;
                    });
            return index;
        }

        /// <summary>Every beat by its id: each snippet's beats and each option's prompt, for Flow.StepFor.</summary>
        public static Dictionary<string, Beat> BuildBeatIndex(Bundle bundle)
        {
            var index = new Dictionary<string, Beat>();
            foreach (var scene in bundle.Scenes.Values)
                foreach (var block in scene.Blocks)
                    WalkNodes(block.Children, n =>
                    {
                        if (n.IsGroup) { if (n.Prompt != null) index[n.Prompt.Id] = n.Prompt; return; }
                        foreach (var beat in n.Beats ?? new List<Beat>()) index[beat.Id] = beat;
                    });
            return index;
        }

        /// <summary>Visit every node under <paramref name="nodes"/>, depth-first in authored order.</summary>
        public static void WalkNodes(List<Node> nodes, Action<Node> visit)
        {
            foreach (var n in nodes ?? new List<Node>())
            {
                visit(n);
                if (n.IsGroup && n.Children != null) WalkNodes(n.Children, visit);
            }
        }

        /// <summary>A container's children, whether it's a block or a run group; null if the id has gone.</summary>
        public static List<Node> ChildrenOf(FlowHost host, string containerId)
        {
            if (host.BlockById.TryGetValue(containerId, out var block)) return block.Children;
            if (host.NodeIndex.TryGetValue(containerId, out var node) && node.IsGroup) return node.Children;
            return null;
        }

        /// <summary>A node's accumulated tags as a copy, or null when it has none: the index is shared by every
        /// engine on the bundle.</summary>
        public static List<string> TagsOrNull(FlowHost host, string id)
            => host.TagIndex.TryGetValue(id, out var t) && t.Count > 0 ? new List<string>(t) : null;

        /// <summary>A node's gameData as the game's own copy, present only when it sets any.</summary>
        public static GameData GameDataOrNull(GameData gd) => gd != null && gd.Count > 0 ? GameDataHelpers.CopyGameData(gd) : null;

        /// <summary>A node's Patter extension values, present only when it has any.</summary>
        public static OrderedMap<string, OrderedMap<string, object>> ExtensionsOrNull(OrderedMap<string, OrderedMap<string, object>> ext)
            => ext != null && ext.Count > 0 ? ext : null;
    }
}
