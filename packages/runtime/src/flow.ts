// A Flow: one playable conversation. It has its own cursor, PRNG, visit counts, and selector cursors, and its
// own half of `@patter` and `@scene` (the not-shared properties); it shares everything else through the engine's
// FlowHost.
//
// A flow plays the select-one-child model (spec §4): a block runs its children in order; a group runs its
// selector (run, branch, sequence, or choice, which stops for the host); a snippet runs onEnter, delivers its
// beats, runs onExit, and follows its jump. Falling off the end ends the flow.

import { evaluate, deserialiseAst, makePrng, toUint32, stageIndex, compareStages, nextStage } from "@wildwinter/expr";
import type { ScalarValue, EvalContext, ExprNode } from "@wildwinter/expr";
import { matchedSpecificity as scoreSpecificity, type EvalTruthy } from "@wildwinter/expr/specificity";
import { defaultFor, PropertyBag } from "@wildwinter/scoperegistry";
import type { LogMount, ScopeResolver } from "@wildwinter/scoperegistry";
import { patterDialect, interpolate } from "@patterkit/model";
import type { CompiledScene, CompiledGroup, CompiledSnippet, CompiledEffect, Expression, Jump, StackFrame, FlowSnapshot } from "@patterkit/model";
import { resolveBlock, resolveScene } from "./addresses.js";
import { beatIndexFor, childrenOf, copyGameData, extensionsField } from "./bundle-index.js";
import { copiedSelectors, onRollback, recordBagValue, recordMapEntry } from "./checkpoint.js";
import { DecisionLog } from "./flow-host.js";
import type { ChoiceState, Drift, FlowHost, PendingOption, SelectableNode, SelectorState } from "./flow-host.js";
import { keys, OWNER } from "./keys.js";
import { ladderOf, readPatter, readProperty, readScene, qualityLadder, writeProperty } from "./properties.js";
import type { FlowScopes } from "./properties.js";
import { mountClaims } from "./scopes.js";
import { cursorFor, pickSequential, pickShuffle, pickSpecificity } from "./selectors.js";
import { deserialiseSelectors, restoreActiveSnippet, restorePendingChoice, restorePendingPrompt, restoreStack, snapshotOf } from "./save-state.js";
import type { PendingPrompt } from "./save-state.js";
import { authoredPromptOf, promptOf, replayedStep, stepOf, stripCaptionsFor } from "./steps.js";
import type { AdvanceToStopResult, ChoiceOption, GatePoint, LogEntry, PlayError, StepResult, TraceEvent } from "./types.js";

// Compiled expressions are immutable, so each one's AST is deserialised once, the first time it's evaluated.
const astCache = new WeakMap<Expression, ExprNode>();

export class Flow {
  readonly id: string;
  private readonly host: FlowHost;
  private rngState: number;

  // The cursor. `stack` is the continuation stack: each frame is a position within a block's (or run group's)
  // children; the top frame is the run in progress, lower ones are pending call returns. A snippet's beats are
  // delivered from `activeSnippet` and `beatIndex`.
  private started = false;
  private flowEnded = false;
  /** Closed by the engine (see `close()`). Terminal, unlike `flowEnded`: an ended flow is only out of
   *  content, and `goto` revives it. */
  private closed = false;
  /** The choice that last ran dry, while nothing has been delivered since: if the flow ends with it set, it
   *  ended because that choice ran dry. */
  private dryChoice: string | null = null;
  /** The choice whose running dry ended this flow, once it has (the `end` step's "ran-dry"); saved. */
  private ranDry: string | null = null;
  private currentSceneId: string | null = null;
  private stack: StackFrame[] = [];
  private activeSnippet: CompiledSnippet | null = null;
  private beatIndex = 0;
  private pendingChoice: ChoiceState | null = null;
  /** With `replayPromptOnChoose`, the chosen option's prompt, to deliver before its content. */
  private pendingPrompt: PendingPrompt | null = null;
  /** The chosen option that owns `pendingPrompt`, so a save taken before it's delivered can find it again. */
  private pendingPromptOwnerId: string | null = null;
  private selectors = new Map<string, SelectorState>();
  /** Per-node entry counts for this flow. */
  private visitCounts = new Map<string, number>();

  // This flow's halves of the two scopes, registered in the game's registry: the not-shared `@patter` globals
  // in `local`, and the not-shared `@scene` props in `sceneBags`, one per scene, kept across re-entries
  // (spec §7). The shared halves are the host's.
  private local: PropertyBag;
  private sceneBags = new Map<string, PropertyBag>();
  /** The registry keys this flow has registered (its globals and each scene bag). */
  private readonly registered = new Set<string>();

  /** What this flow adds to a property lookup (see properties.ts). */
  private readonly scopes: FlowScopes = {
    sceneId: () => this.currentSceneId,
    local: () => this.local,
    sceneBag: (sceneId, name) => this.sceneBagFor(sceneId, name),
    registryQualities: () => { this.context(); return this.registryQualities; },
  };

  // The eval context is built once and refreshed only when the registry's set of scopes moves (its
  // `revision`): each scope resolves live state when read, but another engine registering `@story` after this
  // flow opened must still be readable. `@patter` and `@scene` are this flow's merged views of both halves.
  private readonly evalCtx: EvalContext;
  private ctxRevision = -1;
  private registryQualities: EvalContext["qualities"];
  private readonly patterView: ScopeResolver = { get: (n) => readPatter(this.host, this.scopes, n) };
  private readonly sceneView: ScopeResolver = { get: (n) => readScene(this.scopes, n) };

  private readonly decisions = new DecisionLog<object>();

