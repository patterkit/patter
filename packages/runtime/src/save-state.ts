// Save state: a flow's cursor as a snapshot, and back again against the bundle now loaded. A save keeps what
// isn't a property (cursors, PRNGs, visits, selectors); property values are the registry's.
//
// Against an edited bundle, a place that has gone resumes at the nearest safe point (content drift, §9.8):
// each restore step says what it found gone as a `Drift`, which the flow reports once its bags are back.

import { SAVE_VERSION } from "@patterkit/model";
import type { FlowCursor, FlowSnapshot, SaveGame, SaveGameV3, SavedChoicePrompt, SelectorSnapshot, StackFrame, LineBeat, TextBeat, CompiledSnippet } from "@patterkit/model";
import { childrenOf, copyGameData, optionChoiceFor } from "./bundle-index.js";
import { authoredPromptOf, padOf, speakerLabelOf } from "./steps.js";
import type { ChoiceState, Drift, FlowHost, PendingOption, SelectableNode, SelectorState } from "./flow-host.js";
import type { ChoicePrompt } from "./types.js";

/** A prompt waiting to be replayed (`replayPromptOnChoose`): the chosen option's authored prompt beat, and the
 *  prompt as the choice showed it. `shown` is missing only after loading a save from before saves carried it. */
export interface PendingPrompt { beat: LineBeat | TextBeat; shown?: ChoicePrompt }

/** The parts of a flow a snapshot is made of. */
export interface CursorState {
  rngState: number;
  visitCounts: Map<string, number>;
  flowEnded: boolean;
  ranDry: string | null;
  currentSceneId: string | null;
  stack: StackFrame[];
  activeSnippet: CompiledSnippet | null;
  beatIndex: number;
  pendingChoice: ChoiceState | null;
  pendingPrompt: PendingPrompt | null;
  pendingPromptOwnerId: string | null;
  selectors: Map<string, SelectorState>;
}

// --- Checking before loading -----------------------------------------------------

/** Throw unless a save is one this engine reads (versions 3 and 4) with its flows in place. */
export function checkSave(save: SaveGame | SaveGameV3): void {
  const version: unknown = (save as { version?: unknown }).version;
  if (version !== 3 && version !== SAVE_VERSION) throw new Error(`unsupported save version: ${String(version)}`);
  const flows: unknown = (save as { flows?: unknown }).flows;
  if (typeof flows !== "object" || flows === null || Array.isArray(flows)) throw new Error("malformed save: no flows");
}

/** Throw unless a captured flow state is one this engine reads, with its cursor in place. */
export function checkFlowState(state: object): void {
  const version: unknown = (state as { version?: unknown }).version;
  if (version !== 3 && version !== SAVE_VERSION) throw new Error(`unsupported flow state version: ${String(version)}`);
  const cursor: unknown = (state as { cursor?: unknown }).cursor;
  if (typeof cursor !== "object" || cursor === null) throw new Error("malformed flow state: no cursor");
}

// --- Snapshot --------------------------------------------------------------------

/** A flow's snapshot. Each frame is stamped with the id of the child it runs next (`nextId`) and the next
 *  beat is named by id, so a restore against an edited bundle finds its place by id rather than by index. A
 *  frame an option's content runs in carries its choice (`choiceId`), to offer again if the option has gone. */
