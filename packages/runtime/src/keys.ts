// The registry keys the engine keeps its bags under. They are in every save, so every runtime writes the same
// ones. An id is escaped (`%` and `/`) so a flow named `npc/bob` can't collide with another flow's scene.

import type { EngineSave, FlowValues } from "@patterkit/model";

/** The owner label on everything this engine registers: named in a clash error and carried on the
 *  registry's examiner rows, so one inspector can group a combined game by engine. */
export const OWNER = "Patter";

export const esc = (id: string): string => id.replace(/%/g, "%25").replace(/\//g, "%2F");
export const unesc = (key: string): string => key.replace(/%2F/g, "/").replace(/%25/g, "%");

export const keys = {
  /** A scene's shared `@scene` props (one bag per scene, every flow's). */
  sharedScene: (sceneId: string): string => `patter/scene/${esc(sceneId)}`,
  /** Everything one flow registers starts with this. */
  flow: (flowId: string): string => `patter/flow/${esc(flowId)}/`,
  /** A flow's not-shared `@patter` globals. */
  flowGlobals: (flowId: string): string => `patter/flow/${esc(flowId)}/patter`,
  /** A flow's not-shared `@scene` props for one scene. */
  flowScene: (flowId: string, sceneId: string): string => `patter/flow/${esc(flowId)}/scene/${esc(sceneId)}`,
};

/** One flow's own values (a `FlowState`'s) as registry sections under flow `id`'s keys. */
export function flowSections(id: string, f: Partial<FlowValues>): EngineSave {
  const out: EngineSave = {};
  if (f.scopes?.patter) out[keys.flowGlobals(id)] = f.scopes.patter;
  for (const [s, v] of Object.entries(f.sceneBags ?? {})) out[keys.flowScene(id, s)] = v;
  return out;
}

/** The inverse of `flowSections`: flow `id`'s sections in a registry save, without the id. Values still waiting
 *  in the registry for a scene the flow hasn't re-entered are in the save, so they come too. */
export function flowValuesFrom(id: string, saved: EngineSave): FlowValues {
  const out: FlowValues = { scopes: {}, sceneBags: {} };
  const prefix = keys.flow(id);
  for (const [key, values] of Object.entries(saved)) {
    if (!key.startsWith(prefix)) continue;
    const rest = key.slice(prefix.length);
    if (rest === "patter") out.scopes.patter = values;
    else if (rest.startsWith("scene/")) out.sceneBags[unesc(rest.slice("scene/".length))] = values;
  }
  return out;
}
