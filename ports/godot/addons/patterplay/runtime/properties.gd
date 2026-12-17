# Properties by ref, for PatterEngine and PatterFlow alike: writing to the registry, checking a game's write,
# and quality ladders. `@patter` and `@scene` each have a shared half and a per-flow half; the flow routes
# those itself, and the engine reaches only the shared halves.
extends RefCounted

const Checkpoint := preload("res://addons/patterplay/runtime/checkpoint.gd")


## The refusal for an `@scene` ref the engine was asked to read or write: those belong to a flow.
static func scene_on_engine(ref: String) -> String:
	return "'%s': @scene properties are scene-scoped - read/write them on a Flow" % ref


## Write a value the registry holds (a host scope, or another engine's), returning "" when it landed, else why
## it was refused. `as_game` says who is writing, which is all "writable": false cares about: the story is
## refused, the game isn't. A bound scope's own refusal (a PatterWorld's read-only name, a Dictionary "set"
## saying why), which the registry never reads, is a refusal too, push_error'd for the game's write. Inside a
## checkpoint the write records how to undo itself, once it has landed.
static func write_registry(host, scope: String, name: String, value, as_game: bool) -> String:
	var journal = host.journal
	var prev = host.registry.get_value(scope, name) if journal != null else null
	host.clear_foreign_refusal()
	var refused: String = host.registry.set_value(scope, name, value, {"host": true} if as_game else {})
	var declined: String = host.take_foreign_refusal()
	if refused == "" and declined != "":
		refused = declined
		if as_game:
			push_error(declined)
	if refused == "" and prev != null:
		Checkpoint.on_rollback(journal, Callable(host.registry, "set_value").bind(scope, name, prev, {"host": true}))
	return refused


## Why a game's write is refused, or "" when it isn't: a value that doesn't fit what the content declared (a
## string for a number, a value an enum or a quality doesn't list, a flag a flags property doesn't), or a name
## the content doesn't declare. The rule is the kernel's value_fits, the one a load checks saved values with,
## so a value the game may set is exactly one a save may carry; an enum whose own default is "" (none chosen)
## takes "" back. A scope the bundle doesn't declare (another engine's, or one the game keeps) is its owner's
## to check, and one that declares no names (an opaque scope) takes any name and value. `name` is lowercased,
## as split_host_ref gives it; `scene_id` is the scene an @scene write lands in.
static func check_host_write(host, scope: String, name: String, value, scene_id: String) -> String:
	var decls = null
	if scope == "patter":
		decls = host.bundle.get("properties", [])
	elif scope == "scene":
		decls = (host.bundle["scenes"] as Dictionary).get(scene_id, {}).get("sceneProps", [])
	else:
		var spec := {}
		for s in host.bundle.get("scopeRegistry", {}).get("scopes", []):
			if str(s.get("token", "")) == scope:
				spec = s
				break
		if spec.is_empty() or spec.get("declarations") == null:
			return ""
		decls = spec["declarations"]
	var decl = null
	for d in (decls if decls is Array else []):
		if str(d.get("name", "")).to_lower() == name:
			decl = d
			break
	var path := "@%s.%s" % [scope, name]
	if decl == null:
		return 'no property at "%s": the content declares no %s' % [path, path]
	var none_chosen: bool = str(decl.get("type", "")) == "enum" and decl.get("default") is String and str(decl["default"]) == ""
	if not PatterPropertyBag.value_fits(decl, value, none_chosen):
		return '"%s" takes %s; %s doesn\'t fit' % [path, _takes(decl), _js_json(value)]
	return ""


## What a declared property takes, in words, for a refused write.
static func _takes(decl: Dictionary) -> String:
	match str(decl.get("type", "")):
		"number":
			return "a number"
		"boolean":
			return "true or false"
		"enum":
			return "one of %s" % _quoted(decl.get("values"))
		"flags":
			var values = decl.get("values")
			if values is Array and not (values as Array).is_empty():
				return "a list of flags from %s" % _quoted(values)
			return "a list of flags"
		"quality":
			return "one of its stages %s" % _quoted(decl.get("stages"))
	return "text"


static func _quoted(xs) -> String:
	var out: Array[String] = []
	for x in (xs if xs is Array else []):
		out.append(JSON.stringify(str(x)))
	return ", ".join(out)


