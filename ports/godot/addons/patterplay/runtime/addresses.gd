# Addresses and refs: a scene or block address to its internal id, and a property ref to its scope and name.
# One rule each, used by open_flow, goto, and every engine lookup alike.
extends RefCounted


## A scene address to its internal id: its gameId first, then its internal id. "" when neither resolves.
static func resolve_scene(host, ref: String) -> String:
	var by_game_id: Dictionary = host.scene_game_id_to_id
	if by_game_id.has(ref):
		return by_game_id[ref]
	return ref if (host.bundle["scenes"] as Dictionary).has(ref) else ""


## A block address, always within a scene: its gameId there first, then the internal id of a block in that
## scene. A real block of another scene doesn't resolve. "" when it doesn't.
static func resolve_block(host, scene_id: String, ref: String) -> String:
	var addrs: Dictionary = host.block_game_id_to_id.get(scene_id, {})
	if addrs.has(ref):
		return addrs[ref]
	return ref if host.block_index.get(ref, "") == scene_id else ""


## open_flow's address as internal ids: {"scene": id or "", "block": id or ""}, or {"error": message} when
## it doesn't resolve. With a scene, the block is scene-scoped exactly as goto resolves it. With no scene,
## the block is an internal id from any scene. Neither: the bundle's first scene.
static func resolve_open_address(host, scene: String, block: String) -> Dictionary:
	if scene != "":
		var scene_id := resolve_scene(host, scene)
		if scene_id == "":
			return {"error": "unknown scene: " + scene}
		if block == "":
			return {"scene": scene_id, "block": ""}
		var block_id := resolve_block(host, scene_id, block)
		if block_id == "":
			return {"error": "unknown block: " + block}
		return {"scene": scene_id, "block": block_id}
	if block != "":
		if not host.block_index.has(block):
			return {"error": "unknown block: " + block}
		return {"scene": "", "block": block}
	if (host.bundle["scenes"] as Dictionary).is_empty():
		return {"error": "no scenes in bundle"}
	return {"scene": "", "block": ""}


## A scene reference for a lookup: resolved by the address rule, an unknown one passed through, for the
## caller to find nothing.
static func lookup_scene(host, ref: String) -> String:
	if ref == "":
		return ""
	var sid := resolve_scene(host, ref)
	return sid if sid != "" else ref


## A block reference for a lookup, within its scene. With no scene, only an internal id resolves, since a
## block's gameId is only unique within its scene.
static func lookup_block(host, scene_id: String, ref: String) -> String:
	if ref == "":
		return ""
	if scene_id == "":
		return ref
	return resolve_block(host, scene_id, ref)


## A scene's host-facing address (gameId) by internal id, or null if unknown.
static func scene_address(host, scene_id: String):
	var scenes: Dictionary = host.bundle["scenes"]
	return PatterBundle.effective_game_id(scenes[scene_id]) if scenes.has(scene_id) else null


## A block's host-facing address (gameId) by internal id, or null if unknown.
static func block_address(host, block_id: String):
	var blocks: Dictionary = host.block_by_id
	return PatterBundle.effective_game_id(blocks[block_id]) if blocks.has(block_id) else null


## Split a property ref into [scope, name] against the registry's current tokens: `@scene`, a registered
## token, or a scope the content names for another engine; anything else is `@patter` (bare `@name` too).
## Memoised per ref on the host, and forgotten when the registry's set of scopes moves.
static func split_host_ref(host, ref: String) -> Array:
	var reg = host.registry
	if host.ref_split_revision != reg.revision:
		host.ref_split_cache = {}
		host.ref_split_revision = reg.revision
	var cache: Dictionary = host.ref_split_cache
	if not cache.has(ref):
		# Another engine's scope the content names (`@story.act`) is a scope even before that engine
		# registers it: a write then fails naming it, where it would otherwise land in @patter as `story.act`.
		var external: Array = host.external_scopes
		cache[ref] = PatterBundle.split_ref_with(ref, func(t: String) -> bool:
			return t == "scene" or reg.has(t) or external.has(t))
	return cache[ref]
