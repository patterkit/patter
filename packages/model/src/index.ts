// ---------------------------------------------------------------------------
// @patterkit/model - Patter data-model types (the shape source-of-truth).
//
// Faithful to the on-disk schema spec. Covers the SOURCE format - the flow tree
// (scene/block/group/snippet/beat/jump), the project file, locale files, the
// authoring file - and, at the bottom, the EXPORT BUNDLE types (schema §10).
// Save / runtime-state types (schema §9) live with the runtime.
//
// All conditions and effect expressions are stored as `src` strings here (no
// AST in source); see @wildwinter/expr for the expression language.
// ---------------------------------------------------------------------------

import type { AstNode } from "@wildwinter/expr";
import { gameIdify, isValidGameId } from "@wildwinter/toolkit";

export type ScalarValue = boolean | number | string | string[];

/** Developer-defined host metadata (spec §17). Opaque to Patter. */
export type GameData = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Effects (spec §15) - state mutation at snippet seams. SET-ONLY: an effect is a property
// mutation and nothing else. Host event emission is NOT an effect - it rides on gameData
// (snippet- or beat-level), see spec §15 "Host calls".
// ---------------------------------------------------------------------------

export type Effect =
  // property mutation: assign `target` (a ref "@name" / "@scope.name") the result of `value`.
  { kind: "set"; target: string; value: string };

// ---------------------------------------------------------------------------
// Jumps (spec §3) - a snippet's optional routing action.
// ---------------------------------------------------------------------------

/** A scene/block id, or the reserved "END". */
export type JumpTarget = string;

export interface Jump {
  to: JumpTarget;
  /** "jump" (one-way, default) or "call" (jump-and-return via the flow callstack). */
  mode?: "jump" | "call";
}

// ---------------------------------------------------------------------------
// Beats (spec §2) - the atomic content units inside a snippet.
// ---------------------------------------------------------------------------

// A scene holds any mix of the three kinds (spec §2): spoken dialogue, prose
// text, and engine instructions.

export interface LineBeat {
  id: string;
  kind: "line";
  /** Speaker; must be a member of the project cast (validated). */
  character?: string;
  /** Performance direction, language-neutral (never localised). */
  direction?: string;
  /** Speaker qualifier: the `gameId` of one of the project's qualifiers (`vo`, `os`, `radio`), which says
   *  how the line is delivered (`TAM (O.S.)`), not who says it. Absent = none. The speaker is still
   *  `character` for every authoring and reporting purpose. See `SpeakerQualifier`. */
  qualifier?: string;
  /** The pause after this beat, before the next, in seconds (`padAfter`, design/proposals/line-padding.md):
   *  positive waits, zero follows at once, negative starts the next line that long before this one ends (a
   *  cut-in). Absent = the nearest `padAfterDefault` above it, else the project's, else `DEFAULT_PAD_AFTER`.
   *  Never negative on a snippet's last line or text beat: the runtime clamps it to zero there. */
  padAfter?: number;
  gameData?: GameData;
  /** Bundle only: this node's extension values, by extension id, raw as authored (editor-only fields
   *  stripped). Source keeps them in extension shards (`.patterextension`), never here. Absent when the
   *  node has none. */
  extensions?: NodeExtensions;
  /** Author-defined freeform tags (#215): a cross-cutting label layer that travels to the runtime.
   *  At runtime a beat's tags are the UNION of its own and every ancestor's (scene → block → group(s) →
   *  snippet → beat). Each tag is letters/digits/symbols with NO comma and NO whitespace; deduped. */
  tags?: string[];
}

/**
 * Text - speaker-less prose (spec §2). Never voiced; its
 * localised text always permits inline `{@name}` interpolation (spec §16). This
 * is the on-screen-text role (e.g. "A door slams!") - distinct from a game-event
 * beat, which is a pure engine instruction with no localised content.
 */
export interface TextBeat {
  id: string;
  kind: "text";
  /** The pause after this beat, before the next, in seconds (`padAfter`, design/proposals/line-padding.md):
   *  positive waits, zero follows at once, negative starts the next line that long before this one ends (a
   *  cut-in). Absent = the nearest `padAfterDefault` above it, else the project's, else `DEFAULT_PAD_AFTER`.
   *  Never negative on a snippet's last line or text beat: the runtime clamps it to zero there. */
  padAfter?: number;
  gameData?: GameData;
  /** Bundle only: this node's extension values, by extension id, raw as authored (editor-only fields
   *  stripped). Source keeps them in extension shards (`.patterextension`), never here. Absent when the
   *  node has none. */
  extensions?: NodeExtensions;
  /** Author tags (#215). See LineBeat.tags. */
  tags?: string[];
  /** Bundle only: this text beat is ACTION, a direction to the people staging the scene that the player
   *  never sees (design/proposals/action-text.md). Set by the compiler on every text beat of a dialogue scene
   *  (`isDialogueScene`) when the project's `localiseDialogueText` is off; its text is then the source in
   *  every locale. Absent = shown text. Never in source. */
  action?: true;
}

/**
 * A GAME EVENT (spec §2): a pure engine instruction with no player-facing text - just `gameData` the host
 * reads when the beat plays (comments / docs attach via the authoring file by id). Named "game event"
 * rather than "action" because a screenplay's "action" is prose, which is our text beat. Player-facing
 * words are a line or text beat instead.
 */
export interface GameEventBeat {
  id: string;
  kind: "gameEvent";
  gameData?: GameData;
  /** Bundle only: this node's extension values, by extension id, raw as authored (editor-only fields
   *  stripped). Source keeps them in extension shards (`.patterextension`), never here. Absent when the
   *  node has none. */
  extensions?: NodeExtensions;
  /** Author tags (#215). See LineBeat.tags. */
  tags?: string[];
}

export type Beat = LineBeat | TextBeat | GameEventBeat;

// ---------------------------------------------------------------------------
// Selectable nodes - Group and Snippet (spec §2, §4).
// ---------------------------------------------------------------------------

export type Selector =
  | "run" | "branch" | "sequence" | "choice";

/** How a `sequence` walks its children. `specificity` = **Best match**: pick the eligible
 *  child whose condition most specifically fits the current state (the most atomic constraints
 *  actively holding it true); equally-specific ties break by the seeded shuffle. A child with no
 *  condition scores zero, so it acts as the filler that wins only when nothing more specific is
 *  eligible. Composes with `exhaust`: `repeat` re-scores every visit (re-pickable, the Best-match
 *  default), `once` uses each pick up so the group slides down to the filler (graceful degradation). */
export type SelectorOrder = "sequential" | "shuffle" | "specificity";
/** What a `sequence` does after one full pass through its children. */
export type SelectorExhaust = "once" | "repeat" | "stick";

/**
 * `sequence` selector config (spec §4). One stateful picker with two orthogonal
 * axes subsumes Ink's stopping / cycle / once / shuffle and their combinations.
 * Defaults: `order: "sequential"`, `exhaust: "once"`. `shuffle` draws without
 * replacement and never repeats a line back-to-back (built in).
 */
export interface SequenceOptions {
  order?: SelectorOrder;
  exhaust?: SelectorExhaust;
}

export interface Snippet {
  id: string;
  type: "snippet";
  /** Eligibility (and the conditional-jump test). Expression src. */
  condition?: string;
  /** Zero or more beats; zero beats + a jump = a pure jump (spec §3). */
  beats?: Beat[];
  onEnter?: Effect[];
  onExit?: Effect[];
  /** The default `padAfter` for the line and text beats inside it that set none (the nearest default wins:
   *  snippet, then each group, innermost first, then block, then scene, then the project). */
  padAfterDefault?: number;
  gameData?: GameData;
  /** Author tags (#215). See LineBeat.tags. */
  tags?: string[];
  /** Optional routing action; fires after `beats`. */
  jump?: Jump;
  // Choice-option field (only meaningful when this snippet is a bare `choice` child,
  // the runtime-tolerance shape, spec §5): the option's prompt is its first content line.
  /** Omit this option entirely when its condition fails (default: show greyed). */
  secretUntilEligible?: boolean;
  /** Repeatable choice option (spec §5). `true`: always offered while its condition passes (Ink `+`).
   *  Default `false`: once-only - after the player follows it once it is gone from `getChoices`
   *  entirely (not delivered, not flagged unavailable - just absent; Ink `*`). */
  sticky?: boolean;
  /** The choice's fallback option (spec §5). Never delivered as a normal option; auto-followed the
   *  moment it is the ONLY eligible option left (its own condition still applies). At most one per
   *  choice. Default `false`. */
  fallback?: boolean;
}

/** An option's prompt beat (spec §5): a single line | text beat - the choice text. */
export type PromptBeat = LineBeat | TextBeat;

export interface Group {
  id: string;
  type: "group";
  condition?: string;
  /** How the group's children are walked. Default (omitted) = `"run"`: play them in order. */
  selector?: Selector;
  /**
   * For the memoried `sequence` selector (spec §7): is the selector's cursor
   * SHARED across all flows (one cursor world-wide - e.g. two NPCs never draw the
   * same shuffled line) or kept per-flow? Default `false` (per-flow). Orthogonal to
   * a property's `shared` flag; same name, same idea.
   */
  shared?: boolean;
  /** `sequence` config (order × exhaust, spec §4). */
  options?: SequenceOptions;
  children: Array<Group | Snippet>;
  /** The default `padAfter` for the line and text beats inside it that set none (the nearest default wins:
   *  snippet, then each group, innermost first, then block, then scene, then the project). */
  padAfterDefault?: number;
  gameData?: GameData;
  /** Author tags (#215). See LineBeat.tags. */
  tags?: string[];
  // Option-position fields (spec §5): valid ONLY when this group is a direct child
  // of a `choice` group - where it is an OPTION whose `children` are the option's
  // content run. Validator-enforced; never carried by a normal group.
  /** The choice text (spec §5): a single line | text beat, always present on an
   *  authored option. IS the host's choice text - no derivation, no look-ahead. */
  prompt?: PromptBeat;
  /** Keep this option out of `getChoices()` while ineligible (secrecy). Default false. */
  secretUntilEligible?: boolean;
  /** Repeatable choice option (spec §5). `true`: always offered while its condition passes (Ink `+`).
   *  Default `false`: once-only - after the player follows it once it is gone from `getChoices`
   *  entirely (not delivered, not flagged unavailable - just absent; Ink `*`). */
  sticky?: boolean;
  /** The choice's fallback option (spec §5). Never delivered as a normal option; auto-followed the
   *  moment it is the ONLY eligible option left (its own condition still applies). At most one per
   *  choice. Default `false`. */
  fallback?: boolean;
}

// ---------------------------------------------------------------------------
// Addressable nodes - Block and Scene (spec §2).
// ---------------------------------------------------------------------------

export interface Block {
  id: string;
  type: "block";
  /** Mandatory, author-editable (jump targets must show a readable destination). */
  name: string;
  /**
   * The author-editable, host-facing ADDRESS (spec §6) - a readable slug the runtime targets
   * ("play this block"), distinct from the opaque immutable `id` (the internal join key). Absent =
   * derived from `name` (`effectiveGameId`); present = author-pinned (survives renames). Unique
   * within its scene (scene-scoped addressing). Hyphen-slug form (see core `gameIdify`).
   */
  gameId?: string;
  children: Array<Group | Snippet>;
  /** The default `padAfter` for the line and text beats inside it that set none (the nearest default wins:
   *  snippet, then each group, innermost first, then block, then scene, then the project). */
  padAfterDefault?: number;
  gameData?: GameData;
  /** Author tags (#215). See LineBeat.tags. */
  tags?: string[];
}

export interface Scene {
  id: string;
  type: "scene";
  name: string;
  /**
   * The author-editable, host-facing ADDRESS (spec §6) - a readable slug the runtime targets
   * ("play this scene"), distinct from the opaque immutable `id`. Absent = derived from `name`
   * (`effectiveGameId`); present = author-pinned. Unique project-wide. Hyphen-slug form (core `gameIdify`).
   */
  gameId?: string;
  /** Host metadata - e.g. `location` lives here, not as a core field. */
  gameData?: GameData;
  /** The default `padAfter` for the line and text beats inside it that set none (the nearest default wins:
   *  snippet, then each group, innermost first, then block, then scene, then the project). */
  padAfterDefault?: number;

