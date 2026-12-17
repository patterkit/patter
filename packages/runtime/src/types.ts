// The runtime's public types: what a step, a choice, a trace event, and the engine's options look like.

import type { ScalarValue } from "@wildwinter/expr";
import type { LoadMisfit, ScopeRegistry, ScopeResolver } from "@wildwinter/scoperegistry";
import type { GameData, NodeExtensions } from "@patterkit/model";

// The save shape is shared by every runtime and lives in @patterkit/model. Re-exported so a game can
// `import type { SaveGame } from "@patterkit/runtime"`.
export type {
  EngineSave, SelectorSnapshot, StackFrame, SavedChoice, SavedChoiceOption, SavedChoicePrompt,
  FlowCursor, FlowSnapshot, SaveGame, SaveEnvelope, SaveGameV3, FlowState, FlowValues,
} from "@patterkit/model";

/** What `Flow.advance()` surfaces to the host at each stop. A text step with `action: true` is action, a
 *  direction for whoever stages the scene that the player never sees (a dialogue scene's text, unless the
 *  project localises it): its text is the source in every locale. Absent = shown text. */
export type StepResult =
  | ({ type: "line"; id: string; text: string; character?: string; characterName?: string; direction?: string; qualifier?: string; qualifierName?: string; speakerLabel?: string; padAfter: number; gameData?: GameData; extensions?: NodeExtensions; tags?: string[] } & SpokenFields)
  | ({ type: "text"; id: string; text: string; padAfter: number; action?: true; gameData?: GameData; extensions?: NodeExtensions; tags?: string[] } & SpokenFields)
  | { type: "gameEvent"; id: string; gameData?: GameData; extensions?: NodeExtensions; tags?: string[] }
  | { type: "choice"; groupId: string; options: ChoiceOption[] }
  /** The flow has finished. `reason` is `"ran-dry"` when it ended because a choice ran dry with nothing
   *  delivered after it (a hub that ran out, reported through `onError` too), else `"ended"`: falling off
   *  the end of a block, an `END`, or the host's `goto("END")`. */
  | { type: "end"; reason: FlowEndReason };

/** What a line or text step says about how it's spoken, for timing a line with no recording and for moving a
 *  mouth: `estimateLineDuration(step.spokenText, step.spokenLocale, step.estimateSpeed)`. A line is spoken in the
 *  project's main language whatever language is being shown, so `spokenText` is the line in that language
 *  (interpolated as the shown text is, with caption cues left out whether captions are on or not, and empty for
 *  the caption character's lines) and `spokenLocale` that language. Both are absent from an IDs-only bundle, which
 *  has no text: the game passes its own. `estimateSpeed` is the project's speed for an estimate (`estimateSpeed`,
 *  default 1, higher is faster); a line with a recording lasts as long as the recording. */
export interface SpokenFields {
  spokenText?: string;
  spokenLocale?: string;
  estimateSpeed?: number;
}

/** Why a flow ended (see the `end` step). */
export type FlowEndReason = "ended" | "ran-dry";

// --- Static structure (editor and dev tooling) --------------------------------
// A read-only view of the authored tree (scenes, blocks, groups and snippets, beats), with no flow and no
// play state. Per-beat data mirrors what a step would carry, read at the default locale.

/** One beat's static data: the same shape a delivered step carries, resolved at the source locale. */
export interface BeatInfo {
  id: string;
  kind: "line" | "text" | "gameEvent";
  /** The speaker's character ID (line only). */
  character?: string;
  /** Resolved character name for `character` (source locale), if the cast declares one. */
  characterName?: string;
  /** Performance direction (line only). */
  direction?: string;
  /** Speaker qualifier `gameId` (line only), e.g. `vo`. */
  qualifier?: string;
  /** The qualifier's shown name (source locale), e.g. `V.O.`. */
  qualifierName?: string;
  /** The speaker's label (source locale): `You (V.O.)`, a pair's own label, or with no qualifier the name. */
  speakerLabel?: string;
  /** The pause after this beat, in seconds, resolved from its own value and the defaults above it (line and
   *  text only). What a delivered step carries. */
  padAfter?: number;
  /** The beat's own `padAfter`, when it sets one (line and text only). */
  ownPadAfter?: number;
  /** Source text, un-interpolated (line / text). Omitted for gameEvent and IDs-only bundles. */
  text?: string;
  /** Author gameData overrides on this beat (raw, as the step carries them). Omitted when empty. */
  gameData?: GameData;
  /** The beat's Patter extension values, by extension id, raw, as the step carries them. Omitted when none. */
  extensions?: NodeExtensions;
  /** Accumulated author tags (scene -> block -> group(s) -> snippet -> beat). Omitted when empty. */
  tags?: string[];
}

