// Static queries over the authored structure, for the Engine's outline, cast, tags, gameData, and extension
// methods. Nothing here plays: per-beat data is read at the source locale.

import { walkNodes, walkBeats, effectiveGameId, castStringKey, qualifierStringKey, DEFAULT_PAD_AFTER } from "@patterkit/model";
import type { Beat, CompiledGroup, CompiledSnippet, GameData, NodeExtensions } from "@patterkit/model";
import { lookupBlock, lookupScene } from "./addresses.js";
import { copyGameData, extensionsField, gameDataField, tagsField, tagsOf } from "./bundle-index.js";
import { shownName, speakerLabelOf } from "./steps.js";
import type { FlowHost, SelectableNode } from "./flow-host.js";
import type { BeatInfo, FlatBeat, OutlineNode, OutlineScene } from "./types.js";

/** Scenes -> blocks -> children (groups kept) -> a snippet's beats. */
export function outline(host: FlowHost): OutlineScene[] {
  return Object.values(host.bundle.scenes).map((scene) => ({
    id: scene.id,
    ...(effectiveGameId(scene) ? { gameId: effectiveGameId(scene) } : {}),
    name: scene.name,
    ...gameDataField(scene.gameData),
    ...extensionsField(scene.extensions),
    ...tagsField(host, scene.id),
    blocks: scene.blocks.map((block) => ({
      id: block.id,
      ...(effectiveGameId(block) ? { gameId: effectiveGameId(block) } : {}),
      name: block.name,
      ...gameDataField(block.gameData),
      ...extensionsField(block.extensions),
      ...tagsField(host, block.id),
      children: block.children.map((n) => outlineNode(host, n)),
    })),
  }));
}

/** Every beat in document order, flattened through groups, with the scene, block, and snippet it's in. */
export function beatSequence(host: FlowHost): FlatBeat[] {
  const out: FlatBeat[] = [];
  for (const scene of Object.values(host.bundle.scenes)) {
    for (const block of scene.blocks) {
      walkNodes<SelectableNode>(block.children, (n) => {
        if (n.type !== "snippet") return;
        for (const beat of n.beats ?? []) {
          out.push({ sceneId: scene.id, blockId: block.id, snippetId: n.id, beat: beatInfo(host, beat) });
        }
      });
    }
  }
  return out;
}

/** A node's outline entry: a group (selector, prompt, children) or a snippet (beats, jump). */
function outlineNode(host: FlowHost, n: SelectableNode): OutlineNode {
  if (n.type === "group") {
    return {
      type: "group",
      id: n.id,
      ...tagsField(host, n.id),
      ...(n.selector ? { selector: n.selector } : {}),
      ...(n.prompt ? { prompt: beatInfo(host, n.prompt) } : {}),
      children: n.children.map((c) => outlineNode(host, c)),
    };
  }
  return {
    type: "snippet",
    id: n.id,
    ...tagsField(host, n.id),
    beats: (n.beats ?? []).map((b) => beatInfo(host, b)),
    ...(n.jump ? { jumpTo: n.jump.to, ...(n.jump.mode ? { jumpMode: n.jump.mode } : {}) } : {}),
  };
}

/** One beat's static data at the source locale: the same shape a delivered step carries. */
function beatInfo(host: FlowHost, beat: Beat): BeatInfo {
  const tags = tagsOf(host, beat.id);
  const info: BeatInfo = { id: beat.id, kind: beat.kind };
  if (beat.kind === "line") {
    if (beat.character !== undefined) {
      info.character = beat.character;
      const name = shownName(host, castStringKey(beat.character), host.castDisplay.get(beat.character), true);
      if (name !== undefined) info.characterName = name;
    }
    if (beat.direction !== undefined) info.direction = beat.direction;
    if (beat.qualifier !== undefined) {
      info.qualifier = beat.qualifier;
      const name = shownName(host, qualifierStringKey(beat.qualifier), host.qualifierDisplay.get(beat.qualifier), true);
      if (name !== undefined) info.qualifierName = name;
    }
    const label = speakerLabelOf(host, beat.character, beat.qualifier, true);
    if (label !== undefined) info.speakerLabel = label;
  }
  if (beat.kind === "line" || beat.kind === "text") {
    const pad = host.padIndex.get(beat.id);
    info.padAfter = pad?.resolved ?? DEFAULT_PAD_AFTER;
    if (pad?.own !== undefined) info.ownPadAfter = pad.own;
    const source = host.defaultStrings[beat.id];
    if (source !== undefined) info.text = source;
  }
  if (beat.gameData && Object.keys(beat.gameData).length) info.gameData = copyGameData(beat.gameData);
  if (beat.extensions && Object.keys(beat.extensions).length) info.extensions = beat.extensions;
  if (tags && tags.length) info.tags = tags;
  return info;
}

