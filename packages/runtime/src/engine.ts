// The Engine: the world and flow manager. It owns the compiled bundle, the shared state (the shared halves of
// `@patter` and `@scene`, and the host scopes), and a set of named flows. All play happens on a Flow; the
// engine opens and closes flows, saves and loads the game, and handles the locale, live refresh, properties,
// and checkpoints. docs/architecture.md describes how the pieces fit together.

import { stageIndex, compareStages, nextStage } from "@wildwinter/expr";
import type { ScalarValue } from "@wildwinter/expr";
import { ScopeRegistry, defaultFor, PropertyBag } from "@wildwinter/scoperegistry";
import type { LogMount, PropertyRow } from "@wildwinter/scoperegistry";
import { SAVE_VERSION, DEFAULT_SPEAKER_PATTERN, DEFAULT_CAPTION_DELIMITERS, DEFAULT_CAPTION_CHARACTER } from "@patterkit/model";
import type { Bundle, EngineSave, FlowSnapshot, FlowState, GameData, NodeExtensions, PropertyType, SaveGame, SaveGameV3 } from "@patterkit/model";
import { blockAddress, resolveOpenAddress, sceneAddress } from "./addresses.js";
import { buildSceneIndexes, padIndexFor, tagIndexFor, tagsOf } from "./bundle-index.js";
import { Checkpoint, forgetJournal, openJournal, recordOpenedFlow, rollBack } from "./checkpoint.js";
import { Flow } from "./flow.js";
import { DecisionLog } from "./flow-host.js";
import type { FlowHost, SetupProblem } from "./flow-host.js";
import { flowSections, flowValuesFrom, keys } from "./keys.js";
import { localeTables, resolveLocale, tableOf } from "./locale.js";
import type { LocaleChoice } from "./locale.js";
import * as outline from "./outline.js";
import { ladderOf, readProperty, writeProperty } from "./properties.js";
import { checkFlowState, checkSave, deserialiseSelectors, serialiseSelectors } from "./save-state.js";
import { assertExternalScopes, mountEngineScopes, sharedSceneNames, splitPatterProperties } from "./scopes.js";
import type {
  AdvanceToStopResult, EngineLogEntry, EngineOptions, EngineTraceHandler, FlatBeat, OpenFlowOptions, OutlineScene,
  PlayError, RunTextOptions, Steerer, TraceEvent,
} from "./types.js";

/** Internal: marks a hotSwap replacement of a standalone engine, which shares its predecessor's registry
 *  but is still its own game (it self-backs host scopes and saves the registry's values). */
const OWNS_REGISTRY = Symbol("ownsRegistry");
/** Set on a hot swap's fallback engine: the replacement it stands in for has already made its set-up reports. */
const SETUP_REPORTED = Symbol("setupReported");
type InternalOptions = EngineOptions & { [OWNS_REGISTRY]?: boolean; [SETUP_REPORTED]?: boolean };

/** Every key `EngineOptions` takes, checked against the interface so the two can't drift. A plain-JS caller
 *  has no type check, so any other key is reported (`setup`). */
const ENGINE_OPTION_KEYS: Record<keyof EngineOptions, true> = {
  rng: true, seed: true, locale: true, hostScopes: true, registry: true, replayPromptOnChoose: true,
  closedCaptions: true, onDryChoice: true, steer: true, onError: true, onRefit: true, log: true,
};
const ENGINE_OPTIONS = new Set(Object.keys(ENGINE_OPTION_KEYS));

const DEFAULT_SEED = 0x9e3779b9;

/** The id of {@link Engine.runText}'s throwaway flow, as `onError` and the trace name it. Never registered. */
const RUN_TEXT_FLOW = "(runText)";

/** A registry load that parks values for their bags to claim, refitting any that no longer fit. */
const PARK_REFITTED = { keepParked: true, refit: true } as const;

export class Engine {
  private readonly host: FlowHost;
  private readonly defaultSeed: number;
  private readonly flowsById = new Map<string, Flow>();
  /** Every locale's string table, kept so the locale can change live; replaced by `replaceStrings`. */
  private allStrings: Record<string, Record<string, string>>;
  /** The locale in use, as the resolver found it. */
  private currentLocale: LocaleChoice;
  /** The locale the game asked for, which `hotSwap` and `replaceStrings` resolve again against their bundle. */
  private requestedLocale: string | undefined;
  /** A source-only debug build (`localisation: { mode: "ids", sourceDebug: true }`): the strings are the
   *  source language, embedded only so the build can be played. */
  private readonly sourceDebug: boolean;
  /** The options this engine was built with, reused by `hotSwap` for the replacement. */
  private readonly creationOptions: EngineOptions;
  /** The run's decisions, every flow's, each naming its flow. Written only with `options.log`. */
  private readonly decisions = new DecisionLog<{ flow: string }>();
  private readonly engineTraceHandlers = new Set<EngineTraceHandler>();