/** A node in the outline tree: a group (with its selector + children) or a snippet (with its beats). */
export interface OutlineNode {
  type: "group" | "snippet";
  id: string;
  tags?: string[];
  // group only
  selector?: string;
  /** A choice/option group's prompt beat, if any. */
  prompt?: BeatInfo;
  children?: OutlineNode[];
  // snippet only
  beats?: BeatInfo[];
  jumpTo?: string;
  jumpMode?: "jump" | "call";
}

/** A block in the outline tree. */
export interface OutlineBlock {
  id: string;
  gameId?: string;
  name: string;
  /** The block's own author gameData overrides (raw, not merged with defaults). Omitted when empty. */
  gameData?: GameData;
  /** The block's own Patter extension values, by extension id, raw. Omitted when none. */
  extensions?: NodeExtensions;
  tags?: string[];
  children: OutlineNode[];
}

/** A scene in the outline tree. */
export interface OutlineScene {
  id: string;
  gameId?: string;
  name: string;
  /** The scene's own author gameData overrides (raw, not merged with defaults). Omitted when empty. */
  gameData?: GameData;
  /** The scene's own Patter extension values, by extension id, raw. Omitted when none. */
  extensions?: NodeExtensions;
  tags?: string[];
  blocks: OutlineBlock[];
}

/** One beat in document order, with the scene/block/snippet it lives in (the flat view). */
export interface FlatBeat {
  sceneId: string;
  blockId: string;
  snippetId: string;
  beat: BeatInfo;
}

/** {@link Engine.runText}'s options. */
export interface RunTextOptions {
  /** Play on this named flow, reused as `runFlow` reuses it. Omitted: a throwaway flow, never registered or saved. */
  flow?: string;
  /** Put between one text beat and the next. Default `"\n"`. */
  separator?: string;
}

/** What {@link Flow.advanceToStop} returns: the beats walked, and the choice / end that stopped it. */
export interface AdvanceToStopResult {
  /** The line / text / game-event beats played on the way to the stop (never a choice / end). */
  played: Array<Extract<StepResult, { type: "line" | "text" | "gameEvent" }>>;
  stop: Extract<StepResult, { type: "choice" | "end" }>;
}

/** The choice text of an option (spec §5): its `prompt` beat, resolved + interpolated. */
export interface ChoicePrompt {
  kind: "line" | "text";
  /** Display text (interpolated; may be empty - the host can render from gameData / an icon). */
  text: string;
  /** Speaker / direction - present only for a `line` prompt (the PC's spoken choice). */
  character?: string;
  /** The speaker's resolved player-facing name (locale-aware; absent when the character has none). */
  characterName?: string;
  direction?: string;
  /** The speaker qualifier's `gameId` (`vo`), and its resolved shown name (locale-aware). */
  qualifier?: string;
  qualifierName?: string;
  /** The name to show for the speaker (locale-aware), as a line step's `speakerLabel`. */
  speakerLabel?: string;
  /** The prompt's resolved pause, in seconds: when it is spoken (by `replayPromptOnChoose`, or by a game that
   *  voices it), the wait before the reply, negative to cut in on the question. */
  padAfter: number;
}