## A value as JavaScript's JSON.stringify writes it, for a refusal that quotes what the game handed over: a
## whole number with no ".0", a string quoted, a list with no spaces.
static func _js_json(value) -> String:
	if value == null:
		return "null"
	if value is bool:
		return "true" if value else "false"
	if value is int or value is float:
		var n := float(value)
		return "null" if is_nan(n) or is_inf(n) else PatterValues.js_number(n)
	if value is Array or value is PackedStringArray:
		var items: Array[String] = []
		for item in value:
			items.append(_js_json(item))
		return "[" + ",".join(items) + "]"
	if value is Dictionary:
		var fields: Array[String] = []
		for key in value:
			fields.append(JSON.stringify(str(key)) + ":" + _js_json(value[key]))
		return "{" + ",".join(fields) + "}"
	return JSON.stringify(str(value))


# -- Quality ladders -----------------------------------------------------------

## The ladder of the quality `ref` names, split as `sp` ([scope, name]), or null (push_error'd) when it
## isn't one. `scene_id` and `registry_qualities` as quality_ladder takes them.
static func ladder_of(host, ref: String, sp: Array, scene_id: String, registry_qualities):
	var ladder = quality_ladder(host, sp[0], sp[1], scene_id, registry_qualities)
	if ladder == null:
		push_error("'%s' is not a quality" % ref)
	return ladder


## The stage ladder of `@scope.name` when it's a declared quality, else null. `@scene` reads scene `scene_id`
## (none when ""). Any other scope's ladder is the registry's (`registry_qualities`, its eval context's
## lookup: another engine's `@story`, the game's `@world`), with the bundle's own host-scope declarations
## behind it for a game that registered `@world` undeclared. Names compare lowercase, as the compiler emits
## references.
static func quality_ladder(host, scope: String, name: String, scene_id: String, registry_qualities):
	var key := name.to_lower()
	if scope == "patter":
		return _ladders(host, "patter", func(): return host.patter_shared_decls + host.patter_local_decls).get(key)
	if scope == "scene":
		if scene_id == "" or not host.bundle["scenes"].has(scene_id):
			return null
		return _ladders(host, "scene/" + scene_id, func(): return host.bundle["scenes"][scene_id].get("sceneProps", [])).get(key)
	if registry_qualities is Callable:
		var hit = (registry_qualities as Callable).call(scope, name)
		if hit != null:
			return hit
	return _ladders(host, "host/" + scope, func():
		for spec in host.bundle.get("scopeRegistry", {}).get("scopes", []):
			if spec.get("token", "") == scope:
				return spec.get("declarations", [])
		return []).get(key)


## The ladder of each declared quality in one set of declarations, by lowercased name (the first
## declaration of a name wins). Built once per set and kept on the host, since a comparison asks every time
## it runs. `decls` is called only to build it.
static func _ladders(host, cache_key: String, decls: Callable) -> Dictionary:
	var found = host.quality_ladders.get(cache_key)
	if found == null:
		found = {}
		for d in decls.call():
			var k := str(d.get("name", "")).to_lower()
			if d.get("type", "") == "quality" and d.has("stages") and not found.has(k):
				found[k] = d["stages"]
		host.quality_ladders[cache_key] = found
	return found


## The position of `value` on `ladder`, or -1 when it isn't a stage (or there's no ladder).
static func stage_index(ladder, value) -> int:
	return -1 if ladder == null else PatterExpr.stage_index(ladder, value)


## -1, 0 or 1 as stage `a` is below, at or above stage `b` on `ladder`; an EvalError when either isn't a
## stage, or there's no ladder (`ref` isn't a quality).
static func compare_stages(ref: String, ladder, a, b) -> Variant:
	return PatterExpr.error("'%s' is not a quality" % ref) if ladder == null else PatterExpr.compare_stages(ladder, a, b)


## The stage after `value` on `ladder`, staying on the top rung; an EvalError when `value` isn't a stage, or
## there's no ladder.
static func next_stage(ref: String, ladder, value) -> Variant:
	return PatterExpr.error("'%s' is not a quality" % ref) if ladder == null else PatterExpr.next_stage(ladder, value)