  constructor(id: string, host: FlowHost, seed: number) {
    this.id = id;
    this.host = host;
    this.rngState = toUint32(seed);
    this.local = this.newLocal(); // registered by begin() / restore()
    this.evalCtx = {
      scopes: {},
      host: {
        nextRandom: this.rng,
        visits: (id: string) => this.visitCounts.get(id) ?? 0,
        patterVisits: (id: string) => this.host.sharedVisits.get(id) ?? 0,
      },
      // Hands the evaluator a property's stage ladder, so ordering compares by position and advance() steps.
      // `@scene` declarations belong to whichever scene the flow is in at the time.
      qualities: (scope, name) => qualityLadder(this.host, scope, name, this.currentSceneId, this.registryQualities),
    };
  }

  // =========================================================================
  // Starting, moving, and closing
  // =========================================================================

  /** Begin this flow at a scene (and optionally a block within it), or at the project's start. The engine's
   *  own entry point (openFlow, and goto on an unstarted flow); a game calls {@link reset}.
   *  @internal */
  begin(sceneId?: string, blockId?: string): void {
    ({ sceneId, blockId } = this.startAddress(sceneId, blockId));
    // Starting resets this flow's bags, which a rollback can't put back: only a flow opened inside the
    // checkpoint may start in one.
    if (this.host.journal && !this.host.journal.opened.has(this)) throw new Error("a flow can't be started or reset while a checkpoint is open");
    // This flow's bags go, and so does anything a load left waiting for them.
    this.releaseBags(false);
    this.host.registry.discardParked(keys.flow(this.id));
    this.mountLocal();
    this.resetCursor();
    this.land(sceneId, blockId);
    this.settle();
  }

  /** With no address, the project's start when the bundle carries one (passed over when it names a scene or
   *  block the bundle doesn't have); else the address as given. */
  private startAddress(sceneId?: string, blockId?: string): { sceneId?: string; blockId?: string } {
    const start = this.host.bundle.start;
    if (sceneId !== undefined || blockId !== undefined || !start || !this.host.bundle.scenes[start.scene]) return { sceneId, blockId };
    const startBlock = start.block !== undefined && this.host.blockIndex.get(start.block)?.sceneId === start.scene ? start.block : undefined;
    return { sceneId: start.scene, blockId: startBlock };
  }

  /** Everything a start clears: the cursor, visits, and selector cursors. */
  private resetCursor(): void {
    this.selectors.clear();
    this.visitCounts.clear();
    this.stack = [];
    this.currentSceneId = null;
    this.flowEnded = false;
    this.dryChoice = null; this.ranDry = null;
    this.activeSnippet = null;
    this.beatIndex = 0;
    this.clearPending();
    this.started = true;
  }

  /** Enter the start: a block, or a scene's first block (the bundle's first scene when none is named). */
  private land(sceneId?: string, blockId?: string): void {
    if (blockId) {
      const loc = this.host.blockIndex.get(blockId);
      if (!loc) throw new Error(`unknown block: ${blockId}`);
      this.enterScene(loc.sceneId);
      this.stack = [{ sceneId: loc.sceneId, containerId: blockId, index: 0 }];
      this.enter(blockId);
      return;
    }
    const id = sceneId ?? Object.keys(this.host.bundle.scenes)[0];
    const scene = id ? this.host.bundle.scenes[id] : undefined;
    if (!scene) throw new Error(id ? `unknown scene: ${id}` : "no scenes in bundle");
    this.enterScene(id!);
    const first = scene.blocks[0];
    if (first) { this.stack = [{ sceneId: id!, containerId: first.id, index: 0 }]; this.enter(first.id); }
  }

  /**
   * Forget everything in this flow and begin again: its own properties, cursor, call stack, selector cursors,
   * and visit counts. Shared state is untouched.
   */
  reset(sceneId?: string, blockId?: string): void {
    this.begin(sceneId, blockId);
  }

  /**
   * Send this flow's cursor to an address, as an authored `go` jump would: the target scene's `onEntry` effects
   * run, entering counts as a visit, and the call stack is replaced. `scene` and `block` are gameIds or internal
   * ids; `block` is looked up within `scene`. `"END"` ends the flow.
   *
   * It takes effect at once: beats left in the snippet being delivered are abandoned, and a pending choice is
   * dropped. A flow that never started starts here; one that ended resumes here. Returns false, leaving the
   * cursor where it was, when the address doesn't resolve. It moves, never resets: properties, visit counts,
   * and selector cursors are untouched.
   */
  goto(scene: string, block?: string): boolean {
    if (this.closed) return false;
    this.touch();
    if (scene === "END") {
      this.started = true; this.clearPending();
      this.activeSnippet = null; this.beatIndex = 0;
      this.flowEnded = true; this.stack = [];
      this.dryChoice = null; this.ranDry = null; // the host ended it: "ended", whatever ran dry before
      return true;
    }
    // Both addresses resolve before any state changes, so a bad one moves nothing.
    const sceneId = resolveScene(this.host, scene);
    if (sceneId === undefined) return false;
    let blockId: string | undefined;
    if (block !== undefined) {
      blockId = resolveBlock(this.host, sceneId, block);
      if (blockId === undefined) return false;
    }
    if (!this.started) { this.begin(sceneId, blockId); return true; }

    this.clearPending();
    this.activeSnippet = null; this.beatIndex = 0;
    this.flowEnded = false;
    this.dryChoice = null; this.ranDry = null;
    this.enterTarget(blockId ?? sceneId, "jump");
    this.settle();
    return true;
  }

  /**
   * Finish this flow for good. The engine calls it on a flow it drops (`closeFlow`, `reset`, and re-opening a
   * name). A closed flow is inert: `advance()` reports the end and `goto()` refuses, so a reference a game
   * still holds can't change the shared world. Unlike ending, a close is never revived.
   */
  close(): void {
    this.releaseBags(false);
    this.closed = true;
    this.flowEnded = true;
    this.stack = [];
    this.activeSnippet = null;
    this.beatIndex = 0;
    this.clearPending();
  }