export function snapshotOf(host: FlowHost, s: CursorState): FlowSnapshot {
  const choices = optionChoiceFor(host.bundle);
  const beatId = s.activeSnippet?.beats?.[s.beatIndex]?.id;
  return {
    rngState: s.rngState,
    visits: Object.fromEntries(s.visitCounts),
    cursor: {
      flowEnded: s.flowEnded,
      ...(s.ranDry !== null ? { ranDry: s.ranDry } : {}),
      currentSceneId: s.currentSceneId,
      stack: s.stack.map((f) => {
        const next = childrenOf(host, f.containerId)?.[f.index];
        const choiceId = choices.get(f.containerId);
        return { ...f, ...(next ? { nextId: next.id } : {}), ...(choiceId !== undefined ? { choiceId } : {}) };
      }),
      activeSnippetId: s.activeSnippet?.id ?? null,
      ...(beatId !== undefined ? { beatId } : {}),
      // Which options, never their text: a prompt is built again in the language in use when it's delivered.
      pendingChoice: s.pendingChoice
        ? { groupId: s.pendingChoice.groupId, options: s.pendingChoice.options.map((o) => ({
            id: o.id, eligible: o.eligible, ...(o.gameData !== undefined ? { gameData: copyGameData(o.gameData) } : {}),
          })) }
        : null,
      pendingPromptOwnerId: s.pendingPromptOwnerId,
      ...(s.pendingPrompt?.shown ? { pendingPrompt: savedPrompt(s.pendingPrompt.shown) } : {}),
      selectors: serialiseSelectors(s.selectors),
    },
  };
}

/** A prompt as a save carries it: the set fields only (a field set to "" included), never an `undefined`. */
function savedPrompt(p: ChoicePrompt): SavedChoicePrompt {
  const out: SavedChoicePrompt = { kind: p.kind, text: p.text };
  if (p.character !== undefined) out.character = p.character;
  if (p.characterName !== undefined) out.characterName = p.characterName;
  if (p.direction !== undefined) out.direction = p.direction;
  if (p.qualifier !== undefined) out.qualifier = p.qualifier;
  if (p.qualifierName !== undefined) out.qualifierName = p.qualifierName;
  if (p.speakerLabel !== undefined) out.speakerLabel = p.speakerLabel;
  if (typeof p.padAfter === "number") out.padAfter = p.padAfter;
  return out;
}

export function serialiseSelectors(map: Map<string, SelectorState>): Record<string, SelectorSnapshot> {
  const out: Record<string, SelectorSnapshot> = {};
  for (const [id, st] of map) {
    const v: SelectorSnapshot = {};
    if (st.seq !== undefined) v.seq = st.seq;
    if (st.bag) v.bag = [...st.bag];
    if (st.last !== undefined) v.last = st.last;
    out[id] = v;
  }
  return out;
}

export function deserialiseSelectors(rec: Record<string, SelectorSnapshot> | undefined): Map<string, SelectorState> {
  const map = new Map<string, SelectorState>();
  for (const [id, v] of Object.entries(rec ?? {})) {
    const st: SelectorState = {};
    if (v.seq !== undefined) st.seq = v.seq;
    if (v.bag) st.bag = [...v.bag];
    if (v.last !== undefined) st.last = v.last;
    map.set(id, st);
  }
  return map;
}

// --- Restore, step by step ----------------------------------------------------------

/** Re-bind each saved frame to the current bundle: by the saved next-child id when it's still there, else by
 *  the raw index. A frame whose option has gone, with its choice still there, ends the stack: the choice is
 *  offered again. */
export function restoreStack(host: FlowHost, c: FlowCursor): { stack: StackFrame[]; drift: Drift | null } {
  const stack: StackFrame[] = [];
  for (const f of c.stack) {
    const { nextId, choiceId, ...frame } = f;
    const children = childrenOf(host, frame.containerId);
    const choice = !children && choiceId !== undefined ? host.nodeIndex.get(choiceId) : undefined;
    if (choice?.type === "group" && choice.selector === "choice") {
      return { stack, drift: { node: c.activeSnippetId ?? c.pendingChoice?.groupId ?? frame.containerId, instead: `option ${frame.containerId} has gone, so choice ${choice.id} is offered again`, reoffer: choice } };
    }
    const at = nextId !== undefined ? children?.findIndex((ch) => ch.id === nextId) ?? -1 : -1;
    stack.push(at >= 0 ? { ...frame, index: at } : { ...frame });
  }
  return { stack, drift: null };
}

/** The snippet being delivered. A gone snippet is skipped (play carries on from the stack); a gone next beat
 *  in a surviving snippet finishes it (its onExit and jump run), so nothing plays twice. A version 3 save names
 *  the beat by its raw index. */