/** A single option of a pending `choice` group. */
export interface ChoiceOption {
  /** The option's id (an Option group, or a degenerate option snippet) - pass to `choose()`. */
  id: string;
  /**
   * The option's `prompt` (spec §5) - the choice text as a structured line/text beat. For the
   * degenerate bare-snippet tolerance, derived from the snippet's first content line. Undefined
   * only when even that is absent; internal ids are never leaked as display text.
   */
  prompt?: ChoicePrompt;
  /** False when the option's condition fails; still returned (greyed) unless hidden. */
  eligible: boolean;
  /** The option's own author gameData, raw: the game's own copy. */
  gameData?: GameData;
  /**
   * The option's Patter extension values, by extension id, exactly as the bundle carries them: raw and sparse,
   * any JSON, never read by the engine, and the bundle's own, so read-only. Absent when it has none. Fill in defaults with
   * `effectiveGameData(extensionDecls(bundle, id, "option"), option.extensions?.[id])`.
   */
  extensions?: NodeExtensions;
}

/**
 * A host scope's resolver: a `{ get, set? }` the game provides so the story can read (and, if you allow
 * it, write) values the game owns, `@world.*` among them, at runtime. Property metadata (types,
 * read-only) comes from the compiled bundle's declarations; the values themselves live in the host and
 * are never stored or saved by this engine.
 */
export type HostScope = ScopeResolver;

/** What the engine decided, as opposed to what it produced. A step tells you the line that played; a trace
 *  event tells you why that line and not its siblings: which children were eligible, where the selector's
 *  cursor stood, which choice options were live. Each entry carries its reasoning: `select` lists every child
 *  it looked at with its own verdict, so a missing line can be traced to the condition that dropped it. */
export type TraceEvent =
  | {
      type: "select";
      /** The group whose children were being chosen among. */
      group: string;
      /** `branch` | `sequence` | `run` | `choice`, and for `sequence` its order/exhaust policy. */
      selector: string;
      order?: string;
      exhaust?: string;
      /** Every child considered, in authored order, each with why it was or was not takeable. */
      children: { id: string; eligible: boolean }[];
      /** The child selected, or null when nothing was takeable. */
      picked: string | null;
    }
  | {
      type: "choice";
      group: string;
      /** Every option the group offered, with the ones a condition dropped marked. */
      options: { id: string; eligible: boolean }[];
    }
  /** A choice the player answered. `option` is what they took. */
  | { type: "chose"; group: string; option: string }
  /** A choice with no takeable option and no eligible fallback, which falls through. Also reported through
   *  `onDryChoice`, live; one that ends the flow is reported through `onError` too (a `dry-choice` problem). */
  | { type: "dry"; group: string }
  | { type: "jump"; to: string; mode: "jump" | "call" }
  /** One landed effect; `prev` is the value it replaced, so a reader can say "0 -> 1". */
  | { type: "write"; target: string; value: ScalarValue; prev?: ScalarValue }
  /** Content the engine could not evaluate and played through (see {@link PlayError}): a condition
   *  counted as false, an effect skipped, or a Best-match part scored as false. */
  | { type: "diagnostic"; kind: PlayError["kind"]; node: string; source?: string; message: string }
  /** A steerer's answer that overruled the engine (see {@link Steerer}), logged before the entry it changed, so
   *  a select or choice entry that contradicts its conditions explains itself. `node` is the gated node, or for
   *  a pick the group; a pick's `default` and `answer` are child ids, "" for none. */
  | { type: "steered"; node: string; kind: "gate" | "pick"; default: boolean | string; answer: boolean | string };

/**
 * A tool's hand on the flow's decisions (`EngineOptions.steer`): for a bake or a test that has to reach content
 * whatever the game's data says, never for play. Every decision on game data is one of two kinds, and each has a
 * method. Every answer is explicit: a steerer that only listens returns `point.default`, and a method left out
 * answers the default for its kind. Steering changes no values: effects run as written, and a later condition
 * reads whatever the story has set. The same hook on every runtime.
 */
export interface Steerer {
  /** A node's condition, as a run, a choice, or a fallback reaches it: return whether it holds. Asked only for
   *  a node that has a condition. An option answered true is offered as eligible (a hidden one included), and
   *  `choose()` takes it. */
  gate?(point: GatePoint): boolean;
  /** A branch or sequence about to pick one child: return the child's id to play, or "" for none. Asked once
   *  per pick (its children's conditions aren't also asked as gates), after the selector has run, so its cursor
   *  moves as it would have. An id that isn't one of the group's children throws. */
  pick?(point: PickPoint): string;
}

