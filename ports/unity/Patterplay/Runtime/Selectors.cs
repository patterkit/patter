// How a `sequence` picks among its eligible children: in order, shuffled, or by Best match. Each picker reads and
// moves the group's cursor (SelectorState), shared across flows or the flow's own.

using System;
using System.Collections.Generic;
using System.Linq;

namespace Patterkit.Patterplay
{
    internal static class Selectors
    {
        /// <summary>The group's cursor in <paramref name="map"/>, made if missing. Inside a checkpoint, the first
        /// time it sees a cursor (<paramref name="copied"/> says which it has) it records a copy to put back.</summary>
        public static SelectorState CursorFor(Dictionary<string, SelectorState> map, string id, Journal journal, HashSet<string> copied)
        {
            if (journal != null && copied != null && copied.Add(id))
            {
                var copy = map.TryGetValue(id, out var was) ? was.Clone() : null;
                journal.Undo.Add(() => { if (copy != null) map[id] = copy; else map.Remove(id); });
            }
            if (!map.TryGetValue(id, out var st)) { st = new SelectorState(); map[id] = st; }
            return st;
        }

        /// <summary>`sequential`: walk the children in authored order. `repeat` cycles, `stick` holds the last,
        /// `once` gives nothing after one pass.</summary>
        public static Node PickSequential(List<Node> eligible, string exhaust, SelectorState st)
        {
            int len = eligible.Count;
            int n = st.Seq ?? 0;
            st.Seq = n + 1;
            if (exhaust == "repeat") return eligible[n % len];
            if (n < len) return eligible[n];
            if (exhaust == "stick") return eligible[len - 1];
            return null;
        }

        /// <summary>
        /// `shuffle`: draw without replacement (a bag), never repeating the previous pick when another is drawable.
        /// `stick` holds the last authored child back as the permanent terminal; `once` stops after one pass;
        /// `repeat` reshuffles. The bag was filled from the children eligible then, so only those still eligible now
        /// are drawn; when none is, the pass is over.
        /// </summary>
        public static Node PickShuffle(List<Node> eligible, string exhaust, SelectorState st, Func<double> rng)
        {
            int len = eligible.Count;
            bool stick = exhaust == "stick";
            Func<List<string>> fill = () => (stick ? eligible.Take(len - 1) : eligible).Select(c => c.Id).ToList();
            var eligibleIds = new HashSet<string>(eligible.Select(c => c.Id));

            if (st.Bag == null) st.Bag = fill();
            if (!st.Bag.Any(eligibleIds.Contains))
            {
                if (exhaust == "once") return null;
                if (stick) { var last = eligible[len - 1]; st.Last = last.Id; return last; }
                st.Bag = fill(); // repeat: reshuffle
                if (st.Bag.Count == 0) return null;
            }

            // The pool keeps the bag's order, so with every member still eligible a draw uses the PRNG as before.
            var pool = st.Bag.Where(eligibleIds.Contains).ToList();
            string pick = pool[DrawAvoiding(pool.Count, st.Last != null && pool.Count > 1 ? pool.IndexOf(st.Last) : -1, rng)];
            st.Bag.Remove(pick);
            st.Last = pick;
            return eligible.Find(c => c.Id == pick);
        }

        /// <summary>
        /// `specificity` (Best match): score every eligible child with <paramref name="score"/>, keep the top tier,
        /// and break ties with the seeded PRNG, never repeating the previous pick. A child with no condition scores 0:
        /// the filler. `repeat` re-scores the full set every draw; `once` uses each pick up, sliding down to less
        /// specific lines and then nothing; `stick` does the same but holds its final pick.
        /// </summary>
        public static Node PickSpecificity(List<Node> eligible, string exhaust, SelectorState st, Func<double> rng, Func<Node, int> score)
        {
            bool repeat = exhaust == "repeat";
            List<Node> pool;
            if (repeat) { pool = eligible; }
            else
            {
                if (st.Bag == null) st.Bag = eligible.Select(c => c.Id).ToList();
                pool = eligible.Where(c => st.Bag.Contains(c.Id)).ToList();
                if (pool.Count == 0)
                    return exhaust == "stick" && st.Last != null ? eligible.FirstOrDefault(c => c.Id == st.Last) : null;
            }

            int best = -1;
            var scores = new int[pool.Count];
            for (int k = 0; k < pool.Count; k++) { scores[k] = score(pool[k]); if (scores[k] > best) best = scores[k]; }
            var tier = new List<Node>();
            for (int k = 0; k < pool.Count; k++) if (scores[k] == best) tier.Add(pool[k]);

            // A lone top-tier child is picked without a draw, so a clear winner consumes no randomness.
            Node pick = tier.Count == 1
                ? tier[0]
                : tier[DrawAvoiding(tier.Count, st.Last != null ? tier.FindIndex(c => c.Id == st.Last) : -1, rng)];

            if (!repeat) st.Bag.Remove(pick.Id);
            st.Last = pick.Id;
            return pick;
        }

        /// <summary>A random index below <paramref name="length"/>, never <paramref name="avoid"/> (when it's an index).</summary>
        private static int DrawAvoiding(int length, int avoid, Func<double> rng)
        {
            int i = (int)Math.Floor(rng() * (avoid >= 0 ? length - 1 : length));
            if (avoid >= 0 && i >= avoid) i++;
            return i;
        }
    }
}
