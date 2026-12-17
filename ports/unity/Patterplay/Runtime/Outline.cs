// Static queries over the authored structure, for the Engine's outline, cast, tags, gameData, and extension
// methods. Nothing here plays: per-beat data is read at the source locale.

using System.Collections.Generic;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    internal static class Outline
    {
        /// <summary>Scenes, then blocks, then children (groups kept), then a snippet's beats.</summary>
        public static List<OutlineScene> Of(FlowHost host)
        {
            var outline = new List<OutlineScene>();
            foreach (var scene in host.Bundle.Scenes.Values)
            {
                var os = new OutlineScene
                {
                    Id = scene.Id,
                    GameId = Addresses.EffectiveGameId(scene.GameId, scene.Name),
                    Name = scene.Name,
                    GameData = BundleIndex.GameDataOrNull(scene.GameData),
                    Extensions = BundleIndex.ExtensionsOrNull(scene.Extensions),
                    Tags = BundleIndex.TagsOrNull(host, scene.Id),
                };
                foreach (var block in scene.Blocks)
                {
                    var ob = new OutlineBlock
                    {
                        Id = block.Id,
                        GameId = Addresses.EffectiveGameId(block.GameId, block.Name),
                        Name = block.Name,
                        GameData = BundleIndex.GameDataOrNull(block.GameData),
                        Extensions = BundleIndex.ExtensionsOrNull(block.Extensions),
                        Tags = BundleIndex.TagsOrNull(host, block.Id),
                    };
                    foreach (var n in block.Children) ob.Children.Add(OutlineNodeFor(host, n));
                    os.Blocks.Add(ob);
                }
                outline.Add(os);
            }
            return outline;
        }

        /// <summary>Every beat in document order, flattened through groups, with the scene, block, and snippet it's in.</summary>
        public static List<FlatBeat> BeatSequence(FlowHost host)
        {
            var seq = new List<FlatBeat>();
            foreach (var scene in host.Bundle.Scenes.Values)
                foreach (var block in scene.Blocks)
                    CollectBeats(host, block.Children, scene.Id, block.Id, seq);
            return seq;
        }

        private static void CollectBeats(FlowHost host, List<Node> nodes, string sceneId, string blockId, List<FlatBeat> into)
        {
            if (nodes == null) return;
            foreach (var n in nodes)
            {
                if (n.IsGroup) { CollectBeats(host, n.Children, sceneId, blockId, into); continue; }
                if (n.Beats == null) continue;
                foreach (var beat in n.Beats)
                    into.Add(new FlatBeat { SceneId = sceneId, BlockId = blockId, SnippetId = n.Id, Beat = BeatInfoFor(host, beat) });
            }
        }

        /// <summary>A node's outline entry: a group (selector, prompt, children) or a snippet (beats, jump).</summary>
        private static OutlineNode OutlineNodeFor(FlowHost host, Node n)
        {
            if (n.IsGroup)
            {
                var g = new OutlineNode
                {
                    Type = "group",
                    Id = n.Id,
                    Tags = BundleIndex.TagsOrNull(host, n.Id),
                    Selector = n.Selector,
                    Prompt = n.Prompt != null ? BeatInfoFor(host, n.Prompt) : null,
                    Children = new List<OutlineNode>(),
                };
                if (n.Children != null) foreach (var c in n.Children) g.Children.Add(OutlineNodeFor(host, c));
                return g;
            }
            var s = new OutlineNode
            {
                Type = "snippet",
                Id = n.Id,
                Tags = BundleIndex.TagsOrNull(host, n.Id),
                Beats = new List<BeatInfo>(),
            };
            if (n.Beats != null) foreach (var b in n.Beats) s.Beats.Add(BeatInfoFor(host, b));
            if (n.Jump != null) { s.JumpTo = n.Jump.To; s.JumpMode = n.Jump.Mode; }
            return s;
        }

        /// <summary>One beat's static data at the source locale: the same shape a delivered step carries.</summary>
        private static BeatInfo BeatInfoFor(FlowHost host, Beat beat)
        {
            var info = new BeatInfo { Id = beat.Id, Kind = beat.Kind };
            if (beat.Kind == "line")
            {
                info.Character = beat.Character;
                info.CharacterName = Steps.CharacterNameOf(host, beat.Character, source: true);
                info.Direction = beat.Direction;
                info.Qualifier = beat.Qualifier;
                info.QualifierName = Steps.QualifierNameOf(host, beat.Qualifier, source: true);
                info.SpeakerLabel = Steps.SpeakerLabelOf(host, beat.Character, beat.Qualifier, source: true);
            }
            if (beat.Kind == "line" || beat.Kind == "text")
            {
                // The resolved pause always, the beat's own only when it sets one.
                if (host.PadIndex.TryGetValue(beat.Id, out var pad)) { info.PadAfter = pad.Resolved; info.OwnPadAfter = pad.Own; }
                else info.PadAfter = Bundle.DefaultPadAfter;
                if (host.DefaultStrings.TryGetValue(beat.Id, out var src)) info.Text = src; // source, not interpolated
            }
            if (beat.GameData != null && beat.GameData.Count > 0) info.GameData = GameDataHelpers.CopyGameData(beat.GameData);
            info.Extensions = BundleIndex.ExtensionsOrNull(beat.Extensions);
            info.Tags = BundleIndex.TagsOrNull(host, beat.Id);
            return info;
        }

        // --- Cast ----------------------------------------------------------------------

        /// <summary>Every cast member the project declares, in authored order. A bundle with none, or a nameless member
        /// from a hand-edited bundle, gives an empty answer, not a throw.</summary>
        public static List<string> ProjectCast(FlowHost host)
        {
            var names = new List<string>();
            if (host.Bundle.Cast != null)
                foreach (var c in host.Bundle.Cast)
                    if (c != null && !string.IsNullOrEmpty(c.Name)) names.Add(c.Name);
            return names;
        }

        public static List<string> CastForScene(FlowHost host, string sceneRef)
        {
            var cast = new List<string>();
            var scene = SceneFor(host, sceneRef);
            if (scene == null) return cast;
            var seen = new HashSet<string>();
            foreach (var block in scene.Blocks) CollectCast(block.Children, seen, cast);
            return cast;
        }

        public static List<string> CastForBlock(FlowHost host, string sceneRef, string blockRef)
        {
            var cast = new List<string>();
            var block = BlockFor(host, sceneRef, blockRef);
            if (block == null) return cast;
            CollectCast(block.Children, new HashSet<string>(), cast);
            return cast;
        }

        /// <summary>The speakers under a run of nodes, in document order. A group's line prompt counts, before its
        /// children: it's spoken by someone.</summary>
        private static void CollectCast(List<Node> nodes, HashSet<string> seen, List<string> into)
        {
            if (nodes == null) return;
            foreach (var n in nodes)
            {
                if (n.IsGroup)
                {
                    if (n.Prompt != null && n.Prompt.Kind == "line" && !string.IsNullOrEmpty(n.Prompt.Character) && seen.Add(n.Prompt.Character))
                        into.Add(n.Prompt.Character);
                    CollectCast(n.Children, seen, into);
                    continue;
                }
                if (n.Beats == null) continue;
                foreach (var beat in n.Beats)
                    if (beat.Kind == "line" && !string.IsNullOrEmpty(beat.Character) && seen.Add(beat.Character))
                        into.Add(beat.Character);
            }
        }

        // --- Tags, gameData, and extensions by address ----------------------------------

        public static List<string> TagsForScene(FlowHost host, string sceneRef)
            => TagsCopy(host, Addresses.LookupScene(host, sceneRef));

        public static List<string> TagsForBlock(FlowHost host, string sceneRef, string blockRef)
            => TagsCopy(host, Addresses.LookupBlock(host, Addresses.LookupScene(host, sceneRef), blockRef));

        private static List<string> TagsCopy(FlowHost host, string id)
            => id != null && host.TagIndex.TryGetValue(id, out var t) ? new List<string>(t) : new List<string>();

        public static GameData GameDataForScene(FlowHost host, string sceneRef)
            => GameDataHelpers.CopyGameData(SceneFor(host, sceneRef)?.GameData) ?? new GameData();

        public static GameData GameDataForBlock(FlowHost host, string sceneRef, string blockRef)
            => GameDataHelpers.CopyGameData(BlockFor(host, sceneRef, blockRef)?.GameData) ?? new GameData();

        public static OrderedMap<string, OrderedMap<string, object>> ExtensionsForScene(FlowHost host, string sceneRef)
            => GameDataHelpers.CopyExtensions(SceneFor(host, sceneRef)?.Extensions);

        public static OrderedMap<string, OrderedMap<string, object>> ExtensionsForBlock(FlowHost host, string sceneRef, string blockRef)
            => GameDataHelpers.CopyExtensions(BlockFor(host, sceneRef, blockRef)?.Extensions);

        public static OrderedMap<string, OrderedMap<string, object>> ExtensionsForSnippet(FlowHost host, string snippetId)
            => GameDataHelpers.CopyExtensions(snippetId != null && host.NodeIndex.TryGetValue(snippetId, out var node) && node.IsSnippet ? node.Extensions : null);

        private static Scene SceneFor(FlowHost host, string sceneRef)
        {
            var id = Addresses.LookupScene(host, sceneRef);
            return id != null && host.Bundle.Scenes.TryGetValue(id, out var scene) ? scene : null;
        }

        private static Block BlockFor(FlowHost host, string sceneRef, string blockRef)
        {
            var id = Addresses.LookupBlock(host, Addresses.LookupScene(host, sceneRef), blockRef);
            return id != null && host.BlockById.TryGetValue(id, out var block) ? block : null;
        }
    }
}