export function restoreActiveSnippet(host: FlowHost, c: FlowCursor): { activeSnippet: CompiledSnippet | null; beatIndex: number; drift?: Drift } {
  if (c.activeSnippetId === null) return { activeSnippet: null, beatIndex: 0 };
  const node = host.nodeIndex.get(c.activeSnippetId);
  if (!node || node.type !== "snippet") {
    return { activeSnippet: null, beatIndex: 0, drift: { node: c.activeSnippetId, instead: `snippet ${c.activeSnippetId} has gone, so play carries on after it` } };
  }
  const beats = node.beats ?? [];
  if (c.beatId === undefined) return { activeSnippet: node, beatIndex: c.beatIndex ?? beats.length }; // none saved once every beat is delivered
  const at = beats.findIndex((b) => b.id === c.beatId);
  if (at >= 0) return { activeSnippet: node, beatIndex: at };
  return { activeSnippet: node, beatIndex: beats.length, drift: { node: c.activeSnippetId, instead: `beat ${c.beatId} has gone from snippet ${c.activeSnippetId}, so the snippet ends there` } };
}

/** The pending choice, its saved option set replayed as it was: deriving it again would re-evaluate conditions
 *  (drawing from the PRNG twice) and could change the choice under the player. Options gone from the bundle are
 *  dropped; a choice with none left is offered again if its group is still there, or dissolves. */
export function restorePendingChoice(host: FlowHost, c: FlowCursor): { pendingChoice: ChoiceState | null; drift?: Drift } {
  if (c.pendingChoice === null) return { pendingChoice: null };
  const byId = new Map<string, SelectableNode>();
  const options: PendingOption[] = [];
  for (const o of c.pendingChoice.options) {
    const node = host.nodeIndex.get(o.id);
    if (!node) continue;
    byId.set(o.id, node);
    options.push({ id: o.id, eligible: o.eligible, ...(o.gameData !== undefined ? { gameData: o.gameData } : {}) });
  }
  if (options.length > 0) return { pendingChoice: { groupId: c.pendingChoice.groupId, options, byId, shown: new Map() } };
  const group = host.nodeIndex.get(c.pendingChoice.groupId);
  return {
    pendingChoice: null,
    drift: group?.type === "group" && group.selector === "choice"
      ? { node: c.pendingChoice.groupId, instead: `none of choice ${group.id}'s options is left, so it's offered again`, reoffer: group }
      : { node: c.pendingChoice.groupId, instead: `choice ${c.pendingChoice.groupId} has gone, so play carries on after it` },
  };
}

/** A prompt still to be replayed, from a save taken between `choose()` and the next `advance()`: the chosen
 *  option's authored prompt found again by its owner, shown as the save carries it. A save from before it
 *  carried the prompt has only the owner, and the beat is resolved when delivered. Dropped when the option has
 *  gone or has no authored prompt. */
export function restorePendingPrompt(host: FlowHost, c: FlowCursor): { pendingPrompt: PendingPrompt | null; pendingPromptOwnerId: string | null } {
  const ownerId = c.pendingPromptOwnerId ?? null;
  if (!ownerId) return { pendingPrompt: null, pendingPromptOwnerId: ownerId };
  const owner = host.nodeIndex.get(ownerId);
  const beat = owner ? authoredPromptOf(owner) : undefined;
  if (!beat) return { pendingPrompt: null, pendingPromptOwnerId: null };
  const saved = c.pendingPrompt;
  // A save from before prompts carried a speaker's label works it out again.
  const label = saved?.kind === "line" && saved.speakerLabel === undefined ? speakerLabelOf(host, saved.character, saved.qualifier) : undefined;
  const shown = saved ? { shown: { ...saved, padAfter: saved.padAfter ?? padOf(host, beat.id), ...(label !== undefined ? { speakerLabel: label } : {}) } } : {};
  return { pendingPrompt: { beat, ...shown }, pendingPromptOwnerId: ownerId };
}