  constructor(bundle: Bundle, options: EngineOptions = {}) {
    this.creationOptions = options;
    // Set-up problems, reported as the constructor ends, once the engine can report them.
    const setup = unknownOptionKeys(options);

    this.allStrings = bundle.strings;
    this.requestedLocale = options.locale;
    this.currentLocale = resolveLocale(bundle, options.locale);
    if (this.currentLocale.problem) setup.push({ node: options.locale!, message: this.currentLocale.problem });
    const strings = localeTables(bundle, this.currentLocale);
    this.sourceDebug = bundle.localisation?.mode === "ids" && !!bundle.localisation.sourceDebug;
    if (this.sourceDebug && typeof console !== "undefined") {
      console.warn("[Patterplay] source-only DEBUG build: strings are the source language for debugging, not a shippable localised build.");
    }

    const speakers = speakerTables(bundle);
    this.defaultSeed = (options.seed ?? DEFAULT_SEED) >>> 0;
    const indexes = buildSceneIndexes(bundle);
    const properties = splitPatterProperties(bundle);

    const registry = options.registry ?? new ScopeRegistry();
    const ownsRegistry = !options.registry || (options as InternalOptions)[OWNS_REGISTRY] === true;
    // "@patter." so a row addresses itself the way getProperty takes it (`@gold` is the shorthand).
    const patterBag = new PropertyBag(properties.patterSharedDecls, { pathPrefix: "@patter." });
    const hostScopes = mountEngineScopes(registry, bundle, options.hostScopes ?? {}, ownsRegistry, patterBag, setup);
    const sceneShared = sharedSceneNames(bundle);

    this.host = {
      bundle, ...strings, ...speakers, ...indexes, ...properties,
      registry, ownsRegistry, patterBag, hostScopes, sceneSharedNames: sceneShared,
      tagIndex: tagIndexFor(bundle), padIndex: padIndexFor(bundle),
      sharedSceneBags: new Map(), qualityLadders: new Map(),
      refSplitCache: new Map(), refSplitRevision: registry.revision,
      sharedVisits: new Map(), sharedSelectors: new Map(), journal: null,
      customRng: options.rng,
      replayPromptOnChoose: options.replayPromptOnChoose ?? false,
      captionsOn: options.closedCaptions ?? true,
      captionOpen: (bundle.closedCaptions ?? DEFAULT_CAPTION_DELIMITERS).open,
      captionClose: (bundle.closedCaptions ?? DEFAULT_CAPTION_DELIMITERS).close,
      captionCharacter: bundle.closedCaptions?.character || DEFAULT_CAPTION_CHARACTER, // absent or empty: SFX
      logEnabled: options.log ?? false,
      tracing: options.log ?? false,
      emitEngine: (flow, event, scene) => this.emitEngine(flow, event, scene),
      onDryChoice: options.onDryChoice,
      steer: usableSteerer(options.steer, setup, `the engine option "steer" isn't a steerer (an object with gate and pick methods), so it's ignored`),
      onError: options.onError ?? warnOnError,
      reportRefits: refitReporter(registry, hostScopes, options.onRefit),
    };

    // The `patter` bag (and any self-backed host scope) claimed values the game may have loaded first.
    this.host.reportRefits();
    // Last, so the game's handler and the log hear about an engine that's ready to be asked.
    if ((options as InternalOptions)[SETUP_REPORTED] !== true) for (const s of setup) this.reportSetup(s.node, s.message);
  }

  /** Report a set-up problem (a `setup` PlayError, which belongs to no flow): to onError, and to the log. */
  private reportSetup(node: string, message: string): void {
    this.host.onError({ flow: "", kind: "setup", node, message });
    if (this.host.tracing) this.emitEngine("", { type: "diagnostic", kind: "setup", node, message });
  }

  // =========================================================================
  // Flows
  // =========================================================================

  /**
   * Open (and start) a named flow, with its own cursor, PRNG, and per-flow half of the scopes.
   *
   * Opening an id that's already open replaces it with a fresh flow and closes the old one, so it's a reset:
   * that name's cursor, visit counts, selector cursors, and per-flow properties all start over. Contrast
   * {@link runFlow}, which reuses a flow of the same name so its variations carry on.
   *
   * Throws on an address that doesn't resolve, before anything changes.
   */
  openFlow(id: string, opts: OpenFlowOptions = {}): Flow {
    assertExternalScopes(this.host);
    const { sceneId, blockId } = resolveOpenAddress(this.host, opts.scene, opts.block);
    const prior = this.flowsById.get(id);
    const journal = this.host.journal;
    if (journal && prior && !prior.isClosed) throw new Error(`openFlow would replace the open flow '${id}', which can't be undone while a checkpoint is open`);
    prior?.close();
    const flow = new Flow(id, this.host, opts.seed ?? this.defaultSeed);
    // Opened inside a checkpoint: rolling back closes it and puts back whatever the name meant.
    recordOpenedFlow(journal, flow, () => {
      flow.close();
      if (prior) this.flowsById.set(id, prior); else this.flowsById.delete(id);
    });
    this.flowsById.set(id, flow);
    flow.begin(sceneId, blockId);
    return flow;
  }

  /**
   * Play an address and return every beat it produced: the one-call form for barks and one-shots. The named
   * flow is reused if it exists (moved there with {@link Flow.goto}) and opened at the address if not, then run
   * to its next stop.
   *
   * Reusing the flow is the point: it owns its selector cursors, visit counts, and per-flow properties, so a
   * shuffle keeps its bag and a "once each" list its place, and each call gives the next variation. Use one name
   * per independent speaker. {@link openFlow} on the same name would reset all of that.
   *
   * `[]` means the address had nothing left to give, the signal to fall back to other content. A run that stops
   * at a choice returns the beats up to it and leaves the choice pending (`engine.getFlow(name)?.getChoices()`).
   * Throws on an address that doesn't resolve.
   */
  runFlow(flow: string, scene: string, block?: string): AdvanceToStopResult["played"] {
    const existing = this.flowsById.get(flow);
    if (!existing) return this.openFlow(flow, { scene, block }).advanceToStop().played;
    if (!existing.goto(scene, block)) {
      throw new Error(`runFlow: address not found: ${scene}${block === undefined ? "" : ` / ${block}`}`);
    }
    return existing.advanceToStop().played;
  }

