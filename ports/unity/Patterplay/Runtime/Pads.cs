// Line padding: the pause after a line or text beat, `padAfter`, in seconds. A beat without its own takes the
// nearest `PadAfterDefault` above it (snippet, then each group, innermost first, then block, then scene), else the
// project's, else Bundle.DefaultPadAfter. A snippet's last line or text beat can't be cut in on (what follows the
// seam isn't certain), so a negative value there is clamped to zero. An option's prompt resolves through its
// option and is never clamped (its reply is certain). It depends only on where a beat sits, so it's indexed once.

using System.Collections.Generic;

namespace Patterkit.Patterplay
{
    /// <summary>A line or text beat's pause: its own `padAfter` when it sets one, and the resolved one (always).</summary>
    internal struct BeatPad
    {
        public double? Own;
        public double Resolved;
    }

    internal static class Pads
    {
        public static Dictionary<string, BeatPad> BuildPadIndex(Bundle bundle)
        {
            var index = new Dictionary<string, BeatPad>();
            double projectDefault = Finite(bundle.PadAfterDefault) ?? Bundle.DefaultPadAfter;
            foreach (var scene in bundle.Scenes.Values)
            {
                double sceneDefault = Finite(scene.PadAfterDefault) ?? projectDefault;
                foreach (var block in scene.Blocks)
                    IndexPads(block.Children, Finite(block.PadAfterDefault) ?? sceneDefault, index);
            }
            return index;
        }

        private static void IndexPads(List<Node> nodes, double inherited, Dictionary<string, BeatPad> index)
        {
            foreach (var n in nodes ?? new List<Node>())
            {
                double def = Finite(n.PadAfterDefault) ?? inherited;
                if (n.IsGroup)
                {
                    if (n.Prompt != null) SetPad(n.Prompt, def, false, index);
                    IndexPads(n.Children, def, index);
                    continue;
                }
                // Only the snippet's last line or text beat is clamped; a game event doesn't count as one.
                var beats = n.Beats ?? new List<Beat>();
                int last = -1;
                for (int i = 0; i < beats.Count; i++) if (IsSpoken(beats[i])) last = i;
                for (int i = 0; i < beats.Count; i++)
                    if (IsSpoken(beats[i])) SetPad(beats[i], def, i == last, index);
            }
        }

        private static bool IsSpoken(Beat b) => b.Kind == "line" || b.Kind == "text";

        /// <summary>A pause value is used only when it's a finite number; anything else is absent and inherits.</summary>
        private static double? Finite(double? v) => v.HasValue && !double.IsNaN(v.Value) && !double.IsInfinity(v.Value) ? v : null;

        private static void SetPad(Beat beat, double inherited, bool clamp, Dictionary<string, BeatPad> index)
        {
            double? own = beat.Kind == "gameEvent" ? null : Finite(beat.PadAfter);
            double resolved = own ?? inherited;
            if (clamp && resolved < 0) resolved = 0;
            index[beat.Id] = new BeatPad { Own = own, Resolved = resolved };
        }
    }
}
