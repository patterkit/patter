// How a `sequence` picks among its eligible children: in order, shuffled, or by Best match. Each picker reads
// and moves the group's cursor (`SelectorState`), shared across flows or the flow's own.

import type { Journal } from "./checkpoint.js";
import type { SelectableNode, SelectorState } from "./flow-host.js";

/** The group's cursor in `map`, made if missing. Inside a checkpoint, the first time it sees a cursor
 *  (`copied` says which it has) it records a copy to put back. */
export function cursorFor(map: Map<string, SelectorState>, id: string, journal: Journal | null, copied: Set<string> | undefined): SelectorState {
  if (journal && copied && !copied.has(id)) {
    copied.add(id);
    const was = map.get(id);
    const copy = was ? { ...was, ...(was.bag ? { bag: [...was.bag] } : {}) } : undefined;
    journal.undo.push(() => { if (copy) map.set(id, copy); else map.delete(id); });
  }
  let st = map.get(id);
  if (!st) { st = {}; map.set(id, st); }
  return st;
}

/** `order: "sequential"`: walk the children in authored order. `repeat` cycles, `stick` holds the last,
 *  `once` gives nothing after one pass. */
export function pickSequential(eligible: SelectableNode[], exhaust: string, st: SelectorState): SelectableNode | null {
  const len = eligible.length;
  const n = st.seq ?? 0;
  st.seq = n + 1;
  if (exhaust === "repeat") return eligible[n % len]!;
  if (n < len) return eligible[n]!;
  if (exhaust === "stick") return eligible[len - 1]!;
  return null;
}

/**
 * `order: "shuffle"`: draw without replacement (a bag), never repeating the previous pick across a reshuffle
 * when another is drawable. `stick` holds the last authored child back as the permanent terminal; `once` stops
 * after one pass; `repeat` reshuffles. The bag was filled from the children eligible then, so only those still
 * eligible now are drawn; when none is, the pass is over.
 */
export function pickShuffle(eligible: SelectableNode[], exhaust: string, st: SelectorState, rng: () => number): SelectableNode | null {
  const len = eligible.length;
  const stick = exhaust === "stick";
  const fill = (): string[] => (stick ? eligible.slice(0, len - 1) : eligible).map((c) => c.id);
  const eligibleIds = new Set(eligible.map((c) => c.id));

  if (st.bag === undefined) st.bag = fill();
  if (!st.bag.some((id) => eligibleIds.has(id))) {
    if (exhaust === "once") return null;
    if (stick) { const last = eligible[len - 1]!; st.last = last.id; return last; }
    st.bag = fill(); // repeat: reshuffle
    if (st.bag.length === 0) return null;
  }

  const pool = st.bag.filter((id) => eligibleIds.has(id));
  const id = pool[drawAvoiding(pool.length, st.last !== undefined && pool.length > 1 ? pool.indexOf(st.last) : -1, rng)]!;
  st.bag.splice(st.bag.indexOf(id), 1);
  st.last = id;
  return eligible.find((c) => c.id === id)!;
}

/**
 * `order: "specificity"` (**Best match**): score every eligible child by how specifically its condition fits
 * the current state (`score`), keep the top tier, and break ties with the seeded PRNG, never repeating the
 * previous pick. A child with no condition scores 0: the filler that wins only when nothing more specific is
 * eligible. `repeat` re-scores the full set every draw; `once` uses each pick up, sliding down to less specific
 * lines and then nothing; `stick` does the same but holds its final pick.
 */
export function pickSpecificity(eligible: SelectableNode[], exhaust: string, st: SelectorState, rng: () => number,
  score: (node: SelectableNode) => number): SelectableNode | null {
  let pool = eligible;
  if (exhaust !== "repeat") {
    if (st.bag === undefined) st.bag = eligible.map((c) => c.id);
    const remaining = new Set(st.bag);
    pool = eligible.filter((c) => remaining.has(c.id));
    if (pool.length === 0) {
      return exhaust === "stick" && st.last !== undefined
        ? eligible.find((c) => c.id === st.last) ?? null // hold the last pick if still eligible
        : null;
    }
  }

  let best = -1;
  const scored = pool.map((c) => { const s = score(c); if (s > best) best = s; return { c, s }; });
  const tier = scored.filter((x) => x.s === best).map((x) => x.c);

  // A lone top-tier child is picked without a draw, so a clear winner consumes no randomness.
  const pick = tier.length === 1
    ? tier[0]!
    : tier[drawAvoiding(tier.length, st.last !== undefined ? tier.findIndex((c) => c.id === st.last) : -1, rng)]!;

  if (exhaust !== "repeat") st.bag = st.bag!.filter((id) => id !== pick.id);
  st.last = pick.id;
  return pick;
}

/** A random index below `length`, never `avoid` (when it's an index). */
function drawAvoiding(length: number, avoid: number, rng: () => number): number {
  let i = Math.floor(rng() * (avoid >= 0 ? length - 1 : length));
  if (avoid >= 0 && i >= avoid) i++;
  return i;
}