  /**
   * Play an address and return just its text: the one-call form for a letter, a book page, a sign, or any
   * other prose with no dialogue in it. The text of every text beat delivered, interpolated and in the shown
   * language, joined with `separator` (a newline by default). Game events are skipped; `""` means nothing to give.
   *
   * With no `flow`, it plays on a throwaway flow that's never registered or saved, so reading an address twice
   * gives the same text unless the state behind it has changed. Its writes to shared properties and shared
   * selectors stay, as any play's do. Name a `flow` to play on that flow instead, reused as {@link runFlow}
   * reuses it.
   *
   * Throws when the address doesn't resolve, and when the content reaches a line of dialogue or a choice, where
   * it stops. A named flow is left where it stopped; a throwaway one is closed.
   */
  runText(scene: string, block?: string, options: RunTextOptions = {}): string {
    const where = `${scene}${block === undefined ? "" : ` / ${block}`}`;
    const throwaway = options.flow === undefined;
    const flow = throwaway ? this.throwawayFlow(scene, block) : this.flowAt(options.flow!, scene, block, where);
    const texts: string[] = [];
    try {
      for (;;) {
        const r = flow.advance();
        if (r.type === "end") break;
        if (r.type === "text") texts.push(r.text);
        else if (r.type === "line") throw new Error(`runText: ${where} has a line of dialogue (${r.id}): runText plays text only, so use runFlow for dialogue`);
        else if (r.type === "choice") throw new Error(`runText: ${where} reaches a choice (${r.groupId}): runText plays text only, so use runFlow for choices`);
      }
    } finally {
      if (throwaway) flow.close();
    }
    return texts.join(options.separator ?? "\n");
  }

  /** `runText`'s named flow: reused and moved, or opened at the address. */
  private flowAt(id: string, scene: string, block: string | undefined, where: string): Flow {
    const existing = this.flowsById.get(id);
    if (!existing) return this.openFlow(id, { scene, block });
    if (!existing.goto(scene, block)) throw new Error(`runText: address not found: ${where}`);
    return existing;
  }

  /** `runText`'s throwaway flow, started at the address. Inside a checkpoint its bags go when it closes. */
  private throwawayFlow(scene: string, block: string | undefined): Flow {
    assertExternalScopes(this.host);
    const { sceneId, blockId } = resolveOpenAddress(this.host, scene, block);
    const flow = new Flow(RUN_TEXT_FLOW, this.host, this.defaultSeed);
    recordOpenedFlow(this.host.journal, flow);
    try { flow.begin(sceneId, blockId); } catch (e) { flow.close(); throw e; }
    return flow;
  }

  /** An open flow by id (undefined if none or closed). */
  getFlow(id: string): Flow | undefined {
    return this.flowsById.get(id);
  }

  /** All open flows. */
  flows(): Flow[] {
    return [...this.flowsById.values()];
  }

  /** Close (remove) a flow. The flow is finished, not merely forgotten, so a reference the game still holds
   *  can't keep advancing it (see {@link Flow.close}). */
  closeFlow(id: string): void {
    this.refuseInCheckpoint("closeFlow");
    this.flowsById.get(id)?.close();
    this.flowsById.delete(id);
  }

  /**
   * Reset the whole game to its initial state: close every flow, reseed the shared `@patter` globals to their
   * declared defaults, and clear all shared state (shared `@scene` bags, shared visit counts and selectors).
   * Host-owned properties are untouched. Open fresh flows with `openFlow` afterwards.
   */
  reset(): void {
    this.refuseInCheckpoint("reset");
    for (const flow of this.flowsById.values()) flow.close();
    this.flowsById.clear();
    this.host.patterBag.reseed(this.host.patterSharedDecls);
    this.host.sharedVisits.clear();
    this.host.sharedSelectors.clear();
    this.dropSharedSceneBags(false);
    // Values loaded for bags nobody has claimed yet are the old game's too. Other engines' stay.
    this.host.registry.discardParked("patter/");
  }

  /** Remove every shared `@scene` bag from the registry, keeping their values parked when `keep`. */
  private dropSharedSceneBags(keep: boolean): void {
    for (const s of this.host.sharedSceneBags.keys()) this.host.registry.remove(keys.sharedScene(s), keep ? { keep } : undefined);
    this.host.sharedSceneBags.clear();
  }

  /** Remove every bag this engine registered, keeping the values parked when `keep` (a live reload handing its
   *  state to a replacement), and close its flows. The engine is inert afterwards. */
  private release(keep: boolean): void {
    for (const flow of this.flowsById.values()) { flow.releaseBags(keep); flow.close(); }
    this.flowsById.clear();
    const reg = this.host.registry;
    for (const s of this.host.sharedSceneBags.keys()) reg.remove(keys.sharedScene(s), { keep });
    this.host.sharedSceneBags.clear();
    for (const t of ["patter", ...this.host.hostScopes]) if (reg.has(t)) reg.remove(t, { keep });
    for (const t of Object.keys(this.creationOptions.hostScopes ?? {})) if (reg.has(t)) reg.remove(t);
  }