  /** True once the engine has closed this flow (closed, dropped by `reset()`, or replaced by name). */
  get isClosed(): boolean { return this.closed; }

  /** The scene the cursor is in: set on entry and whenever a jump crosses scenes, so read right after
   *  `advance()` it's the scene of the beat just played. `null` before the flow has started. */
  get currentScene(): string | null { return this.currentSceneId; }

  isEnded(): boolean {
    return this.flowEnded;
  }

  // =========================================================================
  // Playing
  // =========================================================================

  /** Run until the next line, game event, choice, or the end of the flow. */
  advance(): StepResult {
    if (this.closed) return { type: "end", reason: "ended" };
    if (!this.started) throw new Error("flow has not been started");
    this.touch();
    if (this.pendingPrompt) return this.deliverPrompt();
    this.settle();
    if (!this.flowEnded && !this.activeSnippet && !this.pendingChoice) this.flowEnded = true;
    if (this.flowEnded) return this.endResult();
    this.dryChoice = null; // a choice or a beat comes after it: play carried on past the dry choice
    if (this.pendingChoice) return { type: "choice", groupId: this.pendingChoice.groupId, options: this.offer(this.pendingChoice) };
    return stepOf(this.host, this.activeSnippet!.beats![this.beatIndex++]!, this.interpolator);
  }

  /** A replayed prompt is delivered first, before the chosen option's content. */
  private deliverPrompt(): StepResult {
    const p = this.pendingPrompt!;
    this.pendingPrompt = null;
    this.pendingPromptOwnerId = null;
    return p.shown ? replayedStep(this.host, p.beat, p.shown, this.interpolator) : stepOf(this.host, p.beat, this.interpolator);
  }

  /** The `end` step. The first time a flow reports its end straight after a choice ran dry, that choice is
   *  why it ended: say so through `onError`, once. */
  private endResult(): StepResult {
    if (this.dryChoice !== null) {
      const group = this.dryChoice;
      this.dryChoice = null;
      this.ranDry = group;
      this.report({ flow: this.id, kind: "dry-choice", node: group,
        message: `choice '${group}' ran dry (no option left to take, and no fallback) with nothing after it, so the flow ended there` });
    }
    return { type: "end", reason: this.ranDry !== null ? "ran-dry" : "ended" };
  }

  /**
   * Advance until a choice or the end, collecting every beat played on the way. The choice or end is `stop`.
   * Always terminates: each `advance()` makes progress, or throws on a jump cycle with no content.
   */
  advanceToStop(): AdvanceToStopResult {
    const played: AdvanceToStopResult["played"] = [];
    for (;;) {
      const r = this.advance();
      if (r.type === "choice" || r.type === "end") return { played, stop: r };
      played.push(r);
    }
  }

  /**
   * The step this flow would deliver for beat `beatId` now, as `advance` would give it: text in the active
   * locale, interpolated against this flow's values (unless the project is voiced), captions applied, with its
   * speaker, pause, Game Data, and tags. It doesn't move the flow, count a visit, or run an effect. Undefined
   * for an id that is neither a beat nor an option's prompt.
   */
  stepFor(beatId: string): StepResult | undefined {
    const beat = beatIndexFor(this.host.bundle).get(beatId);
    return beat ? stepOf(this.host, beat, this.interpolator) : undefined;
  }

  /**
   * Drive the cursor to the next stop: a beat ready on the active snippet, a pending choice, or the end. Runs
   * onExit and jump seams and walks the block's run; a finished run returns to its caller or ends the flow.
   */
  private settle(): void {
    let transitions = 0;
    for (;;) {
      // Conditions can gate jumps, so validation can't rule out a jump cycle: one is an error, not a hang.
      if (++transitions > 10_000) {
        throw new Error("flow did not settle after 10000 transitions - likely a jump cycle with no deliverable content");
      }
      if (this.flowEnded || this.pendingChoice) return;
      if (this.activeSnippet) {
        if (this.beatIndex < (this.activeSnippet.beats?.length ?? 0)) return; // a beat is ready
        this.leaveSnippet();
        continue;
      }
      const frame = this.stack[this.stack.length - 1];
      if (!frame) { this.flowEnded = true; return; }
      this.walkRun(frame);
    }
  }

  /** The active snippet has delivered every beat: run its onExit and follow its jump. */
  private leaveSnippet(): void {
    const snippet = this.activeSnippet!;
    this.runEffects(snippet.onExit, snippet.id);
    this.activeSnippet = null;
    this.beatIndex = 0;
    this.resolveJump(snippet.jump);
  }

  /** One step of the run on top of the stack: skip the children whose condition doesn't hold, then enter the
   *  next one, or return to the caller when the run is done. The children skipped are traced, since "why
   *  didn't my line play?" is answered here. */
  private walkRun(frame: StackFrame): void {
    if (frame.sceneId !== this.currentSceneId) this.currentSceneId = frame.sceneId; // resumed scene (no reseed)
    const children = childrenOf(this.host, frame.containerId);
    if (!children) { this.stack.pop(); return; } // the container has gone since the save
    const from = frame.index;
    while (frame.index < children.length && !this.eligible(children[frame.index]!, "run")) frame.index++;
    if (this.host.tracing && frame.index !== from) {
      this.emit({
        type: "select", group: frame.containerId, selector: "run",
        children: children.slice(from, frame.index + 1)
          .map((c, i) => ({ id: c.id, eligible: from + i === frame.index })),
        picked: children[frame.index]?.id ?? null,
      });
    }
    if (frame.index >= children.length) { this.stack.pop(); return; } // run done: back to the caller
    this.enterChild(children[frame.index++]!); // past it now: that's where an option's content gathers back to
  }

