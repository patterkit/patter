# Static queries over the authored structure, for the engine's outline, cast, tags, gameData, and extension
# methods. Nothing here plays: per-beat data is read at the source locale.
extends RefCounted

const Addresses := preload("res://addons/patterplay/runtime/addresses.gd")
const BundleIndex := preload("res://addons/patterplay/runtime/bundle_index.gd")
const Steps := preload("res://addons/patterplay/runtime/steps.gd")


## Scenes -> blocks -> children (groups kept) -> a snippet's beats.
static func outline(host) -> Array:
	var out: Array = []
	for sid in host.bundle["scenes"].keys():
		var scene: Dictionary = host.bundle["scenes"][sid]
		var os := _addressed(host, scene)
		os["blocks"] = []
		for block in scene["blocks"]:
			var ob := _addressed(host, block)
			ob["children"] = []
			for n in block.get("children", []):
				ob["children"].append(_outline_node(host, n))
			os["blocks"].append(ob)
		out.append(os)
	return out


## A scene's or block's outline entry before its contents: its id, its address (left out when it comes out
## empty), its name, and its own gameData, extension values, and tags, each left out when empty.
static func _addressed(host, node: Dictionary) -> Dictionary:
	var o := {"id": node["id"]}
	var gid := PatterBundle.effective_game_id(node)
	if gid != "":
		o["gameId"] = gid
	o["name"] = node.get("name", "")
	var gd := BundleIndex.own_game_data(node)
	if not gd.is_empty():
		o["gameData"] = gd
	var ext := BundleIndex.own_extensions(node)
	if not ext.is_empty():
		o["extensions"] = ext
	BundleIndex.put_tags(o, host, node["id"])
	return o


## A node's outline entry: a group (selector, prompt, children) or a snippet (beats, jump).
static func _outline_node(host, n: Dictionary) -> Dictionary:
	if n.get("type", "") == "group":
		var g := {"type": "group", "id": n["id"], "children": []}
		BundleIndex.put_tags(g, host, n["id"])
		if n.has("selector"):
			g["selector"] = n["selector"]
		if n.has("prompt"):
			g["prompt"] = _beat_info(host, n["prompt"])
		for c in n.get("children", []):
			g["children"].append(_outline_node(host, c))
		return g
	var s := {"type": "snippet", "id": n["id"], "beats": []}
	BundleIndex.put_tags(s, host, n["id"])
	for b in n.get("beats", []):
		s["beats"].append(_beat_info(host, b))
	if n.has("jump"):
		s["jumpTo"] = n["jump"]["to"]
		if n["jump"].has("mode"):
			s["jumpMode"] = n["jump"]["mode"]
	return s


## Every beat in document order, flattened through groups, with the scene, block, and snippet it's in.
static func beat_sequence(host) -> Array:
	var seq: Array = []
	for sid in host.bundle["scenes"].keys():
		var scene: Dictionary = host.bundle["scenes"][sid]
		for block in scene["blocks"]:
			_collect_beats(host, block.get("children", []), scene["id"], block["id"], seq)
	return seq


static func _collect_beats(host, nodes: Array, scene_id: String, block_id: String, into: Array) -> void:
	for n in nodes:
		if n.get("type", "") == "group":
			_collect_beats(host, n.get("children", []), scene_id, block_id, into)
			continue
		for beat in n.get("beats", []):
			into.append({"sceneId": scene_id, "blockId": block_id, "snippetId": n["id"], "beat": _beat_info(host, beat)})


## One beat's static data (source locale), the same shape a delivered step carries.
static func _beat_info(host, beat: Dictionary) -> Dictionary:
	var kind: String = beat.get("kind", "")
	var info := {"id": beat["id"], "kind": kind}
	if kind == "line":
		if beat.has("character"):
			info["character"] = beat["character"]
			var nm = Steps.character_name_of(host, str(beat["character"]), true)
			if nm != null:
				info["characterName"] = nm
		if beat.has("direction"):
			info["direction"] = beat["direction"]
		if beat.has("qualifier"):
			info["qualifier"] = beat["qualifier"]
			var qn = Steps.qualifier_name_of(host, str(beat["qualifier"]), true)
			if qn != null:
				info["qualifierName"] = qn
		var label = Steps.speaker_label_of(host, beat.get("character"), beat.get("qualifier"), true)
		if label != null:
			info["speakerLabel"] = label
	if kind == "line" or kind == "text":
		# The resolved pause (what a delivered step carries), and the beat's own when it sets one.
		var pad: Dictionary = host.pad_index.get(beat["id"], {})
		info["padAfter"] = float(pad.get("resolved", PatterBundle.DEFAULT_PAD_AFTER))
		if pad.has("own"):
			info["ownPadAfter"] = pad["own"]
		var src = host.default_strings.get(beat["id"])   # source text, not interpolated
		if src != null:
			info["text"] = src
	if beat.has("gameData") and not (beat["gameData"] as Dictionary).is_empty():
		info["gameData"] = BundleIndex.own_game_data(beat)
	if beat.get("extensions") is Dictionary and not (beat["extensions"] as Dictionary).is_empty():
		info["extensions"] = beat["extensions"]
	BundleIndex.put_tags(info, host, beat["id"])
	return info