  // =========================================================================
  // Locale, captions, and steering
  // =========================================================================

  /** The locale in use: the one the game asked for, or the one it fell back to. */
  get locale(): string { return this.currentLocale.locale; }

  /** The bundle's locales: its default, and every locale it includes. A fresh copy each call. */
  get locales(): { default: string; included: string[] } {
    const { default: def, included } = this.host.bundle.locales;
    return { default: def, included: [...included] };
  }

  /** True for a source-only debug build: the embedded strings are the source language, not a shippable
   *  localised build. An IDs-only ship build is `false`. */
  get isSourceDebug(): boolean { return this.sourceDebug; }

  /** The bundle's build identity (its content hash), the one a debug link handshakes with, or "" for a bundle
   *  compiled without one. */
  get buildId(): string { return this.host.bundle.content?.hash ?? ""; }

  /**
   * Switch the locale live. From now on, string lookups, a pending choice's options, character names, and
   * `{@ref}` interpolation render in the new locale, in every open flow; text already delivered isn't
   * translated after the fact, and nothing else changes.
   *
   * Case and `_` / `-` don't matter: an exact match wins, then the language alone (`fr` for `fr-FR`), then the
   * bundle's default, whose text then keeps the `<Untranslated: {id}>` marker so the gap shows. Anything but an
   * exact match is reported (`setup`). An IDs-only bundle takes the locale as given.
   */
  setLocale(locale: string): void {
    this.requestedLocale = locale;
    this.useLocale(resolveLocale(this.host.bundle, locale));
    if (this.currentLocale.problem) this.reportSetup(locale, this.currentLocale.problem);
  }

  private useLocale(choice: LocaleChoice): void {
    this.currentLocale = choice;
    this.host.strings = tableOf(this.allStrings, choice);
  }

  /** Whether closed captions are shown (full dialogue text). */
  get closedCaptions(): boolean { return this.host.captionsOn; }

  /**
   * Turn closed captions on or off live. When off, later dialogue lines have their caption cues (`[sigh]`,
   * between the project's delimiters) and the space around them stripped; text and choice prompts are
   * untouched. It reaches every open flow and isn't saved. An IDs-only game applies the same rule itself with
   * `flow.stripCaptions`.
   */
  setClosedCaptions(on: boolean): void {
    this.host.captionsOn = on;
  }

  /**
   * Tooling only (a bake, a test): set or clear the steerer (see {@link Steerer}) as the `steer` option does. It
   * takes effect from the next decision; a {@link hotSwap} replacement keeps it. `null` clears it. Anything that
   * isn't a steerer is reported (`setup`) and leaves the engine unsteered. Never call it in a shipped game.
   */
  setSteer(steerer: Steerer | null): void {
    if (steerer === null || steerer === undefined) { this.host.steer = undefined; return; }
    const setup: SetupProblem[] = [];
    this.host.steer = usableSteerer(steerer, setup, "setSteer was given something that isn't a steerer (an object with gate and pick methods), so the engine is left unsteered");
    for (const { node, message } of setup) this.reportSetup(node, message);
  }

  // =========================================================================
  // Live refresh
  // =========================================================================

  /**
   * Live refresh, strings only: swap every locale's string table from a freshly compiled bundle whose
   * structure is unchanged (the same `content.structureHash`). Nothing restarts: the next beat reads the new
   * text, and beats already delivered keep the words they had. A structural edit needs {@link hotSwap}.
   */
  replaceStrings(bundle: Bundle): void {
    this.allStrings = bundle.strings;
    // A fallback is reported only when it changed, so a live text edit doesn't repeat what the game has heard.
    const was = this.currentLocale.problem;
    this.useLocale(resolveLocale(bundle, this.requestedLocale));
    this.host.defaultStrings = this.allStrings[this.host.bundle.locales.default] ?? {};
    const now = this.currentLocale.problem;
    if (now && now !== was) this.reportSetup(this.requestedLocale!, now);
  }

  /**
   * Live refresh, full swap: rebuild on an edited bundle with the whole run carried over. The game is saved,
   * a new engine is made on `bundle` with this engine's options on the same registry, and the save is loaded
   * into it. The locale asked for and the captions setting carry over too. Edits under the cursor resolve as a
   * load against an edited bundle does: a place that has gone resumes at the nearest safe point, reported.
   *
   * Returns the replacement engine. This one hands its bags over and closes its flows: discard it, and get
   * flows again with `next.getFlow(id)`. If the load fails, the swap falls back to a fresh engine with each
   * saved flow restarted at the top of the scene it was in; shared properties carry over.
   */
  hotSwap(bundle: Bundle): Engine {
    this.refuseInCheckpoint("hotSwap");
    const snapshot = this.saveGame();
    // On a game's registry this engine's values are parked again, to be refitted as the replacement claims
    // them: the snapshot doesn't carry the game's registry. A standalone engine's snapshot carries its own.
    const values = this.host.ownsRegistry ? undefined : this.ownRegistryValues();
    this.release(true);
    if (values) this.host.registry.load(values, PARK_REFITTED);
    const next = this.replacement(bundle, false);
    try {
      next.loadGame(snapshot);
      return this.carryOver(next);
    } catch {
      return this.carryOver(this.fallbackReplacement(bundle, next, snapshot, values));
    }
  }