  /** Set the current scene, count the entry, seed its `@scene` props, and run its onEntry (every entry). */
  private enterScene(sceneId: string): void {
    const scene = this.host.bundle.scenes[sceneId];
    if (!scene) throw new Error(`unknown scene: ${sceneId}`);
    this.currentSceneId = sceneId;
    this.enter(sceneId);
    this.seedScene(scene);
    this.runEffects(scene.onEntry, scene.id);
  }

  /**
   * Play one child of the run. A snippet begins delivering. A `run` group pushes a nested run; a `choice`
   * stops for the host; a branch or sequence picks one child and plays it, and picking nothing adds nothing.
   */
  private enterChild(node: SelectableNode): void {
    this.enter(node.id);
    if (node.type === "snippet") { this.beginSnippet(node); return; }
    const selector = node.selector ?? "run";
    if (selector === "run") {
      this.stack.push({ sceneId: this.currentSceneId!, containerId: node.id, index: 0 });
      return;
    }
    if (selector === "choice") { this.setupChoice(node); return; }
    const pick = this.selectChild(node);
    if (pick) this.enterChild(pick);
  }

  private beginSnippet(snippet: CompiledSnippet): void {
    this.runEffects(snippet.onEnter, snippet.id);
    this.activeSnippet = snippet;
    this.beatIndex = 0;
  }

  /** No jump: the snippet falls through and the run carries on. */
  private resolveJump(jump: Jump | undefined): void {
    if (!jump) return;
    this.enterTarget(jump.to, jump.mode === "call" ? "call" : "jump");
  }

  /**
   * Go to a scene, a block, or `END`. A `call` pushes a frame, so the caller's run (already past its child)
   * resumes after; a `jump` replaces the whole stack. `END` ends the flow whatever the stack holds.
   */
  private enterTarget(to: string, mode: "call" | "jump"): void {
    if (this.host.tracing) this.emit({ type: "jump", to, mode });
    if (to === "END") { this.flowEnded = true; this.stack = []; return; }

    let sceneId: string;
    let containerId: string;
    const scene = this.host.bundle.scenes[to];
    if (scene) {
      this.enterScene(to);
      const first = scene.blocks[0];
      if (!first) { if (mode === "jump") this.stack = []; return; } // empty scene
      sceneId = to; containerId = first.id;
    } else {
      const loc = this.host.blockIndex.get(to);
      if (!loc) throw new Error(`jump target not found: ${to}`);
      if (loc.sceneId !== this.currentSceneId) this.enterScene(loc.sceneId);
      sceneId = loc.sceneId; containerId = to;
    }

    this.enter(containerId);
    const frame: StackFrame = { sceneId, containerId, index: 0 };
    if (mode === "call") this.stack.push(frame);
    else this.stack = [frame];
  }

  // =========================================================================
  // Choices
  // =========================================================================

  /** The options of a pending choice (empty when not at one), their prompts built in the language in use. */
  getChoices(): ChoiceOption[] {
    return this.pendingChoice ? this.offer(this.pendingChoice) : [];
  }

  /** Pick an eligible option by id; the next `advance()` runs it. */
  choose(id: string): void {
    const choice = this.pendingChoice;
    if (!choice) throw new Error("no choice is pending");
    const option = choice.options.find((o) => o.id === id);
    if (!option) throw new Error(`unknown choice option: ${id}`);
    if (!option.eligible) throw new Error(`choice option is not eligible: ${id}`);
    this.touch();
    const node = choice.byId.get(id)!;
    if (this.host.tracing) this.emit({ type: "chose", group: choice.groupId, option: id });
    this.pendingChoice = null;
    this.queuePromptReplay(choice, node);
    // The run is already past the choice group, so an option that ends without a jump carries on from there.
    this.enterChild(node);
  }

  /** With `replayPromptOnChoose`, queue the chosen option's authored prompt, exactly as the choice showed it
   *  (the one prompt that doesn't follow a language change). A prompt borrowed from the option's first line
   *  isn't replayed, since that line is about to play anyway. A choice not delivered since a load shows its
   *  prompt as it would be now. */
  private queuePromptReplay(choice: ChoiceState, node: SelectableNode): void {
    const authored = this.host.replayPromptOnChoose ? authoredPromptOf(node) : undefined;
    const shown = authored ? (choice.shown.has(node.id) ? choice.shown.get(node.id) : promptOf(this.host, node, this.interpolator)) : undefined;
    this.pendingPrompt = authored && shown ? { beat: authored, shown: { ...shown } } : null;
    this.pendingPromptOwnerId = this.pendingPrompt ? node.id : null;
  }

  /** A pending choice's options as the game is handed them: each prompt built now (and remembered, for a
   *  replay to speak as shown), and the game's own copy of each option's gameData. */
  private offer(choice: ChoiceState): ChoiceOption[] {
    return choice.options.map((o) => {
      const node = choice.byId.get(o.id)!;
      const prompt = promptOf(this.host, node, this.interpolator);
      choice.shown.set(o.id, prompt);
      return { id: o.id, prompt, eligible: o.eligible, gameData: copyGameData(o.gameData), ...extensionsField(node.extensions) };
    });
  }

  /**
   * Reach a choice group. It's offered only when the player can take something; otherwise its eligible
   * fallback plays, or with none the choice runs dry and the run carries on past it.
   */
  private setupChoice(group: CompiledGroup): void {
    const { options, byId, fallbacks } = this.optionsOf(group);
    if (options.some((o) => o.eligible)) {
      // The offered set, greyed options too, as the player sees it.
      if (this.host.tracing) this.emit({ type: "choice", group: group.id, options: options.map((o) => ({ id: o.id, eligible: o.eligible })) });
      this.pendingChoice = { groupId: group.id, options, byId, shown: new Map() };
      return;
    }
    const fallback = fallbacks.find((f) => this.eligible(f, "fallback"));
    if (fallback) { this.enterChild(fallback); return; }
    this.runDry(group);
  }