  /** Author tags (#215). See LineBeat.tags. */
  tags?: string[];
  /** Entry behaviour / setup (spec §15). */
  onEntry?: Effect[];
  /**
   * Scene-scoped property declarations - `@scene` (spec §7). Each may be marked
   * `shared` (one value across all flows in the scene) or not (per-flow, the
   * default); the reference is `@scene.name` either way.
   */
  sceneProps?: PropertyDecl[];
  /** One or more blocks; the first is the default entry. */
  blocks: Block[];
}

/** A flow file (.patterflow) - one scene. */
export interface FlowFile {
  schema: string;          // "patter/flow@0"
  scene: Scene;
}

export type FlowNode = Scene | Block | Group | Snippet;

/**
 * Visit every selectable node (group / snippet) under a children list,
 * depth-first in authored order. Generic over the source AND compiled trees
 * (both share the group/snippet shape) - THE one tree walk; validators,
 * indexers, and exporters all route through it so no hand-rolled walker can
 * forget a level (or a string-bearing field on one).
 */
export function walkNodes<N extends { type: string }>(
  nodes: ReadonlyArray<N>,
  visit: (node: N) => void,
): void {
  for (const node of nodes) {
    visit(node);
    // Groups carry children; snippets do not. Accessed structurally so the one
    // walker serves both the source and compiled trees.
    const children = (node as { children?: ReadonlyArray<N> }).children;
    if (children) walkNodes(children, visit);
  }
}

const NO_BEATS: ReadonlyArray<Beat> = [];

/**
 * The beats a node holds itself: an option group's prompt (its on-screen choice text), a snippet's beats, and
 * none for anything else. Generic over the source and compiled trees, as `walkNodes` is. With `walkNodes`, every
 * beat under a children list, for a walk that also does something per node; `walkBeats` is the two together.
 */
export function beatsOf(node: { type: string; prompt?: PromptBeat; beats?: ReadonlyArray<Beat> }): ReadonlyArray<Beat> {
  if (node.type === "group") return node.prompt ? [node.prompt] : NO_BEATS;
  return node.beats ?? NO_BEATS;
}

/**
 * Visit every beat under a children list, depth-first in authored order: each option group's prompt and each
 * snippet's beats (`beatsOf`), with the group or snippet holding it. THE beat walk, over `walkNodes`, so a new
 * beat-bearing field is added in one place.
 */
export function walkBeats<N extends { type: string; prompt?: PromptBeat; beats?: ReadonlyArray<Beat> }>(
  nodes: ReadonlyArray<N>,
  visit: (beat: Beat, owner: N) => void,
): void {
  walkNodes(nodes, (node) => { for (const beat of beatsOf(node)) visit(beat, node); });
}

/**
 * A beat with NO content worth keeping: an empty line / text bubble left behind - e.g. a snippet seeded
 * only so a jump could hang off it. Such a beat would render at runtime as a blank line that (lacking any
 * localised string) falls back to emitting its raw id, so the editor drops it on save. `hasText` = the
 * beat has a non-empty display string. A game-event beat is never contentless (it's a pure instruction),
 * and a beat carrying `gameData` or `tags` is meaningful even with no text. A jump-only snippet is then
 * just `{ jump }` with zero beats - which is valid.
 */
export function isContentlessBeat(beat: Beat, hasText: boolean): boolean {
  if (beat.kind === "gameEvent") return false;
  if (hasText) return false;
  if (beat.gameData && Object.keys(beat.gameData).length > 0) return false;
  if (beat.tags && beat.tags.length > 0) return false;
  return beat.kind === "text" || (!beat.character && !beat.direction);
}

// ---------------------------------------------------------------------------
// Game IDs (spec §6) - the author-editable, host-facing ADDRESS for an
// addressable node (scene / block): a hyphen-slug the runtime targets, distinct
// from the opaque immutable `id` and the computed readable `handle`. The rules
// are the family's, in `@wildwinter/toolkit` (Storylets addresses its cards by
// the same ones), and live in the shape layer's dependencies so the runtime can
// compute effective addresses without depending on @patterkit/core (which
// re-exports them). Re-exported here, so `@patterkit/model`'s API is unchanged.
// ---------------------------------------------------------------------------

export { gameIdify, isValidGameId };

// ---------------------------------------------------------------------------
// Property names (design: `@wildwinter/app-shell` src/property-names.ts, which
// holds the same rules as the shell's defaults and argues them).
//
// Not house style: the rule is what `@wildwinter/expr` can parse. Its lexer takes
// an identifier as /[a-zA-Z_][a-zA-Z0-9_]*/ and folds it to lower case, so
// `@patter.isNight` reaches a property called `isnight`, `@patter.9lives` and
// `@patter.not` are parse errors, and `@patter.is-night` is not an error at all:
// it compiles to `@patter.is` MINUS the string "night". That last one is why the
// rule is worth enforcing rather than trusting - it is the only violation that
// silently means something else.
//
// These live here, and not behind an import of the UI kit, because the compiler,
// the CLI and the JS runtime embedded in game engines all resolve state by them.
// `packages/model/test/property-name-parity.test.ts` holds them to the shell's.
// ---------------------------------------------------------------------------

/** The words `@wildwinter/expr` lexes as keywords, so no property may be called one.
 *  `packages/model/test/property-name-grammar.test.ts` probes the real parser rather
 *  than trusting this copy. */
// A legal property NAME is a fact about the expression language, not about this
// model: `not` is reserved because the tokeniser reads it as an operator. Both
// families kept their own copy of the rule AND of the keyword list, a list
// neither owned. @wildwinter/expr derives the list from its own tokeniser, so a
// keyword added there cannot leave a stale copy here.
//
// Re-exported so nothing that imports them has to move.
export {
  propertyNameify, isValidPropertyName, isCaseOnlyPropertyName, RESERVED_PROPERTY_NAMES,
} from "@wildwinter/expr";
/** The effective address: the explicit `gameId` if pinned, else derived from `name`. */
export function effectiveGameId(entity: { gameId?: string; name: string }): string {
  const g = entity.gameId?.trim();
  return g ? g : gameIdify(entity.name);
}

/** A bundle's scenes by their address (effective gameId), for `resolveSceneRef` to look up in. */
export function sceneAddressIndex(scenes: Readonly<Record<string, { gameId?: string; name: string }>>): Map<string, string> {
  const byAddress = new Map<string, string>();
  for (const [id, scene] of Object.entries(scenes)) byAddress.set(effectiveGameId(scene), id);
  return byAddress;
}

/**
 * THE rule for resolving a scene reference to its internal id: its address (the effective gameId, the
 * host-facing name, spec §6) first, then its internal id. Undefined when neither names a scene.
 *
 * One rule for the runtime's openFlow, goto and every engine lookup, and for every tool that has to land
 * where the game will (the Storylet Engine's Board and pairing check, Patterpad's Show Card). Each used to
 * keep a copy, and the copies tried the internal id first, so where one scene's id was another's gameId
 * they picked a different scene from the one the game opened (family parity item 1). Pass `byAddress`
 * (from `sceneAddressIndex`) to look up many references in one bundle without rebuilding it.
 */
export function resolveSceneRef(
  scenes: Readonly<Record<string, { gameId?: string; name: string }>>, ref: string, byAddress?: ReadonlyMap<string, string>,
): string | undefined {
  return (byAddress ?? sceneAddressIndex(scenes)).get(ref) ?? (Object.hasOwn(scenes, ref) ? ref : undefined);
}

// ---------------------------------------------------------------------------
// Project file (.patterproj) - spec §14, schema §6.
// ---------------------------------------------------------------------------

export type PropertyType = "boolean" | "number" | "string" | "flags" | "enum" | "quality";

export interface PropertyDecl {
  name: string;
  type: PropertyType;
  default?: ScalarValue;
  /**
   * The orthogonal *sharing* axis (spec §7): is this property's value shared across
   * all flows (one world value) or kept per-flow? It does NOT change the reference
   * syntax - sharing is set here, on the declaration, not by a different scope token.
   * The default depends on the scope it is declared in: a **global** property
   * (project `properties` -> `@patter`) defaults to **shared**; a **scene-local**
   * property (scene `sceneProps` -> `@scene`) defaults to **not shared** (per-flow).
   */
  shared?: boolean;
  /**
   * Persistence axis, for **scene-local (`@scene`) properties** (spec §7). Default
   * `false`: the value PERSISTS across scene re-entries (like every other property).
   * `true`: the value is **reseeded to its default on every scene entry** - "fresh
   * each playthrough" (Ink's `temp`). Orthogonal to `shared`. Ignored on global
   * (`@patter`) properties, which always persist for the life of the piece.
   */
  temporary?: boolean;
  /** For enum / flags. */
  values?: string[];
  /** For quality: the ORDERED ladder of stage names (the shared engine's quality type, expr 0.4.0).
   *  Ordering operators compare by position in this list and `advance()` steps along it, so the order
   *  is the meaning - unlike `values`, whose order is presentation only. Default seeds to the first
   *  stage when no `default` is declared. */
  stages?: string[];
  /** Free-text author note documenting what this property is for (authoring only; shown as a hint). */
  purpose?: string;
}

/**
 * A property of a host / world scope (`@world`, `@game`, ...). The same shape the
 * `@wildwinter/scoperegistry` `scopeRegistrySpec` uses, declared structurally here
 * so the model stays free of a runtime dependency. `default` seeds the standalone
 * runtime's self-backed bag (see `HostScopeSpec`); `writable: false` makes the
 * property read-only to the story (validated at compile time).
 */
export interface HostScopeDecl {
  name: string;
  type: PropertyType;
  values?: string[];
  /** For quality: the ordered stage ladder (see `PropertyDecl.stages`). */
  stages?: string[];
  default?: ScalarValue;
  writable?: boolean;
  /** Free-text author note documenting the property (authoring only; shown as a hint). */
  purpose?: string;
}

/** One scope (`token`) in a project's host-scope registry. */
export interface HostScopeSpec {
  /** The scope token after `@` (e.g. `"world"`). Must not collide with Patter's own
   *  `patter` / `scene` / `flow`. */
  token: string;
  /** Scope-level read/write default for its declarations (default true). */
  writable?: boolean;
  /** Property declarations; omit for an opaque scope (any name, unchecked). */
  declarations?: HostScopeDecl[];
}

/**
 * A project's host-scope registry: the `scopeRegistrySpec` it OWNS (spec
 * design/scope-registry.md §6). Makes `@world` (and any host scope) first-class
 * in a standalone project: the compiler validates references into it, the runtime
 * self-backs it from declaration defaults when no host resolver claims the token,
 * and coverage drives its values. Structurally identical to scoperegistry's
 * `ScopeRegistrySpec` so it threads straight through the compiler.
 */
export interface HostScopeRegistry {
  version: number;
  scopes: HostScopeSpec[];
}

/**
 * A coverage input driver (#159, design/scope-registry.md §7): during a coverage run the harness feeds a
 * host-scope property (`@world.x`) values from `values` so branches gated on external state get exercised.
 * @world is the game-engine seam: @patter / @scene are story-owned and covered for free, so are never driven.
 */
export interface CoverageDriver {
  /** The host-scope ref to drive, e.g. `"@world.phase"`. */
  ref: string;
  /** `"initial"`: set once when each playthrough starts. `"recurring"`: re-rolled at choice points so a
   *  single run can pass through several world states. */
  kind: "initial" | "recurring";
  /** For a recurring driver: how often to re-roll at a choice point (default `"sometimes"`). */
  cadence?: "rarely" | "sometimes" | "often";
  /** The pool the harness picks from (uniform). Empty = the driver is inert. */
  values: ScalarValue[];
}

/** A character's grammatical gender, for localisation. Translators need it to inflect the speaker's own
 *  lines in gendered languages (adjectives, participles, pronouns), which the source text alone often
 *  cannot tell them. Absent means "not specified". Authoring-only: it never reaches the runtime bundle,
 *  but it IS carried into the localisation handoff formats as translator context (spec §14).
 *
 *  Free text, not a closed set: real languages need more than three genders (common/utrum, animate/
 *  inanimate, and so on) and translators name them differently. `COMMON_GENDERS` seeds the editor's
 *  auto-suggest so the everyday values stay spelled consistently; anything else is still valid. */
