// The FlowHost: everything an engine shares with the flows it owns, and the internal types a flow keeps.
//
// The engine builds one host as it's constructed and hands the same object to every flow. Most of it is read
// only: the bundle and the indexes built from it. The rest is shared state that flows mutate as they play
// (shared visit counts and selector cursors, the shared `@scene` bags, the ladder and ref caches), and a few
// settings the engine changes live (`strings` on a locale change, `captionsOn`, `steer`, `tracing`, `journal`).

import type { PropertyBag, ScopeDeclaration, ScopeRegistry } from "@wildwinter/scoperegistry";
import type { Bundle, CompiledBlock, CompiledGroup, CompiledSnippet, GameData } from "@patterkit/model";
import type { BeatPad } from "./pads.js";
import type { Journal } from "./checkpoint.js";
import type { ChoicePrompt, LogEntry, PlayError, Steerer, TraceEvent } from "./types.js";

/** A node a block or group can hold: what a selector picks among. */
export type SelectableNode = CompiledGroup | CompiledSnippet;

/** A set-up problem found while the engine is built, reported once it can report (see PlayError `setup`). */
export interface SetupProblem { node: string; message: string }

export interface FlowHost {
  bundle: Bundle;

  // --- Strings and speakers ---
  /** IDs-only build (`localisation.mode === "ids"`, no source-debug): the engine emits each beat's ID as
   *  its text and omits character names, leaving localisation to the game. */
  emitIds: boolean;
  /** The active locale's string table. */
  strings: Record<string, string>;
  /** The default locale's string table: the fallback for a key the active locale is missing. */
  defaultStrings: Record<string, string>;
  /** Cast name -> authored `displayName` (the fallback when no loc string exists). */
  castDisplay: Map<string, string>;
  /** Speaker qualifier gameId -> authored name (the fallback when no loc string exists). */
  qualifierDisplay: Map<string, string>;
  /** `<name>\0<gameId>` -> a character's own label with that qualifier, for the overridden pairs only. A pair
   *  not here follows the speaker pattern, whatever a loc file holds for it. */
  speakerLabels: Map<string, string>;
  /** The project's speaker pattern (the fallback for the `speaker:pattern` string). */
  speakerPattern: string;
  /** Closed captions: show caption cues in dialogue lines (default true). Changed live by `setClosedCaptions`. */
  captionsOn: boolean;
  captionOpen: string;
  captionClose: string;
  /** A cast member whose lines are pure captions: with captions off, all of its dialogue and its speaker are
   *  omitted. Default `SFX`. Empty = no caption character. */
  captionCharacter: string;

  // --- Indexes over the bundle ---
  nodeIndex: Map<string, SelectableNode>;
  blockIndex: Map<string, { sceneId: string }>;
  blockById: Map<string, CompiledBlock>;
  /** Host-facing addresses: scene gameId -> internal id, and per scene, block gameId -> internal id. */
  sceneGameIdToId: Map<string, string>;
  blockGameIdToId: Map<string, Map<string, string>>;
  /** Author tags: node id -> accumulated tags (own + every ancestor's, deduped). */
  tagIndex: Map<string, string[]>;
  /** Every line and text beat's resolved pause (pads.ts). */
  padIndex: Map<string, BeatPad>;