# -- Cast ------------------------------------------------------------------------

## Every cast member the project declares, in authored order. A nameless member (junk from a hand-edited
## bundle) is left out.
static func project_cast(host) -> Array:
	var names: Array = []
	for c in host.bundle.get("cast", []):
		var n: String = c.get("name", "")
		if n != "":
			names.append(n)
	return names


## The character ID of every speaker with a line anywhere in a scene (a choice prompt's too), deduped, in
## first-appearance order: who can speak there, not who a given playthrough heard.
static func cast_for_scene(host, scene_ref: String) -> Array:
	var cast: Array = []
	var scene_id := Addresses.lookup_scene(host, scene_ref)
	if not host.bundle["scenes"].has(scene_id):
		return cast
	var seen := {}
	for block in host.bundle["scenes"][scene_id]["blocks"]:
		_collect_cast(block.get("children", []), seen, cast)
	return cast


## One block's cast, as cast_for_scene gives a scene's.
static func cast_for_block(host, scene_ref: String, block_ref: String) -> Array:
	var cast: Array = []
	var block_id := _block_id(host, scene_ref, block_ref)
	if not host.block_by_id.has(block_id):
		return cast
	_collect_cast(host.block_by_id[block_id].get("children", []), {}, cast)
	return cast


## Speakers under a run of nodes in document order. A group gives its option prompt's speaker before its
## children's.
static func _collect_cast(nodes: Array, seen: Dictionary, into: Array) -> void:
	for n in nodes:
		if n.get("type", "") == "group":
			_add_speaker(n.get("prompt", {}), seen, into)
			_collect_cast(n.get("children", []), seen, into)
			continue
		for beat in n.get("beats", []):
			_add_speaker(beat, seen, into)


static func _add_speaker(beat: Dictionary, seen: Dictionary, into: Array) -> void:
	var c: String = beat.get("character", "")
	if beat.get("kind", "") == "line" and c != "" and not seen.has(c):
		seen[c] = true
		into.append(c)


# -- Tags, gameData, and extension values by address -------------------------------

static func tags_for_scene(host, scene_ref: String) -> Array:
	return BundleIndex.tags_of(host, Addresses.lookup_scene(host, scene_ref))


static func tags_for_block(host, scene_ref: String, block_ref: String) -> Array:
	return BundleIndex.tags_of(host, _block_id(host, scene_ref, block_ref))


static func game_data_for_scene(host, scene_ref: String) -> Dictionary:
	var scene = _scene_for(host, scene_ref)
	return {} if scene == null else BundleIndex.own_game_data(scene)


static func game_data_for_block(host, scene_ref: String, block_ref: String) -> Dictionary:
	var block = _block_for(host, scene_ref, block_ref)
	return {} if block == null else BundleIndex.own_game_data(block)


static func extensions_for_scene(host, scene_ref: String) -> Dictionary:
	var scene = _scene_for(host, scene_ref)
	return {} if scene == null else BundleIndex.own_extensions(scene)


static func extensions_for_block(host, scene_ref: String, block_ref: String) -> Dictionary:
	var block = _block_for(host, scene_ref, block_ref)
	return {} if block == null else BundleIndex.own_extensions(block)


static func extensions_for_snippet(host, snippet_id: String) -> Dictionary:
	var node: Dictionary = host.node_index.get(snippet_id, {})
	return BundleIndex.own_extensions(node) if node.get("type", "") == "snippet" else {}


static func _scene_for(host, scene_ref: String):
	return host.bundle["scenes"].get(Addresses.lookup_scene(host, scene_ref))


static func _block_id(host, scene_ref: String, block_ref: String) -> String:
	return Addresses.lookup_block(host, Addresses.lookup_scene(host, scene_ref), block_ref)


static func _block_for(host, scene_ref: String, block_ref: String):
	return host.block_by_id.get(_block_id(host, scene_ref, block_ref))
