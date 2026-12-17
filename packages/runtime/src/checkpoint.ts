// Checkpoints. While one is open, each piece of state records how to undo its own change in the journal
// (a value, a count, a cursor), never a copy of everything, so a checkpoint costs what the steps inside it do.
// Every helper here does nothing when no checkpoint is open (`journal` is null).

import type { PropertyBag, ScopeRegistry } from "@wildwinter/scoperegistry";
import type { ScalarValue } from "@wildwinter/expr";
import type { Flow } from "./flow.js";

/** What an open checkpoint records: how to undo each change, newest last. */
export interface Journal {
  undo: Array<() => void>;
  /** Flows already snapshotted (or opened inside the checkpoint, so closed on rollback). */
  flows: Set<Flow>;
  /** Flows opened inside the checkpoint. */
  opened: Set<Flow>;
  /** Selector cursors already copied: shared ones by group id, a flow's own in `flowSelectors`. */
  selectors: Set<string>;
  flowSelectors: Map<Flow, Set<string>>;
}

/** An open checkpoint, from {@link Engine.checkpoint}. Opaque: hand it back to `rollback` or `commit`. */
export class Checkpoint {
  /** @internal */
  constructor(readonly journal: Journal) {}
}

export function openJournal(): Journal {
  return { undo: [], flows: new Set(), opened: new Set(), selectors: new Set(), flowSelectors: new Map() };
}

/** Run every undo, newest first. */
export function rollBack(journal: Journal): void {
  const undo = journal.undo;
  for (let i = undo.length - 1; i >= 0; i--) undo[i]!();
}

/** Let go of what a closed checkpoint recorded, so a handle the game keeps holds nothing. */
export function forgetJournal(journal: Journal): void {
  journal.undo = [];
  journal.flows.clear();
  journal.opened.clear();
  journal.selectors.clear();
  journal.flowSelectors.clear();
}

/** Record how to undo a change. */
export function onRollback(journal: Journal | null, undo: () => void): void {
  if (journal) journal.undo.push(undo);
}

/** Before a change, record how to put back the value `read` gives now (nothing when it gives none). */
export function recordValue<T>(journal: Journal | null, read: () => T | undefined, restore: (prev: T) => void): void {
  if (!journal) return;
  const prev = read();
  if (prev !== undefined) journal.undo.push(() => restore(prev));
}

/** Before a write to `bag`, record how to put back its current value of `name`. */
export function recordBagValue(journal: Journal | null, bag: PropertyBag, name: string): void {
  recordValue(journal, () => bag.get(name), (prev) => bag.set(name, prev));
}

/** Before a change to `map`, record how to put back its entry for `key` (or remove it, if it has none). */
export function recordMapEntry<K, V>(journal: Journal | null, map: Map<K, V>, key: K): void {
  if (!journal) return;
  const had = map.has(key);
  const prev = map.get(key);
  journal.undo.push(() => { if (had) map.set(key, prev!); else map.delete(key); });
}

/** Write a registry value, then record how to put the old one back (with host authority). Recorded only once
 *  the write lands: a write a read-only scope refused never happened, so has nothing to undo. */
export function setRecorded(journal: Journal | null, registry: ScopeRegistry, scope: string, name: string, value: ScalarValue, asGame: boolean): void {
  const prev = journal ? registry.get(scope, name) : undefined;
  registry.set(scope, name, value, asGame ? { host: true } : undefined);
  if (journal && prev !== undefined) journal.undo.push(() => registry.set(scope, name, prev, { host: true }));
}

/** A flow opened inside the checkpoint: it needs no snapshot, and its bags may be made and dropped freely.
 *  `undo`, when given, is how a rollback forgets it. */
export function recordOpenedFlow(journal: Journal | null, flow: Flow, undo?: () => void): void {
  if (!journal) return;
  journal.flows.add(flow);
  journal.opened.add(flow);
  if (undo) journal.undo.push(undo);
}

/** The selector cursors the checkpoint has already copied: the shared ones, or `flow`'s own. */
export function copiedSelectors(journal: Journal, flow: Flow, shared: boolean): Set<string> {
  if (shared) return journal.selectors;
  let seen = journal.flowSelectors.get(flow);
  if (!seen) { seen = new Set(); journal.flowSelectors.set(flow, seen); }
  return seen;
}