  /** A choice's options as they stand: a followed option is gone unless it's `sticky`; an ineligible one shows
   *  greyed unless it's `secretUntilEligible`. Fallbacks are never options. */
  private optionsOf(group: CompiledGroup): { options: PendingOption[]; byId: Map<string, SelectableNode>; fallbacks: SelectableNode[] } {
    const options: PendingOption[] = [];
    const byId = new Map<string, SelectableNode>();
    const fallbacks: SelectableNode[] = [];
    for (const child of group.children) {
      if (child.fallback === true) { fallbacks.push(child); continue; }
      if (child.sticky !== true && (this.visitCounts.get(child.id) ?? 0) >= 1) continue;
      const eligible = this.eligible(child, "option");
      if (!eligible && child.secretUntilEligible === true) continue;
      options.push({ id: child.id, eligible, ...(child.gameData !== undefined ? { gameData: child.gameData } : {}) });
      byId.set(child.id, child);
    }
    return { options, byId, fallbacks };
  }

  /** A choice with nothing to take and no fallback: traced, heard live through `onDryChoice`, and remembered
   *  as why the flow ended if it ends before anything else plays. */
  private runDry(group: CompiledGroup): void {
    if (this.host.tracing) this.emit({ type: "dry", group: group.id });
    this.host.onDryChoice?.(group.id);
    this.dryChoice = group.id;
  }

  // =========================================================================
  // Selectors (branch and sequence)
  // =========================================================================

  /** Pick one child of a branch or sequence. Each child's condition is evaluated once, for both the trace's
   *  verdicts and the pick. A steerer, when set, is asked after the selector has run. */
  private selectChild(group: CompiledGroup): SelectableNode | null {
    const verdicts = group.children.map((c) => ({ id: c.id, eligible: this.holds(c) }));
    const eligible = group.children.filter((_, i) => verdicts[i]!.eligible);
    const order = group.options?.order ?? "sequential";
    const exhaust = group.options?.exhaust ?? "once";

    let picked: SelectableNode | null = null;
    if (eligible.length > 0) {
      const st = this.selectorState(group);
      switch (group.selector) {
        case "branch":
          picked = eligible[0]!;
          break;
        case "sequence":
          picked = order === "shuffle" ? pickShuffle(eligible, exhaust, st, this.rng)
            : order === "specificity" ? pickSpecificity(eligible, exhaust, st, this.rng, (c) => this.specScore(c))
            : pickSequential(eligible, exhaust, st);
          break;
        default:
          return null; // run and choice are handled in enterChild
      }
    }
    // Asked even when nothing is eligible: a bake may want a child whose condition is false.
    if (this.host.steer?.pick && (group.selector === "branch" || group.selector === "sequence")) {
      picked = this.steerPick(group, group.selector, verdicts, picked);
    }
    if (this.host.tracing) this.emit({
      type: "select", group: group.id, selector: group.selector ?? "default",
      ...(group.selector === "sequence" ? { order, exhaust } : {}),
      children: verdicts, picked: picked?.id ?? null,
    });
    return picked;
  }

  /** The steerer's answer to a pick, which replaces the selector's. */
  private steerPick(group: CompiledGroup, selector: "branch" | "sequence", verdicts: { id: string; eligible: boolean }[], picked: SelectableNode | null): SelectableNode | null {
    const fallback = picked?.id ?? "";
    const answer = this.host.steer!.pick!({ flow: this.id, group: group.id, selector, children: verdicts.map((v) => ({ ...v })), default: fallback });
    if (typeof answer !== "string") throw new Error(`steer: pick for ${group.id} answered ${String(answer)}, not a child id or ""`);
    if (answer === fallback) return picked;
    const child = answer === "" ? null : group.children.find((c) => c.id === answer);
    if (child === undefined) throw new Error(`steer: pick for ${group.id} answered "${answer}", which isn't one of its children`);
    if (this.host.tracing) this.emit({ type: "steered", node: group.id, kind: "pick", default: fallback, answer });
    return child;
  }

  /** A group's cursor: shared across flows (`group.shared`) or this flow's own. */
  private selectorState(group: CompiledGroup): SelectorState {
    const shared = !!group.shared;
    const journal = this.host.journal;
    return cursorFor(shared ? this.host.sharedSelectors : this.selectors, group.id, journal,
      journal ? copiedSelectors(journal, this, shared) : undefined);
  }

  /** A child's Best-match score: 0 with no condition (the filler tier), else how many of its condition's
   *  parts are holding it true now. A part that fails to evaluate scores as false, and is reported. */
  private specScore(node: SelectableNode): number {
    if (!node.condition) return 0;
    const evalTruthy: EvalTruthy = (n) => {
      try { return truthy(evaluate(n, this.context(), patterDialect)); }
      catch (err) { this.reportError("best-match", node.id, node.condition, err); return false; }
    };
    return scoreSpecificity(this.conditionAst(node.condition), evalTruthy, { want: true });
  }

  // =========================================================================
  // Properties
  // =========================================================================

  /** Read a property by ref: `@patter` or `@scene` (each routed by its `shared` flag), or another scope. */
  getProperty(ref: string): ScalarValue | undefined {
    return readProperty(this.host, ref, this.scopes);
  }

  /** Write a property by ref, as the game: a `writable: false` declaration doesn't refuse it. Throws, changing
   *  nothing, on a value that doesn't fit the declaration, or a name the content doesn't declare (an `@scene`
   *  name in the scene this flow is in). */
  setProperty(ref: string, value: ScalarValue): void {
    writeProperty(this.host, ref, value, true, this.scopes);
  }