  /** This engine's own values in the game's registry: `@patter`, its self-backed host scopes, and every bag
   *  under `patter/`. */
  private ownRegistryValues(): EngineSave {
    const own = new Set(["patter", ...this.host.hostScopes]);
    return Object.fromEntries(Object.entries(this.host.registry.save())
      .filter(([key]) => own.has(key) || key.startsWith("patter/")));
  }

  /** A new engine on `bundle` with this one's options, registry, steerer, and requested locale. `reported`
   *  marks a fallback, whose replacement has already made its set-up reports. */
  private replacement(bundle: Bundle, reported: boolean): Engine {
    const locale = this.requestedLocale;
    return new Engine(bundle, {
      ...this.creationOptions, ...(locale !== undefined ? { locale } : {}), steer: this.host.steer,
      registry: this.host.registry, [OWNS_REGISTRY]: this.host.ownsRegistry, [SETUP_REPORTED]: reported,
    } as InternalOptions);
  }

  /** When a hot swap's load fails: hand back what `failed` took, park the saved values again (refitted), and
   *  restart each saved flow at the top of the scene it was in (dropped when that scene has gone). */
  private fallbackReplacement(bundle: Bundle, failed: Engine, snapshot: SaveGame, values: EngineSave | undefined): Engine {
    failed.release(true);
    const again = this.host.ownsRegistry ? snapshot.registry : values;
    if (again) this.host.registry.load(again, PARK_REFITTED);
    const fresh = this.replacement(bundle, true);
    for (const [id, f] of Object.entries(snapshot.flows)) {
      const sceneId = f.cursor.currentSceneId;
      try { fresh.openFlow(id, sceneId !== null ? { scene: sceneId } : {}); } catch { /* scene deleted: drop the flow */ }
    }
    return fresh;
  }

  /** What a hot swap carries over that isn't save state: the captions setting. */
  private carryOver(next: Engine): Engine {
    next.setClosedCaptions(this.host.captionsOn);
    return next;
  }

  // =========================================================================
  // Addresses and the authored structure
  // =========================================================================

  /** A scene's host-facing address (gameId) by internal id, or undefined if unknown. */
  sceneAddress(sceneId: string): string | undefined {
    return sceneAddress(this.host, sceneId);
  }

  /** A block's host-facing address (gameId) by internal id, or undefined if unknown. */
  blockAddress(blockId: string): string | undefined {
    return blockAddress(this.host, blockId);
  }

  /** The authored structure as a tree: scenes, blocks, children (groups kept), and a snippet's beats. Static
   *  (no flow or play state); per-beat data is read at the source locale. See also {@link getBeatSequence}. */
  getOutline(): OutlineScene[] {
    return outline.outline(this.host);
  }

  /** Every beat in document order, flattened through groups, each with its scene, block, and snippet: the
   *  linear view of {@link getOutline}, for a tool that lays out one item per beat. */
  getBeatSequence(): FlatBeat[] {
    return outline.beatSequence(this.host);
  }

  /** Every cast member the project declares, in authored order. A superset of any scene's cast. */
  getCast(): string[] {
    return outline.projectCast(this.host);
  }

  /**
   * A scene's cast: the character ID of every speaker with a line anywhere in it (a choice prompt included),
   * deduped, in first-appearance order. Static: who can speak in the scene, not who a playthrough heard. Empty
   * for an unknown ref. Character IDs, not names: a delivered step's `characterName` follows `setLocale`.
   */
  castForScene(sceneRef: string): string[] {
    return outline.castForScene(this.host, sceneRef);
  }

  /** One block's cast, by scene and block ref (id or gameId). {@link castForScene} for a block. */
  castForBlock(sceneRef: string, blockRef: string): string[] {
    return outline.castForBlock(this.host, sceneRef, blockRef);
  }

  /** A beat's tags, its own and every ancestor's, deduped, outermost first: what its step carries. Empty for
   *  an unknown id or a beat with no tags. */
  tagsForBeat(beatId: string): string[] {
    return tagsOf(this.host, beatId) ?? [];
  }

  /** A scene's own tags (by internal id or gameId address). Empty when none / unknown. */
  tagsForScene(sceneRef: string): string[] {
    return outline.tagsForScene(this.host, sceneRef);
  }

  /** A block's accumulated tags (scene + block), by scene + block ref (id or gameId). Empty when none / unknown. */
  tagsForBlock(sceneRef: string, blockRef: string): string[] {
    return outline.tagsForBlock(this.host, sceneRef, blockRef);
  }

  /**
   * A scene's own author gameData (by internal id or gameId address): the raw sparse overrides, not merged with
   * the project's field defaults (`effectiveGameData(gameDataFields(bundle, "scene"), ...)` does that), and not
   * inherited by its blocks. The game's own copy; empty when the scene sets none or the ref is unknown.
   */
  gameDataForScene(sceneRef: string): GameData {
    return outline.gameDataForScene(this.host, sceneRef);
  }

  /** A block's own author gameData, by scene + block ref (id or gameId). Raw, like {@link gameDataForScene};
   *  the scene's isn't folded in. Empty when none / unknown. */
  gameDataForBlock(sceneRef: string, blockRef: string): GameData {
    return outline.gameDataForBlock(this.host, sceneRef, blockRef);
  }

