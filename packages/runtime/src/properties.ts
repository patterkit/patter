// Properties by ref, for Engine and Flow alike: reading, writing, checking a game's write, and quality ladders.
//
// `@patter` and `@scene` each have a shared half and a per-flow half, and a ref routes by the property's
// `shared` flag. The engine reaches only the shared halves and refuses `@scene` (which needs a current scene);
// a flow passes its own view (`FlowScopes`) to reach its halves too.

import { valueFits } from "@wildwinter/expr";
import type { EvalContext, ScalarValue } from "@wildwinter/expr";
import type { PropertyBag } from "@wildwinter/scoperegistry";
import { splitHostRef } from "./addresses.js";
import { recordBagValue, recordValue, setRecorded } from "./checkpoint.js";
import type { FlowHost } from "./flow-host.js";

/** What a flow adds to a property lookup. */
export interface FlowScopes {
  /** The scene the flow is in; null before it enters one. */
  sceneId(): string | null;
  /** The flow's own (not-shared) `@patter` bag. */
  local(): PropertyBag;
  /** The bag a `@scene` property of `sceneId` lives in, the shared one or the flow's, made if missing. */
  sceneBag(sceneId: string, name: string): PropertyBag | undefined;
  /** The registry's quality lookup, as the flow's evaluation context last read it. */
  registryQualities(): EvalContext["qualities"];
}

/** A ref the engine itself reads or writes: `@scene` is refused, since it needs a flow's current scene. */
export function splitGameRef(host: FlowHost, ref: string): { scope: string; name: string } {
  const split = splitHostRef(host, ref);
  if (split.scope === "scene") {
    throw new Error(`'${ref}': @scene properties are scene-scoped - read/write them on a Flow, not the Engine`);
  }
  return split;
}

const split = (host: FlowHost, ref: string, flow?: FlowScopes) => (flow ? splitHostRef(host, ref) : splitGameRef(host, ref));

export function readProperty(host: FlowHost, ref: string, flow?: FlowScopes): ScalarValue | undefined {
  const { scope, name } = split(host, ref, flow);
  if (flow && scope === "patter") return readPatter(host, flow, name);
  if (flow && scope === "scene") return readScene(flow, name);
  return host.registry.get(scope, name); // the engine's `@patter`, host scopes, other engines' scopes
}

/**
 * Write a property by ref. `asGame` says who is writing, which is all `writable: false` cares about: the
 * story is refused, the game is not. The game's value must also fit what the content declared (the story's
 * own writes were checked as they compiled). Inside a checkpoint, each write records how to undo itself
 * against the bag it actually landed in.
 */
export function writeProperty(host: FlowHost, ref: string, value: ScalarValue, asGame: boolean, flow?: FlowScopes): void {
  const { scope, name } = split(host, ref, flow);
  const sceneId = flow ? flow.sceneId() : null;
  if (asGame) {
    if (flow && scope === "scene" && sceneId === null) throw new Error(`'${ref}': the flow has not entered a scene yet`);
    checkHostWrite(host, scope, name, value, sceneId);
  }
  if (flow && scope === "patter") return writePatter(host, flow, name, value);
  if (flow && scope === "scene") {
    // Reads with no scene are graceful (for expressions), but a write with nowhere to land is an error.
    if (sceneId === null) throw new Error(`'${ref}': the flow has not entered a scene yet`);
    return writeScene(host, flow, sceneId, name, value);
  }
  setRecorded(host.journal, host.registry, scope, name, value, asGame);
}

/** A flow's merged `@patter` view: a shared global from the engine's bag, the rest from the flow's. */
export function readPatter(host: FlowHost, flow: FlowScopes, name: string): ScalarValue | undefined {
  return host.patterSharedNames.has(name) ? host.patterBag.get(name) : flow.local().get(name);
}

export function writePatter(host: FlowHost, flow: FlowScopes, name: string, value: ScalarValue): void {
  if (host.patterSharedNames.has(name)) {
    recordValue(host.journal, () => host.patterBag.get(name), (prev) => host.registry.set("patter", name, prev));
    host.registry.set("patter", name, value);
  } else {
    const bag = flow.local();
    recordBagValue(host.journal, bag, name);
    bag.set(name, value);
  }
}

/** A flow's `@scene` view, in the scene it's in now: undefined before it enters one. */
export function readScene(flow: FlowScopes, name: string): ScalarValue | undefined {
  const sceneId = flow.sceneId();
  if (sceneId === null) return undefined;
  return flow.sceneBag(sceneId, name)?.get(name);
}

function writeScene(host: FlowHost, flow: FlowScopes, sceneId: string, name: string, value: ScalarValue): void {
  const bag = flow.sceneBag(sceneId, name);
  if (!bag) return;
  recordBagValue(host.journal, bag, name);
  bag.set(name, value); // the engine's own write, so it notifies subscribers
}

