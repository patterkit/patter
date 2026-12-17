# PatterDescribe: what a compiled bundle offers a game, read off the asset with no engine and nothing running
# (JS's describeBundle): what game code may call, and whether it's the bundle you think it is. Everything is
# in bundle order, never sorted, the one order all four runtimes agree on. One walk: no expression parsing,
# no string tables.
class_name PatterDescribe


## Describe a compiled bundle Dictionary (as PatterBundle.load_from_string returns it), under the keys of
## JS's BundleDescription:
##   identity   { schema, project, version?, hash?, structureHash?, voiced, defaultLocale, locales,
##                localisation, sourceDebug }
##   addresses  [ { gameId, name, blocks: [ { gameId, name } ] } ]
##   hostScopes [ { token, writable, opaque, properties: [property] } ]
##   properties { patter: [property], scene: [ { gameId, properties: [property] } ] }
##   gameData   [ { kind, fields: [ { name, type, hasDefault, values?, purpose? } ] } ]
##   counts     { scenes, blocks, groups, snippets, beats, prompts, gameEvents, cast }
## where a property is { name, type, hasDefault, default?, shared }, and a ? field is absent when unset.
static func describe_bundle(bundle: Dictionary) -> Dictionary:
	var counts := {
		"scenes": 0, "blocks": 0, "groups": 0, "snippets": 0,
		"beats": 0, "prompts": 0, "gameEvents": 0,
		"cast": bundle.get("cast", []).size(),
	}
	var scenes := _walk_scenes(bundle, counts)
	var patter_props: Array = []
	for d in bundle.get("properties", []):
		patter_props.append(_summarise_property(d, true))
	return {
		"identity": _identity(bundle),
		"addresses": scenes["addresses"],
		"hostScopes": _host_scopes(bundle),
		"properties": { "patter": patter_props, "scene": scenes["scene_props"] },
		"gameData": _game_data(bundle),
		"counts": counts,
	}


## What the bundle is: its schema, project, fingerprints, and locales.
static func _identity(bundle: Dictionary) -> Dictionary:
	var loc: Dictionary = bundle.get("localisation", {})
	var content: Dictionary = bundle.get("content", {})
	var identity := {
		"schema": bundle.get("schema", ""),
		"project": content.get("project", ""),
	}
	# Each absent when the bundle has none. An equal structureHash with a different hash is a text-only edit.
	for key in ["version", "hash", "structureHash"]:
		if content.has(key):
			identity[key] = content[key]
	return identity.merged({
		"voiced": bundle.get("voiced", false),
		"defaultLocale": bundle.get("locales", {}).get("default", ""),
		"locales": bundle.get("locales", {}).get("included", []),
		# Absent means "embedded", the default for a bundle written before the field existed.
		"localisation": loc.get("mode", "embedded"),
		# The source locale embedded only for debug playback: not a shippable build.
		"sourceDebug": loc.get("sourceDebug", false),
	})


## One walk of the scenes: their addresses and @scene declarations, counting everything in their blocks.
## {"addresses", "scene_props"}.
static func _walk_scenes(bundle: Dictionary, counts: Dictionary) -> Dictionary:
	var addresses: Array = []
	var scene_props: Array = []
	for sid in bundle.get("scenes", {}).keys():
		var scene: Dictionary = bundle["scenes"][sid]
		counts["scenes"] += 1
		var game_id := PatterBundle.effective_game_id(scene)
		var blocks: Array = []
		for block in scene.get("blocks", []):
			blocks.append({ "gameId": PatterBundle.effective_game_id(block), "name": block.get("name", "") })
		addresses.append({ "gameId": game_id, "name": scene.get("name", ""), "blocks": blocks })
		for block in scene.get("blocks", []):
			_count_block(block, counts)
		# Scene-local declarations default to per-flow, unlike project-level ones.
		var props: Array = scene.get("sceneProps", [])
		if props.size() > 0:
			var rows: Array = []
			for d in props:
				rows.append(_summarise_property(d, false))
			scene_props.append({ "gameId": game_id, "properties": rows })
	return {"addresses": addresses, "scene_props": scene_props}


static func _host_scopes(bundle: Dictionary) -> Array:
	var host_scopes: Array = []
	for spec in bundle.get("scopeRegistry", {}).get("scopes", []):
		var rows: Array = []
		for d in spec.get("declarations", []):
			rows.append(_summarise_host_property(d))
		host_scopes.append({
			"token": spec.get("token", ""),
			"writable": spec.get("writable", true),
			# An opaque scope declares no names, so it takes any name, unchecked.
			"opaque": not spec.has("declarations"),
			"properties": rows,
		})
	return host_scopes


## The Game Data fields each node kind declares, leaving out kinds that declare none.
static func _game_data(bundle: Dictionary) -> Array:
	var game_data: Array = []
	for kind in bundle.get("gameDataFields", {}).keys():
		var fields: Array = bundle["gameDataFields"][kind]
		if fields.size() == 0:
			continue
		var rows: Array = []
		for f in fields:
			rows.append(_summarise_field(f))
		game_data.append({ "kind": kind, "fields": rows })
	return game_data


static func _summarise_field(f: Dictionary) -> Dictionary:
	var row := {
		"name": f.get("name", ""),
		"type": f.get("type", ""),
		"hasDefault": f.has("default"),
	}
	if f.has("values"):
		row["values"] = f["values"]
	if str(f.get("purpose", "")) != "":
		row["purpose"] = f["purpose"]
	return row


## A declaration's sharing default differs by the scope it sits in: a project-level property is shared, a
## scene-local one is per-flow.
static func _summarise_property(decl: Dictionary, scope_default: bool) -> Dictionary:
	var row := {
		"name": decl.get("name", ""),
		"type": decl.get("type", ""),
		"hasDefault": decl.has("default"),
		"shared": decl.get("shared", scope_default),
	}
	if decl.has("default"):
		row["default"] = PatterValues.to_value(decl["default"])
	return row


## A host scope's values live outside the story, so they're shared by nature.
static func _summarise_host_property(decl: Dictionary) -> Dictionary:
	var row := _summarise_property(decl, true)
	row["shared"] = true
	return row


## One pass over a block's tree. Iterative, so a deeply nested choice tree can't overflow an inspector's
## stack; the order doesn't matter to a count.
static func _count_block(block: Dictionary, counts: Dictionary) -> void:
	counts["blocks"] += 1
	var stack: Array = []
	for child in block.get("children", []):
		stack.append(child)
	while stack.size() > 0:
		var node: Dictionary = stack.pop_back()
		if node.get("type", "") == "group":
			counts["groups"] += 1
			if node.has("prompt"):
				counts["prompts"] += 1
			for child in node.get("children", []):
				stack.append(child)
			continue
		counts["snippets"] += 1
		for beat in node.get("beats", []):
			counts["beats"] += 1
			if beat.get("kind", "") == "gameEvent":
				counts["gameEvents"] += 1