  /**
   * A scene's own Patter extension values (by internal id or gameId address), by extension id: raw and sparse,
   * as the bundle carries them, never read by the engine (`effectiveGameData(extensionDecls(bundle, id,
   * "scene"), ...)` fills in defaults). Not inherited by its blocks. A fresh object, its values read-only;
   * empty when none or the ref is unknown.
   */
  extensionsForScene(sceneRef: string): NodeExtensions {
    return outline.extensionsForScene(this.host, sceneRef);
  }

  /** A block's own Patter extension values, by scene + block ref (id or gameId). Raw, like
   *  {@link extensionsForScene}; the scene's aren't folded in. Empty when none / unknown. */
  extensionsForBlock(sceneRef: string, blockRef: string): NodeExtensions {
    return outline.extensionsForBlock(this.host, sceneRef, blockRef);
  }

  /** A snippet's own Patter extension values, by snippet id. Raw, like {@link extensionsForScene}. Empty when
   *  none, unknown, or the id isn't a snippet. */
  extensionsForSnippet(snippetId: string): NodeExtensions {
    return outline.extensionsForSnippet(this.host, snippetId);
  }

  // =========================================================================
  // Properties
  // =========================================================================

  /** Read a shared property (`@patter`, or a host or other engine's scope) by ref. `@scene` refs are refused:
   *  read them on a Flow. */
  getProperty(ref: string): ScalarValue | undefined {
    return readProperty(this.host, ref);
  }

  /**
   * Write a shared property by ref, as the game: a host scope's `writable: false` is the story's promise not to
   * write it, never a lock on the game. `@scene` refs are refused: write them on a Flow.
   *
   * Throws, changing nothing, on a value that doesn't fit the property's declaration (a string for a number, a
   * value an enum or quality doesn't list, a flag a flags property doesn't), and on a name the content doesn't
   * declare. Another engine's scope is that engine's to check.
   */
  setProperty(ref: string, value: ScalarValue): void {
    writeProperty(this.host, ref, value, true);
  }

  /** The position of `value` on the ladder of the quality `ref` names (`@patter` or a host scope such as
   *  `@world`), or -1 when it isn't one of the stages. Throws when `ref` isn't a declared quality. `@scene`
   *  qualities are read on a Flow. */
  stageIndex(ref: string, value: ScalarValue): number {
    return stageIndex(ladderOf(this.host, ref), value);
  }

  /** -1, 0 or 1 as stage `a` is below, at or above stage `b` on the ladder of the quality `ref` names, the
   *  order a condition compares them in. Throws when either isn't a stage, or `ref` isn't a quality. */
  compareStages(ref: string, a: ScalarValue, b: ScalarValue): number {
    return compareStages(ladderOf(this.host, ref), a, b);
  }

  /** The stage after `value` on the ladder of the quality `ref` names, staying on the top rung, as
   *  `advance()` does. Throws when `value` isn't a stage, or `ref` isn't a quality. */
  nextStage(ref: string, value: ScalarValue): string {
    return nextStage(ladderOf(this.host, ref), value);
  }

  /** The shared `@patter` properties, for a live state inspector: each with its ref, type, current value,
   *  declared default, and options. */
  listProperties(): PropertyRow[] {
    return this.host.patterSharedDecls.map((d) => ({
      name: d.name,
      path: `@patter.${d.name}`,
      type: d.type as PropertyType,
      values: d.values,
      stages: d.stages,
      value: this.getProperty(`@${d.name}`),
      default: defaultFor(d),
      writable: d.writable ?? true, // always true today: Patter has no read-only shared property
    }));
  }

  /**
   * The shared bags with the path each answers to in a log: the `@patter` globals, and one per scene for the
   * shared `@scene` props, logged as `@scene:<sceneId>.` since a log spans scenes. What a state logger mounts.
   * `loadGame()` replaces every bag, so list them again after a load.
   */
  listBags(): LogMount[] {
    const mounts: LogMount[] = [{ bag: this.host.patterBag }];
    for (const [sceneId, bag] of this.host.sharedSceneBags) mounts.push({ bag, pathPrefix: `@scene:${sceneId}.` });
    return mounts;
  }

  /** How many times each node has been entered across every flow, by node id. With each flow's own
   *  {@link Flow.getVisitCounts}, every visit count the run keeps. */
  getVisitCounts(): Record<string, number> {
    return Object.fromEntries(this.host.sharedVisits);
  }

  // =========================================================================
  // Checkpoints
  // =========================================================================

  /**
   * Open a checkpoint: until `rollback` or `commit`, the engine keeps what it needs to undo every change the
   * story makes. `rollback` puts the game back exactly as it was: property values (a host's `@world` too,
   * written back through the game), visit counts, shuffle and sequence positions, `@scene` bags made since,
   * every flow's cursor and PRNG, and any flow opened since (closed and forgotten). `commit` keeps everything.
   *
   * Use it to ask "would this say anything?" without consequences: move a flow, advance it, and roll back if
   * it had nothing to give.
   *
   * One at a time. Inside one, the calls that replace or drop flows or their bags wholesale throw (`reset`,
   * `loadGame`, `hotSwap`, `closeFlow`, `restoreFlow`, `openFlow` on the name of an open flow, and a flow's own
   * `reset` and `restore`). Not undone: trace and log events already emitted, and draws from a custom `rng`.
   */
  checkpoint(): Checkpoint {
    if (this.host.journal) throw new Error("a checkpoint is already open: roll it back or commit it first");
    const journal = openJournal();
    this.host.journal = journal;
    return new Checkpoint(journal);
  }

