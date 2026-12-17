// Addresses and refs: a scene or block address to its internal id, and a property ref to its scope and name.
// One rule each, used by openFlow, goto, and every engine lookup alike.

import { effectiveGameId, resolveSceneRef, splitRef } from "@patterkit/model";
import type { FlowHost } from "./flow-host.js";

/** A scene address to its internal id: its gameId first, then its internal id (the model's `resolveSceneRef`,
 *  the same function every tool calls). Undefined when it doesn't resolve. */
export function resolveScene(host: FlowHost, ref: string): string | undefined {
  return resolveSceneRef(host.bundle.scenes, ref, host.sceneGameIdToId);
}

/** A block address, always within a scene: its gameId there first, then the internal id of a block in that
 *  scene. A real block of another scene does not resolve. */
export function resolveBlock(host: FlowHost, sceneId: string, ref: string): string | undefined {
  return host.blockGameIdToId.get(sceneId)?.get(ref) ?? (host.blockIndex.get(ref)?.sceneId === sceneId ? ref : undefined);
}

/**
 * `openFlow`'s address as internal ids, or a throw when it doesn't resolve. With a scene, the block is
 * scene-scoped exactly as `Flow.goto` resolves it. With no scene, the block is an internal id from any
 * scene. Neither: the bundle's first scene.
 */
export function resolveOpenAddress(host: FlowHost, scene?: string, block?: string): { sceneId?: string; blockId?: string } {
  if (scene !== undefined) {
    const sceneId = resolveScene(host, scene);
    if (sceneId === undefined) throw new Error(`unknown scene: ${scene}`);
    if (block === undefined) return { sceneId };
    const blockId = resolveBlock(host, sceneId, block);
    if (blockId === undefined) throw new Error(`unknown block: ${block}`);
    return { sceneId, blockId };
  }
  if (block !== undefined) {
    if (!host.blockIndex.has(block)) throw new Error(`unknown block: ${block}`);
    return { blockId: block };
  }
  if (Object.keys(host.bundle.scenes).length === 0) throw new Error("no scenes in bundle");
  return {};
}

/** A scene reference for a lookup: resolved by the address rule, an unknown one passed through, for the
 *  caller to find nothing. */
export function lookupScene(host: FlowHost, ref?: string): string | undefined {
  if (ref == null) return undefined;
  return resolveScene(host, ref) ?? ref;
}

/** A block reference for a lookup, within its scene. With no scene, only an internal id resolves, since a
 *  block's gameId is only unique within its scene. */
export function lookupBlock(host: FlowHost, sceneId: string | undefined, ref?: string): string | undefined {
  if (ref == null) return undefined;
  if (sceneId == null) return ref;
  return resolveBlock(host, sceneId, ref);
}

/** A scene's host-facing address (gameId) by internal id, or undefined if unknown. */
export function sceneAddress(host: FlowHost, sceneId: string): string | undefined {
  const scene = host.bundle.scenes[sceneId];
  return scene ? effectiveGameId(scene) : undefined;
}

/** A block's host-facing address (gameId) by internal id, or undefined if unknown. */
export function blockAddress(host: FlowHost, blockId: string): string | undefined {
  const block = host.blockById.get(blockId);
  return block ? effectiveGameId(block) : undefined;
}

/** Split a property ref into scope and name against the registry's current tokens: `@scene`, a registered
 *  token, or a scope the content names for another engine; anything else is `@patter` (bare `@name` too). */
export function splitHostRef(host: FlowHost, ref: string): { scope: string; name: string } {
  if (host.refSplitRevision !== host.registry.revision) {
    host.refSplitCache.clear();
    host.refSplitRevision = host.registry.revision;
  }
  let hit = host.refSplitCache.get(ref);
  // Another engine's scope the content names (`@story.act`) is a scope even before that engine registers
  // it: a write then fails naming it, where it would otherwise land in @patter as `story.act`.
  if (!hit) {
    hit = splitRef(ref, (t) => t === "scene" || host.registry.has(t) || (host.bundle.externalScopes?.includes(t) ?? false));
    host.refSplitCache.set(ref, hit);
  }
  return hit;
}
