# Scopes in the registry: turning the bundle's declarations into the registry's, and mounting the engine's
# own scopes (`@patter`, and the host scopes it binds or backs itself) as it's built.
#
# The registry keeps every resolver it's given until the scope goes, so each one here is an object's method
# or a static function with its data bound, never a lambda (godotengine/godot#122532).
extends RefCounted

const Keys := preload("res://addons/patterplay/runtime/keys.gd")
const _Bag := preload("res://addons/patterplay/runtime/expr/property_bag.gd")
const _Values := preload("res://addons/patterplay/runtime/expr/values.gd")


## The `@patter` globals split by their `shared` flag (default shared), into `host`: the shared ones live in
## the engine's bag, the per-flow ones seed each flow's own.
static func split_patter_properties(host, bundle: Dictionary) -> void:
	for p in bundle.get("properties", []):
		if p.get("shared", true):
			host.patter_shared_decls.append(p)
			host.patter_shared_names[str(p["name"]).to_lower()] = true
		else:
			host.patter_local_decls.append(p)


## Per scene, the set of its shared `@scene` prop names (default per-flow): {sceneId: {name: true}}.
static func shared_scene_names(bundle: Dictionary) -> Dictionary:
	var out := {}
	for sid in bundle["scenes"].keys():
		var names := {}
		for p in bundle["scenes"][sid].get("sceneProps", []):
			if p.get("shared", false):
				names[str(p["name"]).to_lower()] = true
		out[sid] = names
	return out


## Register the engine's own scopes in host.registry: `@patter` (host.patter_bag, which claims any values the
## game loaded first), each host scope the game binds through `given` (the "host_scopes" option), and, for a
## standalone engine, each declared host scope nobody bound. Problems with a binding go on `setup`. Returns
## {"refused": "" or the registry's refusal, "bound": tokens bound, "self_backed": tokens backed}. A refusal (a
## token another engine or the game already holds) removes whatever this had registered, keeping the values,
## so the game's registry is left as it was.
static func mount_engine_scopes(host, bundle: Dictionary, given: Dictionary, setup: Array) -> Dictionary:
	var registry = host.registry
	var registered: Array = []
	var out := {"refused": registry.mount_owned("patter", host.patter_bag, {"owner": Keys.OWNER}), "bound": [], "self_backed": []}
	if out["refused"] == "":
		registered.append("patter")
	var bound := resolvers_of(given, host.foreign_refusal, setup)
	_bind_host_scopes(host, bundle, bound, registered, setup, out)
	if host.owns_registry:
		_self_back_host_scopes(host, bundle, bound, registered, out)
	if out["refused"] != "":
		for k in registered:
			registry.remove(k, {"keep": true})
		out["bound"] = []
		out["self_backed"] = []
	return out


## Each scope the game binds is external: the game keeps the values and the registry reads and writes them
## through its resolver, but never stores or saves them. Its declarations (types, read-only, defaults) come
## from the bundle; a declared name the game gives null for reads its declared default. "writable": false
## binds the story, never the game. Tokens are case-sensitive, so a near miss is reported, never folded.
## Another engine's scope the content names is that engine's to declare.
static func _bind_host_scopes(host, bundle: Dictionary, bound: Dictionary, registered: Array, setup: Array, out: Dictionary) -> void:
	var specs: Array = bundle.get("scopeRegistry", {}).get("scopes", [])
	for token in bound.keys():
		if out["refused"] != "":
			return
		var spec := _spec_for(specs, str(token))
		if spec.is_empty() and not host.external_scopes.has(str(token)):
			var near := ""
			for s in specs:
				if str(s.get("token", "")).to_lower() == str(token).to_lower():
					near = str(s.get("token", ""))
					break
			setup.append([str(token), ('"host_scopes" binds "%s", which this bundle doesn\'t declare: it declares "%s", and a scope\'s token is case-sensitive' % [token, near])
				if near != "" else ('"host_scopes" binds "%s", which this bundle doesn\'t declare' % token)])
		var decls: Array = []
		for d in spec.get("declarations", []):
			decls.append(host_decl(d, null))
		out["refused"] = host.registry.define_foreign(str(token), with_declared_defaults(bound[token], decls), decls,
			{"writable": spec.get("writable", true) != false, "owner": Keys.OWNER})
		if out["refused"] == "":
			registered.append(str(token))
			out["bound"].append(str(token))


## A standalone engine is its own game, so it backs each declared host scope nobody bound with a property bag
## seeded from the declarations, stored and saved like any other. On the game's registry it registers none:
## those tokens are the game's, or another engine's, and backing one would clash with its real owner.
static func _self_back_host_scopes(host, bundle: Dictionary, bound: Dictionary, registered: Array, out: Dictionary) -> void:
	for spec in bundle.get("scopeRegistry", {}).get("scopes", []):
		if out["refused"] != "":
			return
		var token := str(spec.get("token", ""))
		if token == "" or bound.has(token) or host.registry.has(token):
			continue
		var decls: Array = []
		for d in spec.get("declarations", []):
			decls.append(host_decl(d, spec.get("writable")))
		out["refused"] = host.registry.define_owned(token, decls, {"owner": Keys.OWNER})
		if out["refused"] == "":
			registered.append(token)
			out["self_backed"].append(token)