/** A condition the flow has reached (see {@link Steerer.gate}). */
export interface GatePoint {
  /** The flow's id. */
  flow: string;
  /** The snippet, group, or option whose condition this is. */
  node: string;
  /** A run's child (skipped if false), a choice's option (greyed or hidden), or a choice's fallback. */
  where: "run" | "option" | "fallback";
  /** The condition's text, as authored ("" when the bundle doesn't carry it). */
  source: string;
  /** What the condition says now: false if it failed to evaluate (reported to `onError` as ever). */
  default: boolean;
}

/** A branch or sequence about to pick (see {@link Steerer.pick}). */
export interface PickPoint {
  /** The flow's id. */
  flow: string;
  /** The branch or sequence. */
  group: string;
  selector: "branch" | "sequence";
  /** Every child, in authored order, with its condition's real verdict. */
  children: { id: string; eligible: boolean }[];
  /** The child the engine would pick, or "" for none. */
  default: string;
}

/**
 * A problem the engine reported and carried on past. Content can fail at run time in ways the compiler cannot
 * see: a division by zero, a host value of the wrong type, a story write to a read-only `@world` value.
 * The story never stops for one. A condition that fails counts as false; an effect that fails is skipped
 * and the rest of its list still runs; a part of a Best-match condition that fails scores as false. The
 * engine also reports how it was set up (`setup`: a locale the bundle doesn't have, a host scope it doesn't
 * declare, an option it doesn't take), a load whose place has gone from the build (`save`), and a choice that
 * ran dry and so ended the flow (`dry-choice`: a hub whose options were all used, say). Each is
 * reported, through `EngineOptions.onError` and as a `diagnostic` entry in the decision log; a report made
 * while the engine is being built reaches them as the constructor ends. The same rule holds on all four
 * runtimes, including the two whose languages cannot throw.
 */
export interface PlayError {
  /** The flow it happened in; "" for a `setup` report, which belongs to no flow. */
  flow: string;
  /** What it was: a condition, an effect, or a part of a condition being scored for Best match that failed;
   *  how the engine was set up (`setup`); a load whose saved place has gone (`save`); or a choice that ran dry
   *  with nothing delivered after it, so the flow ended there (`dry-choice`, whose `node` is the choice group). */
  kind: "condition" | "effect" | "best-match" | "setup" | "save" | "dry-choice";
  /** The snippet, group, or option whose condition failed, or that owns the effect (a scene, for its onEntry).
   *  For `setup`, the locale, host-scope token, or option key at fault. For `save`, the saved snippet (or, at a
   *  pending choice, its group) that has gone. */
  node: string;
  /** The expression's source text, when the bundle carries it. */
  source?: string;
  message: string;
}

/** The engine-level tap: every flow's events, tagged with the flow id - one stream for tools. */
export type EngineTraceHandler = (flow: string, event: TraceEvent) => void;

/** A retained entry: the event plus its place in flow time. `seq` is monotonic across the
 *  flow and survives clearLog, so two reads of the log agree about order. */
export type LogEntry = TraceEvent & { seq: number; scene?: string };

/** One entry on the engine's log: the same event plus the flow it happened in, so a run of several flows
 *  over shared state reads as one ordered stream. */
export type EngineLogEntry = LogEntry & { flow: string };

