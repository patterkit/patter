# Indexes over a bundle's structure, and copies of what a game is handed from it. The indexes are built once
# per engine, into its FlowHost.
extends RefCounted


## The engine's lookups by id and by address, into `host`: scene and block addresses, each block's scene,
## each block, each node, each beat (snippets' beats and options' prompts, for step_for), each option's
## choice (a save stamps the frame an option's content runs in with it), and each node's accumulated tags.
static func build_scene_indexes(host, bundle: Dictionary) -> void:
	for sid in bundle["scenes"].keys():
		var scene: Dictionary = bundle["scenes"][sid]
		host.scene_game_id_to_id[PatterBundle.effective_game_id(scene)] = sid
		var block_addrs := {}
		var scene_tags: Array = _dedupe(scene.get("tags", []))
		host.tag_index[sid] = scene_tags
		for block in scene["blocks"]:
			host.block_index[block["id"]] = sid
			host.block_by_id[block["id"]] = block
			block_addrs[PatterBundle.effective_game_id(block)] = block["id"]
			var block_tags: Array = _dedupe(scene_tags + block.get("tags", []))
			host.tag_index[block["id"]] = block_tags
			_index_nodes(host, block.get("children", []))
			_index_tags(host, block.get("children", []), block_tags)
		host.block_game_id_to_id[sid] = block_addrs
	host.pad_index = PatterBundle.build_pad_index(bundle)


static func _index_nodes(host, nodes: Array) -> void:
	for n in nodes:
		host.node_index[n["id"]] = n
		if n.get("type", "") == "group":
			if n.get("prompt") is Dictionary:
				host.beat_by_id[n["prompt"]["id"]] = n["prompt"]
			if n.get("selector", "") == "choice":
				for option in n.get("children", []):
					host.option_choice[option["id"]] = n["id"]
			_index_nodes(host, n.get("children", []))
		else:
			for beat in n.get("beats", []):
				host.beat_by_id[beat["id"]] = beat


## Each node's tags and its ancestors', deduped, outermost first; a snippet's beats and an option's prompt
## beat get their own on top.
static func _index_tags(host, nodes: Array, inherited: Array) -> void:
	for n in nodes:
		var acc: Array = _dedupe(inherited + n.get("tags", []))
		host.tag_index[n["id"]] = acc
		if n.get("type", "") == "group":
			if n.get("prompt") is Dictionary:
				var prompt: Dictionary = n["prompt"]
				host.tag_index[prompt["id"]] = _dedupe(acc + prompt.get("tags", []))
			_index_tags(host, n.get("children", []), acc)
		else:
			for beat in n.get("beats", []):
				host.tag_index[beat["id"]] = _dedupe(acc + beat.get("tags", []))


## A tag list without repeats, in first-seen order.
static func _dedupe(tags: Array) -> Array:
	var seen := {}
	var out: Array = []
	for t in tags:
		if not seen.has(t):
			seen[t] = true
			out.append(t)
	return out


## A container's children, whether it's a block or a group; null if the id has gone (content drift).
static func children_of(host, container_id: String):
	if host.block_by_id.has(container_id):
		return host.block_by_id[container_id]["children"]
	if host.node_index.has(container_id):
		var node: Dictionary = host.node_index[container_id]
		if node.get("type", "") == "group":
			return node.get("children", [])
	return null


## A node's gameData as the game's own copy, each value normalised (a flags list copied), so a game that
## edits what it was handed can't change what the engine hands out next. Extension values aren't copied:
## they're read-only by contract.
static func copy_game_data(gd: Dictionary) -> Dictionary:
	var out := {}
	for k in gd.keys():
		out[k] = PatterValues.to_value(gd[k])
	return out


## A node's own gameData as a copy, or {} when it sets none.
static func own_game_data(node: Dictionary) -> Dictionary:
	var gd = node.get("gameData", null)
	return copy_game_data(gd) if gd is Dictionary else {}


## A node's own extension values as a shallow copy, or {} when it has none.
static func own_extensions(node: Dictionary) -> Dictionary:
	var ext = node.get("extensions", null)
	return (ext as Dictionary).duplicate() if ext is Dictionary else {}


## A node's accumulated tags as a copy ([] for none): the index is shared by every flow.
static func tags_of(host, id: String) -> Array:
	return (host.tag_index.get(id, []) as Array).duplicate()


## `id`'s accumulated tags onto `out`, left off when it has none.
static func put_tags(out: Dictionary, host, id: String) -> void:
	var tags := tags_of(host, id)
	if not tags.is_empty():
		out["tags"] = tags


## A node's Patter extension values onto `out`, by extension id: raw, exactly as the bundle carries them,
## and left off when the node has none.
static func put_extensions(out: Dictionary, node: Dictionary) -> void:
	var ext = node.get("extensions")
	if ext is Dictionary and not (ext as Dictionary).is_empty():
		out["extensions"] = ext
