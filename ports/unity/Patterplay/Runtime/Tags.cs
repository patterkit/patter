// Author tags. A node's accumulated tags are its own and every ancestor's, outermost first (scene, block, groups,
// snippet, beat), deduped. They depend only on where a node sits, so they're indexed once, by id.

using System.Collections.Generic;

namespace Patterkit.Patterplay
{
    internal static class Tags
    {
        /// <summary>Every node id (scene, block, group, snippet, beat, prompt beats included) to its accumulated
        /// tags; an empty list when there are none anywhere up the chain.</summary>
        public static Dictionary<string, List<string>> BuildTagIndex(Bundle bundle)
        {
            var index = new Dictionary<string, List<string>>();
            foreach (var kv in bundle.Scenes)
            {
                var sceneTags = Dedupe(kv.Value.Tags, null);
                index[kv.Key] = sceneTags;
                foreach (var block in kv.Value.Blocks)
                {
                    var blockTags = Dedupe(block.Tags, sceneTags);
                    index[block.Id] = blockTags;
                    IndexNodes(block.Children, blockTags, index);
                }
            }
            return index;
        }

        private static void IndexNodes(List<Node> nodes, List<string> inherited, Dictionary<string, List<string>> index)
        {
            foreach (var n in nodes ?? new List<Node>())
            {
                var acc = Dedupe(n.Tags, inherited);
                index[n.Id] = acc;
                // An option's prompt beat is a beat like any other: its own tags plus the option's.
                if (n.IsGroup && n.Prompt != null) index[n.Prompt.Id] = Dedupe(n.Prompt.Tags, acc);
                if (n.IsGroup) IndexNodes(n.Children, acc, index);
                else foreach (var beat in n.Beats ?? new List<Beat>()) index[beat.Id] = Dedupe(beat.Tags, acc);
            }
        }

        /// <summary>Inherited then own tags, deduped, in first-seen order.</summary>
        private static List<string> Dedupe(List<string> own, List<string> inherited)
        {
            var seen = new HashSet<string>();
            var tags = new List<string>();
            if (inherited != null) foreach (var t in inherited) if (seen.Add(t)) tags.Add(t);
            if (own != null) foreach (var t in own) if (seen.Add(t)) tags.Add(t);
            return tags;
        }
    }
}