export interface EngineOptions {
  /**
   * Custom float-in-[0,1) source for `random()` / shuffle, shared by all flows.
   * Overrides the built-in seeded PRNG - but its position is NOT captured by
   * `saveGame()`. For resumable runs, use the built-in per-flow seed instead.
   */
  rng?: () => number;
  /** Default seed for each flow's built-in (serialisable) PRNG; override per flow in `openFlow`. */
  seed?: number;
  /** Active locale for string lookups (embedded localisation). Defaults to the bundle's default locale. A locale
   *  the bundle doesn't have resolves as `setLocale` resolves one, and is reported. Ignored by an "ids" bundle,
   *  which emits beat IDs for the game to localise itself. */
  locale?: string;
  /** The host scopes the game binds, by token: for each, a resolver over values the game owns and the
   *  story reads, such as `{ world: { get, set } }` for **World Properties** (`@world.*`). A declared
   *  scope left unbound is self-backed from its defaults, as a property the registry stores and saves.
   *  Shared by all flows. A game running several engines registers its scopes in its registry itself
   *  instead, and binds none here. Tokens are case-sensitive: a token the bundle doesn't declare is reported
   *  (`setup`), naming the declared spelling when only the case differs. The same option on every runtime. */
  hostScopes?: Record<string, HostScope>;
  /** The game's registry: ONE per game, holding every engine's properties except those the game keeps
   *  itself, saved once. Given one, the engine registers its own scopes in it (`@patter` under `patter`,
   *  its per-flow and per-scene bags under keys starting `patter/`, and each scope `hostScopes` binds),
   *  reads every other scope from it, and `saveGame()` leaves the property values to the game. Host
   *  scopes the bundle declares (`@world`) are then the game's to register: owned if the registry should
   *  store them, foreign if the game keeps them. Omit it and the engine makes its own registry and acts as
   *  its own game: it self-backs `@world`, and `saveGame()` carries the registry's values too. */
  registry?: ScopeRegistry;
  /**
   * Replay a chosen option's `prompt` as its first played beat (spec §5). Default `false`:
   * the prompt is a label only and `choose()` plays just the option's content. `true`: the
   * prompt beat is delivered first (the choice "spoken back"). A host decision, not authored.
   */
  replayPromptOnChoose?: boolean;
  /** Closed captions: show non-spoken caption cues inside dialogue lines (the `[sigh]` in
   *  `Oh dear. [sigh] What now?`). Default `true` (full text). `false` strips every cue + its delimiters
   *  and collapses the whitespace - for a player who hears the audio and doesn't want the captions.
   *  Toggle live with `engine.setClosedCaptions(...)`. */
  closedCaptions?: boolean;
  /** Diagnostics hook (dev tooling only): fired with the choice's group id whenever a choice runs DRY (no
   *  takeable option and no eligible fallback), so it falls through. Behaviour is unchanged; this only makes
   *  the fall-through observable. Leave it unset in shipped games (zero cost). */
  onDryChoice?: (groupId: string) => void;
  /** Tooling only (a bake, a test): steer every decision the flow makes on game data, its conditions and its
   *  branch and sequence picks, and hear each one as it's passed (see {@link Steerer}). Never set it in a
   *  shipped game. Unset, nothing changes. Set or clear it later with `engine.setSteer(...)`. */
  steer?: Steerer;
  /** Called with each problem the engine reported and carried on past (see {@link PlayError}): a condition
   *  that failed and counted as false, an effect that failed and was skipped, a set-up problem (reported as
   *  the constructor ends), a load whose place has gone. Unset, each is written to `console.warn`, so none is
   *  ever silent. */
  onError?: (error: PlayError) => void;
  /** Called with the saved values a load put back to their defaults because they no longer fit their
   *  declarations: a stage, an enum value or a flag deleted since the save was taken, or a value of another
   *  type. Each says where it was (`scope`, the registry key), its `name`, and what the save held. Loads refit
   *  (`registry.load(blob, { refit: true })`), so a stage the build no longer has never reaches a gate that
   *  orders it. Called after `loadGame`, `restoreFlow` and each bag a flow makes that claims saved values, with
   *  what the registry had put back since it last said; a game that loads its own registry passes
   *  `{ refit: true }` too, and hears those here as the engine's bags claim them. Unset, each is written to
   *  `console.warn`, so a drifted save is never silent. The same hook on every runtime. */
  onRefit?: (misfits: LoadMisfit[]) => void;
  /** Retain a trace of the engine's decisions (what it chose and why), readable through `engine.log()` and
   *  `flow.log()`. Off by default, so a shipped game pays nothing for it. `onDryChoice` works with the log off. */
  log?: boolean;
}

/** Options for opening a flow. */
export interface OpenFlowOptions {
  /** Scene to start at - its host-facing gameId (address) OR its internal id; defaults to the
   *  bundle's first scene. */
  scene?: string;
  /** Block within the scene to start at - its gameId (scene-scoped address) OR its internal id. */
  block?: string;
  /** Seed for this flow's PRNG (defaults to the engine's `seed`). */
  seed?: number;
}