  /** The position of `value` on the ladder of the quality `ref` names (`@patter`, `@scene` in the scene this
   *  flow is in, or a host scope), or -1 when it isn't one of the stages. Throws when `ref` isn't a quality. */
  stageIndex(ref: string, value: ScalarValue): number {
    return stageIndex(ladderOf(this.host, ref, this.scopes), value);
  }

  /** -1, 0 or 1 as stage `a` is below, at or above stage `b` on the ladder of the quality `ref` names. Throws
   *  when either isn't a stage, or `ref` isn't a quality. */
  compareStages(ref: string, a: ScalarValue, b: ScalarValue): number {
    return compareStages(ladderOf(this.host, ref, this.scopes), a, b);
  }

  /** The stage after `value` on the ladder of the quality `ref` names, staying on the top rung, as
   *  `advance()` does. Throws when `value` isn't a stage, or `ref` isn't a quality. */
  nextStage(ref: string, value: ScalarValue): string {
    return nextStage(ladderOf(this.host, ref, this.scopes), value);
  }

  /**
   * Expand inline `{@ref}` slots (spec §16) against this flow's current values. For an IDs-only game that
   * looked a string up in its own localisation: `flow.interpolate(text)`.
   */
  interpolate(raw: string): string {
    return interpolate(raw, (ref) => this.getProperty(ref));
  }

  private readonly interpolator = (raw: string): string => this.interpolate(raw);

  /**
   * Apply the project's caption rule to a string, whatever the captions setting: remove every cue between the
   * project's delimiters and collapse the whitespace. For an IDs-only game with captions off:
   * `flow.stripCaptions(flow.interpolate(text))`. Embedded play does this for dialogue lines itself.
   */
  stripCaptions(raw: string): string {
    return stripCaptionsFor(this.host, raw);
  }

  // =========================================================================
  // Logs, visits, and bags
  // =========================================================================

  /** This flow's own bags: its not-shared `@patter` half and its per-scene `@scene` props, each prefixed with
   *  the flow id so one path space holds every flow. The shared halves are the engine's `listBags`. */
  listBags(): LogMount[] {
    const mounts: LogMount[] = [{ bag: this.local, pathPrefix: `${this.id}/@patter.` }];
    for (const [sceneId, bag] of this.sceneBags) mounts.push({ bag, pathPrefix: `${this.id}/@scene:${sceneId}.` });
    return mounts;
  }

  /** This flow's decisions, in order. Empty unless the engine was made with `log: true`. */
  log(): readonly LogEntry[] {
    return this.decisions.entries;
  }

  /** Drop the retained entries. `seq` keeps counting, so order survives a clear. */
  clearLog(): void {
    this.decisions.clear();
  }

  /** How many times this flow has entered each node, by node id. */
  getVisitCounts(): Record<string, number> {
    return Object.fromEntries(this.visitCounts);
  }

  // =========================================================================
  // Save and restore (engine-driven)
  // =========================================================================

  /** @internal Snapshot this flow's cursor, PRNG, and visits. Its properties are the registry's. */
  snapshot(): FlowSnapshot {
    return snapshotOf(this.host, {
      rngState: this.rngState, visitCounts: this.visitCounts, flowEnded: this.flowEnded, ranDry: this.ranDry,
      currentSceneId: this.currentSceneId, stack: this.stack, activeSnippet: this.activeSnippet, beatIndex: this.beatIndex,
      pendingChoice: this.pendingChoice, pendingPrompt: this.pendingPrompt, pendingPromptOwnerId: this.pendingPromptOwnerId,
      selectors: this.selectors,
    });
  }

  /** @internal Restore this flow from a snapshot. Its property values are the registry's and stay as they are
   *  (a load puts the saved ones there first). A place that has gone from the build resumes at the nearest
   *  safe point, reported (`save`). */
  restore(snap: FlowSnapshot): void {
    if (this.host.journal) throw new Error("a flow can't be restored while a checkpoint is open");
    const drift = this.restoreCursor(snap);
    // Register this flow's bags, each claiming the values the registry holds for it. Released keeping their
    // values, so a live flow restored in place keeps them. The scenes the cursor stands in are registered now;
    // any other scene's bag is claimed on entry.
    this.releaseBags(true);
    this.mountLocal();
    for (const s of new Set([this.currentSceneId, ...this.stack.map((f) => f.sceneId)])) {
      if (s !== null && this.host.bundle.scenes[s]) this.ensureSceneBags(s);
    }
    // Only now, with the values back, can a choice be offered again: its conditions read them.
    if (drift) {
      this.report({ flow: this.id, kind: "save", node: drift.node, message: `the save's place has gone from this build: ${drift.instead}` });
      if (drift.reoffer) this.setupChoice(drift.reoffer);
    }
  }

  /** The cursor half of `restore`, without touching the bags: the stack, the active snippet, the pending
   *  choice, and the pending prompt, in that order, each saying where the saved place had gone, if it had. */
  private restoreCursor(snap: FlowSnapshot): Drift | null {
    const c = snap.cursor;
    this.rngState = toUint32(snap.rngState);
    this.visitCounts = new Map(Object.entries(snap.visits ?? {}));
    this.started = true;
    this.flowEnded = c.flowEnded;
    this.dryChoice = null;
    this.ranDry = c.flowEnded && typeof c.ranDry === "string" ? c.ranDry : null;
    this.currentSceneId = c.currentSceneId;

    const restored = restoreStack(this.host, c);
    this.stack = restored.stack;
    let drift = restored.drift;
    const reoffered = drift?.reoffer !== undefined; // the stack ends at a choice to offer again

    const snippet = reoffered ? { activeSnippet: null, beatIndex: 0 } : restoreActiveSnippet(this.host, c);
    this.activeSnippet = snippet.activeSnippet;
    this.beatIndex = snippet.beatIndex;
    drift = snippet.drift ?? drift;

    this.selectors = deserialiseSelectors(c.selectors);

    const choice = reoffered ? { pendingChoice: null } : restorePendingChoice(this.host, c);
    this.pendingChoice = choice.pendingChoice;
    drift = choice.drift ?? drift;

    const prompt = drift?.reoffer ? { pendingPrompt: null, pendingPromptOwnerId: null } : restorePendingPrompt(this.host, c);
    this.pendingPrompt = prompt.pendingPrompt;
    this.pendingPromptOwnerId = prompt.pendingPromptOwnerId;
    return drift;
  }

