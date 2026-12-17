// Scopes in the registry: turning the bundle's declarations into the registry's, and mounting the engine's
// own scopes (`@patter`, and the host scopes it binds or backs itself) as it's built.

import { defaultFor, PropertyBag } from "@wildwinter/scoperegistry";
import type { ScopeDeclaration, ScopeRegistry, ScopeResolver } from "@wildwinter/scoperegistry";
import type { Bundle, HostScopeDecl, PropertyDecl } from "@patterkit/model";
import { OWNER } from "./keys.js";
import type { FlowHost, SetupProblem } from "./flow-host.js";
import type { HostScope } from "./types.js";

/** A Patter `PropertyDecl` as a registry `ScopeDeclaration` (same type vocabulary). */
export function toDecl(decl: PropertyDecl): ScopeDeclaration {
  return { name: decl.name, type: decl.type, values: decl.values, stages: decl.stages, default: decl.default };
}

/** A host-scope declaration (`@world.x`) as a registry declaration. */
export function toForeignDecl(decl: HostScopeDecl): ScopeDeclaration {
  return { name: decl.name, type: decl.type, values: decl.values, stages: decl.stages, default: decl.default, writable: decl.writable };
}

/** A self-backed host scope's declaration (the standalone `@world`): the scope's own `writable` default
 *  folded in, since an owned bag reads writability per declaration. */
export function selfBackedDecl(decl: HostScopeDecl, scopeWritable: boolean | undefined): ScopeDeclaration {
  const d = toForeignDecl(decl);
  const writable = decl.writable ?? scopeWritable;
  return writable === undefined ? d : { ...d, writable };
}

/** A bound host scope's resolver, reading a declared name the game hasn't set as its declared default (the
 *  declaration's `default`, else its type's), so binding a World never turns a default into unset. Writes, and
 *  every name the game has set, go straight through. No declarations: the resolver as given. */
export function withDeclaredDefaults(resolver: ScopeResolver, decls: ScopeDeclaration[]): ScopeResolver {
  if (decls.length === 0) return resolver;
  const byName = new Map(decls.map((d) => [d.name.toLowerCase(), d]));
  const get = (name: string) => {
    const v = resolver.get(name);
    if (v !== undefined && v !== null) return v;
    const d = byName.get(name.toLowerCase());
    return d ? structuredClone(d.default ?? defaultFor(d)) : v;
  };
  return resolver.set ? { get, set: (name, value) => resolver.set!(name, value) } : { get };
}

/** The `@patter` globals split by their `shared` flag (default shared): the shared ones live in the engine's
 *  bag, the per-flow ones seed each flow's own. */
export function splitPatterProperties(bundle: Bundle) {
  const props = bundle.properties ?? [];
  const patterSharedDecls = props.filter((p) => p.shared ?? true).map(toDecl);
  const patterLocalDecls = props.filter((p) => !(p.shared ?? true)).map(toDecl);
  const patterSharedNames = new Set(patterSharedDecls.map((d) => d.name.toLowerCase()));
  return { patterSharedDecls, patterLocalDecls, patterSharedNames };
}

/** Per scene, the names of its shared `@scene` props (default per-flow). */
export function sharedSceneNames(bundle: Bundle): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const [sceneId, scene] of Object.entries(bundle.scenes)) {
    out.set(sceneId, new Set((scene.sceneProps ?? []).filter((p) => p.shared ?? false).map((p) => p.name.toLowerCase())));
  }
  return out;
}

/**
 * Register the engine's own scopes: `@patter` (`patterBag`, which claims any values the game loaded first),
 * each host scope the game binds, and, for a standalone engine, each declared host scope nobody bound.
 * Returns the host scopes it self-backed. A clash throws, leaving the registry as it was.
 */
export function mountEngineScopes(registry: ScopeRegistry, bundle: Bundle, bound: Record<string, HostScope>,
  ownsRegistry: boolean, patterBag: PropertyBag, setup: SetupProblem[]): string[] {
  const registered: string[] = [];
  try {
    registry.mountOwned("patter", patterBag, { owner: OWNER });
    registered.push("patter");
    const hostBound = bindHostScopes(registry, bundle, bound, registered, setup);
    return ownsRegistry ? selfBackHostScopes(registry, bundle, hostBound, registered) : [];
  } catch (e) {
    for (const k of registered) registry.remove(k, { keep: true });
    throw e;
  }
}

/** Each scope the game binds is external: the game keeps the values and the registry never saves them. Its
 *  declarations (types, read-only) come from the bundle. Tokens are case-sensitive, so a near miss is reported,
 *  never folded. Another engine's scope the content names is that engine's to declare. */
function bindHostScopes(registry: ScopeRegistry, bundle: Bundle, bound: Record<string, HostScope>,
  registered: string[], setup: SetupProblem[]): Set<string> {
  const hostBound = new Set<string>();
  const declared = bundle.scopeRegistry?.scopes ?? [];
  for (const [token, resolver] of Object.entries(bound)) {
    const spec = declared.find((s) => s.token === token);
    if (!spec && !(bundle.externalScopes ?? []).includes(token)) {
      const near = declared.find((s) => s.token.toLowerCase() === token.toLowerCase());
      setup.push({ node: token, message: near
        ? `hostScopes binds "${token}", which this bundle doesn't declare: it declares "${near.token}", and a scope's token is case-sensitive`
        : `hostScopes binds "${token}", which this bundle doesn't declare` });
    }
    const decls = (spec?.declarations ?? []).map(toForeignDecl);
    registry.defineForeign(token, withDeclaredDefaults(resolver, decls), decls, { writable: spec?.writable ?? true, owner: OWNER });
    registered.push(token);
    hostBound.add(token);
  }
  return hostBound;
}

/** A standalone engine is its own game, so it backs each declared host scope nobody bound with a property bag
 *  seeded from the declarations, stored and saved like any other. On the game's registry it registers none:
 *  those tokens are the game's, or another engine's, and backing one would clash with its real owner. */
function selfBackHostScopes(registry: ScopeRegistry, bundle: Bundle, hostBound: Set<string>, registered: string[]): string[] {
  const selfBacked: string[] = [];
  for (const spec of bundle.scopeRegistry?.scopes ?? []) {
    if (hostBound.has(spec.token) || registry.has(spec.token)) continue;
    const decls = (spec.declarations ?? []).map((d) => selfBackedDecl(d, spec.writable));
    registry.defineOwned(spec.token, decls, { owner: OWNER });
    registered.push(spec.token);
    selfBacked.push(spec.token);
  }
  return selfBacked;
}

/** Mount `bag` at `key` and say whether the mount claimed values a load had parked there. Only asked inside a
 *  checkpoint (`ask`), whose rollback must hand claimed values back to the registry. A fresh bag holds only its
 *  defaults, so a change across the mount is a claim; parked values equal to the defaults needn't be told apart. */
export function mountClaims(registry: ScopeRegistry, key: string, bag: PropertyBag, ask: boolean): boolean {
  const before = ask ? JSON.stringify(bag.save()) : "";
  registry.mountOwned(key, bag, { owner: OWNER });
  return ask && JSON.stringify(bag.save()) !== before;
}

/** Content that names another engine's scope (`@story.act`) runs only where that engine is on this registry,
 *  so a flow is refused as it opens (or a save as it loads), before anything changes. */
export function assertExternalScopes(host: FlowHost): void {
  for (const token of host.bundle.externalScopes ?? []) {
    if (!host.registry.has(token)) {
      throw new Error(`this content names @${token}, which no engine on this registry registered: `
        + `give every engine the game's one registry`);
    }
  }
}