  /** Undo everything since `checkpoint`, and close it. */
  rollback(checkpoint: Checkpoint): void {
    this.endCheckpoint(checkpoint);
    rollBack(checkpoint.journal);
    forgetJournal(checkpoint.journal);
  }

  /** Keep everything since `checkpoint`, and close it. */
  commit(checkpoint: Checkpoint): void {
    this.endCheckpoint(checkpoint);
    forgetJournal(checkpoint.journal);
  }

  /** True while a checkpoint is open. */
  get inCheckpoint(): boolean { return this.host.journal !== null; }

  private endCheckpoint(checkpoint: Checkpoint): void {
    if (this.host.journal !== checkpoint.journal) throw new Error("that checkpoint is not the open one");
    this.host.journal = null;
  }

  private refuseInCheckpoint(what: string): void {
    if (this.host.journal) throw new Error(`${what} can't be undone, so it isn't allowed while a checkpoint is open`);
  }

  // =========================================================================
  // Saving and loading
  // =========================================================================

  /** Snapshot the game's non-property state: visit counts, shared selector cursors, and every open flow's
   *  cursor and PRNG. Property values are the registry's: a standalone engine carries them here under
   *  `registry`; a game that passed a registry saves it once itself, beside each engine's `saveGame()`. */
  saveGame(): SaveGame {
    const flows: Record<string, FlowSnapshot> = {};
    for (const [id, flow] of this.flowsById) flows[id] = flow.snapshot();
    return {
      version: SAVE_VERSION,
      ...(this.host.ownsRegistry ? { registry: this.host.registry.save() } : {}),
      sharedVisits: Object.fromEntries(this.host.sharedVisits),
      sharedSelectors: serialiseSelectors(this.host.sharedSelectors),
      flows,
    };
  }

  /**
   * Restore a `saveGame()`: visit counts, shared selector cursors, and every flow. A save that carries
   * property values (a standalone engine's) has them loaded into the registry here; otherwise the game loads
   * its registry itself, before or after this call, since the restored flows claim their values as they
   * register. Reads versions 3 and 4. A flow whose saved place has gone from this build resumes at the
   * nearest safe point, reported (`save`). Everything is checked before anything changes.
   */
  loadGame(save: SaveGame | SaveGameV3): void {
    this.refuseInCheckpoint("loadGame");
    checkSave(save);
    assertExternalScopes(this.host);
    this.handBackForLoad(save);
    this.loadRegistryValues(save.registry);
    this.loadSharedCounters(save);
    for (const [id, snap] of Object.entries(save.flows)) this.restoreInto(id, snap);
    this.host.reportRefits();
  }

  /** Flows the save doesn't have are over, and their bags go. The rest, and the shared `@scene` bags, are
   *  handed back to the registry with their values: what a game that loaded its registry first has just laid
   *  the save's values over. */
  private handBackForLoad(save: SaveGame | SaveGameV3): void {
    for (const [id, flow] of this.flowsById) { flow.releaseBags(id in save.flows); flow.close(); }
    this.flowsById.clear();
    this.dropSharedSceneBags(true);
  }

  /** The engine's own registry takes a save's values wholesale. A game's registry may hold values loaded for
   *  other engines, still waiting to be claimed: add to those, never replace them. */
  private loadRegistryValues(values: EngineSave | undefined): void {
    if (!values) return;
    if (this.host.ownsRegistry) this.host.registry.load(values, { refit: true });
    else this.host.registry.load(values, PARK_REFITTED);
  }

  private loadSharedCounters(save: SaveGame | SaveGameV3): void {
    this.host.sharedVisits.clear();
    for (const [id, n] of Object.entries(save.sharedVisits ?? {})) this.host.sharedVisits.set(id, n);
    this.host.sharedSelectors.clear();
    for (const [id, st] of deserialiseSelectors(save.sharedSelectors)) this.host.sharedSelectors.set(id, st);
  }

  /** A new flow restored from `snap` and registered under `id`. */
  private restoreInto(id: string, snap: FlowSnapshot): Flow {
    const flow = new Flow(id, this.host, this.defaultSeed);
    flow.restore(snap);
    this.flowsById.set(id, flow);
    return flow;
  }

  /**
   * Take flow `id` out of the engine as plain data, to put back later with {@link restoreFlow}: its snapshot,
   * and its own property values without its id (so it can come back under another). Shared state isn't in it.
   * Doesn't close the flow: close it with {@link closeFlow} after capturing, since closing drops its values.
   * Allowed while a checkpoint is open.
   */
  captureFlow(id: string): FlowState {
    const flow = this.flowsById.get(id);
    if (!flow) throw new Error(`no open flow '${id}' to capture`);
    return { version: SAVE_VERSION, ...flow.snapshot(), ...flowValuesFrom(id, this.host.registry.save()) };
  }