  /** @internal Remove every bag this flow registered; with `keep`, their values wait in the registry for
   *  the flow that replaces this one. */
  releaseBags(keep: boolean): void {
    for (const key of this.registered) this.host.registry.remove(key, { keep });
    this.registered.clear();
    this.sceneBags.clear();
  }

  // =========================================================================
  // Evaluation, effects, and visits
  // =========================================================================

  /** The eval context, its scopes refreshed if the registry's set of scopes has moved since. */
  private context(): EvalContext {
    const reg = this.host.registry;
    if (reg.revision !== this.ctxRevision) {
      const base = reg.toEvalContext();
      const scopes = this.evalCtx.scopes;
      for (const k of Object.keys(scopes)) delete scopes[k];
      Object.assign(scopes, base.scopes);  // every registered scope, other engines' too
      scopes["patter"] = this.patterView;  // this flow's merged views of the shared and per-flow halves
      scopes["scene"] = this.sceneView;
      this.registryQualities = base.qualities;
      this.ctxRevision = reg.revision;
    }
    return this.evalCtx;
  }

  /** Run an effect list (set-only, spec §15). `owner` is the snippet or scene it belongs to, for a report. An
   *  effect that fails is skipped and reported, and the rest still run. */
  private runEffects(effects: CompiledEffect[] | undefined, owner: string): void {
    for (const e of effects ?? []) {
      let value: ScalarValue;
      try {
        value = this.evalExpr(e.value);
        const prev = this.host.tracing ? this.getProperty(e.target) : undefined;
        writeProperty(this.host, e.target, value, false, this.scopes); // the story writes: a read-only host property refuses it
        if (this.host.tracing) this.emit({ type: "write", target: e.target, value, ...(prev !== undefined ? { prev } : {}) });
      } catch (err) {
        this.reportError("effect", owner, e.value, err);
      }
    }
  }

  /** Whether a node's condition holds. A condition that fails to evaluate counts as false, and is reported. */
  private holds(node: SelectableNode): boolean {
    if (!node.condition) return true;
    try { return truthy(this.evalExpr(node.condition)); }
    catch (err) { this.reportError("condition", node.id, node.condition, err); return false; }
  }

  /** Whether a run's child, a choice's option, or a choice's fallback is taken: its condition, unless a steerer
   *  answers otherwise (asked only for a node that has a condition). */
  private eligible(node: SelectableNode, where: GatePoint["where"]): boolean {
    const verdict = this.holds(node);
    const gate = this.host.steer?.gate;
    if (!gate || !node.condition) return verdict;
    const answer = gate({ flow: this.id, node: node.id, where, source: node.condition.src ?? "", default: verdict });
    if (typeof answer !== "boolean") throw new Error(`steer: gate for ${node.id} answered ${String(answer)}, not true or false`);
    if (answer !== verdict && this.host.tracing) this.emit({ type: "steered", node: node.id, kind: "gate", default: verdict, answer });
    return answer;
  }

  private evalExpr(expr: Expression): ScalarValue {
    return evaluate(this.conditionAst(expr), this.context(), patterDialect);
  }

  /** An expression's AST, deserialised once and shared by the evaluator and the Best-match scorer. */
  private conditionAst(expr: Expression): ExprNode {
    let ast = astCache.get(expr);
    if (!ast) { ast = deserialiseAst(expr.ast); astCache.set(expr, ast); }
    return ast;
  }

  /** Count an entry of a node (spec §7), for this flow and across every flow. */
  private enter(id: string): void {
    const journal = this.host.journal;
    recordMapEntry(journal, this.visitCounts, id);
    recordMapEntry(journal, this.host.sharedVisits, id);
    this.visitCounts.set(id, (this.visitCounts.get(id) ?? 0) + 1);
    this.host.sharedVisits.set(id, (this.host.sharedVisits.get(id) ?? 0) + 1);
  }

  /** The next float in [0, 1): the game's custom PRNG, or this flow's serialisable one. `rngState` is the
   *  saved position: a generator is made from it, drawn once, and the new state kept. */
  private readonly rng = (): number => {
    if (this.host.customRng) return this.host.customRng();
    const prng = makePrng(this.rngState);
    const draw = prng.next();
    this.rngState = prng.state();
    return draw;
  };

  // =========================================================================
  // Reporting
  // =========================================================================

  /** Report a content error the flow is playing through. */
  private reportError(kind: PlayError["kind"], node: string, expr: Expression | undefined, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    const source = expr?.src;
    this.report({ flow: this.id, kind, node, ...(source ? { source } : {}), message });
  }

  /** Report a problem this flow carried on past: to the game's onError, and to the log. */
  private report(e: PlayError): void {
    this.host.onError(e);
    if (this.host.tracing) this.emit({ type: "diagnostic", kind: e.kind, node: e.node, ...(e.source ? { source: e.source } : {}), message: e.message });
  }

  /** Record one decision, on this flow's log and the engine's, and hand it to any `onTrace`. Each caller
   *  checks `host.tracing` first, so with nothing listening the entry is never built. */
  private emit(event: TraceEvent): void {
    const scene = this.currentSceneId ?? undefined;
    this.host.emitEngine(this.id, event, scene);
    if (this.host.logEnabled) this.decisions.append(event, {}, scene);
  }

