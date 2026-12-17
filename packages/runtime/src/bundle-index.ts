// Indexes over a bundle's structure, and copies of what a game is handed from it.

import { walkNodes, beatsOf, effectiveGameId } from "@patterkit/model";
import type { Beat, Bundle, CompiledBlock, GameData, NodeExtensions } from "@patterkit/model";
import { buildTagIndex } from "./tags.js";
import { buildPadIndex } from "./pads.js";
import type { FlowHost, SelectableNode } from "./flow-host.js";

/** A value built once per bundle object and cached against it, rather than once per engine: a tool that builds
 *  a fresh engine for every run over one bundle pays for it once. Only for values that depend on the bundle's
 *  structure alone. A changed bundle is a new object, so the cache never answers for stale content. */
function perBundle<T>(build: (bundle: Bundle) => T): (bundle: Bundle) => T {
  const cache = new WeakMap<Bundle, T>();
  return (bundle) => {
    let value = cache.get(bundle);
    if (value === undefined) { value = build(bundle); cache.set(bundle, value); }
    return value;
  };
}

export const tagIndexFor = perBundle(buildTagIndex);
export const padIndexFor = perBundle(buildPadIndex);

// In one walk of the tree: each option of a choice, by its id, to the id of its choice (a save stamps the
// frame an option's content runs in with its choice), and every beat by its id (snippets' beats and options'
// prompts, for `Flow.stepFor`).
const nodeIndexFor = perBundle((bundle) => {
  const optionChoice = new Map<string, string>();
  const beats = new Map<string, Beat>();
  for (const scene of Object.values(bundle.scenes)) {
    for (const block of scene.blocks) {
      walkNodes<SelectableNode>(block.children, (n) => {
        if (n.type === "group" && n.selector === "choice") for (const option of n.children) optionChoice.set(option.id, n.id);
        for (const beat of beatsOf(n)) beats.set(beat.id, beat);
      });
    }
  }
  return { optionChoice, beats };
});
export const optionChoiceFor = (bundle: Bundle): Map<string, string> => nodeIndexFor(bundle).optionChoice;
export const beatIndexFor = (bundle: Bundle): Map<string, Beat> => nodeIndexFor(bundle).beats;

/** The engine's lookups by id and by address. Built per engine. */
export function buildSceneIndexes(bundle: Bundle) {
  const nodeIndex = new Map<string, SelectableNode>();
  const blockIndex = new Map<string, { sceneId: string }>();
  const blockById = new Map<string, CompiledBlock>();
  const sceneGameIdToId = new Map<string, string>();
  const blockGameIdToId = new Map<string, Map<string, string>>();
  for (const [sceneId, scene] of Object.entries(bundle.scenes)) {
    sceneGameIdToId.set(effectiveGameId(scene), sceneId);
    const blockAddrs = new Map<string, string>();
    for (const block of scene.blocks) {
      blockIndex.set(block.id, { sceneId });
      blockById.set(block.id, block);
      blockAddrs.set(effectiveGameId(block), block.id);
      walkNodes<SelectableNode>(block.children, (n) => nodeIndex.set(n.id, n));
    }
    blockGameIdToId.set(sceneId, blockAddrs);
  }
  return { nodeIndex, blockIndex, blockById, sceneGameIdToId, blockGameIdToId };
}

/** A container's children, whether it's a block or a run group; undefined if the id has gone (content drift). */
export function childrenOf(host: FlowHost, containerId: string): SelectableNode[] | undefined {
  const block = host.blockById.get(containerId);
  if (block) return block.children;
  const node = host.nodeIndex.get(containerId);
  if (node && node.type === "group") return node.children;
  return undefined;
}

/** A node's gameData as a copy, its flags lists too: the bundle's own object is shared by every engine on the
 *  bundle, so a game that edits what it was handed must not change what any of them hands out next. Extension
 *  values are not copied: they're read-only by contract, and can be large. */
export function copyGameData(gameData: GameData | undefined): GameData | undefined {
  if (gameData === undefined) return undefined;
  const out: GameData = {};
  for (const [k, v] of Object.entries(gameData)) out[k] = Array.isArray(v) ? [...v] : v;
  return out;
}

/** A node's tags as a copy: the index is shared by every engine on the bundle. */
export function tagsOf(host: { tagIndex: Map<string, string[]> }, id: string): string[] | undefined {
  return host.tagIndex.get(id)?.slice();
}

/** A `{ tags }` fragment for an id, present only when it has accumulated tags. */
export function tagsField(host: FlowHost, id: string): { tags?: string[] } {
  const tags = tagsOf(host, id);
  return tags && tags.length ? { tags } : {};
}

/** A `{ gameData }` fragment, present only when the node sets any. */
export function gameDataField(gameData: GameData | undefined): { gameData?: GameData } {
  return gameData && Object.keys(gameData).length ? { gameData: copyGameData(gameData) } : {};
}

/** An `{ extensions }` fragment, present only when the node has any Patter extension values. */
export function extensionsField(extensions: NodeExtensions | undefined): { extensions?: NodeExtensions } {
  return extensions && Object.keys(extensions).length ? { extensions } : {};
}