static func _spec_for(specs: Array, token: String) -> Dictionary:
	for s in specs:
		if str(s.get("token", "")) == token:
			return s
	return {}


## A host scope declaration as the registry takes it. For a self-backed scope the scope's own "writable"
## default is folded in (`scope_writable`), since an owned bag reads writability per declaration.
static func host_decl(d: Dictionary, scope_writable) -> Dictionary:
	var out := {"name": str(d.get("name", "")), "type": str(d.get("type", ""))}
	for k in ["values", "stages", "default", "writable"]:
		if d.has(k) and d[k] != null:
			out[k] = d[k]
	if not out.has("writable") and scope_writable != null:
		out["writable"] = bool(scope_writable)
	return out


## The "host_scopes" option as the registry takes it: token -> {"get", "set"?}. A token may be bound to that
## Dictionary, or to an object with get_property (and optionally set_property) methods, a PatterWorld above
## all. Every "set" goes through refusing_set, so a setter's String answer reaches the write as a refusal
## (parked in `mailbox`). No set_property means no "set": the scope is then read-only to everyone. Anything
## else is reported on `setup` and left unbound, so a standalone engine self-backs the scope.
static func resolvers_of(given: Dictionary, mailbox: Dictionary, setup: Array) -> Dictionary:
	var out := {}
	for token in given.keys():
		var b = given[token]
		if b is Dictionary:
			var given_resolver := (b as Dictionary).duplicate()
			if given_resolver.get("set") is Callable:
				given_resolver["set"] = refusing_set.bind(given_resolver["set"], mailbox)
			out[token] = given_resolver
		elif b is Object and is_instance_valid(b) and b.has_method("get_property"):
			var resolver := {"get": Callable(b, "get_property")}
			if b.has_method("set_property"):
				resolver["set"] = refusing_set.bind(Callable(b, "set_property"), mailbox)
			out[token] = resolver
		else:
			setup.append([str(token), '"host_scopes" binds "%s" to something that isn\'t a { "get", "set" } Dictionary or an object with a get_property method, so it\'s left unbound' % token])
	return out


## A bound scope's write: the game's setter, whose answer, when it's a non-empty String, is parked in
## `mailbox` (the host's foreign_refusal) for the write that made it.
static func refusing_set(name: String, value, setter: Callable, mailbox: Dictionary) -> void:
	var answer = setter.call(name, value)
	if answer is String and answer != "":
		mailbox["refusal"] = answer


## A bound host scope's resolver, reading a declared name the game hasn't set (its resolver gives null) as
## that declaration's default: its own "default", else its type's. So binding a World never turns a default
## into unset. Writes, and every name the game has set, go straight through. No declarations: the resolver
## as given.
static func with_declared_defaults(resolver: Dictionary, decls: Array) -> Dictionary:
	if decls.is_empty() or not (resolver.get("get") is Callable):
		return resolver
	var by_name := {}
	for d in decls:
		by_name[str(d.get("name", "")).to_lower()] = d
	var out := {"get": read_or_default.bind(resolver["get"], by_name)}
	if resolver.has("set"):
		out["set"] = resolver["set"]
	return out


## The game's value for `name`, or its declared default when the game gives null. A flags default is a
## fresh copy each read, so no default is ever shared.
static func read_or_default(name: String, getter: Callable, by_name: Dictionary) -> Variant:
	var v = getter.call(name)
	if v != null:
		return v
	var d = by_name.get(name.to_lower())
	if d == null:
		return v
	return _Bag._copy_value(_Values.to_value(_Bag.default_for(d)))


## Mount `bag` at `key`: {"refused": "" or the registry's refusal, "claimed": whether the mount claimed
## values a load had parked}. Only asked inside a checkpoint (`ask`), whose rollback must hand claimed
## values back to the registry. A fresh bag holds only its defaults, so a change across the mount is a
## claim; parked values equal to the defaults needn't be told apart.
static func mount_claims(registry, key: String, bag, ask: bool) -> Dictionary:
	var before := var_to_str(bag.save()) if ask else ""
	var refused: String = registry.mount_owned(key, bag, {"owner": Keys.OWNER})
	return {"refused": refused, "claimed": ask and var_to_str(bag.save()) != before}


## Content that names another engine's scope (`@story.act`) runs only where that engine is on this
## registry, so a flow is refused as it opens (or a save as it loads), before anything changes. The
## refusal, or "" when every one is there.
static func external_scope_refusal(host) -> String:
	for token in host.external_scopes:
		if not host.registry.has(token):
			return ("this content names @%s, which no engine on this registry registered: " % token) \
				+ "give every engine the game's one registry"
	return ""