  // =========================================================================
  // This flow's bags
  // =========================================================================

  /** A fresh, unregistered bag for the not-shared `@patter` globals. */
  private newLocal(): PropertyBag {
    return new PropertyBag(this.host.patterLocalDecls, { pathPrefix: "@patter." });
  }

  /** Register a fresh globals bag under this flow's key; it claims any values waiting there. */
  private mountLocal(): void {
    this.local = this.newLocal();
    const key = keys.flowGlobals(this.id);
    this.host.registry.mountOwned(key, this.local, { owner: OWNER });
    this.registered.add(key);
    this.host.reportRefits();
  }

  /** The bag a `@scene` property of scene `s` lives in (the shared one or this flow's), made if missing. */
  private sceneBagFor(s: string, name: string): PropertyBag | undefined {
    if (!this.host.bundle.scenes[s]) return undefined;
    this.ensureSceneBags(s);
    return this.host.sceneSharedNames.get(s)?.has(name.toLowerCase()) ? this.host.sharedSceneBags.get(s) : this.sceneBags.get(s);
  }

  /** Make and register scene `s`'s shared bag and this flow's bag for it, if not made yet. A bag made here
   *  claims whatever values the registry holds for its key: that's how a loaded save reaches it. */
  private ensureSceneBags(s: string): void {
    const madeAny = !this.sceneBags.has(s) || !this.host.sharedSceneBags.has(s);
    if (!this.sceneBags.has(s)) this.mountFlowSceneBag(s);
    if (!this.host.sharedSceneBags.has(s)) this.mountSharedSceneBag(s);
    if (madeAny) this.host.reportRefits(); // a bag that claimed refitted values says what was put back
  }

  /** Inside a checkpoint a rollback unmakes the bag, so the scene seeds afresh on its next real entry; values
   *  the mount claimed go back to the registry rather than away. */
  private mountFlowSceneBag(s: string): void {
    const journal = this.host.journal;
    const bag = this.sceneBag(s, false);
    const key = keys.flowScene(this.id, s);
    const claimed = mountClaims(this.host.registry, key, bag, journal !== null);
    this.registered.add(key);
    this.sceneBags.set(s, bag);
    onRollback(journal, () => {
      if (this.sceneBags.get(s) !== bag) return; // already released with the flow
      this.host.registry.remove(key, claimed ? { keep: true } : undefined);
      this.registered.delete(key);
      this.sceneBags.delete(s);
    });
  }

  private mountSharedSceneBag(s: string): void {
    const journal = this.host.journal;
    const bag = this.sceneBag(s, true);
    const key = keys.sharedScene(s);
    const claimed = mountClaims(this.host.registry, key, bag, journal !== null);
    this.host.sharedSceneBags.set(s, bag);
    onRollback(journal, () => {
      if (this.host.sharedSceneBags.get(s) !== bag) return;
      this.host.registry.remove(key, claimed ? { keep: true } : undefined);
      this.host.sharedSceneBags.delete(s);
    });
  }

  /** A fresh bag for scene `s`'s shared or not-shared props, seeded from their declared defaults. */
  private sceneBag(s: string, shared: boolean): PropertyBag {
    const sharedNames = this.host.sceneSharedNames.get(s) ?? new Set<string>();
    const props = this.host.bundle.scenes[s]?.sceneProps ?? [];
    return new PropertyBag(props.filter((d) => sharedNames.has(d.name.toLowerCase()) === shared) as never, { pathPrefix: "@scene." });
  }

  /**
   * Seed a scene's `@scene` props on entry (spec §7). The not-shared props seed this flow's bag the first time
   * it enters; the shared ones seed the shared bag the first time any flow does; both persist after that.
   * `temporary` props are the exception: back to their default on every entry.
   */
  private seedScene(scene: CompiledScene): void {
    const shared = this.host.sceneSharedNames.get(scene.id) ?? new Set<string>();
    this.ensureSceneBags(scene.id);
    for (const decl of scene.sceneProps ?? []) {
      if (!decl.temporary) continue;
      const name = decl.name.toLowerCase();
      const bag = shared.has(name) ? this.host.sharedSceneBags.get(scene.id) : this.sceneBags.get(scene.id);
      if (!bag) continue;
      recordBagValue(this.host.journal, bag, name);
      bag.set(name, defaultFor(decl));
    }
  }

  // =========================================================================
  // Checkpoint bookkeeping
  // =========================================================================

  /** Drop everything waiting to be delivered: an open choice, and a chosen option's prompt still to be
   *  replayed. Every move that abandons the flow's place (start, goto, close) does this. */
  private clearPending(): void {
    this.pendingChoice = null;
    this.pendingPrompt = null;
    this.pendingPromptOwnerId = null;
  }

  /** Inside a checkpoint, the first change to this flow records its cursor and PRNG (a handful of fields and a
   *  copy of the call stack), so a rollback can put them back. Its visits, selector cursors, and property values
   *  record themselves change by change. */
  private touch(): void {
    const journal = this.host.journal;
    if (!journal || journal.flows.has(this)) return;
    journal.flows.add(this);
    const { rngState, started, flowEnded, dryChoice, ranDry, currentSceneId, activeSnippet, beatIndex, pendingChoice, pendingPrompt, pendingPromptOwnerId } = this;
    const stack = this.stack.map((f) => ({ ...f })); // frames advance in place, so copy them
    journal.undo.push(() => {
      Object.assign(this, { rngState, started, flowEnded, dryChoice, ranDry, currentSceneId, activeSnippet, beatIndex, pendingChoice, pendingPrompt, pendingPromptOwnerId, stack });
    });
  }
}

/** Patter's truthiness: false, 0, "", and an empty flags list are false. */
function truthy(v: ScalarValue): boolean {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return v !== "";
  return v.length > 0; // string[]
}