  // --- Properties ---
  /** The game's one registry: `@patter` (the shared globals), host scopes, every instance bag. */
  registry: ScopeRegistry;
  /** True when the engine made the registry (a standalone game): `saveGame()` then carries its values. */
  readonly ownsRegistry: boolean;
  /** The shared `@patter` globals' bag, registered under `patter`. */
  patterBag: PropertyBag;
  /** Host scopes this engine self-backed and registered (the game bound none, nobody else had). */
  hostScopes: string[];
  /** Declarations of the shared `@patter` globals (reseeded by `engine.reset()`). */
  patterSharedDecls: ScopeDeclaration[];
  /** Declarations of the per-flow `@patter` globals (seed each flow's own bag). */
  patterLocalDecls: ScopeDeclaration[];
  /** Lowercase names of the shared globals: routes a `@patter` ref to the engine's bag or the flow's. */
  patterSharedNames: Set<string>;
  /** Per scene, the lowercase names of its shared `@scene` props: routes a `@scene` ref the same way. */
  sceneSharedNames: Map<string, Set<string>>;
  /** Per scene, the shared `@scene` props' bag, registered under `keys.sharedScene(sceneId)`. Made the first
   *  time any flow needs the scene, so a bag loaded before then waits in the registry and is claimed here. */
  sharedSceneBags: Map<string, PropertyBag>;
  /** Each declaration set's quality ladders, built on first use (see `ladders`). */
  qualityLadders: Map<string, Map<string, readonly string[]>>;
  /** Memoised ref splits. A split depends only on the registry's set of scopes, so the memo is dropped
   *  whenever that moves (`refSplitRevision`). */
  refSplitCache: Map<string, { scope: string; name: string }>;
  refSplitRevision: number;

  // --- Shared play state ---
  /** Per-node entry counts across every flow. */
  sharedVisits: Map<string, number>;
  /** Selector cursors of `shared` groups. */
  sharedSelectors: Map<string, SelectorState>;
  /** The open checkpoint's journal, or null when none is open. */
  journal: Journal | null;
  customRng?: () => number;
  /** Play a chosen option's prompt as its first beat (spec §5). */
  replayPromptOnChoose?: boolean;

  // --- Reporting ---
  /** True when the run asked for a log. */
  logEnabled: boolean;
  /** True when anything takes the decisions: the log, or an `onTrace` handler. Flows skip the work only a
   *  decision needs (a run walk's entry, a write's previous value) otherwise. */
  tracing: boolean;
  /** A flow's events reach the engine's stream through here, tagged with the flow id. */
  emitEngine: (flow: string, event: TraceEvent, scene?: string) => void;
  onDryChoice?: (groupId: string) => void;
  /** The tooling steerer, when one was given in a usable shape. */
  steer?: Steerer;
  /** Where a problem the engine carried on past is reported (see PlayError). */
  onError: (error: PlayError) => void;
  /** Say what the registry's refitting loads have put back since it last said (EngineOptions.onRefit). */
  reportRefits: () => void;
}

/** A pending choice. */
export interface ChoiceState {
  groupId: string;
  /** The options offered, without their prompts: those are built again, in the language in use, each time the
   *  choice is delivered. */
  options: PendingOption[];
  byId: Map<string, SelectableNode>;
  /** Each option's prompt as it was last delivered, for a replay to speak exactly what the player saw. */
  shown: Map<string, ChoicePrompt | undefined>;
}

/** One option of a pending choice: what a save keeps (`SavedChoiceOption`). */
export interface PendingOption {
  id: string;
  eligible: boolean;
  gameData?: GameData;
}

/** Where a load found its saved place gone from the build (§9.8), to resume from once the flow's bags are back. */
export interface Drift {
  /** The report's node: the saved snippet, or at a pending choice its group. */
  node: string;
  /** What has gone and what the flow does instead, for the report's message. */
  instead: string;
  /** The choice to offer again: the one the gone option belonged to, or a pending choice none of whose options survive. */
  reoffer?: CompiledGroup;
}

/** A sequence's cursor. */
export interface SelectorState {
  /** Sequential: picks taken. */
  seq?: number;
  /** Shuffle and Best match: child ids still undrawn this pass (undefined = not started). */
  bag?: string[];
  /** The last child picked, so a reshuffle never repeats it straight away. */
  last?: string;
}

/** A retained decision log, the engine's or a flow's. `seq` keeps counting across a clear, so two reads of a
 *  log either side of one still agree about order. */
export class DecisionLog<Extra extends object> {
  readonly entries: Array<LogEntry & Extra> = [];
  private seq = 0;

  append(event: TraceEvent, extra: Extra, scene: string | undefined): void {
    this.entries.push({ ...event, ...extra, seq: this.seq++, ...(scene ? { scene } : {}) } as LogEntry & Extra);
  }

  clear(): void {
    this.entries.length = 0;
  }
}