export type GrammaticalGender = string;

/** The everyday grammatical genders the Cast editor offers as auto-suggest defaults. Not exhaustive and
 *  not enforced - a project may use any string (see `GrammaticalGender`). */
export const COMMON_GENDERS = ["male", "female", "neuter"] as const;

export interface CastMember {
  /** The character ID (matched by a beat's `character`); language-neutral key. */
  name: string;
  /** Localised player-facing name - a localisation id (project-level strings). */
  displayName?: string;
  /** Grammatical gender for translators (see `GrammaticalGender`); absent = not specified. */
  gender?: GrammaticalGender;
  /** Free-text production notes about the character (casting, voice, intent) - authoring only. */
  notes?: string;
  /** The voice actor cast for this character, if known - surfaced in the VO script export (spec §16).
   *  Authoring-only (not shipped in the runtime bundle). */
  actor?: string;
  /** This character's own label with a qualifier, by the qualifier's `gameId`, in the source language
   *  (`{ vo: "Your thoughts" }`), where the project's speaker pattern shouldn't apply. Localised as the
   *  `speaker:<name>:<gameId>` string (`speakerLabelKey`). Absent for every pair that follows the pattern. */
  qualifierLabels?: Record<string, string>;
  /** The character's colour in the editors (their cue, the play window, the readable script): a slot of the
   *  family's curated palette, 0 to 11. Absent, the colour comes from a hash of the name, so a cast needs no
   *  setup; renaming a character stamps the old name's slot here, so they keep their colour. Authoring only
   *  (not shipped in the runtime bundle). */
  colour?: number;
  /** The voice Placeholder Speech gives this character (a Google voice name such as `en-GB-Standard-B`, or an HD
   *  one such as `en-GB-Chirp3-HD-Kore`; one from the other tier than the project's is used, with a warning).
   *  Absent, the default comes from a hash of the name (narrowed by `gender` when it's male or female);
   *  renaming a character stamps the old default here, so they keep their voice. Authoring only. */
  placeholderVoice?: string;
  gameData?: GameData;
}

/** A speaker qualifier (a screenplay's character extension): `V.O.`, `O.S.`, `RADIO`, or the project's own.
 *  A line stores the `gameId`; the `name` is what the cue, Play, and the scripts show, and is localised as a
 *  character name is (`qualifierStringKey`). */
export interface SpeakerQualifier {
  /** What code switches on, and what a line stores. Unique in the project; hyphen-slug form (`gameIdify`). */
  gameId: string;
  /** What the script shows (`V.O.`). Free to change: lines hold the `gameId`. */
  name: string;
  /** What the qualifier means, for writers. Authoring only. */
  description?: string;
}

/** The qualifiers a project starts with. Their `gameId`s are pinned (`gameIdify` would make `V.O.` into
 *  `v-o`); a qualifier a writer adds takes its `gameId` from `gameIdify(name)`. */
export const DEFAULT_QUALIFIERS: SpeakerQualifier[] = [
  { gameId: "vo", name: "V.O.", description: "Voice-over: the character isn't in the scene (a thought, narration, a voice in the ear)." },
  { gameId: "os", name: "O.S.", description: "Off-screen: the character is there, but not seen (the next room, behind a door)." },
  { gameId: "radio", name: "RADIO", description: "Heard through a radio, a phone, or a loudspeaker." },
];

/** The project's qualifiers: its own list, else the defaults. */
export function projectQualifiers(project: Pick<ProjectFile, "qualifiers">): SpeakerQualifier[] {
  return project.qualifiers ?? DEFAULT_QUALIFIERS;
}

/** The project's qualifiers that some line (or line prompt) in these scenes uses, in the project's order. */
export function usedQualifiers(project: Pick<ProjectFile, "qualifiers">, scenes: Scene[]): SpeakerQualifier[] {
  const used = new Set<string>();
  for (const scene of scenes) {
    for (const block of scene.blocks) {
      walkNodes<Group | Snippet>(block.children, (node) => {
        if (node.type === "group") {
          if (node.prompt?.kind === "line" && node.prompt.qualifier) used.add(node.prompt.qualifier);
          return;
        }
        for (const beat of node.beats ?? []) if (beat.kind === "line" && beat.qualifier) used.add(beat.qualifier);
      });
    }
  }
  return projectQualifiers(project).filter((q) => used.has(q.gameId));
}

/** Every character and qualifier pair the lines use (a line's speaker with its qualifier, option prompts
 *  included), once each, in the order first met. A pair's label is shown only for these. */