  /**
   * Open flow `id` from a {@link captureFlow} state, the per-flow half of `loadGame`: its values go into the
   * registry, and the flow is restored as a load restores one. `id` needn't be the id it was captured from.
   * Refused if a flow of that id is open, or while a checkpoint is.
   */
  restoreFlow(id: string, state: FlowState): Flow {
    this.refuseInCheckpoint("restoreFlow");
    checkFlowState(state);
    if (this.flowsById.has(id)) throw new Error(`a flow '${id}' is already open; close it before restoring another under that id`);
    assertExternalScopes(this.host);
    // Anything a load left waiting under this id belonged to a flow that has gone, as when a flow starts.
    const parked = keys.flow(id);
    this.host.registry.discardParked(parked);
    this.host.registry.load(flowSections(id, state), PARK_REFITTED);
    const flow = new Flow(id, this.host, this.defaultSeed);
    try {
      flow.restore(state);
    } catch (e) {
      flow.close(); // a state that won't restore leaves nothing behind
      this.host.registry.discardParked(parked);
      throw e;
    }
    this.flowsById.set(id, flow);
    this.host.reportRefits();
    return flow;
  }

  // =========================================================================
  // The decision log
  // =========================================================================

  /** The run's decisions, in order, each naming its flow. Empty unless the engine was made with `log: true`.
   *  A flow's own log has its entries alone; this is where a story spanning several flows reads as one. */
  log(): readonly EngineLogEntry[] {
    return this.decisions.entries;
  }

  /** Drop the retained entries. `seq` doesn't restart, so two reads either side of a clear agree on order. */
  clearLog(): void {
    this.decisions.clear();
  }

  /** A live tap on the run's decisions, as they happen. Returns its own unsubscribe. */
  onTrace(handler: EngineTraceHandler): () => void {
    this.engineTraceHandlers.add(handler);
    this.host.tracing = true;
    return () => {
      this.engineTraceHandlers.delete(handler);
      this.host.tracing = this.host.logEnabled || this.engineTraceHandlers.size > 0;
    };
  }

  private emitEngine(flow: string, event: TraceEvent, scene?: string): void {
    for (const h of this.engineTraceHandlers) h(flow, event);
    if (this.host.logEnabled) this.decisions.append(event, { flow }, scene);
  }
}

// ---------------------------------------------------------------------------
// Construction helpers
// ---------------------------------------------------------------------------

/** Option keys the engine doesn't take, as set-up problems: a plain-JS caller would otherwise have a mistyped
 *  or retired key ignored in silence. */
function unknownOptionKeys(options: EngineOptions): SetupProblem[] {
  const setup: SetupProblem[] = [];
  for (const key of Object.keys(options)) {
    if (ENGINE_OPTIONS.has(key)) continue;
    setup.push({ node: key, message: key === "world"
      ? `the engine option "world" has gone: bind the scope as hostScopes: { world }`
      : `"${key}" isn't an engine option, so it's ignored` });
  }
  return setup;
}

/** The authored fallbacks for speaker names: each character's `displayName`, each qualifier's name, and each
 *  overridden character and qualifier pair's own label. */
function speakerTables(bundle: Bundle) {
  const castDisplay = new Map<string, string>();
  for (const c of bundle.cast ?? []) if (c.displayName) castDisplay.set(c.name, c.displayName);
  const qualifierDisplay = new Map<string, string>();
  for (const q of bundle.qualifiers ?? []) if (q?.gameId) qualifierDisplay.set(q.gameId, q.name);
  const speakerLabels = new Map<string, string>();
  for (const c of bundle.cast ?? []) for (const [q, label] of Object.entries(c.qualifierLabels ?? {})) if (typeof label === "string") speakerLabels.set(`${c.name}\u0000${q}`, label);
  return { castDisplay, qualifierDisplay, speakerLabels, speakerPattern: bundle.speakerPattern ?? DEFAULT_SPEAKER_PATTERN };
}

/** `steer` if it's a steerer: an object whose `gate` and `pick`, where given, are functions. Anything else is
 *  reported with `message` and ignored, so a mistyped steerer never half-steers a run. */
function usableSteerer(steer: unknown, setup: SetupProblem[], message: string): Steerer | undefined {
  if (steer === undefined || steer === null) return undefined;
  const s = steer as Record<string, unknown>;
  const ok = typeof steer === "object"
    && (s.gate === undefined || typeof s.gate === "function")
    && (s.pick === undefined || typeof s.pick === "function");
  if (ok) return steer as Steerer;
  setup.push({ node: "steer", message });
  return undefined;
}

/** Where a problem goes when the game gave no `onError`: `console.warn`, so none is ever silent. */
function warnOnError(e: PlayError): void {
  console.warn(
    e.kind === "setup" ? `Patterplay: ${e.message}`
      : e.kind === "save" ? `Patterplay: flow '${e.flow}': ${e.message}`
        : `Patterplay: ${e.kind} on ${e.node} in flow '${e.flow}' failed, played through: ${e.message}`);
}

/** Says what the registry's refitting loads have put back for this engine's own keys only: the game's registry
 *  may hold other engines' and the game's misfits, which are theirs to take. */
function refitReporter(registry: ScopeRegistry, hostScopes: string[], onRefit: EngineOptions["onRefit"]): () => void {
  return () => {
    const misfits = registry.takeMisfits((scope) => scope === "patter" || scope.startsWith("patter/") || hostScopes.includes(scope));
    if (misfits.length === 0) return;
    if (onRefit) onRefit(misfits);
    else for (const m of misfits) console.warn(`Patterplay: the save's ${m.scope}.${m.name} was ${JSON.stringify(m.value)}, which no longer fits its declaration; it is back at its default`);
  };
}
