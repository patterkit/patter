# The registry keys the engine keeps its bags under. They're in every save, so every runtime writes the
# same ones. An id is escaped (`%` and `/`) so a flow named `npc/bob` can't collide with another flow's scene.
extends RefCounted

## The owner label on everything the engine registers: named in a clash error and carried on the
## registry's examiner rows, so one inspector can group a combined game by engine.
const OWNER := "Patter"


static func esc(id: String) -> String:
	return id.replace("%", "%25").replace("/", "%2F")


static func unesc(key: String) -> String:
	return key.replace("%2F", "/").replace("%25", "%")


## A scene's shared `@scene` props (one bag per scene, every flow's).
static func shared_scene(scene_id: String) -> String:
	return "patter/scene/" + esc(scene_id)


## Everything one flow registers starts with this.
static func flow(flow_id: String) -> String:
	return "patter/flow/%s/" % esc(flow_id)


## A flow's not-shared `@patter` globals.
static func flow_globals(flow_id: String) -> String:
	return flow(flow_id) + "patter"


## A flow's not-shared `@scene` props for one scene.
static func flow_scene(flow_id: String, scene_id: String) -> String:
	return flow(flow_id) + "scene/" + esc(scene_id)


## One flow's own values (a capture_flow state's "scopes" and "sceneBags") as registry sections under
## flow `flow_id`'s keys.
static func flow_sections(flow_id: String, f: Dictionary) -> Dictionary:
	var out := {}
	if f.get("scopes") is Dictionary and f["scopes"].get("patter") is Dictionary:
		out[flow_globals(flow_id)] = f["scopes"]["patter"]
	var bags = f.get("sceneBags")
	if bags is Dictionary:
		for sid in bags:
			out[flow_scene(flow_id, str(sid))] = bags[sid]
	return out


## The inverse of flow_sections: flow `flow_id`'s sections in a registry save, without the id, as
## {"scopes": {"patter": values}, "sceneBags": {sceneId: values}}. Values still waiting in the registry for
## a scene the flow hasn't re-entered are in the save, so they come too.
static func flow_values_from(flow_id: String, saved: Dictionary) -> Dictionary:
	var scopes := {}
	var scene_bags := {}
	var prefix := flow(flow_id)
	for key in saved:
		var k := str(key)
		if not k.begins_with(prefix):
			continue
		var rest := k.substr(prefix.length())
		if rest == "patter":
			scopes["patter"] = saved[key]
		elif rest.begins_with("scene/"):
			scene_bags[unesc(rest.substr("scene/".length()))] = saved[key]
	return {"scopes": scopes, "sceneBags": scene_bags}