export function usedSpeakerPairs(scenes: Scene[]): { character: string; qualifier: string }[] {
  const seen = new Set<string>();
  const out: { character: string; qualifier: string }[] = [];
  const add = (beat: LineBeat): void => {
    if (!beat.character || !beat.qualifier) return;
    const key = `${beat.character}\u0000${beat.qualifier}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ character: beat.character, qualifier: beat.qualifier });
  };
  for (const scene of scenes) {
    for (const block of scene.blocks) {
      walkNodes<Group | Snippet>(block.children, (node) => {
        if (node.type === "group") {
          if (node.prompt?.kind === "line") add(node.prompt);
          return;
        }
        for (const beat of node.beats ?? []) if (beat.kind === "line") add(beat);
      });
    }
  }
  return out;
}

/** A DIALOGUE scene (design/proposals/action-text.md): one with at least one line beat that names a
 *  character, an option's prompt included. Any other scene is a TEXT scene. */
export function isDialogueScene(scene: Scene): boolean {
  let found = false;
  for (const block of scene.blocks) {
    walkNodes<Group | Snippet>(block.children, (node) => {
      if (found) return;
      if (node.type === "group") {
        if (node.prompt?.kind === "line" && node.prompt.character) found = true;
        return;
      }
      for (const beat of node.beats ?? []) if (beat.kind === "line" && beat.character) { found = true; return; }
    });
    if (found) return true;
  }
  return false;
}

/** Whether a scene's text beats are ACTION: a dialogue scene, in a project that doesn't localise dialogue
 *  scenes' text (`localiseDialogueText` off, the default). Its option prompts never are. */
export function textIsAction(project: Pick<ProjectFile, "localiseDialogueText">, scene: Scene): boolean {
  return !project.localiseDialogueText && isDialogueScene(scene);
}

/** The built-in `padAfter`, in seconds, for a project that sets no default of its own: the same on every runtime
 *  and in Patterpad's Play window (design/proposals/line-padding.md section 4). */
export const DEFAULT_PAD_AFTER = 0.6;
/** The range validation keeps a `padAfter` or `padAfterDefault` within, in seconds. */
export const PAD_AFTER_MIN = -10;
export const PAD_AFTER_MAX = 60;

/** How fast a line with no recording is timed against the default, unless the project sets its own
 *  (`estimateSpeed`), and the range validation keeps a project's within: higher is faster. */
export const DEFAULT_ESTIMATE_SPEED = 1;
export const ESTIMATE_SPEED_MIN = 0.5;
export const ESTIMATE_SPEED_MAX = 2.5;
/** How many weighted characters a second a line with no recording is timed at, at speed 1 (`estimateLineDuration`). */
export const LINE_CHARS_PER_SECOND = 14;
/** The shortest and longest a line with no recording lasts, in seconds (`estimateLineDuration`). The shortest is a
 *  speaking time, the least a spoken word plausibly takes, not a reading time: see SUBTITLE_READING_MIN. */
export const LINE_DURATION_MIN = 0.5;
export const LINE_DURATION_MAX = 18;
/** The least time a line's text should stay on screen to be read, in seconds, whether or not the line is that long:
 *  for a tool that shows a line as a subtitle or overhead text, which keeps it up at least this long after a shorter
 *  line ends, overlapping the next if it must. The line itself still ends when it's said (`estimateLineDuration`). */
export const SUBTITLE_READING_MIN = 1.5;

/** Reads a project file's timing for lines without audio from before `estimateSpeed`: a project carrying the old
 *  `estimateSyllablesPerSecond` (syllables a second, 4 the default) and no `estimateSpeed` gets `estimateSpeed` =
 *  the old value / 4, and the old key goes either way, so the next save writes only the new one. A value that isn't
 *  a number is carried across as it is, for validation to report. Changes `project` in place and returns it. Every
 *  reader of a project file calls this once, where it parses the file. */
export function normaliseEstimateSpeed<T extends object>(project: T): T {
  const obj = project as Record<string, unknown>;
  if (!("estimateSyllablesPerSecond" in obj)) return project;
  const old = obj["estimateSyllablesPerSecond"];
  delete obj["estimateSyllablesPerSecond"];
  if (obj["estimateSpeed"] === undefined && old !== undefined) obj["estimateSpeed"] = typeof old === "number" ? old / 4 : old;
  return project;
}

/** The characters `estimateLineDuration` weighs other than 1, as inclusive code point ranges with their weight: Han
 *  3 (CJK Unified Ideographs, Extension A, the Compatibility Ideographs, and Extensions B onwards), kana 2
 *  (hiragana, katakana, the katakana phonetic extensions, and halfwidth katakana), a Hangul syllable block 2.5, and
 *  the soft hyphen 0. Plain ranges rather than Unicode properties, so every runtime holds the same list. */
export const LINE_CHAR_WEIGHTS: readonly (readonly [number, number, number])[] = [
  [0x00ad, 0x00ad, 0],
  [0x3040, 0x30ff, 2],
  [0x31f0, 0x31ff, 2],
  [0x3400, 0x4dbf, 3],
  [0x4e00, 0x9fff, 3],
  [0xac00, 0xd7a3, 2.5],
  [0xf900, 0xfaff, 3],
  [0xff66, 0xff9f, 2],
  [0x20000, 0x3134f, 3],
];

/** How long a line with no recording lasts, in seconds: its weighted characters (`LINE_CHAR_WEIGHTS`, a character
 *  being a code point, 1 unless listed there) at `LINE_CHARS_PER_SECOND` times `speed` (default 1, the project's
 *  `estimateSpeed` when it sets one), clamped to 0.5 to 18 seconds. `text` is the line as it's spoken, in the
 *  project's main language (a line result's `spokenText`), never a translation being shown. `locale` is reserved:
 *  nothing reads it yet. This is the one rule every Patter tool and runtime times a line by: Patterpad's Play
 *  window, the playable HTML page, and the Unity, Unreal, and Godot runtimes, which the conformance corpus holds to
 *  the same numbers. A speed that isn't a finite positive number is 1. A line with a recording lasts as long as the
 *  recording, whatever this says. */
export function estimateLineDuration(text: string, locale?: string, speed?: number): number {
  void locale;
  const s = typeof speed === "number" && Number.isFinite(speed) && speed > 0 ? speed : DEFAULT_ESTIMATE_SPEED;
  let weight = 0;
  for (const ch of text ?? "") {
    const cp = ch.codePointAt(0)!;
    let w = 1;
    for (const [lo, hi, cw] of LINE_CHAR_WEIGHTS) {
      if (cp < lo) break;
      if (cp <= hi) { w = cw; break; }
    }
    weight += w;
  }
  return Math.min(Math.max(weight / (LINE_CHARS_PER_SECOND * s), LINE_DURATION_MIN), LINE_DURATION_MAX);
}

/** A qualifier as it reaches a compiled bundle: its `gameId` and authored name (the unlocalised fallback). */
export interface BundleQualifier {
  gameId: string;
  name: string;
}

/** The cast as it reaches a compiled bundle: the player-facing fields only. `notes`, `actor`,
 *  `gender` and `colour` are authoring / production / translation context, and the compiler drops them, so a shipped
 *  game never carries a real person's name or a writer's private notes. The compiler copies the shipping
 *  fields across explicitly (an allow-list), which is what actually keeps a new authoring field out of
 *  the bundle; this type states the resulting contract for anyone reading a bundle. */
export type BundleCastMember = Omit<CastMember, "notes" | "actor" | "gender" | "colour">;

/** A node TYPE that can carry author-defined gameData fields (the gameData schema, project-level).
 *  Beat kinds map straight through: dialogue = `line`, text = `text`, game event = `gameEvent`.
 *  `option` is a choice's option: a group that is a direct child of a `choice` group, whose gameData the
 *  host reads off the option `getChoices` hands it. Any other group's gameData stays undeclared. */
export type GameDataNodeKind = "scene" | "block" | "snippet" | "line" | "text" | "gameEvent" | "option";

/** The value type of a gameData field: the family's one field-type list, shared with Storylets' card and
 *  outcome fields (patterkit design/family-parity-2026-10.md item 9, patter-qualities.md section 1). Drives
 *  the inspector's editor widget (text / textarea / number / toggle / enum dropdown / flags checklist /
 *  quality ladder). A `quality` value is a stage of the field's own ladder (`stages`), compared by position by
 *  a host, never by the engine. */
export type GameDataFieldType = "text" | "multiline" | "number" | "boolean" | "enum" | "flags" | "quality";

/** One author-defined custom field on a node type (host-integration metadata, NOT expression state). */
export interface GameDataField {
  /** Field key - also the key a node stores its value under in `gameData` (values are name-keyed). */
  name: string;
  type: GameDataFieldType;
  /** The value used when a node sets nothing. Storage is SPARSE - nodes hold only their overrides, and
   *  a reader falls back to this default (so changing it here propagates to every node that didn't set it).
   *  Optional in source: left out, the type's default holds (by the kernel's `defaultFor`), and the compiler
   *  writes it into the bundle, so a bundle's field always has one. An enum's may be `""`, none chosen. */
  default?: ScalarValue;
  /** Allowed values when `type` is "enum", or the flags a "flags" value may hold. */
  values?: string[];
  /** A "quality" field's ordered ladder, by the family's one rule (at least two stages, none empty, none
   *  twice; `@wildwinter/expr`'s `qualityDeclarationProblems`). */
  stages?: string[];
  /** Free-text description of what the field is for - shown as a rollover hint in the inspector. */
  purpose?: string;
}

/** Author-defined gameData fields, grouped by the node type they attach to (project-level schema). */
export type GameDataFields = Partial<Record<GameDataNodeKind, GameDataField[]>>;

// ---------------------------------------------------------------------------
// Status vocabularies (spec §13) - ordered not-done -> done, project-tailorable.
// Tracked PER BEAT in the authoring file (`writing` / `recording`).
// ---------------------------------------------------------------------------

export interface WritingStatusDecl {
  name: string;
  /**
   * Threshold marker: this status AND every later one classify as "ready to
   * record". Declared on exactly one status in the list.
   */
  readyToRecord?: boolean;
  /** Threshold marker: this status and every later one classify as "ready to ship". */
  readyToShip?: boolean;
  /** Theme character-palette slot (0-11) for the per-line status badge / inspector swatch (Patterpad #196).
   *  A slot (not a hex) so it adapts to light/dark + the colour themes. Absent = no colour (neutral). */
  colour?: number;
}

/**
 * The default writing-status ladder (used when a project declares none). The
 * FIRST status is the level-0 / absence status: a beat with no recorded status
 * counts as `stub`. Nothing is inferred from content - tracking is opt-in, and a
 * project that ignores statuses reads as all-stub (so its burndown / script
 * export carry no weight, by design - spec §13).
 */
export const DEFAULT_WRITING_STATUSES: WritingStatusDecl[] = [
  { name: "stub", colour: 0 },                        // red
  { name: "draft 1", colour: 1 },                     // rust
  { name: "draft 2", colour: 2 },                     // ochre
  { name: "edited", readyToRecord: true, colour: 4 }, // green
  { name: "final", readyToShip: true, colour: 9 },    // purple (violet)
];

/** A recording-status rung (#206): like a writing status but with no readiness markers - the recording
 *  ladder is ordered missing -> final and carries a picked palette colour for the inspector chip / report. */
export interface RecordingStatusDecl {
  name: string;
  /** Theme character-palette slot (0-11) for the inspector chip / report bar. Absent = neutral. */
  colour?: number;
}

/** The default recording-status ladder (used when a project declares none). The FIRST rung is the
 *  level-0 / absence status: a beat with no recorded status counts as `missing`. */
export const DEFAULT_RECORDING_STATUSES: RecordingStatusDecl[] = [
  { name: "missing", colour: 0 },    // red
  { name: "scratch", colour: 2 },    // ochre
  { name: "recorded", colour: 4 },   // green
  { name: "final", colour: 9 },      // purple
];

/** Placeholder Speech settings (`ProjectFile.placeholderSpeech`). */
export interface PlaceholderSpeechConfig {
  /** The recording status whose folder holds the speech. It's the one status that isn't a recording: reports
   *  count its lines as still to record, and the scratch recorder treats them as missing. */
  status: string;
  /** The Google service-account key file, relative to the `.patter` folder (forward slashes) or `~/...`. Absent,
   *  the `GOOGLE_APPLICATION_CREDENTIALS` environment variable is used. A path, never the key itself. */
  keyFile?: string;
  /** The voices' language and accent, as a Google language code (`en-GB`). Absent, from the main language. */
  accent?: string;
  /** Which of Google's voices: `standard` (absent means this) or `hd`, Google's Chirp 3 HD voices, which sound
   *  better and are billed at a higher rate per character on the user's own Google account. Changing it changes
   *  every character's default voice, so every line is made again. */
  tier?: "standard" | "hd";
  /** Keep the speech out of version control: an ignore rule for its folder, and no adds. Default off. */
  keepOutOfVersionControl?: boolean;
}

/** The status Placeholder Speech adds when it's turned on and the ladder has none of that name. */
export const PLACEHOLDER_STATUS = "placeholder";

/** The reserved recording status a line takes when it is flagged **needs re-record** (#227): a recorded
 *  take exists but is unusable (bad quality, wrong take), so it must be redone. It is NOT a ladder rung -
 *  it is a regression flag that MASKS the derived / manual rung for the recording script, the production
 *  report, and status browse, so a line "recorded" on disk still shows up as work to do. Reserved so it
 *  can't collide with an author-declared rung; carries its own alert colour. */
export const RERECORD_STATUS = "rerecord";
export const RERECORD_STATUS_DECL: RecordingStatusDecl = { name: RERECORD_STATUS, colour: 1 }; // orange alert

/** One recording rung mapped to the folder its audio files live in (Audio Folders mode). */
export interface RecordingFolder {
  name: string;
  /** Project-relative folder `<audioRoot>/<slug(name)>`, or undefined for the baseline "not recorded" rung. */
  folder?: string;
}

/**
 * Audio Folders (#206): map the recording ladder to its derived folders under a single audio root.
 * Each rung's folder is `<audioRoot>/<slug(name)>`; the FIRST (lowest) rung is the "not recorded"
 * baseline and gets NO folder. The single source of truth shared by the indexer, scratch-save, and the
 * manifest so they never disagree. Returns bare rungs (no folders) when `audioRoot` is empty.
 */
export function deriveRecordingFolders(
  audioRoot: string | undefined,
  statuses: RecordingStatusDecl[],
): RecordingFolder[] {
  const root = audioRoot?.trim();
  return statuses.map((s, i) => {
    if (i === 0 || !root) return { name: s.name };            // baseline rung, or no root configured yet
    return { name: s.name, folder: `${root}/${gameIdify(s.name)}` };
  });
}

/**
 * A class of documentation note (spec §18) - the project-defined vocabulary plus
 * where each class is DELIVERED. The editor (Patterpad) always shows every class;
 * `deliver` governs EXPORTS only. A note inherits down the tree, so a class set
 * on a scene/block flows to its lines (outermost-first).
 */
export interface DocumentationClass {
  name: string;
  /**
   * Export channels this class flows to: a list of channel names, or `"*"` for
   * all. Omitted/empty = editor-only (e.g. "writing"). Built-in channels: `vo`
   * (voice-recording scripts), `loc` (localisation handoff), `editor` (the editable
   * script handed to an outside editor); studios add their own (e.g. `sfx`, `art`),
   * carried now and picked up when that export exists.
   */
  deliver?: string[] | "*";
}

/**
 * The default documentation classes (used when a project declares none). An
 * untyped note (no class) is editor-only by construction; these are the named
 * routes. The vocabulary is project-extensible - a studio replaces this list.
 */
export const DEFAULT_DOCUMENTATION_CLASSES: DocumentationClass[] = [
  { name: "everyone", deliver: "*" }, // every export, and (like all) the editor
  { name: "vo", deliver: ["vo"] },    // voice-recording scripts
  { name: "loc", deliver: ["loc"] },  // localisation handoff
  { name: "editor", deliver: ["editor"] }, // the editable script handed to an outside editor
];
// (An editor-only note still exists: leave a note UNTYPED - it surfaces in the editor but no export.)

/** The version-control system a project is kept under (spec §12). Drives the lock-aware vs merge-based
 *  write path + the emitted VCS config; chosen at create and switchable in Project Settings. */
export type VcsKind = "git" | "perforce" | "plastic" | "svn" | "none";

/** Spell-check setup for a project (Patterpad #177). */
export interface ProjectDictionary {
  /** The active dictionary id - a built-in language ("en-US"/"en-GB") or an app-level imported Hunspell
   *  pair. Absent = derive from the source locale. The imported pair itself lives per-machine (userData),
   *  so only the id travels with the project. */
  language?: string;
  /** The project's custom word list - names, places, invented terms - always accepted. Travels with the
   *  project (shared via VCS), unlike the per-machine imported dictionaries. */
  words?: string[];
  /** Words the author chose to IGNORE (right-click ▸ Ignore on a flagged word). Distinct from `words`:
   *  these aren't vocabulary to add, just tokens to stop flagging in this project (a dialect spelling, a
   *  code). Both suppress the squiggle; they differ in intent + where they surface. Travels with the project. */
  ignore?: string[];
  /** Spell-check on/off for this project (default on). */
  enabled?: boolean;
}

/**
 * Estimating (writing-burndown, spec §13): when a scene is still all guesswork - every status-tracked
 * beat at or below `thresholdStatus` (an unset beat counts as the lowest rung) - the production report
 * REPLACES its actual (placeholder) line count with an estimate, and shares that estimate across the
 * characters appearing in its placeholder lines. Off by default; when off, no estimate appears anywhere.
 * See design/proposals/estimating.md.
 */
export interface EstimatingConfig {
  /** Master on/off. Off (or absent) = the report shows pure actuals, no estimate anywhere. */
  enabled: boolean;
  /** Writing-ladder rung NAME: a scene is estimated only when EVERY status-tracked beat is at or below
   *  this rung. Absent = the lowest rung. */
  thresholdStatus?: string;
  /** The per-scene estimate (written lines) used when no tag override matches. */
  defaultLines: number;
  /** Tag -> lines overrides. A scene carrying a mapped tag uses that number; if it carries several, the
   *  LARGEST wins. */
  tagEstimates?: { tag: string; lines: number }[];
}

/** A folder in the scene list (ProjectFile.sceneFolders): organisational only, it carries no meaning. */
export interface SceneFolder {
  id: string;
  name: string;
  /** The folder it sits in; omitted = the top level. A parent that doesn't exist, or a loop of parents
   *  (only a bad merge makes one), reads as the top level. */
  parent?: string;
}

/** One row of the scene list as laid out by `sceneFolderLayout`, top to bottom with every folder open. */
export interface SceneNavRow {
  kind: "folder" | "scene";
  id: string;
  /** 0 = the top level. */
  depth: number;
  /** The folder this row sits in, if any. */
  folder?: string;
}

export interface SceneFolderLayout {
  /** Every folder and scene, depth first, in authored order. */
  rows: SceneNavRow[];
  /** The scene ids in that order: what the nav, the exports, and the bundle list scenes by. */
  sceneIds: string[];
  /** Each folder's effective parent (undefined = top level), after the forgiving rules. */
  folderParent: Map<string, string | undefined>;
  /** Each scene's effective folder (undefined = top level). */
  sceneFolder: Map<string, string | undefined>;
}

/**
 * Lay out the scene list: folders and scenes, nested and ordered. Forgiving, as `sceneOrder` always was:
 * a scene filed in a missing folder, or a folder with a missing parent, sits at the top level; a loop of
 * parents is broken at the first folder of it in `sceneFolders`; ids in `sceneOrder` that are neither
 * are ignored. In each level the rows `sceneOrder` lists come first, in its order, then unlisted scenes in
 * the order given, then unlisted folders in `sceneFolders` order.
 */
export function sceneFolderLayout(
  project: Pick<ProjectFile, "sceneOrder" | "sceneFolders" | "sceneFolder">,
  sceneIds: readonly string[],
): SceneFolderLayout {
  const folders = project.sceneFolders ?? [];
  const known = new Set(folders.map((f) => f.id));
  const folderParent = new Map<string, string | undefined>();
  for (const f of folders) folderParent.set(f.id, f.parent !== undefined && known.has(f.parent) && f.parent !== f.id ? f.parent : undefined);
  // Break loops: walk up from each folder in list order; arriving back at it means it closes a loop.
  for (const f of folders) {
    let at = folderParent.get(f.id);
    for (let steps = 0; at !== undefined && steps <= folders.length; steps++) {
      if (at === f.id) { folderParent.set(f.id, undefined); break; }
      at = folderParent.get(at);
    }
  }
  const sceneFolder = new Map<string, string | undefined>();
  for (const id of sceneIds) {
    const f = project.sceneFolder?.[id];
    sceneFolder.set(id, f !== undefined && known.has(f) ? f : undefined);
  }
  const rank = new Map((project.sceneOrder ?? []).map((id, i) => [id, i]));
  const children = new Map<string | undefined, { kind: "folder" | "scene"; id: string; tie: number }[]>();
  const add = (parent: string | undefined, kind: "folder" | "scene", id: string, tie: number): void => {
    const list = children.get(parent) ?? [];
    list.push({ kind, id, tie });
    children.set(parent, list);
  };
  sceneIds.forEach((id, i) => add(sceneFolder.get(id), "scene", id, i));
  folders.forEach((f, i) => add(folderParent.get(f.id), "folder", f.id, sceneIds.length + i));
  const rows: SceneNavRow[] = [];
  const out: string[] = [];
  const walk = (parent: string | undefined, depth: number): void => {
    const list = (children.get(parent) ?? []).slice().sort((a, b) => {
      const ra = rank.get(a.id), rb = rank.get(b.id);
      if (ra !== undefined && rb !== undefined) return ra - rb;
      if (ra !== undefined) return -1;
      if (rb !== undefined) return 1;
      return a.tie - b.tie;
    });
    for (const c of list) {
      rows.push({ kind: c.kind, id: c.id, depth, ...(parent !== undefined ? { folder: parent } : {}) });
      if (c.kind === "scene") out.push(c.id);
      else walk(c.id, depth + 1);
    }
  };
  walk(undefined, 0);
  return { rows, sceneIds: out, folderParent, sceneFolder };
}

/** A scene's folder path for display ("Act 1 / The docks"), or "" at the top level. */
export function sceneFolderPath(project: Pick<ProjectFile, "sceneFolders">, layout: Pick<SceneFolderLayout, "folderParent" | "sceneFolder">, sceneId: string): string {
  const names = new Map((project.sceneFolders ?? []).map((f) => [f.id, f.name]));
  const parts: string[] = [];
  for (let at = layout.sceneFolder.get(sceneId), n = 0; at !== undefined && n <= names.size; at = layout.folderParent.get(at), n++) parts.unshift(names.get(at) ?? "");
  return parts.join(" / ");
}

export interface ProjectFile {
  schema: string;          // "patter/project@0"
  root?: boolean;
  project: { id: string; name: string; roomKey?: string };
  locales: { default: string; all: string[] };
  /** The authored entry point: the scene (and optional block) a flow starts at when none is given,
   *  used by `patter play`, Patterpad's Play, and coverage. Omitted = fall back to the first scene. */
  start?: { scene: string; block?: string };
  /** The authored scene order (scene ids) for navigation. Scenes not listed follow in file order;
   *  listed ids that no longer exist are ignored. Omitted = plain file order. Presentation only:
   *  it never affects play, which always starts from `start` / an explicit address.
   *  Holds scene folder ids too (`sceneFolders`): folders and scenes mix in one order, and Patterpad keeps
   *  the list equal to the scene list as shown, read top to bottom with every folder open. */
  sceneOrder?: string[];
  /** Folders for organising the scene list (design/proposals/scene-folders.md). Navigation only, like
   *  `sceneOrder`: no file moves, nothing reaches the bundle. The list's own order means nothing; where a
   *  folder is shown comes from `sceneOrder`. Omitted = no folders. */
  sceneFolders?: SceneFolder[];
  /** Scene id -> the id of the folder it's filed in. A scene not listed sits at the top level; an entry
   *  naming a folder that doesn't exist is ignored. A map, so two people filing different scenes merge. */
  sceneFolder?: Record<string, string>;
  /** Version-control system (spec §12); omitted = unset / none. */
  vcs?: VcsKind;
  /** Project-wide VO mode (spec §16) - one boolean, no per-scene override. */
  voiced?: boolean;
  /** Track audio/recording status (#206): whether the recording-status ladder, Audio Folders, scratch, and
   *  the inspector's Audio row + the report's recording breakdown are active. Only meaningful for a `voiced`
   *  project (it gates on both). Authoring metadata, editor-only; never reaches the bundle. Omitted = OFF -
   *  opt-in even for a voiced project (a voiced story may want voice scripts without tracking recording status). */
  trackAudioStatus?: boolean;
  /**
   * Inline text formatting. When true, authors can mark dialogue / text / direction /
   * choice-prompt text bold, italic, or bold+italic; it is stored INSIDE the localised strings
   * (and the flow's `direction`) as `<b>…</b>`, `<i>…</i>`, `<bi>…</bi>`, with literal `<`, `>`,
   * `&` escaped to `&lt;` / `&gt;` / `&amp;`. The runtime treats the string as opaque - it is the
   * GAME's job to parse the tags. Default ON (omitted === enabled); set `false` to disable it for a
   * game that renders plain strings and would otherwise show the tags literally. */
  formatting?: boolean;
  /** Autosave: periodically persist the edited scene without an explicit Save. Default ON (omitted ===
   *  enabled); set `false` to require manual saves. */
  autosave?: boolean;
  /** Auto Rebuild: recompile the `.patterc` bundle automatically after edits (debounced), so the on-disk
   *  build stays current without a manual Publish Bundle. Editor-only; never reaches the bundle. Default OFF
   *  (omitted === off) - opt-in, since it writes the bundle on every real change (poor fit if you commit the
   *  bundle to a lock-based VCS). The rebuild is deduped (skipped when the compiled bundle is unchanged) and
   *  a mid-edit invalid project silently keeps the last good build. */
  autoRebuild?: boolean;
  /** Closed captions (#214): the delimiter pair that wraps non-spoken caption cues inside DIALOGUE
   *  lines (e.g. `(sigh)` in `Oh dear. (sigh) What now?`). A game can turn captions off at runtime
   *  (`setClosedCaptions(false)`), and the runtime then strips every `open…close` span - delimiters and
   *  surrounding whitespace - from line text. Baked into the bundle so the runtime knows the pair;
   *  omitted = the default `(` / `)`. Captions are ON by default (full text shown). */
  closedCaptions?: CaptionDelimiters;
  audio?: { scratchStore: string };
  layout?: { flow?: string; strings?: string; authoring?: string; extensions?: string };
  /** `bundle`: the compiled `.patterc` output path (relative to the project root,
   *  or absolute); default `../patter-dist/<project-file-stem>.patterc`, beside the project (spec §11).
   *  `localisation`: how strings ship + are resolved (spec §11).
   *    - "embedded" (default): every locale's strings live INSIDE the `.patterc`; the runtime resolves
   *      them and can switch locale live (`setLocale`).
   *    - "ids": the `.patterc` carries NO strings; the runtime emits the beat ID for each line and the
   *      game looks it up in its own loc system (Export Localisation hands over the language files).
   *      `sourceDebug` embeds the SOURCE language too, purely so the build can be played for debugging;
   *      the bundle flags it so the runtime can warn it is not a shippable build. */
  export?: { targets?: string[]; bundle?: string; localisation?: { mode: "embedded" | "ids"; sourceDebug?: boolean } };
  properties?: PropertyDecl[];
  /** Host / world scopes the project declares (`@world`, `@game`, ...): makes them first-class so the
   *  compiler validates references into them, the runtime self-backs them from defaults when no host
   *  resolver is bound, and coverage drives their values. Omitted = no host scopes (`@world.x` is then a
   *  compile error). See design/scope-registry.md §6. */
  scopeRegistry?: HostScopeRegistry;
  /** Where the game's shared scopes folder is, relative to this project file's folder
   *  (`"../../shared/game-scopes"`), for a folder the walk-up would not find. Omitted = walk up from the
   *  project to the first `game-scopes/`, stopping at the version-control root; none found = the project
   *  works alone. A path that doesn't exist is a project error. See the Patter site's World properties
   *  page and patterkit/design/shared-scopes.md. Editor and compiler only; never reaches the bundle. */
  gameScopes?: string;
  /** Coverage input drivers (#159): values to feed host scopes (`@world`) during a coverage run so
   *  externally-gated branches get exercised. Authoring-only (never reaches the runtime bundle). */
  coverageDrivers?: CoverageDriver[];
  cast?: CastMember[];
  /** The speaker qualifiers a line can pick from, in display order; default `DEFAULT_QUALIFIERS`. An empty
   *  list means the project uses none. */
  qualifiers?: SpeakerQualifier[];
  /** How a character's label reads with a qualifier, in the source language: `{name}` and `{qualifier}` filled
   *  in. Absent = `DEFAULT_SPEAKER_PATTERN`. Localised as the `speaker:pattern` string. */
  speakerPattern?: string;
  /** The project's default `padAfter` for every line and text beat that sets none and has no default above it.
   *  Absent = `DEFAULT_PAD_AFTER`. */
  padAfterDefault?: number;
  /** How fast a line with no recording is timed against the default (`estimateLineDuration`), from 0.5 to 2.5:
   *  higher is faster. Only estimates use it: a line with a recording lasts as long as the recording. Absent =
   *  `DEFAULT_ESTIMATE_SPEED`. A project file from before 0.45 may carry `estimateSyllablesPerSecond` instead:
   *  `normaliseEstimateSpeed` reads it as this. */
  estimateSpeed?: number;
  /** Localise text lines in dialogue scenes (design/proposals/action-text.md). Off (absent) by default: a
   *  dialogue scene's text beats (`isDialogueScene`) are then ACTION, left out of the loc files and the
   *  written word counts, and compiled with `action: true`. On: they're localised and shown as a text
   *  scene's are. A text scene is localised whatever this says, and an option's prompt always is. */
  localiseDialogueText?: boolean;
  gameDataFields?: GameDataFields;
  /**
   * The Patter extensions this project takes, by id (ruled 2026-10-18: the project opts in), each pinned to a
   * version. The manifest itself sits in `extensions/<id>.extension.json`, and the data in `.patterextension`
   * shards. Authoring config: the bundle carries each one's compiled declarations and values, never this
   * block itself. An extension named here whose manifest is missing is a warning, and its data is left
   * untouched.
   */
  extensions?: Record<string, ProjectExtension>;
  /** Ordered writing-status ladder (not-done -> done); default `DEFAULT_WRITING_STATUSES`. */
  writingStatuses?: WritingStatusDecl[];
  /** Ordered recording-status ladder (not-done -> done); default `DEFAULT_RECORDING_STATUSES`. */
  recordingStatuses?: RecordingStatusDecl[];
  /** Audio Folders mode (#206): the single project-relative root under which each rung's audio lives, in
   *  an auto-derived subfolder `<audioRoot>/<slug(statusName)>/` (see `deriveRecordingFolders`). Only
   *  meaningful when `audioFolders` is on. Authoring metadata; never reaches the bundle. */
  audioRoot?: string;
  /** Audio Folders mode (#206): when true, a dialogue line's recording status is DERIVED from which
   *  rung's derived folder (under `audioRoot`) holds its `<beatId>.wav|ogg|mp3` (top-down the ladder, implicit
   *  "missing"), instead of being set manually. Authoring metadata; never reaches the bundle. Default off. */
  audioFolders?: boolean;
  /** Scratch recording (Patterpad #224): the recording-status rung whose folder is the source/dest for
   *  in-app "record scratch" takes. When set (and `audioFolders` on), Patterpad offers to record a quick
   *  scratch take into this rung's folder for any line at or below this rung. Authoring metadata, editor-
   *  only; never reaches the bundle. Unset = scratch recording off. */
  scratchStatus?: string;
  /** Placeholder Speech: stand-in speech made from each spoken line's text, into one recording status's folder,
   *  so a scene can be heard before anyone records it. Present means on; absent means off. Authoring metadata,
   *  editor and CLI only; never reaches the bundle. See `PlaceholderSpeechConfig`. */
  placeholderSpeech?: PlaceholderSpeechConfig;
  /** Spell-check setup (Patterpad #177): the active dictionary language + the project's custom word list +
   *  an on/off flag. Source-language-only, authoring metadata - it never reaches the runtime bundle. */
  dictionary?: ProjectDictionary;
  /**
   * Estimating (spec §13 writing burndown): replace a still-guesswork scene's actual (placeholder)
   * line count with an estimate in the production report. Off by default. See `EstimatingConfig` and
   * design/proposals/estimating.md.
   */
  estimating?: EstimatingConfig;
  /** Documentation-note classes + their export routing (spec §18); default `DEFAULT_DOCUMENTATION_CLASSES`. */
  documentationClasses?: DocumentationClass[];
}

// ---------------------------------------------------------------------------
// Locale file (.patterloc) - schema §4. String text only.
// ---------------------------------------------------------------------------

export interface LocaleFile {
  schema: string;          // "patter/strings@0"
  /** Scene id this file's strings belong to (or a project-level marker). */
  scene: string;
  locale: string;
  default?: boolean;
  /** A translated shard only: its scene's text beats were action (`textIsAction`) when loc import last wrote
   *  it, so they aren't in it. Loc export and `patter validate` compare this with the scene now, to report
   *  text that has dropped out of the loc files or come into them. Absent = shown text, or a shard written
   *  before the setting existed. */
  textAction?: true;
  /** beatId -> text. */
  strings: Record<string, string>;
}

/** The `scene` marker for a project-level loc shard (`loc/<locale>/_project.patterloc`): strings that
 *  aren't tied to a scene beat - currently cast display names and speaker qualifier names, later project
 *  title / UI strings. */
export const PROJECT_LOCALE_SCENE = "@project";

/** The project-level loc-string key for a cast member's player-facing name, e.g. `cast:BARKEEP`.
 *  Namespaced so it can't collide with opaque beat ids. The default-locale value is seeded from the
 *  CastMember's `displayName`; the runtime resolves a character's shown name through this key. */
export function castStringKey(name: string): string {
  return `cast:${name}`;
}

/** The project-level loc-string key for a speaker qualifier's shown name, e.g. `qualifier:vo`. Resolved as a
 *  character name is: the active locale, then the default locale, then the authored `name`. */
export function qualifierStringKey(gameId: string): string {
  return `qualifier:${gameId}`;
}

/** The project-level loc-string key for one character's own label with one qualifier, e.g. `speaker:PLAYER:vo`:
 *  only for a pair someone has overridden (`CastMember.qualifierLabels`). Every other pair's label is built from
 *  the speaker pattern. */
export function speakerLabelKey(name: string, gameId: string): string {
  return `speaker:${name}:${gameId}`;
}

/** The project-level loc-string key for the speaker pattern, the label a character shows with a qualifier. */
export const SPEAKER_PATTERN_KEY = "speaker:pattern";

/** The speaker pattern a project starts with: `You (V.O.)`. `{name}` and `{qualifier}` are plain placeholders,
 *  never run through line interpolation. */
export const DEFAULT_SPEAKER_PATTERN = "{name} ({qualifier})";

/** A qualified speaker's label: the pattern with its placeholders filled. Each placeholder is replaced
 *  wherever it appears; nothing else in the pattern is read. The one composition rule, on every runtime and
 *  in Patterpad. */
export function formatSpeakerLabel(pattern: string, name: string, qualifier: string): string {
  return pattern.split("{name}").map((part) => part.split("{qualifier}").join(qualifier)).join(name);
}

// ---------------------------------------------------------------------------
// Authoring file (.patterx) - schema §5. All edit/production metadata.
// ---------------------------------------------------------------------------

/** Typed documentation annotation line (spec §18). */
export interface DocLine {
  /** The documentation CLASS (a `DocumentationClass.name`) - routes export
   *  visibility. Omitted = editor-only (not delivered to any export). */
  type?: string;
  text: string;
}

/** One message in a threaded editor comment: who wrote it, when (ISO timestamp), and the text. */
export interface CommentMessage {
  author: string;
  ts: string;
  body: string;
  /** A TOMBSTONE: the words are gone, the turn in the conversation is not.
   *
   *  Removing a reply outright would renumber the argument around it, so what is
   *  left records who spoke and when, and that they withdrew it. The `body` is
   *  EMPTIED rather than kept and hidden, because "deleted" has to mean gone from
   *  a file that lives in version control.
   *
   *  This is the one message allowed an empty body: `saveSceneComments` prunes
   *  empty messages so a cancelled composer leaves nothing behind, and without
   *  this flag a tombstone would be pruned on the way to disk. */
  deleted?: boolean;
}

/** A sub-text range a comment is pinned to, within its anchor node's say text (#148). Offsets are
 *  character positions over the rendered (plain) source text - inline formatting is marks, not part of
 *  the count. `quote` is the text the range covered when made: the editor re-anchors by FINDING it (the
 *  offsets are just a hint), and a thread whose quote no longer exists is shown demoted, not lost. */
export interface CommentRange {
  from: number;
  to: number;
  quote: string;
}

/** Threaded editor comment (collaboration), anchored to a stable beat/node id. `messages[0]` is the
 *  opener; replies follow in order (each carries its own author + timestamp, Word/Docs style).
 *  `range` pins it to a span of the node's text (absent = the whole beat). `resolved` archives the
 *  thread - hidden in the editor unless "show resolved comments" is on. */
export interface Comment {
  id: string;
  /** Anchored to a stable beat/node id. */
  anchor: string;
  /** A sub-text span within the anchor's text; absent = a whole-beat comment. */
  range?: CommentRange;
  resolved?: boolean;
  messages: CommentMessage[];
}

/** A "suggest a rewrite" proposal for a single say/prose beat or option prompt (review flow,
 *  design/proposals/suggest-rewrite.md). Whole-beat anchored: `baseline` is the say text WHEN suggested
 *  (the "before" + the drift detector - if it no longer matches the live text, the line changed since and
 *  the suggestion is shown stale), `proposed` is the replacement. Accept overwrites the beat's say text;
 *  both accept and reject set `resolved` (archived) + `outcome` (a light audit trail). Stored in the
 *  authoring shard, never in the flow text, so downstream tools ignore it.
 *
 *  Beyond the text, a suggestion may also propose a new speaker, a new direction, or cutting the beat
 *  (the editable-script handoff, design/proposals/editable-script-handoff.md). Each such part carries its
 *  own baseline, so each is stale-checked on its own; accept applies whichever parts are present. A
 *  suggestion that only changes the speaker or direction, or only cuts, keeps `proposed` equal to
 *  `baseline`. */
export interface Suggestion {
  id: string;
  /** The say/prose beat's stable id. */
  anchor: string;
  /** The say text at the moment this was suggested (the diff "before" + staleness check). */
  baseline: string;
  /** The proposed replacement say text. */
  proposed: string;
  /** The primary author: with several (`authors`), the one with the most changes. */
  author: string;
  /** Everyone whose changes this suggestion carries, when there is more than one (an editor's file with
   *  several people's tracked changes on one line). `author` stays the primary, so a reader that only
   *  knows `author` keeps working. */
  authors?: string[];
  ts: string;
  /** A proposed new speaker (a known cast member's name), and the speaker when suggested. */
  proposedCharacter?: string;
  baselineCharacter?: string;
  /** A proposed new direction (the parenthetical), and the direction when suggested ("" for none). */
  proposedDirection?: string;
  baselineDirection?: string;
  /** A proposed new speaker qualifier (a `gameId` from the project's list, "" for none), and the qualifier
   *  when suggested ("" for none). */
  proposedQualifier?: string;
  baselineQualifier?: string;
  /** A proposal to cut the beat (an editor emptied its line). Accept marks it cut. */
  proposedCut?: boolean;
  /** Where the suggestion came from, when it arrived in an editable-script handoff: the handoff and the
   *  line's marker in it. Drives the review's "from handoff" filter, and lets a re-import of the same
   *  handoff replace its still-open suggestions instead of stacking duplicates. */
  handoff?: SuggestionSource;
  /** Accepted or rejected -> archived (hidden unless "show resolved suggestions" is on). */
  resolved?: boolean;
  outcome?: "accepted" | "rejected";
}

/** The handoff a suggestion arrived in (see `Suggestion.handoff`). */
export interface SuggestionSource {
  /** The handoff's id ("H-7Q2K"). */
  id: string;
  /** The line's marker code in that handoff ("K7Q2M"). */
  marker: string;
}

export interface EditRecord {
  modifiedAt?: string;
  by?: string;
  /** Per-locale localisation date -> staleness when source modifiedAt is later. */
  localisedAt?: Record<string, string>;
}

export interface AuthoringFile {
  schema: string;          // "patter/authoring@0"
  comments?: Comment[];
  /** "Suggest a rewrite" review proposals (design/proposals/suggest-rewrite.md). */
  suggestions?: Suggestion[];
  /** Typed documentation, keyed by node/beat id (spec §18). */
  documentation?: Record<string, DocLine[]>;
  /**
   * Writing status, keyed by BEAT id - a value from the project's writing-status
   * enumeration (spec §13; `writingStatuses`, default `DEFAULT_WRITING_STATUSES`).
   * Tracked on the source language only (translation staleness is `localisedAt`).
   */
  writing?: Record<string, string>;
  /**
   * Recording status, keyed by BEAT id - a value from the project's recording-status
   * enumeration (spec §13/§16; `recordingStatuses`). Single-locale by design: games
   * recording VO in more than one language are rare (and absent at indie level); if
   * ever needed, a per-locale extension comes later.
   */
  recording?: Record<string, string>;
  /**
   * Audio-relationship metadata, keyed by BEAT id. Native (recording) language
   * only - like recording status, VO is single-language by design.
   */
  audio?: Record<string, unknown>;
  /** Author trail + edit/localisation dates, keyed by beat/node id. */
  edits?: Record<string, EditRecord>;
  /**
   * **Cut** content (spec §13): scene or beat ids removed from the production
   * but kept in source. Orthogonal to status (cut is not a degree of doneness);
   * reports exclude cut content from counts / estimates / coverage and surface
   * it as a separate "cut: N" figure so a removal is visible, not vanished.
   */
  cut?: Record<string, boolean>;
  /**
   * **Needs re-record** (#227): dialogue-line ids whose recorded take is unusable and must be redone
   * (bad quality, wrong take, misread). Orthogonal to the recording ladder - a flagged line keeps its
   * audio on disk, but its recording status is MASKED to the reserved `rerecord` status for the recording
   * script / report / status browse (see `RERECORD_STATUS`), so a "recorded" line still reads as work.
   * Authoring-only; never compiled into a bundle.
   */
  rerecord?: Record<string, boolean>;
}

// ---------------------------------------------------------------------------
// Editable-script handoff record (design/proposals/editable-script-handoff.md §5.2).
// One per export, at `handoffs/<id>.json` in the project: what was sent, to whom,
// when, and each editable line's text AS SENT, which every check on reimport
// compares against. Authoring-only; never compiled into a bundle.
// ---------------------------------------------------------------------------

export const HANDOFF_SCHEMA = "patter/handoff@0";

export interface HandoffFile {
  schema: typeof HANDOFF_SCHEMA;
  /** "H-7Q2K": shown in the document's page header, so a returned file finds its record. */
  id: string;
  createdAt: string;
  createdBy: string;
  /** The file format sent. */
  format: "docx";
  /** Who it went to, as typed at export (optional). */
  recipient?: string;
  /** The scene ids exported, in document order. */
  range: { scenes: string[] };
  options: {
    /** Which notes rode along: a documentation channel name ("editor"), or "all". */
    notes: string;
    /** Each line's writing status shown as a tag. */
    status: boolean;
    /** A cast page before the script. */
    cast: boolean;
  };
  /** Every editable line, keyed by its marker code ("K7Q2M"). */
  lines: Record<string, HandoffLine>;
  /** The whole document in order: context rows tied to the node they describe, and each editable line
   *  by marker. Lets the importer align what came back with what was sent, and anchor a comment made on
   *  a context row to its node. */
  skeleton: HandoffRow[];
  /** One entry per reimport, appended. */
  imports?: HandoffImport[];
  /** Set when the handoff is finished with; a closed handoff no longer appears in review filters. */
  closed?: boolean;
}

/** An editable line as sent. */
export interface HandoffLine {
  /** The beat id (a line, a text beat, or an option prompt). */
  id: string;
  kind: "line" | "narration" | "option";
  /** The speaker, speaker qualifier (`gameId`), and direction as sent (spoken lines only). */
  character?: string;
  qualifier?: string;
  /** The qualifier's name as the cue printed it (`O.S.` in `TAM (O.S.)`), so a returned cue is read against
   *  what the editor saw even after the name changes in settings. Absent in handoffs written before it was
   *  recorded, which compare against the qualifier's current name. */
  qualifierName?: string;
  direction?: string;
  /** The text as sent: the baseline for every comparison on reimport. */
  baseline: string;
}

/** One row of the sent document, in order. */
export type HandoffRow =
  | { kind: "box"; marker: string }
  | { kind: "scene" | "block" | "condition" | "group" | "else" | "jump" | "gameEvent" | "note"; node: string; text: string };

/** A record of one reimport. */
export interface HandoffImport {
  at: string;
  by: string;
  /** SHA-256 of the returned file, so a second import of the same file is recognisable. */
  fileHash: string;
  counts: { changed: number; unchanged: number; stale: number; comments: number; problems: number };
}

// ---------------------------------------------------------------------------
// Export bundle (schema §10) - the compiled artefact the runtimes load.
// Conditions/effects are pre-derived `{ src, ast }` envelopes (not src strings);
// authoring is stripped; the project-wide voiced flag is carried; locales assembled.
// ---------------------------------------------------------------------------

/** A compiled expression envelope: canonical source + pre-derived tagged-tuple AST. */
export interface Expression {
  src: string;
  ast: AstNode;
}

export type CompiledEffect =
  { kind: "set"; target: string; value: Expression };

export interface CompiledSnippet {
  id: string;
  type: "snippet";
  condition?: Expression;
  beats?: Beat[];                  // beats carry no expressions
  onEnter?: CompiledEffect[];
  onExit?: CompiledEffect[];
  padAfterDefault?: number;        // the default padAfter for the line / text beats inside (line padding)
  gameData?: GameData;
  /** This node's extension values, by extension id (editor-only fields stripped). Absent when it has none. */
  extensions?: NodeExtensions;
  tags?: string[];                 // author tags (#215), accumulated down the tree at runtime
  jump?: Jump;
  secretUntilEligible?: boolean;
  /** Option-position: repeatable (spec §5). Default false = once-only. */
  sticky?: boolean;
  /** Option-position: the choice's fallback, auto-followed when last (spec §5). */
  fallback?: boolean;
}

export interface CompiledGroup {
  id: string;
  type: "group";
  condition?: Expression;
  /** Default (omitted) = `"run"`. */
  selector?: Selector;
  /** Selector cursor shared across flows (default false = per-flow). */
  shared?: boolean;
  options?: SequenceOptions;
  children: Array<CompiledGroup | CompiledSnippet>;
  padAfterDefault?: number;        // the default padAfter for the line / text beats inside (line padding)
  gameData?: GameData;
  /** This node's extension values, by extension id (editor-only fields stripped). Absent when it has none. */
  extensions?: NodeExtensions;
  tags?: string[];                 // author tags (#215)
  /** Option-position fields (spec §5) - only when a direct child of a `choice`. */
  prompt?: PromptBeat;
  secretUntilEligible?: boolean;
  /** Repeatable (spec §5). Default false = once-only. */
  sticky?: boolean;
  /** The choice's fallback, auto-followed when last (spec §5). */
  fallback?: boolean;
}

export interface CompiledBlock {
  id: string;
  type: "block";
  name: string;
  /** Host-facing address (spec §6); the runtime resolves it to `id`. Absent = derived from `name`. */
  gameId?: string;
  children: Array<CompiledGroup | CompiledSnippet>;
  padAfterDefault?: number;        // the default padAfter for the line / text beats inside (line padding)
  gameData?: GameData;
  /** This node's extension values, by extension id (editor-only fields stripped). Absent when it has none. */
  extensions?: NodeExtensions;
  tags?: string[];                 // author tags (#215)
}

export interface CompiledScene {
  id: string;
  type: "scene";
  name: string;
  /** Host-facing address (spec §6); the runtime resolves it to `id`. Absent = derived from `name`. */
  gameId?: string;
  padAfterDefault?: number;        // the default padAfter for the line / text beats inside (line padding)
  gameData?: GameData;
  /** This node's extension values, by extension id (editor-only fields stripped). Absent when it has none. */
  extensions?: NodeExtensions;
  tags?: string[];                 // author tags (#215)
  onEntry?: CompiledEffect[];
  sceneProps?: PropertyDecl[];
  blocks: CompiledBlock[];
}

export interface Bundle {
  schema: string;                  // "patter/bundle@0"
  /** `hash` fingerprints the WHOLE bundle (binds saves, gates staleness); `structureHash` is the same
   *  fingerprint with the string tables left out, so same structureHash + a different hash = a
   *  text-only edit, safe to hot-swap in place (live bundle refresh). */
  content: { project: string; version?: string; hash?: string; structureHash?: string };
  voiced: boolean;                 // project-wide VO mode (spec §16)
  locales: { default: string; included: string[] };
  /** Where a flow opened without a scene starts: the project's authored start (scene id, and block id when
   *  it names one). Absent when the project sets none, or names one that has gone: every runtime then starts
   *  at the first scene. */
  start?: { scene: string; block?: string };
  /** Player-facing cast only: the compiler strips notes / actor / gender (see `BundleCastMember`). */
  cast?: BundleCastMember[];
  /** The speaker qualifiers the content uses, in the project's order. Absent when no line has one, so a
   *  bundle without qualifiers is exactly as before. */
  qualifiers?: BundleQualifier[];
  /** The project's speaker pattern, the unlocalised fallback for a qualified speaker's label. Absent when the
   *  project keeps `DEFAULT_SPEAKER_PATTERN` or uses no qualifiers. */
  speakerPattern?: string;
  /** The project's own `padAfterDefault`, when it sets one; absent = `DEFAULT_PAD_AFTER`. */
  padAfterDefault?: number;
  /** The project's own `estimateSpeed`, when it sets one; absent = `DEFAULT_ESTIMATE_SPEED`. */
  estimateSpeed?: number;
  properties?: PropertyDecl[];
  /** Host / world scope declarations, baked from the project so the runtime can self-back a declared
   *  scope (`@world`, ...) when no host resolver claims its token. Absent = no host scopes. */
  scopeRegistry?: HostScopeRegistry;
  /** Other engines' game-wide scopes the content names (`story`), sorted: the family's shared vocabulary,
   *  opaque to the compiler and never self-backed. The engine reports when the game has not registered
   *  one. Absent when none. */
  externalScopes?: string[];
  gameDataFields?: GameDataFields;
  /**
   * The extensions the project takes, by id: each one's version and its compiled declarations by node kind,
   * every default resolved (what `extensionDecls` reads), and the project node's own values. A node's values
   * sit on the node, under `extensions`. Absent when the project takes none, so a bundle without them is byte
   * for byte what it was.
   */
  extensions?: Record<string, BundleExtension>;
  scenes: Record<string, CompiledScene>;
  /** locale -> (beatId -> text). In "embedded" localisation this carries every included locale; in "ids"
   *  it is EMPTY (the runtime emits beat IDs), unless `localisation.sourceDebug` embedded the source locale
   *  for debug playback. `content.hash` is computed over the FULL strings regardless, so the staleness gate
   *  is unaffected. */
  strings: Record<string, Record<string, string>>;
  /** How strings ship + resolve (spec §11). Absent = "embedded" (back-compat default): the runtime resolves
   *  `strings` per locale. "ids": the runtime emits beat IDs and the game localises them itself; `sourceDebug`
   *  means the source locale is embedded purely for debug playback and the runtime should flag the build as
   *  not shippable. */
  localisation?: { mode: "embedded" | "ids"; sourceDebug?: boolean };
  /** Closed-caption delimiters baked from the project (#214). Absent = the default `(` / `)`; the
   *  runtime strips spans between them from line text when a game disables captions. */
  closedCaptions?: CaptionDelimiters;
}

/** Closed-caption configuration (#214). `open`/`close` wrap a caption cue inside a dialogue line (both
 *  non-empty; they MAY be the same token, e.g. `*…*`). `character` names a cast member whose lines are a
 *  pure caption: when captions are off, ALL of that character's dialogue (and its speaker label) is
 *  omitted - delimiters or not - leaving a silent line that still fires (so audio plays). Absent / empty
 *  `character` resolves to the default `SFX` (you "disable" it simply by never using that speaker). */
export interface CaptionDelimiters {
  open: string;
  close: string;
  character?: string;
}

/** The default caption delimiters when a project pins none: square brackets, the closed-captioning
 *  convention for non-speech cues. Round brackets are deliberately NOT the default: `(` at the start of a
 *  line opens a performance direction in the editor, so it would shadow a caption cue there. */
export const DEFAULT_CAPTION_DELIMITERS: CaptionDelimiters = { open: "[", close: "]" };

/** The default caption character: a cast member named `SFX` whose lines are pure captions (omitted when
 *  captions are off). Applies even to a project that pins no `closedCaptions`. */
export const DEFAULT_CAPTION_CHARACTER = "SFX";

// ---------------------------------------------------------------------------
// Save format: `patter/save@0` - the FAMILY's contract, not any one runtime's.
//
// Every Patterplay runtime (JS, Unity, Unreal, Godot) writes exactly this shape and reads it, so a
// save crosses engines: a game that saves from a web build loads in Godot, a Patterpad Play-window
// save loads in Unity. The JS reference is canonical (its output IS this document), and the shape
// lives HERE rather than in the runtime so that the runtime implements a type it does not get to
// invent - the rule the Storylet Engine holds its four runtimes to, and the reason its saves crossed
// first time while ours crossed nowhere: three ports, three key namings, and nothing that said which
// was right (from-storylets/save-shape-across-engines, 2026-09-03; design/patter-schema.md 9).
//
// Keys are camelCase literals, values are bare scalars, and semantic parity is what the conformance
// corpus pins - byte parity is not required, key-path parity is.
//
// Version 3 (the one-registry model): property values are the game's ScopeRegistry's, not the
// engine's. A save holds only what is NOT a property (cursors, PRNGs, visits, selectors), plus, when
// the engine made its own registry (a standalone game), that registry's values under `registry`. A
// game that passed a registry saves it once itself.
//
// Version 4 (Patterplay 1.0): a pending choice keeps its options' ids, not their text, so the prompts
// are built again in the language in use whenever the choice is delivered; the cursor names the next
// beat by id (`beatId`) rather than by its index; and a frame inside a choice's option carries the
// choice's id (`choiceId`), so a load whose option has gone offers the choice again. Every runtime
// reads versions 3 and 4 and writes 4; a version 3 save's prompt text is discarded as it loads.
//
// Registry keys (identical on every runtime, since they are in the save): `patter` for the shared
// globals; `patter/scene/<sceneId>` for a scene's shared `@scene` props; `patter/flow/<flowId>/patter`
// and `patter/flow/<flowId>/scene/<sceneId>` for a flow's own. Ids escape `%` as `%25` and `/` as `%2F`.
// A self-backed `@world` (no resolver bound) is a stored property too, under `world`.
// ---------------------------------------------------------------------------

export const SAVE_SCHEMA = "patter/save@0";
/** The `save.version` inside the envelope. Bumped only when a reader would MISREAD an older save. */
export const SAVE_VERSION = 4;

/** The tagged envelope a host stores: `serializeState` writes it, `deserializeState` refuses anything else. */
export interface SaveEnvelope {
  schema: typeof SAVE_SCHEMA;
  save: SaveGame;
}

/** A registry's values: registry key -> property name -> value (`{ patter: { gold: 7 } }`). */
export type EngineSave = Record<string, Record<string, ScalarValue>>;

/** Serialised `sequence` selector visit state for one group (spec §4 / §7). Every key is OPTIONAL and
 *  present only once the selector has used it: `seq` after the first sequential pick, `bag` once a
 *  shuffle has drawn, `last` once there is a no-immediate-repeat memory. A port that stores "started"
 *  flags derives them from key presence rather than writing them. */
export interface SelectorSnapshot {
  seq?: number;
  bag?: string[];
  last?: string;
}

/** One entry on a flow's continuation stack: a position within a container's children. */
export interface StackFrame {
  sceneId: string;
  /** A block id or a run-group id (both are sequential containers). */
  containerId: string;
  index: number;
  /** SNAPSHOT-ONLY (never on a live frame): the id of the child at `index` when the save was taken, so a
   *  restore against an EDITED bundle re-finds the position by id. Absent when the frame sat at its
   *  container's end (no next child), or in an older save. */
  nextId?: string;
  /** SNAPSHOT-ONLY: on a frame whose container is an option of a choice, that choice group's id, so a load
   *  whose option has gone offers the choice again. Absent on every other frame, and in a version 3 save. */
  choiceId?: string;
}

/** A prompt as the choice showed it: a replayed prompt still to be spoken (`FlowCursor.pendingPrompt`). */
export interface SavedChoicePrompt {
  kind: "line" | "text";
  text: string;
  character?: string;
  characterName?: string;
  direction?: string;
  qualifier?: string;
  qualifierName?: string;
  /** The speaker's label as the choice showed it. Absent in a save written before it existed. */
  speakerLabel?: string;
  /** The prompt's resolved pause (line padding). Absent in a save written before it existed. */
  padAfter?: number;
}

/** One option of a pending choice: which option, and whether it could be taken, saved VERBATIM, since
 *  re-deriving on load would re-evaluate conditions. Its prompt is not saved: it is built again in the
 *  language in use each time the choice is delivered. (A version 3 save's option also has a `prompt`,
 *  which a load discards.) */
export interface SavedChoiceOption {
  id: string;
  eligible: boolean;
  gameData?: GameData;
}

/** A pending choice as saved: the option set the player was shown, replayed on load (schema 9.3). */
export interface SavedChoice {
  groupId: string;
  options: SavedChoiceOption[];
}

/** The flow's execution position: where it is, and what it is waiting on. */
export interface FlowCursor {
  flowEnded: boolean;
  /** The choice group whose running dry ended the flow (its `end` step's reason "ran-dry"). Present only then. */
  ranDry?: string;
  currentSceneId: string | null;
  /** The continuation stack (call frames + the active block run), root first. */
  stack: StackFrame[];
  activeSnippetId: string | null;
  /** The id of the next beat the active snippet delivers, so a load against an edited bundle finds its
   *  place by id. Absent when no snippet is active or the active one has delivered every beat. */
  beatId?: string;
  /** Version 3 only, read and never written: the index of the next beat in the active snippet. */
  beatIndex?: number;
  /** Present (non-null) iff the flow is stopped at a choice. */
  pendingChoice: SavedChoice | null;
  /** The chosen option owning a prompt still to be replayed (a save taken between choose + advance).
   *  Optional / null in older saves -> no pending prompt. */
  pendingPromptOwnerId?: string | null;
  /** The prompt still to be replayed, exactly as the choice SHOWED it (text and speaker fields), so the
   *  replay after a load says what the player saw, in the language they saw it in: the one prompt a save
   *  keeps as text. Written only alongside a `pendingPromptOwnerId` (the choose -> advance window, with
   *  `replayPromptOnChoose`), and absent otherwise. A save without it (written before Patterplay 0.18.0)
   *  resolves the owner's prompt beat when it is delivered, as before. */
  pendingPrompt?: SavedChoicePrompt;
  /** This flow's (non-shared) selector cursors, keyed by group id. */
  selectors: Record<string, SelectorSnapshot>;
}

/** The serialised cursor + PRNG + visits of a single flow. Its properties are the registry's. */
export interface FlowSnapshot {
  /** This flow's built-in PRNG position (mulberry32 state, uint32; older saves may carry it signed). */
  rngState: number;
  /** This flow's per-node entry counts (node id -> times entered by this flow). */
  visits: Record<string, number>;
  cursor: FlowCursor;
}

/** A full resumable save-game (version 4): everything that is not a property, plus the registry's
 *  values when the engine made its own registry. */
export interface SaveGame {
  version: typeof SAVE_VERSION;
  /** The engine's own registry's values, keyed by registry key: present only when the engine made the
   *  registry itself (a standalone game). A game that passed a registry saves it once, beside this. */
  registry?: EngineSave;
  /** World-wide per-node entry counts (node id -> times entered by any flow). */
  sharedVisits: Record<string, number>;
  /** Shared selector cursors (node id -> snapshot) for `shared` memoried selectors. */
  sharedSelectors: Record<string, SelectorSnapshot>;
  /** Each live flow's snapshot, keyed by flow id. */
  flows: Record<string, FlowSnapshot>;
}

/** A version 3 save, still read: the same shape apart from the cursor (`beatIndex` for `beatId`, no
 *  `choiceId` on its frames) and a pending choice's options (each with its prompt text, discarded). */
export interface SaveGameV3 extends Omit<SaveGame, "version"> {
  version: 3;
}

/** One flow's own property values, without its id: what a `FlowState` carries beside its snapshot. */
export interface FlowValues {
  /** The NOT-shared `@patter` globals, under token "patter". */
  scopes: EngineSave;
  /** Per-scene NOT-shared `@scene` bags (scene id -> name -> value). */
  sceneBags: Record<string, Record<string, ScalarValue>>;
}

/**
 * One flow taken out of an engine (`engine.captureFlow`) to be put back later (`engine.restoreFlow`), under the
 * same id or another: its snapshot as a save writes it, and its own property values without its id. Plain data
 * in the save's spelling, so a game saves it as it saves anything else. Shared state (shared properties, world
 * visit counts, shared selectors) is never in it, so restoring one rewinds nothing else.
 */
export interface FlowState extends FlowSnapshot, FlowValues {
  /** `SAVE_VERSION` when written; a version 3 state still restores. */
  version: typeof SAVE_VERSION | 3;
}

/** Where a project keeps its shards unless its `layout` says otherwise, relative to the project root. */
export const DEFAULT_LAYOUT = { flow: "scenes/", strings: "loc/", authoring: "authoring/", extensions: "extensions/" } as const;

/** Where a project keeps each kind of shard, relative to the project root (`ProjectFile.layout`). */
export interface ProjectLayout { flow: string; strings: string; authoring: string; extensions: string }

/** A project's layout with the defaults filled in: the one place they are written down (the loader,
 *  validate, localisation, the scene scaffold, and Patterpad each had a copy). */
export function projectLayout(project: { layout?: Partial<ProjectLayout> }): ProjectLayout {
  return { ...DEFAULT_LAYOUT, ...project.layout };
}

/** The source shards' schema tags (spec §10), written by every tool that makes one. */
export const FLOW_SCHEMA = "patter/flow@0";
export const PROJECT_SCHEMA = "patter/project@0";
export const STRINGS_SCHEMA = "patter/strings@0";
export const AUTHORING_SCHEMA = "patter/authoring@0";
/** An extension data shard's schema. */
export const EXTENSION_SCHEMA = "patter/extension@0";

// ---------------------------------------------------------------------------
// Patter extensions (patterkit design/proposals/patter-storylet-extensions.md): a tool's own fields on
// Patter's nodes, declared by the extension's manifest, kept in the project's extension shards, compiled
// inline onto each node and never interpreted by the engine. The spec, the value checks and the merge are
// `@wildwinter/toolkit/extensions`'.
// ---------------------------------------------------------------------------

/** An extension data shard's file suffix: one per extension per scene
 *  (`<layout.extensions>/<extension id>/<scene file stem>.patterextension`), and one for project-level
 *  data (`<layout.extensions>/<extension id>/_project.patterextension`). Its own shard because a tool's
 *  pass and a writer's edit must not collide on one file. */
export const EXTENSION_SHARD = ".patterextension";

/** The stem of an extension's project-level data shard, beside its scene shards. */
export const PROJECT_EXTENSION_STEM = "_project";

/**
 * An extension's manifest, as a project keeps it: `extensions/<id>.extension.json` at the project root
 * (`@wildwinter/toolkit/extensions`' `MANIFEST_FILE_SUFFIX`). Not a shard: JSON the extension ships, never
 * written by the tools nor put in the canonical form, but source all the same, so a pack carries it and a
 * project compiles from it.
 */
export const MANIFEST_EXTENSION = ".extension.json";
/** Where a project keeps its extensions' manifests, relative to the root. Fixed, unlike the data shards'
 *  folder, so a merge driver handed one shard's path can always find the manifest. */
export const EXTENSIONS_DIR = "extensions";

/**
 * The extensions a project takes (`ProjectFile.extensions`), one each: the version it is pinned to. An older
 * pin may still carry `settings`, which named the host fields claims presented; claims and settings are gone
 * from the extensions spec (2026-10-20), so they're ignored, and `patter validate` says so.
 */
export interface ProjectExtension {
  version: string;
}

/**
 * One extension's data for one scene, or for the project (`scene: "@project"`).
 *
 * `entries` is the extension's, by node kind (`scene`, `block`, `snippet`, `line`, `text`, `gameEvent`,
 * `option`, `project`) and then node id, and the canonical form never reorders anything inside it: its
 * lists are the extension's, in the extension's order. The values are raw, as a tool wrote them; the
 * extension's manifest says their types.
 */
export interface ExtensionShard {
  schema: typeof EXTENSION_SCHEMA;
  /** The extension's id: the same as the folder the shard sits in. */
  extension: string;
  /** The scene this shard's entries belong to, or `PROJECT_LOCALE_SCENE` (`"@project"`) for the project's. */
  scene: string;
  entries: Record<string, Record<string, Record<string, unknown>>>;
}

/**
 * The reserved key a merged shard carries an unresolved merge under, in every shard type
 * (`@wildwinter/toolkit/extensions`' `UNRESOLVED_KEY`, ruled 2026-10-18 in both formats): the clashes, each
 * with its path, its kind and the three values, ours being what the shard now holds. Validation, export
 * and pack refuse a shard carrying it; resolving removes it.
 */
export const UNRESOLVED_KEY = "unresolved";

/** One extension as the bundle carries it. */
export interface BundleExtension {
  version: string;
  /** Compiled declarations by node kind: no editor-only fields, no editor words. */
  fields: Record<string, ExtensionFieldDecl[]>;
  /** The project node's values, raw, when it has any. */
  project?: Record<string, unknown>;
}

/**
 * A compiled extension field declaration (`@wildwinter/toolkit/extensions`' FieldDecl, less the editor's
 * words). Its `default` is always present. Structured types carry their parts: `fields` for a record,
 * `key` and `of` for a map, `of` and `id` for a list, `to` for a reference.
 */
export interface ExtensionFieldDecl {
  name: string;
  type: string;
  default: unknown;
  values?: string[];
  stages?: string[];
  to?: string;
  fields?: ExtensionFieldDecl[];
  key?: { type: string; to?: string };
  of?: Omit<ExtensionFieldDecl, "name" | "default"> & { default?: unknown };
  id?: string;
  min?: number;
  max?: number;
  required?: boolean;
}

/** A node's extension values in a bundle: extension id -> field -> value, raw. */
export type NodeExtensions = Record<string, Record<string, unknown>>;

// The Patter dialect of @wildwinter/expr: scopes, built-in functions, and the {@name} placeholder helpers.
export * from "./dialect.js";