// --- Cast ----------------------------------------------------------------------

/** Every cast member the project declares, in authored order. A bundle with none, or a nameless member from
 *  a hand-edited bundle, gives an empty answer, not a throw. */
export function projectCast(host: FlowHost): string[] {
  const names: string[] = [];
  for (const c of host.bundle.cast ?? []) if (c?.name) names.push(c.name);
  return names;
}

export function castForScene(host: FlowHost, sceneRef: string): string[] {
  const id = lookupScene(host, sceneRef);
  const scene = id != null ? host.bundle.scenes[id] : undefined;
  if (!scene) return [];
  const out = new Set<string>();
  for (const block of scene.blocks) collectCast(block.children, out);
  return [...out];
}

export function castForBlock(host: FlowHost, sceneRef: string, blockRef: string): string[] {
  const block = blockFor(host, sceneRef, blockRef);
  if (!block) return [];
  const out = new Set<string>();
  collectCast(block.children, out);
  return [...out];
}

/** The speakers under a run of nodes, into `out` in document order. An option's line prompt counts: it's
 *  spoken by someone. */
function collectCast(nodes: Array<CompiledGroup | CompiledSnippet>, out: Set<string>): void {
  walkBeats<SelectableNode>(nodes, (beat) => { if (beat.kind === "line" && beat.character) out.add(beat.character); });
}

// --- Tags, gameData, and extensions by address ----------------------------------

export function tagsForScene(host: FlowHost, sceneRef: string): string[] {
  const id = lookupScene(host, sceneRef);
  return (id != null ? tagsOf(host, id) : undefined) ?? [];
}

export function tagsForBlock(host: FlowHost, sceneRef: string, blockRef: string): string[] {
  const id = lookupBlock(host, lookupScene(host, sceneRef), blockRef);
  return (id != null ? tagsOf(host, id) : undefined) ?? [];
}

export function gameDataForScene(host: FlowHost, sceneRef: string): GameData {
  return copyGameData(sceneFor(host, sceneRef)?.gameData) ?? {};
}

export function gameDataForBlock(host: FlowHost, sceneRef: string, blockRef: string): GameData {
  return copyGameData(blockFor(host, sceneRef, blockRef)?.gameData) ?? {};
}

export function extensionsForScene(host: FlowHost, sceneRef: string): NodeExtensions {
  return { ...sceneFor(host, sceneRef)?.extensions };
}

export function extensionsForBlock(host: FlowHost, sceneRef: string, blockRef: string): NodeExtensions {
  return { ...blockFor(host, sceneRef, blockRef)?.extensions };
}

export function extensionsForSnippet(host: FlowHost, snippetId: string): NodeExtensions {
  const node = host.nodeIndex.get(snippetId);
  return node?.type === "snippet" ? { ...node.extensions } : {};
}

function sceneFor(host: FlowHost, sceneRef: string) {
  const id = lookupScene(host, sceneRef);
  return id != null ? host.bundle.scenes[id] : undefined;
}

function blockFor(host: FlowHost, sceneRef: string, blockRef: string) {
  const id = lookupBlock(host, lookupScene(host, sceneRef), blockRef);
  return id != null ? host.blockById.get(id) : undefined;
}