/**
 * Refuse a game's write that doesn't fit what the content declared: a string for a number, a value an enum or a
 * quality doesn't list, a flag a flags property doesn't, or a name the content doesn't declare. The rule is the
 * kernel's `valueFits`, the one a load checks saved values with, so a value the game may set is exactly one a
 * save may carry; an enum whose own default is "" (none chosen) takes "" back. A scope the bundle doesn't
 * declare (another engine's, or one the game keeps) is its owner's to check.
 */
export function checkHostWrite(host: FlowHost, scope: string, name: string, value: ScalarValue, sceneId: string | null): void {
  type Decl = { name: string; type: string; default?: ScalarValue; values?: string[]; stages?: string[] };
  const find = (decls: ReadonlyArray<Decl> | undefined): Decl | undefined => decls?.find((d) => d.name.toLowerCase() === name);
  let decl: Decl | undefined;
  if (scope === "patter") decl = find(host.bundle.properties);
  else if (scope === "scene") decl = find(sceneId !== null ? host.bundle.scenes[sceneId]?.sceneProps : undefined);
  else {
    const spec = host.bundle.scopeRegistry?.scopes.find((s) => s.token === scope);
    // An opaque scope declares no names: any name and value is the game's.
    if (!spec || spec.declarations === undefined) return;
    decl = find(spec.declarations);
  }
  const path = `@${scope}.${name}`;
  if (decl === undefined) throw new Error(`no property at "${path}": the content declares no ${path}`);
  if (!valueFits(decl, value, { noneChosen: decl.type === "enum" && decl.default === "" })) {
    throw new Error(`"${path}" takes ${takes(decl)}; ${JSON.stringify(value)} doesn't fit`);
  }
}

/** What a declared property takes, in words, for a refused write. */
function takes(decl: { type: string; values?: string[]; stages?: string[] }): string {
  const quoted = (xs: readonly string[] | undefined): string => (xs ?? []).map((x) => JSON.stringify(x)).join(", ");
  switch (decl.type) {
    case "number": return "a number";
    case "boolean": return "true or false";
    case "enum": return `one of ${quoted(decl.values)}`;
    case "flags": return decl.values !== undefined && decl.values.length > 0 ? `a list of flags from ${quoted(decl.values)}` : "a list of flags";
    case "quality": return `one of its stages ${quoted(decl.stages)}`;
    default: return "text";
  }
}

// --- Quality ladders -----------------------------------------------------------

/** The ladder of the quality `ref` names, or a throw when it isn't one. Without a flow, `@scene` is refused. */
export function ladderOf(host: FlowHost, ref: string, flow?: FlowScopes): readonly string[] {
  const { scope, name } = split(host, ref, flow);
  const ladder = flow
    ? qualityLadder(host, scope, name, flow.sceneId(), flow.registryQualities())
    : qualityLadder(host, scope, name, null, host.registry.toEvalContext().qualities);
  if (!ladder) throw new Error(`'${ref}' is not a quality`);
  return ladder;
}

/**
 * The stage ladder of `@scope.name` when it's a declared quality, else undefined. `@scene` reads the scene
 * `sceneId` (none when null). Any other scope's ladder is the registry's (another engine's `@story`, the game's
 * `@world`), with the bundle's own host-scope declarations behind it for a game that registered `@world`
 * undeclared. Names compare lowercase, as the compiler emits references.
 */
export function qualityLadder(host: FlowHost, scope: string, name: string, sceneId: string | null,
  registryQualities: EvalContext["qualities"]): readonly string[] | undefined {
  const key = name.toLowerCase();
  if (scope === "patter") {
    return ladders(host, "patter", () => [...host.patterSharedDecls, ...host.patterLocalDecls]).get(key);
  }
  if (scope === "scene") {
    if (sceneId == null) return undefined;
    return ladders(host, `scene/${sceneId}`, () => host.bundle.scenes[sceneId]?.sceneProps).get(key);
  }
  return registryQualities?.(scope, name)
    ?? ladders(host, `host/${scope}`, () => host.bundle.scopeRegistry?.scopes.find((s) => s.token === scope)?.declarations).get(key);
}

/** The ladder of each declared quality in one set of declarations, by lowercased name (the first declaration
 *  of a name wins). Built once per set and kept on the host, since a comparison asks every time it runs. */
function ladders(host: FlowHost, cacheKey: string, decls: () => ReadonlyArray<{ name: string; type: string; stages?: string[] }> | undefined): Map<string, readonly string[]> {
  let found = host.qualityLadders.get(cacheKey);
  if (!found) {
    found = new Map();
    for (const d of decls() ?? []) {
      const k = d.name.toLowerCase();
      if (d.type === "quality" && d.stages && !found.has(k)) found.set(k, d.stages);
    }
    host.qualityLadders.set(cacheKey, found);
  }
  return found;
}
