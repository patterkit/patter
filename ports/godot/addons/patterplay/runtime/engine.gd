# PatterEngine - the world + flow manager: shared @patter / @scene state, visit counts, and
# whole-game save/load. Port of engine.ts's Engine (via the corpus-verified C#/C++ ports).
#
#   var engine := PatterEngine.new(bundle)            # bundle = PatterBundle.load_from_string(json)
#   var flow := engine.open_flow("main", "demo")
#   var step := flow.advance()                         # { "type": "line"/"text"/"choice"/"end", ... }
#
# A "text" step with "action": true is action, a direction for whoever stages the scene, never shown to the
# player: its text is the source in every locale. Absent means shown text.
#
# Every property bag lives in ONE scope registry per game (the one-registry model): the game hands
# the engine its registry ({"registry": PatterScopeRegistry}) or the engine makes its own and acts as
# its own game. `@patter` is registered under `patter`; the per-flow and per-scene bags under keys
# starting `patter/` (see PatterFlow.key_*), which no expression can name. save_game() / load_game()
# snapshot and restore what is NOT a property: cursors, PRNGs, visits, and selectors. The registry's
# values ride in save_game() only when the engine made the registry itself; otherwise the game saves
# the registry once.
class_name PatterEngine
extends RefCounted

## Internal option: a hot_swap replacement of an engine that made its own registry is still its own
## game (it self-backs host scopes and saves the registry's values), though it is handed that
## registry. Not public API.
const _OWNS_REGISTRY := "_owns_registry"
# Internal: set only on the engine a refused hot_swap load falls back on, which stands in for a replacement
# that has already made its set-up reports, so it makes none.
const _SETUP_REPORTED := "_setup_reported"

const FlowHost := preload("res://addons/patterplay/runtime/flow_host.gd")
const _Bag := preload("res://addons/patterplay/runtime/expr/property_bag.gd")
const _Values := preload("res://addons/patterplay/runtime/expr/values.gd")

## The state this engine's flows share with it; see flow_host.gd.
var _host: FlowHost
## Why construction was refused ("" when it was not): see init_error().
var _init_error := ""
## The id of run_text()'s throwaway flow, as errors and the trace name it. Never registered as a flow.
const RUN_TEXT_FLOW := "(runText)"
var _default_seed: int = 0x9e3779b9
var _flows: Dictionary = {}
var _scene_game_id_to_id: Dictionary = {}
var _block_game_id_to_id: Dictionary = {}
var _source_debug: bool = false  # source-only DEBUG build: strings are the source language, not shippable
# The options this engine was built with - reused verbatim by hot_swap() so the replacement engine
# keeps the same seed source and settings.
var _creation_options: Dictionary = {}
## Every locale's string table, kept so set_locale() can re-point the host's `strings` live.
## Reassigned wholesale by replace_strings(). JS's allStrings.
var _all_strings: Dictionary = {}
## The locale in use (string lookups and character names resolve in it), as _resolve_locale found it:
## {"locale", "table" (absent when it fell back to the default), "problem" (when it isn't an exact match)}.
## JS's currentLocale.
var _current_locale: Dictionary = {}
## The locale the game asked for (the "locale" option, or the last set_locale), which hot_swap() and
## replace_strings() resolve again against the bundle they take; null when it asked for none.
var _requested_locale = null
## Set-up problems found while building, reported as the constructor ends: [node, message] pairs.
var _setup: Array = []
## Host scopes the game bound through the "host_scopes" option, registered as foreign scopes, so
## _release() can remove them again. JS binds only `@world`, and finds it again in its creation
## options.
var _bound_scopes: Array = []

## The run's ordered decision stream; see log().
var _engine_log: Array = []


## An open checkpoint, from checkpoint(). Opaque: hand it back to rollback() or commit().
class Checkpoint extends RefCounted:
	## The undo journal it opened (see PatterEngine.checkpoint); internal.
	var journal: Dictionary

	func _init(j: Dictionary) -> void:
		journal = j


## Every key the options Dictionary takes. Another is reported ("setup"): the options are an untyped
## Dictionary, so a mistyped or retired key would otherwise be ignored in silence. JS's ENGINE_OPTIONS.
const ENGINE_OPTIONS := ["rng", "seed", "locale", "host_scopes", "registry", "replay_prompt_on_choose",
	"closed_captions", "on_dry_choice", "steer", "on_error", "on_refit", "log"]


func _init(bundle: Dictionary, options: Dictionary = {}) -> void:
	_creation_options = options
	for key in options:
		if ENGINE_OPTIONS.has(key) or key == _OWNS_REGISTRY or key == _SETUP_REPORTED:
			continue
		_setup.append([str(key), ('the engine option "world" has gone: bind the scope as "host_scopes": {"world": ...}'
			if str(key) == "world" else '"%s" isn\'t an engine option, so it\'s ignored' % key)])
	var all_strings: Dictionary = bundle.get("strings", {})
	_all_strings = all_strings
	var asked = options.get("locale")
	_requested_locale = str(asked) if asked != null else null
	_current_locale = _resolve_locale(bundle, _requested_locale)
	if _current_locale.has("problem"):
		_setup.append([str(_requested_locale), _current_locale["problem"]])
	var steer = _usable_steerer(options.get("steer"))
	# Localisation mode (spec §11): "ids" + no source-debug -> emit beat IDs + omit character names.
	var loc: Dictionary = bundle.get("localisation", {})
	var emit_ids: bool = loc.get("mode", "embedded") == "ids" and not loc.get("sourceDebug", false)
	_source_debug = loc.get("mode", "embedded") == "ids" and loc.get("sourceDebug", false)

	# Field by field as JS builds its FlowHost literal; flow_host.gd says what each one is.
	var h := FlowHost.new()
	h.log_enabled = bool(options.get("log", false))
	h.tracing = h.log_enabled
	# The SHARED array, not a callable closing over `self`: see flow_host.gd.
	h.engine_log = _engine_log
	h.on_dry_choice = options.get("on_dry_choice")
	h.steer = steer
	h.on_error = options.get("on_error")
	h.on_refit = options.get("on_refit")
	h.bundle = bundle
	h.emit_ids = emit_ids
	h.strings = _table_of(all_strings, _current_locale)
	h.default_strings = all_strings.get(bundle["locales"]["default"], {})
	# The same instances the engine resolves addresses with.
	h.scene_game_id_to_id = _scene_game_id_to_id
	h.block_game_id_to_id = _block_game_id_to_id
	h.external_scopes = PatterBundle.external_scopes(bundle)
	h.custom_rng = options.get("rng")
	h.replay_prompt_on_choose = bool(options.get("replay_prompt_on_choose", false))
	h.captions_on = bool(options.get("closed_captions", true))
	var captions: Dictionary = bundle.get("closedCaptions", {})
	h.caption_open = str(captions.get("open", "["))   # default: square brackets (#214)
	h.caption_close = str(captions.get("close", "]"))
	# Absent or empty -> the default SFX.
	var caption_character = captions.get("character", "SFX")
	h.caption_character = "SFX" if caption_character == null or str(caption_character) == "" else str(caption_character)
	_host = h

	if _source_debug:
		push_warning("[Patterplay] source-only DEBUG build: strings are the source language for debugging, not a shippable localised build.")

	for c in bundle.get("cast", []):
		if str(c.get("displayName", "")) != "":
			_host.cast_display[c["name"]] = c["displayName"]
	# Qualifier gameId -> authored name: the fallback for its shown name, as cast_display is for a speaker's.
	for q in bundle.get("qualifiers", []):
		if q is Dictionary and str(q.get("gameId", "")) != "" and q.get("name") != null:
			_host.qualifier_display[str(q["gameId"])] = str(q.get("name", ""))
	# The overridden character and qualifier pairs, with their source labels.
	for c in bundle.get("cast", []):
		var labels = c.get("qualifierLabels") if c is Dictionary else null
		if not (labels is Dictionary):
			continue
		for q in labels:
			if labels[q] is String:
				if not _host.speaker_labels.has(str(c["name"])):
					_host.speaker_labels[str(c["name"])] = {}
				_host.speaker_labels[str(c["name"])][str(q)] = labels[q]
	var pattern = bundle.get("speakerPattern")
	if pattern is String:
		_host.speaker_pattern = pattern

	if options.has("seed"):
		_default_seed = PatterMulberry32.to_uint32(float(options["seed"]))

	for sid in bundle["scenes"].keys():
		var scene: Dictionary = bundle["scenes"][sid]
		_scene_game_id_to_id[PatterBundle.effective_game_id(scene)] = sid
		var block_addrs := {}
		# Author tags (#215): accumulate scene -> block -> node (own + ancestors), deduped, outermost-first.
		var scene_tags: Array = _dedupe_tags(scene.get("tags", []))
		_host.tag_index[sid] = scene_tags
		for block in scene["blocks"]:
			_host.block_index[block["id"]] = sid
			_host.block_by_id[block["id"]] = block
			block_addrs[PatterBundle.effective_game_id(block)] = block["id"]
			var block_tags: Array = _dedupe_tags(scene_tags + block.get("tags", []))
			_host.tag_index[block["id"]] = block_tags
			_index_nodes(block.get("children", []))
			_index_tags(block.get("children", []), block_tags)
		_block_game_id_to_id[sid] = block_addrs
	# Line padding: every line and text beat's pause, resolved once from where it sits.
	_host.pad_index = PatterBundle.build_pad_index(bundle)

	for p in bundle.get("properties", []):
		var shared: bool = p.get("shared", true)
		if shared:
			_host.patter_shared_decls.append(p)
			_host.patter_shared_names[str(p["name"]).to_lower()] = true
		else:
			_host.patter_local_decls.append(p)
	# The @patter globals live in a bag, like every other scope: it is what carries the
	# audit hook a state logger pushes from, and the clone guard on a mutable default.
	# "@patter." is the address a row reports; the LOG path is the same here, because
	# there is only one shared globals bag.
	_host.patter_bag = PatterPropertyBag.new(_host.patter_shared_decls, {"path_prefix": "@patter."})

	for sid in bundle["scenes"].keys():
		var names := {}
		for p in bundle["scenes"][sid].get("sceneProps", []):
			if p.get("shared", false):
				names[str(p["name"]).to_lower()] = true
		_host.scene_shared_names[sid] = names

	_index_options(bundle)
	_register(bundle, options)
	# The `patter` bag (and any self-backed host scope) claimed values the game may have loaded first.
	_host.report_refits()
	# Last, so the game's handler and the decision log hear about an engine that is ready to be asked.
	# The engine a refused hot_swap load falls back on makes none: the replacement before it already did.
	if not options.get(_SETUP_REPORTED, false):
		for s in _setup:
			_report_setup(s[0], s[1])
	_setup = []


## The "steer" option if it's a steerer: an Object whose `gate` and `pick`, where it has members by those
## names, are methods. Anything else (not an Object, or a `gate` or `pick` property that isn't a method) is
## reported ("setup") and ignored, so a mistyped steerer never half-steers a run. JS's usableSteerer.
func _usable_steerer(steer, message := 'the engine option "steer" isn\'t a steerer (an object with gate and pick methods), so it\'s ignored') -> Object:
	if steer == null:
		return null
	var ok: bool = steer is Object and is_instance_valid(steer)
	if ok:
		for m in ["gate", "pick"]:
			if not (steer as Object).has_method(m) and m in steer:
				ok = false
	if ok:
		return steer
	_setup.append(["steer", message])
	return null


## Report a set-up problem (a "setup" error, which belongs to no flow): to the game's on_error, and to
## the decision log.
func _report_setup(node: String, message: String) -> void:
	_host.report({"flow": "", "kind": "setup", "node": node, "message": message})
	_host.emit_engine("", {"type": "diagnostic", "kind": "setup", "node": node, "message": message})


## Each option of every choice, by id, to its choice's id (the host's option_choice): a save stamps the
## frame an option's content runs in with it.
func _index_options(bundle: Dictionary) -> void:
	for sid in bundle["scenes"]:
		for block in bundle["scenes"][sid]["blocks"]:
			_index_choices(block.get("children", []))


func _index_choices(nodes: Array) -> void:
	for n in nodes:
		if n.get("type", "") != "group":
			continue
		if n.get("selector", "") == "choice":
			for option in n.get("children", []):
				_host.option_choice[option["id"]] = n["id"]
		_index_choices(n.get("children", []))


## Register this engine's game-wide scopes in the registry: `@patter`, each host scope the game
## bound through "host_scopes", and (only when the engine is its own game) a self-backed bag for
## every other declared host scope. A refusal (a token another engine or the game already holds)
## removes whatever this constructor had registered, keeping the values, so the game's registry is
## left as it was; the refusal is kept for init_error() and the engine is inert.
func _register(bundle: Dictionary, options: Dictionary) -> void:
	var given = options.get("registry")
	var registry = given if given != null else PatterScopeRegistry.new()
	_host.registry = registry
	_host.owns_registry = given == null or bool(options.get(_OWNS_REGISTRY, false))
	_host.ref_split_revision = registry.revision
	var registered: Array = []
	var refused: String = registry.mount_owned("patter", _host.patter_bag, {"owner": PatterFlow.OWNER})
	if refused == "":
		registered.append("patter")
	var specs: Array = bundle.get("scopeRegistry", {}).get("scopes", [])
	# A scope the game binds through "host_scopes" is EXTERNAL: the game keeps the values, and the
	# registry reads and writes them through the game's { "get", "set" } resolver (or a PatterWorld's,
	# or any object's, get_property and set_property: see _resolvers_of) but never stores or
	# saves them. Its declarations (types, read-only, defaults) come from the bundle: a declared name the
	# game gives null for reads its declared default (_with_declared_defaults). "writable": false binds the
	# story and never the game (the registry's rule, ruled across the family 2026-09-05).
	var bound := _resolvers_of(options.get("host_scopes", {}))
	for token in bound.keys():
		if refused != "":
			break
		var spec := _spec_for(specs, str(token))
		# Tokens are case-sensitive everywhere, so a near miss is reported, never folded: folding would
		# make a second spelling of the scope. Another engine's scope the content names is that engine's
		# to declare.
		if spec.is_empty() and not _host.external_scopes.has(str(token)):
			var near := ""
			for s in specs:
				if str(s.get("token", "")).to_lower() == str(token).to_lower():
					near = str(s.get("token", ""))
					break
			_setup.append([str(token), ('"host_scopes" binds "%s", which this bundle doesn\'t declare: it declares "%s", and a scope\'s token is case-sensitive' % [token, near])
				if near != "" else ('"host_scopes" binds "%s", which this bundle doesn\'t declare' % token)])
		var decls: Array = []
		for d in spec.get("declarations", []):
			decls.append(_host_decl(d, null))
		refused = registry.define_foreign(str(token), _with_declared_defaults(bound[token], decls), decls,
			{"writable": spec.get("writable", true) != false, "owner": PatterFlow.OWNER})
		if refused == "":
			registered.append(str(token))
			_bound_scopes.append(str(token))
	# A declared host scope nobody bound. A standalone engine is its own game, so it self-backs the
	# scope: a property bag seeded from the declarations, stored and SAVED by the registry like any
	# other, since only a resolver the game binds is external. Given the GAME's registry the engine
	# registers nothing here: those tokens are the game's to register, or another engine's (a bundle
	# compiled against the Storylet Engine's spec declares `@story`), and self-backing one would clash
	# with its real owner depending only on which engine was built first.
	if _host.owns_registry:
		for spec in specs:
			if refused != "":
				break
			var token := str(spec.get("token", ""))
			if token == "" or bound.has(token) or registry.has(token):
				continue
			var decls: Array = []
			for d in spec.get("declarations", []):
				decls.append(_host_decl(d, spec.get("writable")))
			refused = registry.define_owned(token, decls, {"owner": PatterFlow.OWNER})
			if refused == "":
				registered.append(token)
				_host.host_scopes.append(token)
	if refused != "":
		for k in registered:
			registry.remove(k, {"keep": true})   # a clash leaves the game's registry as it was
		_host.host_scopes = []
		_bound_scopes = []
		_init_error = refused


## The "host_scopes" option as the registry takes it: token -> { "get", "set"? }. A token may be bound
## to that Dictionary, or to an object with get_property (and optionally set_property) methods, a
## PatterWorld above all, which becomes { "get": its get_property, "set": its set_property }. Every "set"
## goes through _refusing_set: one that answers a non-empty String has refused the write (a PatterWorld's
## read-only name, or a Dictionary's own "set" saying why), and the answer reaches the write that made it
## as a refusal, so a story's write is a failed effect, reported through on_error, as a throwing setter is
## on the other runtimes. One that answers nothing (void, null) always lands. Callables to the
## object's own methods and static functions with the data bound, never lambdas: a kept lambda can crash a
## .NET game as it quits (godotengine/godot#122532). No set_property means no "set": the scope is then
## read-only to everyone, the registry's rule. Anything else is reported ("setup") and left unbound, so a
## standalone engine self-backs the scope as if nothing had been given.
func _resolvers_of(given: Dictionary) -> Dictionary:
	var out := {}
	for token in given.keys():
		var b = given[token]
		if b is Dictionary:
			var given_resolver := (b as Dictionary).duplicate()
			if given_resolver.get("set") is Callable:
				given_resolver["set"] = PatterEngine._refusing_set.bind(given_resolver["set"], _host.foreign_refusal)
			out[token] = given_resolver
		elif b is Object and is_instance_valid(b) and b.has_method("get_property"):
			var resolver := {"get": Callable(b, "get_property")}
			if b.has_method("set_property"):
				resolver["set"] = PatterEngine._refusing_set.bind(Callable(b, "set_property"), _host.foreign_refusal)
			out[token] = resolver
		else:
			_setup.append([str(token), '"host_scopes" binds "%s" to something that isn\'t a { "get", "set" } Dictionary or an object with a get_property method, so it\'s left unbound' % token])
	return out


## A bound scope's write: the game's setter (an object's set_property, or a Dictionary's "set"), whose answer, when it's a non-empty String, is parked in
## `mailbox` (the host's foreign_refusal) for the write that made it. Static, with the setter and the
## mailbox bound, so the registry keeps no lambda and no reference to this engine.
static func _refusing_set(name: String, value, setter: Callable, mailbox: Dictionary) -> void:
	var answer = setter.call(name, value)
	if answer is String and answer != "":
		mailbox["refusal"] = answer


## A bound host scope's resolver, reading a declared name the game hasn't set (its resolver gives null) as
## that declaration's default: its own "default", else its type's, the value a self-backed scope seeds
## with. So binding a World never turns a default into unset. Writes, and every name the game has set, go
## straight through, and the game's store is never written. No declarations: the resolver as given. The
## same rule on every runtime (JS's withDeclaredDefaults).
static func _with_declared_defaults(resolver: Dictionary, decls: Array) -> Dictionary:
	if decls.is_empty() or not (resolver.get("get") is Callable):
		return resolver
	var by_name := {}
	for d in decls:
		by_name[str(d.get("name", "")).to_lower()] = d
	var out := {"get": PatterEngine._read_or_default.bind(resolver["get"], by_name)}
	if resolver.has("set"):
		out["set"] = resolver["set"]
	return out


## The game's value for `name`, or its declared default when the game gives null. Names reach a resolver
## lower-cased; matched case-insensitively all the same. A flags default is a fresh copy each read, so no
## default is ever shared.
static func _read_or_default(name: String, getter: Callable, by_name: Dictionary) -> Variant:
	var v = getter.call(name)
	if v != null:
		return v
	var d = by_name.get(name.to_lower())
	if d == null:
		return v
	return _Bag._copy_value(_Values.to_value(_Bag.default_for(d)))


static func _spec_for(specs: Array, token: String) -> Dictionary:
	for s in specs:
		if str(s.get("token", "")) == token:
			return s
	return {}


## A host scope declaration as the registry takes it. For a self-backed scope the scope's own
## "writable" default is folded in (`scope_writable`), since an owned bag reads writability per
## declaration. Names fold to lower case in the registry, as the compiler emits every reference
## ("isNight" is read as "isnight").
static func _host_decl(d: Dictionary, scope_writable) -> Dictionary:
	var out := {"name": str(d.get("name", "")), "type": str(d.get("type", ""))}
	for k in ["values", "stages", "default", "writable"]:
		if d.has(k) and d[k] != null:
			out[k] = d[k]
	if not out.has("writable") and scope_writable != null:
		out["writable"] = bool(scope_writable)
	return out


## Why construction was refused, or "" when it was not. A registration the registry turned down (a
## token the game or another engine already holds, named in the message) leaves the game's registry
## as it was and this engine inert: check it after PatterEngine.new(bundle, {"registry": ...}).
func init_error() -> String:
	return _init_error


func _index_nodes(nodes: Array) -> void:
	for n in nodes:
		_host.node_index[n["id"]] = n
		if n.get("type", "") == "group":
			if n.get("prompt") is Dictionary:
				_host.beat_by_id[n["prompt"]["id"]] = n["prompt"]
			_index_nodes(n.get("children", []))
		else:
			for beat in n.get("beats", []):
				_host.beat_by_id[beat["id"]] = beat


# Author tags (#215): walk groups/snippets carrying the parent's accumulated tags; record each node's and
# each beat's (a snippet's beats, and an option group's prompt beat) accumulated tags into the tag index.
func _index_tags(nodes: Array, inherited: Array) -> void:
	for n in nodes:
		var acc: Array = _dedupe_tags(inherited + n.get("tags", []))
		_host.tag_index[n["id"]] = acc
		if n.get("type", "") == "group":
			# An option's prompt beat is a beat like any other: its own tags plus the option's. Left
			# out, a replayed prompt and the outline's prompt lost every tag.
			if n.get("prompt") is Dictionary:
				var prompt: Dictionary = n["prompt"]
				_host.tag_index[prompt["id"]] = _dedupe_tags(acc + prompt.get("tags", []))
			_index_tags(n.get("children", []), acc)
		else:
			for beat in n.get("beats", []):
				_host.tag_index[beat["id"]] = _dedupe_tags(acc + beat.get("tags", []))


# Dedupe a tag list, preserving first-seen order.
func _dedupe_tags(tags: Array) -> Array:
	var seen := {}
	var out: Array = []
	for t in tags:
		if not seen.has(t):
			seen[t] = true
			out.append(t)
	return out


## The run's decisions, in order, each naming the flow it happened in. Empty unless the
## engine was created with {"log": true}. A flow's own log stays flow-local; this is the
## only place a story spanning several flows reads as one sequence.
func log() -> Array:
	return _engine_log


## How many times each node has been entered across every flow, by node id: the shared count. With a
## flow's own get_visit_counts, every visit count the run keeps, read without a save. A copy.
func get_visit_counts() -> Dictionary:
	return _host.shared_visits.duplicate()


## Drop the retained entries. `seq` does NOT restart, so two reads either side of a clear
## still agree about what came first.
func clear_log() -> void:
	_engine_log.clear()


## Live tap on the run's decisions, for tooling that wants them as they happen rather than retained:
## `handler` is called with the flow id and the entry, with the log on or off. Returns its own
## unsubscribe, a Callable taking no arguments.
func on_trace(handler: Callable) -> Callable:
	var host = _host
	var handler_id: int = host.next_trace_handler
	host.next_trace_handler += 1
	host.trace_handlers.append([handler_id, handler])
	host.tracing = true
	# A static function with the data bound, never a lambda: a game may keep this until it quits, and
	# in Godot's .NET build a kept lambda aborts the process on quit (godotengine/godot#122532).
	return _off_trace.bind(host, handler_id)


## on_trace's unsubscribe: drop the handler, and stop building entries if nothing else takes them.
static func _off_trace(host, handler_id: int) -> void:
	for i in range(host.trace_handlers.size() - 1, -1, -1):
		if host.trace_handlers[i][0] == handler_id:
			host.trace_handlers.remove_at(i)
	host.tracing = host.log_enabled or not host.trace_handlers.is_empty()


## Open (and start) a named flow; re-opening a name replaces it. Returns null (with push_error, and
## nothing changed) when this engine was refused its registration, when the content names another
## engine's scope that nothing on this registry registered, or when the address does not resolve: an
## unknown scene, or a block that is not in the named scene. A refused open leaves any flow already
## open under that name exactly as it was.
func open_flow(id: String, scene: String = "", block: String = "", seed_value = null) -> PatterFlow:
	if _init_error != "":
		push_error("open_flow: this engine was refused its registration (%s)" % _init_error)
		return null
	var unregistered := _external_scope_refusal()
	if unregistered != "":
		push_error("open_flow: " + unregistered)
		return null
	# The address resolves before anything changes: a bad one opens nothing, and a flow already open
	# under this name carries on untouched.
	var address := _resolve_open_address(scene, block)
	if address.has("error"):
		push_error("open_flow: " + address["error"])
		return null
	var scene_id: String = address["scene"]
	var block_id: String = address["block"]
	var prior: PatterFlow = _flows.get(id)
	var journal = _host.journal
	if journal != null and prior != null and not prior.is_closed():
		push_error("open_flow would replace the open flow '%s', which can't be undone while a checkpoint is open" % id)
		return null
	# Re-opening a name REPLACES it: finish the old flow so a host still holding it cannot keep driving
	# the shared world. Replacing is a reset - contrast run_flow(), which reuses.
	if prior != null:
		prior.close()
	var flow := PatterFlow.new(_host, float(seed_value) if seed_value != null else float(_default_seed))
	# The flow knows its own name. `id` was declared on PatterFlow and never assigned, so it
	# read "" for the life of the port; the JS runtime takes it in the constructor. The trace
	# log needs it (every engine entry names the flow it happened in) and a host reading
	# flow.id was getting nothing.
	flow.id = id
	if journal != null:
		# Opened inside the checkpoint: rolling back closes it and puts back whatever the name meant.
		journal["flows"][flow] = true
		journal["opened"][flow] = true
		# Bound to the flows Dictionary, not the engine: an undo holding the engine would keep it alive
		# through the journal (see _notification). Every call that replaces _flows is refused while a
		# checkpoint is open, so this is the Dictionary rollback() will find.
		journal["undo"].append(PatterEngine._undo_open_flow.bind(_flows, id, flow, prior))
	_flows[id] = flow
	flow._begin(scene_id, block_id)
	return flow


## open_flow's address as internal ids: {"scene": id or "", "block": id or ""}, or {"error": message}
## when it does not resolve. One address rule, the same as goto() and every lookup (see
## PatterFlow.resolve_scene / resolve_block): a scene by its gameId first, then its internal id; with
## a scene, the block is scene-scoped (that scene's block gameId first, then the internal id of a block
## in that scene), so a block from another scene does not resolve. With no scene, the block is an
## internal id from any scene. Neither: the first scene. The same rule on every runtime.
func _resolve_open_address(scene: String, block: String) -> Dictionary:
	var scenes: Dictionary = _host.bundle["scenes"]
	if scene != "":
		var scene_id := PatterFlow.resolve_scene(_host, scene)
		if scene_id == "":
			return {"error": "unknown scene: " + scene}
		if block == "":
			return {"scene": scene_id, "block": ""}
		var block_id := PatterFlow.resolve_block(_host, scene_id, block)
		if block_id == "":
			return {"error": "unknown block: " + block}
		return {"scene": scene_id, "block": block_id}
	if block != "":
		if not _host.block_index.has(block):
			return {"error": "unknown block: " + block}
		return {"scene": "", "block": block}
	if scenes.is_empty():
		return {"error": "no scenes in bundle"}
	return {"scene": "", "block": ""}


## Other engines' scopes the content names (the bundle's externalScopes) must all be registered
## by the time a flow opens or a load restores the run: by then a game has built all of its engines,
## whatever order it built them in. The first token in the list the registry does not have is the
## refusal (a message for push_error), or "" when every one is there.
func _external_scope_refusal() -> String:
	for token in _host.external_scopes:
		if not _host.registry.has(token):
			return ("this content names @%s, which no engine on this registry registered: " % token) \
				+ "give every engine the game's one registry"
	return ""


## Every currently-open flow. Parity with the JS runtime's flows() and the C# / C++ ports:
## a state logger mounts each flow's own bags, so it has to be able to ask for them.
func flows() -> Array:
	return _flows.values()


func get_flow(id: String) -> PatterFlow:
	return _flows.get(id)


# The host-facing address (Game ID) of a scene by internal id, or null if unknown. The inverse of the
# address resolution open_flow / goto do - for a host that wants to display, log, or pass back the
# address of where it currently is.
func scene_address(scene_id: String):
	var scenes: Dictionary = _host.bundle["scenes"]
	return PatterBundle.effective_game_id(scenes[scene_id]) if scenes.has(scene_id) else null


# The host-facing address (Game ID) of a block by internal id, or null if unknown.
func block_address(block_id: String):
	var blocks: Dictionary = _host.block_by_id
	return PatterBundle.effective_game_id(blocks[block_id]) if blocks.has(block_id) else null


## The undo of an open_flow made inside a checkpoint: close the new flow and give the name back to
## whatever it meant before (the prior flow, or nothing).
static func _undo_open_flow(flows: Dictionary, id: String, flow: PatterFlow, prior: PatterFlow) -> void:
	flow.close()
	if prior != null:
		flows[id] = prior
	else:
		flows.erase(id)


## Open a checkpoint: from here until rollback() or commit(), the engine keeps what it needs to undo
## every change the story makes. rollback() puts the game back exactly as it was at the checkpoint:
## property values (every scope, including a host's `@world`, which is written back through the
## game), visit counts, shuffle and sequence positions, `@scene` bags made since, every flow's cursor
## and PRNG, and any flow opened since (closed and forgotten). commit() keeps everything and stops
## recording.
##
## The use is asking "would this say anything?" without consequences: move a flow to an address,
## advance it, and roll back if it had nothing to give, so its scene's onEntry effects, its visits,
## and its shuffle draws never happened.
##
## One checkpoint at a time: a second is refused (push_error, returns null). Inside one, the calls
## that replace or drop flows or their bags wholesale (reset, load_game, hot_swap, close_flow,
## open_flow on the name of an open flow, restore_flow, and a flow's own reset and restore) are
## refused the same way. Not undone: trace and log events already emitted, and draws from a custom
## "rng" the game supplied.
func checkpoint() -> Checkpoint:
	if _host.journal != null:
		push_error("a checkpoint is already open: roll it back or commit it first")
		return null
	var journal := {"undo": [], "flows": {}, "opened": {}, "selectors": {}, "flow_selectors": {}}
	_host.journal = journal
	return Checkpoint.new(journal)


## Undo everything since checkpoint() (see there), and close it.
func rollback(cp: Checkpoint) -> void:
	if not _end_checkpoint(cp):
		return
	var undo: Array = cp.journal["undo"]
	for i in range(undo.size() - 1, -1, -1):
		var c: Callable = undo[i]
		if c.is_valid():   # invalid only when the flow that recorded it is gone, and its state with it
			c.call()
	_clear_journal(cp.journal)


## Keep everything since checkpoint(), and close it.
func commit(cp: Checkpoint) -> void:
	if _end_checkpoint(cp):
		_clear_journal(cp.journal)


## True while a checkpoint is open.
func in_checkpoint() -> bool:
	return _host.journal != null


## An engine dropped with a checkpoint still open lets the checkpoint go with it. Its undo steps hold the
## flows, and each flow holds the state it shares with the engine, which holds the journal: a loop that
## reference counting never frees, so without this every such engine and its flows stayed until the game quit.
func _notification(what: int) -> void:
	if what == NOTIFICATION_PREDELETE and _host != null and _host.journal != null:
		_clear_journal(_host.journal)
		_host.journal = null


## Empty a finished journal, so a checkpoint handle a game keeps holds nothing.
static func _clear_journal(journal: Dictionary) -> void:
	for k in ["undo", "flows", "opened", "selectors", "flow_selectors"]:
		journal[k].clear()


func _end_checkpoint(cp: Checkpoint) -> bool:
	if cp == null or _host.journal == null or not is_same(_host.journal, cp.journal):
		push_error("that checkpoint is not the open one")
		return false
	_host.journal = null
	return true


## True (with push_error) when a checkpoint is open, refusing `what`, which can't be undone.
func _refused_in_checkpoint(what: String) -> bool:
	if _host.journal == null:
		return false
	push_error("%s can't be undone, so it isn't allowed while a checkpoint is open" % what)
	return true


func close_flow(id: String) -> void:
	if _refused_in_checkpoint("close_flow"):
		return
	# The flow object is FINISHED, not merely unregistered, so a host still holding it cannot keep
	# advancing it into the shared world.
	if _flows.has(id):
		_flows[id].close()
	_flows.erase(id)


# "Play this address and give me everything it produced" - the one-call bark form. The NAMED flow is
# reused if it exists (moved with goto) and opened at the address if not, then run to its next stop.
# Reuse is the point: a flow owns its selector cursors, so a shuffle keeps its bag and a "once each"
# list keeps its place across calls. Empty array = nothing left to play. Pushes an error and returns
# [] if the address does not resolve.
func run_flow(flow_name: String, scene: String, block: String = "") -> Array:
	var f: PatterFlow
	if _flows.has(flow_name):
		f = _flows[flow_name]
		if not f.goto(scene, block):
			push_error("run_flow: address not found: %s%s" % [scene, "" if block == "" else " / " + block])
			return []
	else:
		f = open_flow(flow_name, scene, block)
		if f == null:
			return []   # open_flow has reported the bad address
	return f.advance_to_stop()["played"]


# "Give me just the text at this address": the one-call form for a letter, a book page, a sign, or any
# other block of prose with no dialogue in it. Plays the address and returns the text of every text beat
# it delivers, interpolated and in the shown language, joined with `separator` (a newline by default).
# Game events on the way are skipped. "" means the address had nothing to give.
#
# With no `flow_name`, it plays on a throwaway flow that is never registered, never saved, and closed
# before the call returns, so reading the same address twice gives the same text unless the state behind
# it has changed (a shuffle draws from the engine's seed afresh, and a "once each" list starts again). Its
# writes to shared properties and shared selectors stay, as any play's do. Name a flow to play on that
# flow instead, reused exactly as run_flow() reuses it, so variations move on from call to call.
#
# Pushes an error and returns null when the address does not resolve, and when the content reaches a
# line of dialogue or a choice: a text block holds neither, so either is an authoring mistake. It stops
# there, so nothing after the offending beat runs. A named flow is left where it stopped; a throwaway
# one is closed.
func run_text(scene: String, block: String = "", flow_name: String = "", separator: String = "\n") -> Variant:
	var where := "%s%s" % [scene, "" if block == "" else " / " + block]
	var f: PatterFlow
	var throwaway := false
	if flow_name != "":
		if _flows.has(flow_name):
			f = _flows[flow_name]
			if not f.goto(scene, block):
				push_error("run_text: address not found: " + where)
				return null
		else:
			f = open_flow(flow_name, scene, block)
			if f == null:
				return null   # open_flow has reported the bad address
	else:
		if _init_error != "":
			push_error("run_text: this engine was refused its registration (%s)" % _init_error)
			return null
		var unregistered := _external_scope_refusal()
		if unregistered != "":
			push_error("run_text: " + unregistered)
			return null
		var address := _resolve_open_address(scene, block)
		if address.has("error"):
			push_error("run_text: " + address["error"])
			return null
		f = PatterFlow.new(_host, float(_default_seed))
		f.id = RUN_TEXT_FLOW
		var journal = _host.journal
		if journal != null:
			# So it may begin inside the checkpoint. No undo entry: it is closed below, and its bags with it.
			journal["flows"][f] = true
			journal["opened"][f] = true
		throwaway = true
		f._begin(address["scene"], address["block"])
	var texts: PackedStringArray = []
	var refusal := ""
	while true:
		var r: Dictionary = f.advance()
		var t: String = r.get("type", "end")
		if t == "end":
			break
		if t == "text":
			texts.append(str(r.get("text", "")))
		elif t == "line":
			refusal = "run_text: %s has a line of dialogue (%s): run_text plays text only, so use run_flow for dialogue" % [where, str(r.get("id", ""))]
			break
		elif t == "choice":
			refusal = "run_text: %s reaches a choice (%s): run_text plays text only, so use run_flow for choices" % [where, str(r.get("groupId", ""))]
			break
	if throwaway:
		f.close()
	if refusal != "":
		push_error(refusal)
		return null
	return separator.join(texts)


func reset() -> void:
	if _refused_in_checkpoint("reset"):
		return
	for fid in _flows:
		_flows[fid].close()  # finish them, don't just forget them; a close removes the flow's bags
	_flows = {}
	# Reseeded IN PLACE: the bag stays the one registered under `patter`, so the registry, a
	# state logger and any eval context keep reading it.
	_host.patter_bag.reseed(_host.patter_shared_decls)
	_host.shared_visits = {}
	_host.shared_selectors = {}
	var reg = _host.registry
	for sid in _host.stage_bags:
		if reg.has(PatterFlow.key_stage(sid)):
			reg.remove(PatterFlow.key_stage(sid))
	_host.stage_bags = {}
	# Values loaded for bags nobody has claimed yet are the old game's too: a flow opened after the
	# reset must not pick them up. Other engines' parked values are theirs, and stay.
	reg.discard_parked("patter/")


## Remove every bag this engine registered, keeping the values parked when `keep` (a live reload
## handing its state to a replacement), and close its flows. The engine is inert afterwards.
func _release(keep: bool) -> void:
	for fid in _flows:
		_flows[fid]._release_bags(keep)
		_flows[fid].close()
	_flows = {}
	if _init_error != "":
		return   # registered nothing: `patter` in this registry is somebody else's
	var reg = _host.registry
	for sid in _host.stage_bags:
		if reg.has(PatterFlow.key_stage(sid)):
			reg.remove(PatterFlow.key_stage(sid), {"keep": keep})
	_host.stage_bags = {}
	for t in ["patter"] + _host.host_scopes:
		if reg.has(t):
			reg.remove(t, {"keep": keep})
	for t in _bound_scopes:
		if reg.has(t):
			reg.remove(t)


## The locale in use (string and character-name lookups resolve in it): the one the game asked for, or
## the one it fell back to ("fr" for "fr-FR", the default for a locale the bundle doesn't have).
func locale() -> String:
	return str(_current_locale["locale"])


## The bundle's locales: {"default": its default, "included": every locale it includes}. A fresh copy
## each call.
func locales() -> Dictionary:
	var l: Dictionary = _host.bundle.get("locales", {})
	return {"default": str(l.get("default", "")), "included": (l.get("included", []) as Array).duplicate()}


# The compiled bundle's build hash (content.hash). Pass it to PatterDebugLink so Patterpad's live
# debug link can tell whether the running game matches the currently open project (in-sync vs stale).
func build_id() -> String:
	return str(_host.bundle.get("content", {}).get("hash", ""))


# True for a source-only DEBUG build: the embedded strings are the source language (for debugging), not a
# shippable localised build. An IDs-only ship build is false.
func is_source_debug() -> bool:
	return _source_debug


## Switch the active locale LIVE - subsequent string lookups (new beats, a pending choice's options,
## character names, {@ref}) render in it; flow position / state / visits / rng are untouched. All open
## flows share the host string table, so the swap reaches them at once.
##
## The locale resolves by one rule, the same for the "locale" option: case and `_` / `-` don't matter, so
## an exact match wins, then the language alone ("fr" for "fr-FR"), then the bundle's default, whose text
## then keeps the `<Untranslated: id>` marker so the gap shows. Anything but an exact match is reported
## ("setup"). "fr" never looks for "fr-FR". An IDs-only bundle takes the locale as given, unreported.
func set_locale(locale: String) -> void:
	_requested_locale = locale
	_use_locale(_resolve_locale(_host.bundle, locale))
	if _current_locale.has("problem"):
		_report_setup(locale, _current_locale["problem"])


func _use_locale(choice: Dictionary) -> void:
	_current_locale = choice
	_host.strings = _table_of(_all_strings, choice)


## The one rule for a locale, used wherever one is set (the constructor, set_locale, replace_strings, and
## hot_swap through the constructor): {"locale" in use, "table" it reads (absent: every string falls back
## to the default, marked untranslated), "problem" to report when it isn't an exact match}. JS's
## resolveLocale.
static func _resolve_locale(bundle: Dictionary, requested) -> Dictionary:
	var def := str(bundle.get("locales", {}).get("default", ""))
	if requested == null:
		return {"locale": def, "table": def}
	var asked := str(requested)
	if str(bundle.get("localisation", {}).get("mode", "")) == "ids":
		return {"locale": asked, "table": asked}
	var have: Array = [def]
	for l in bundle.get("locales", {}).get("included", []) + (bundle.get("strings", {}) as Dictionary).keys():
		if not have.has(str(l)):
			have.append(str(l))
	if have.has(asked):
		return {"locale": asked, "table": asked}
	var norm := func(l: String) -> String: return l.to_lower().replace("_", "-")
	for l in have:
		if norm.call(l) == norm.call(asked):
			return {"locale": l, "table": l,
				"problem": 'the locale "%s" is spelled "%s" in this bundle, so it\'s using "%s"' % [asked, l, l]}
	var language: String = (norm.call(asked) as String).split("-")[0]
	for l in have:
		if norm.call(l) == language:
			return {"locale": l, "table": l,
				"problem": 'this bundle has no locale "%s", so it\'s using its language, "%s"' % [asked, l]}
	return {"locale": def,
		"problem": 'this bundle has no locale "%s", so it\'s using the default, "%s", with every string marked untranslated' % [asked, def]}


## The string table a resolved locale reads: empty when it fell back to the default (see _resolve_locale).
static func _table_of(all: Dictionary, choice: Dictionary) -> Dictionary:
	return all.get(choice["table"], {}) if choice.has("table") else {}


# Live bundle refresh, tier 1 (strings only): swap every locale's string table in place from a freshly
# compiled bundle whose STRUCTURE is unchanged (same content.structureHash). Like set_locale, nothing
# restarts and no flow is touched: the next delivered beat reads the new text. Structural edits need
# hot_swap() instead (a structure change here simply won't show).
func replace_strings(bundle: Dictionary) -> void:
	var all_strings: Dictionary = bundle.get("strings", {})
	_all_strings = all_strings
	# The requested locale resolves again against the new tables; a fallback is reported only when it
	# changed, so a live text edit doesn't repeat what the game has already heard.
	var was = _current_locale.get("problem")
	_use_locale(_resolve_locale(bundle, _requested_locale))
	_host.default_strings = all_strings.get(_host.bundle["locales"]["default"], {})
	var now = _current_locale.get("problem")
	if now != null and now != was:
		_report_setup(str(_requested_locale), now)


# Live bundle refresh, tier 2 (full swap): rebuild on an edited bundle with the whole run carried over
# (save_game -> fresh engine -> load_game) plus the presentation state that isn't save state (the locale
# asked for, resolved again against the new bundle and reported again if it falls back; the captions
# toggle). Content drift resolves per spec 9.8: stack frames re-find their next child and the next beat
# by id, drifted options drop, and a place that has gone resumes at the nearest safe point, reported
# ("save").
#
# Returns the REPLACEMENT engine, on the same registry. This one hands its bags over (each is removed
# from the registry with its values kept, and the replacement claims them as it registers), its flows
# are closed, and it should be discarded; re-bind flow handles via next.get_flow(id). If the restore
# is refused (defensive: 9.8 makes that unreachable for ordinary edits), the swap falls back to a
# fresh engine with each saved flow restarted from the top of the scene it was in; the shared
# properties carry over.
func hot_swap(bundle: Dictionary) -> PatterEngine:
	if _refused_in_checkpoint("hot_swap"):
		return self   # refused: this engine carries on, unchanged
	var snapshot := save_game()
	# The replacement registers on the SAME registry, and a standalone engine's replacement is still
	# its own game (so its save_game keeps carrying the registry's values).
	var opts := _creation_options.duplicate()
	opts["registry"] = _host.registry
	opts[_OWNS_REGISTRY] = _host.owns_registry
	opts["steer"] = _host.steer   # the steerer in use now (set_steer may have changed the option's)
	opts.erase(_SETUP_REPORTED)   # a fallback's own replacement reports again
	# Built in the locale this one was asked for, so the new bundle's locales resolve it, as the
	# constructor reports.
	if _requested_locale != null:
		opts["locale"] = _requested_locale
	# On a game's registry, this engine's own values are parked again to be REFITTED as the replacement
	# claims them: the edit may have deleted a stage, an enum value or a flag one of them holds, and the
	# snapshot does not carry the game's registry. A standalone engine's snapshot carries its registry,
	# which the replacement's load refits.
	var own := {}
	if not _host.owns_registry:
		var saved: Dictionary = _host.registry.save()
		for key in saved:
			if key == "patter" or str(key).begins_with("patter/") or _host.host_scopes.has(key):
				own[key] = saved[key]
	_release(true)
	if not own.is_empty():
		_host.registry.load(own, {"keep_parked": true, "refit": true})
	var next := PatterEngine.new(bundle, opts)
	if next.init_error() != "" or not next.load_game(snapshot):
		# A partial load may have mutated `next`: hand its bags back, fall back on a THIRD engine and
		# restart each flow at the top of the scene it was in (dropped when that scene is gone too).
		next._release(true)
		# The values the failed load parked go back unrefitted; park the save's own again, refitted, before
		# the fallback claims them, so a stage the edit deleted is put back here too.
		var again = snapshot.get("registry") if _host.owns_registry else own
		if again is Dictionary and not (again as Dictionary).is_empty():
			_host.registry.load(again, {"keep_parked": true, "refit": true})
		# The fallback stands in for the replacement, which has made the set-up reports: it makes none.
		var fallback_opts := opts.duplicate()
		fallback_opts[_SETUP_REPORTED] = true
		next = PatterEngine.new(bundle, fallback_opts)
		var flows: Dictionary = snapshot.get("flows", {})
		for id in flows:
			var sid = (flows[id].get("cursor", {}) as Dictionary).get("currentSceneId")
			if sid == null:
				next.open_flow(str(id))
			elif (bundle.get("scenes", {}) as Dictionary).has(str(sid)):
				next.open_flow(str(id), str(sid))
	next.set_closed_captions(_host.captions_on)
	return next


# Live bundle refresh - the applier for a bundle the editor pushed over the debug link (the
# GDScript parity of @patterkit/runtime/helpers' applyLiveBundle). Picks the tier itself by comparing
# content.structureHash: same structure -> replace_strings (tier 1, THIS engine, nothing restarts);
# changed structure -> hot_swap (tier 2, a REPLACEMENT engine - re-bind flow handles via
# get_flow). Returns { "engine": PatterEngine, "bundle": the bundle now playing, "kind":
# "text"|"structure"|"error" }, the shape every runtime's result has; on "error" (unparseable json) the
# engine and its bundle are untouched. Wire-up:
#
#   link.bundle_pushed.connect(func(build: String, data: String) -> void:
#       var r := engine.apply_live_bundle(data)
#       if r["kind"] == "structure":
#           engine = r["engine"]
#           flow = engine.get_flow("main")
#       if r["kind"] != "error":
#           link.set_build(build))
func apply_live_bundle(data: String) -> Dictionary:
	var next = PatterBundle.load_from_string(data)
	if next == null:
		return {"engine": self, "bundle": _host.bundle, "kind": "error"}
	var cur: String = str(_host.bundle.get("content", {}).get("structureHash", ""))
	var nxt: String = str((next as Dictionary).get("content", {}).get("structureHash", ""))
	if cur != "" and cur == nxt:
		replace_strings(next)
		return {"engine": self, "bundle": next, "kind": "text"}
	return {"engine": hot_swap(next), "bundle": next, "kind": "structure"}


# Whether closed captions are currently shown (full dialogue text).
func closed_captions() -> bool:
	return _host.captions_on


# Turn closed captions on/off LIVE (#214). When OFF, subsequent dialogue lines have their caption cues +
# surrounding whitespace stripped; narration / prompts / etc. untouched. A presentation toggle reaching
# every open flow at once; not save state.
func set_closed_captions(on: bool) -> void:
	_host.captions_on = on


## Tooling only (a bake, a test): set or clear the steerer on an engine that's already made, as the "steer"
## option does at construction. It takes effect from the next decision any of its flows makes; a hot_swap
## replacement keeps it. null clears it. Anything that isn't a steerer is reported ("setup") and leaves the
## engine unsteered, as the option does. Never call it in a shipped game. JS's setSteer.
func set_steer(steerer) -> void:
	_host.steer = _usable_steerer(steerer, "set_steer was given something that isn't a steerer (an object with gate and pick methods), so the engine is left unsteered")
	for s in _setup:
		_report_setup(s[0], s[1])
	_setup = []


## Read a shared property by ref: a `@patter` global, a host scope, or any scope another engine
## registered in the game's registry. `@scene` refs are refused (they are flow-level).
func get_property(ref: String):
	var sp := PatterFlow.split_host_ref(_host, ref)
	if sp[0] == "scene":
		push_error("'%s': @scene properties are scene-scoped - read/write them on a Flow" % ref)
		return null
	return _host.registry.get_value(sp[0], sp[1])


# Editable @patter properties (the shared / engine-scoped ones), for a live inspector.
# Each row: { "name":, "path":"@patter.name", "type":, "values"?:[enum opts], "stages"?:[ladder],
# "value":, "default":, "writable": }, with "values" and "stages" only where the declaration has
# them (until 2026-10-06 every row carried both, empty when undeclared, where the reference leaves
# them out; read them with .get()). The shape is @wildwinter/scoperegistry's property row,
# shared with the Storylet Engine: "path" is the addressable reference get_property and
# set_property take, "name" the bare declared name. It was "ref" until 2026-09-01, when the
# JS runtime stopped forking that row type. Parity with
# the Unity PatterStateWindow property inspector.
func list_properties() -> Array:
	var rows: Array = []
	for d in _host.patter_shared_decls:
		# The name as declared, as every runtime reports it; the bag keys it folded, which is how it reads.
		var nm: String = str(d["name"])
		var row := {
			"name": nm,
			# The QUALIFIED address, matching what the shared bag composes for every other
			# scope. `@gold` still resolves on input - splitRef defaults an unqualified name to
			# the patter scope - but it is the shorthand, not the address a row reports.
			"path": "@patter." + nm,
			"type": d.get("type", "boolean"),
		}
		if d.has("values"):
			row["values"] = d["values"]
		if d.has("stages"):
			row["stages"] = d["stages"]
		row["value"] = _host.patter_bag.get_value(nm.to_lower())
		row["default"] = PatterBundle.prop_default(d)
		row["writable"] = d.get("writable", true)
		rows.append(row)
	return rows


## Write a shared property by ref. The GAME's surface, so it writes with HOST authority: a host
## declaration's "writable": false is the story's promise not to write the value, never a lock on
## the game that owns it. The story's own writes go through the flow, which the registry holds to it.
##
## Returns "" when the value was written, else why it was refused (also push_error'd), with nothing
## changed: a value that doesn't fit the property's declaration (a string for a number, a value an enum
## or a quality doesn't list, a flag a flags property doesn't), a name the content doesn't declare in
## @patter or a scope it declares, an @scene ref (those are a flow's), or a write the registry turns
## down. A scope that declares no names (an opaque one) takes anything; another engine's scope is that
## engine's to check. GDScript can't throw, so the refusal is the return, as the Storylet Engine's is.
func set_property(ref: String, value) -> String:
	var sp := PatterFlow.split_host_ref(_host, ref)
	if sp[0] == "scene":
		var msg := "'%s': @scene properties are scene-scoped - read/write them on a Flow" % ref
		push_error(msg)
		return msg
	var unfit := PatterFlow.host_write_refusal(_host, sp[0], sp[1], value, "")
	if unfit != "":
		push_error(unfit)
		return unfit
	# A refusal from the registry (an unknown scope, or a resolver with no setter) it push_errors itself.
	var journal = _host.journal
	var prev = _host.registry.get_value(sp[0], sp[1]) if journal != null else null
	_host.clear_foreign_refusal()
	var refused: String = _host.registry.set_value(sp[0], sp[1], value, {"host": true})
	# A bound scope's own refusal (a PatterWorld's read-only name, a Dictionary "set" saying why), which the registry never reads.
	var declined := _host.take_foreign_refusal()
	if refused == "" and declined != "":
		refused = declined
		push_error(declined)
	if journal != null and refused == "" and prev != null:
		journal["undo"].append(Callable(_host.registry, "set_value").bind(sp[0], sp[1], prev, {"host": true}))
	return refused


## A quality's ladder, for game code holding one of its values: the position of `value` on the ladder
## of the quality `ref` names (@patter or a host scope such as @world), or -1 when it isn't one of the
## stages. A ref that isn't a quality is push_error'd, and gives -1. @scene qualities are read on a
## flow.
func stage_index(ref: String, value) -> int:
	var ladder = _ladder_of(ref)
	return -1 if ladder == null else PatterExpr.stage_index(ladder, value)


## -1, 0 or 1 as stage `a` is below, at or above stage `b` on that ladder, the order a condition
## compares them in; an EvalError when either isn't a stage, or `ref` isn't a quality.
func compare_stages(ref: String, a, b) -> Variant:
	var ladder = _ladder_of(ref)
	return PatterExpr.error("'%s' is not a quality" % ref) if ladder == null else PatterExpr.compare_stages(ladder, a, b)


## The stage after `value` on that ladder, staying on the top rung, as advance() does; an EvalError
## when `value` isn't a stage, or `ref` isn't a quality.
func next_stage(ref: String, value) -> Variant:
	var ladder = _ladder_of(ref)
	return PatterExpr.error("'%s' is not a quality" % ref) if ladder == null else PatterExpr.next_stage(ladder, value)


# The ladder of a quality outside any flow: a @patter global's, or another scope's (the registry's, as
# another engine or the game declares it, then the bundle's own host-scope declarations). The flow's
# _stages_for without @scene, which belongs to a flow's current scene.
func _ladder_of(ref: String):
	var sp := PatterFlow.split_host_ref(_host, ref)
	if sp[0] == "scene":
		push_error("'%s': @scene properties are scene-scoped - read them on a Flow" % ref)
		return null
	var key: String = sp[1].to_lower()
	var ladder = null
	if sp[0] == "patter":
		ladder = PatterFlow.ladders_on(_host, "patter", func(): return _host.patter_shared_decls + _host.patter_local_decls).get(key)
	else:
		var qualities = _host.registry.to_eval_context().get("qualities")
		if qualities is Callable:
			ladder = (qualities as Callable).call(sp[0], sp[1])
		if ladder == null:
			var scope: String = sp[0]
			ladder = PatterFlow.ladders_on(_host, "host/" + scope, func():
				for spec in _host.bundle.get("scopeRegistry", {}).get("scopes", []):
					if spec.get("token", "") == scope:
						return spec.get("declarations", [])
				return []).get(key)
	if ladder == null:
		push_error("'%s' is not a quality" % ref)
	return ladder


# -- save / load ---------------------------------------------------------------

## The SHARED kernel bags with the path each answers to in a log: the @patter globals, and
## one per scene for the shared @scene props. Parity with the Storylet Engine's list_bags -
## it is what a state logger mounts.
##
## A stage bag's LOG path is "@scene:<sceneId>." where its address is "@scene.": a property
## is addressed relative to a flow's current scene, but a log spans scenes and has to say
## which one. That is why a mount may override the bag's own prefix.
##
## load_game() replaces every bag, so re-enumerate after a load.
func list_bags() -> Array:
	var mounts: Array = [{"bag": _host.patter_bag}]
	for sid in _host.stage_bags:
		mounts.append({"bag": _host.stage_bags[sid], "path_prefix": "@scene:%s." % sid})
	return mounts


## The save version this engine writes. Version 3 still loads (its cursor names the next beat by index,
## and its pending choice's prompt text is discarded); version 2 no longer does.
const SAVE_VERSION := 4


## Snapshot the whole game's NON-property state: visit counts, shared selector cursors, and every
## live flow's cursor and PRNG. The property values are the registry's: a standalone engine (one that
## made its own registry) carries them here under "registry"; a game that passed a registry saves it
## once itself (registry.save()), beside each engine's save_game().
func save_game() -> Dictionary:
	# The FAMILY's shape (patter/save@0): see PatterFlow's save-shape notes for why, and PatterSave for
	# the envelope around this.
	var flows := {}
	for id in _flows.keys():
		flows[id] = _flows[id].snapshot()
	var out := {"version": SAVE_VERSION}
	if _host.owns_registry:
		out["registry"] = _host.registry.save()
	out["sharedVisits"] = _host.shared_visits.duplicate(true)
	out["sharedSelectors"] = PatterFlow._save_selectors(_host.shared_selectors)
	out["flows"] = flows
	return out


## Restore a save_game(): visit counts, shared selector cursors, and every flow. Property values come
## from the registry. A save that carries them (a standalone engine's) has them moved into the registry
## here; otherwise the game loads its registry itself, before or after this call. Either order works:
## this engine's bags are handed back to the registry (values kept) and the restored flows claim them
## as they register. A flow whose saved place has gone from this build resumes at the nearest safe
## point, reported through on_error ("save").
##
## Returns false (with push_error, and nothing changed) for a save version this engine cannot read
## (exactly 3 or 4), a save with no "flows" object, or when the content names another engine's scope
## that nothing on this registry registered. Everything a load reads is checked before anything changes.
func load_game(save: Dictionary) -> bool:
	if _refused_in_checkpoint("load_game"):
		return false
	var unreadable := _version_refusal("save", save.get("version"))
	if unreadable != "":
		push_error(unreadable)
		return false
	# A save missing its flows used to close every flow and load the registry, and only then find
	# nothing to restore, leaving the engine half-loaded. Refused up front now, as on every runtime.
	if not (save.get("flows") is Dictionary):
		push_error("malformed save: no flows")
		return false
	if _init_error != "":
		push_error("load_game: this engine was refused its registration (%s)" % _init_error)
		return false
	var unregistered := _external_scope_refusal()
	if unregistered != "":
		push_error("load_game: " + unregistered)
		return false
	var reg = _host.registry
	var saved_flows: Dictionary = save["flows"]
	# Flows the save does not have are over: their bags go. The rest are handed back with their values,
	# which is what a game that loaded its registry first has just laid the save's values over.
	for id in _flows:
		_flows[id]._release_bags(saved_flows.has(id))
		_flows[id].close()
	_flows = {}
	for sid in _host.stage_bags:
		if reg.has(PatterFlow.key_stage(sid)):
			reg.remove(PatterFlow.key_stage(sid), {"keep": true})
	_host.stage_bags = {}

	var values = save.get("registry")
	if values is Dictionary:
		# The engine's own registry takes the save wholesale. A game's registry may hold values the
		# game loaded for other engines, still waiting to be claimed: add to those, never replace them.
		if _host.owns_registry:
			reg.load(values, {"refit": true})
		else:
			reg.load(values, {"keep_parked": true, "refit": true})
	var visits = save.get("sharedVisits")
	_host.shared_visits = (visits as Dictionary).duplicate(true) if visits is Dictionary else {}
	_host.shared_selectors = PatterFlow._load_selectors(save.get("sharedSelectors"))
	for id in saved_flows:
		var flow := PatterFlow.new(_host, float(_default_seed))
		flow.id = str(id)
		flow.restore(saved_flows[id])
		_flows[str(id)] = flow
	_host.report_refits()
	return true


## "" when `version` is one a load reads (exactly 3 or SAVE_VERSION), else the refusal, naming
## `what` (a save, or a flow state).
static func _version_refusal(what: String, version) -> String:
	var v := float(version) if (version is int or version is float) else -1.0
	if v == 3.0 or v == float(SAVE_VERSION):
		return ""
	return "unsupported %s version: %s" % [what, str(int(v)) if v == floorf(v) and v >= 0.0 else str(version)]


## Take flow `id` out of the engine as plain data, to be put back later with restore_flow(): its
## snapshot as save_game() writes it, a "version" (SAVE_VERSION), and its own property values without
## its id, so it can come back under another ("scopes" and "sceneBags"). Shared state is never in it. The game saves it as it saves anything else.
## Doesn't close the flow: close it with close_flow() AFTER capturing, since closing drops its values.
## Only reads, so it is allowed while a checkpoint is open. Returns {} (with push_error) when no flow
## of that id is open.
func capture_flow(id: String) -> Dictionary:
	var flow: PatterFlow = _flows.get(id)
	if flow == null:
		push_error("no open flow '%s' to capture" % id)
		return {}
	var out := {"version": SAVE_VERSION}
	out.merge(flow.snapshot())
	out.merge(PatterFlow.flow_values_from(id, _host.registry.save()))
	return out


## Open flow `id` from a capture_flow() state, the per-flow half of load_game(): its values go into
## the registry as a load's do, and the flow is restored as a load restores each flow, claiming them
## (a scene the cursor isn't in claims its values when the flow enters it). `id` needn't be the id it
## was captured from. Against an edited bundle it re-finds its place by id, as a load does.
##
## Returns the flow, or null (with push_error, and nothing changed) while a checkpoint is open, for a
## state version this engine cannot read (exactly 3 or 4, as a save), a state with no cursor object,
## when a flow of that id is open, or when the content names another engine's scope that nothing on
## this registry registered. Everything it reads is checked before anything changes, as a load's is:
## GDScript has no exceptions, so a restore can't fail part way and be cleaned up after.
func restore_flow(id: String, state: Dictionary) -> PatterFlow:
	if _refused_in_checkpoint("restore_flow"):
		return null
	var unreadable := _version_refusal("flow state", state.get("version"))
	if unreadable != "":
		push_error(unreadable)
		return null
	if not (state.get("cursor") is Dictionary):
		push_error("malformed flow state: no cursor")
		return null
	if _flows.has(id):
		push_error("a flow '%s' is already open; close it before restoring another under that id" % id)
		return null
	if _init_error != "":
		push_error("restore_flow: this engine was refused its registration (%s)" % _init_error)
		return null
	var unregistered := _external_scope_refusal()
	if unregistered != "":
		push_error("restore_flow: " + unregistered)
		return null
	# Anything a load left waiting under this id belonged to a flow that has gone, as when a flow
	# starts. Then the state's values, added to whatever else the registry holds (other flows' and
	# engines' values still waiting to be claimed), never replacing it.
	_host.registry.discard_parked(PatterFlow.key_flow(id))
	_host.registry.load(PatterFlow.flow_sections(id, state), {"keep_parked": true, "refit": true})
	var flow := PatterFlow.new(_host, float(_default_seed))
	flow.id = id
	flow.restore(state)
	_flows[id] = flow
	_host.report_refits()
	return flow



# -- ref resolution ------------------------------------------------------------

## A scene reference to its internal id by the one address rule (gameId first, then internal id; see
## PatterFlow.resolve_scene). An unknown one passes through, for the caller to find nothing.
func _resolve_scene_ref(r: String) -> String:
	if r == "":
		return ""
	var sid := PatterFlow.resolve_scene(_host, r)
	return sid if sid != "" else r


## A block reference to its internal id by the one address rule (see PatterFlow.resolve_block). With
## no scene only an internal id resolves, since a block's gameId is only unique within its scene. An
## unknown one passes through, for the caller to find nothing.
func _resolve_block_ref(scene_id: String, r: String) -> String:
	if r == "":
		return ""
	if scene_id == "":
		return r
	return PatterFlow.resolve_block(_host, scene_id, r)   # within its scene: another scene's block is not found here


# Author tags (#215): a beat's accumulated tags (own + every ancestor's), the same value its step carries.
# Empty array for an unknown id or a beat with no tags anywhere up the chain.
func tags_for_beat(beat_id: String) -> Array:
	return (_host.tag_index.get(beat_id, []) as Array).duplicate()


# A scene's own tags, by internal id or gameId address. A copy, as every tag list handed out is: the index
# is shared by every flow, so a game editing what it was given must not change the next answer.
func tags_for_scene(scene_ref: String) -> Array:
	return (_host.tag_index.get(_resolve_scene_ref(scene_ref), []) as Array).duplicate()


# A block's accumulated tags (scene + block), by scene + block ref (id or gameId).
func tags_for_block(scene_ref: String, block_ref: String) -> Array:
	var scene_id := _resolve_scene_ref(scene_ref)
	return (_host.tag_index.get(_resolve_block_ref(scene_id, block_ref), []) as Array).duplicate()


# -- scene / block gameData ----------------------------------------------------

## A scene's own author gameData, by internal id or gameId address: the RAW sparse overrides, exactly
## as a beat's step carries its own, NOT merged with the project's declared field defaults (resolve
## those with PatterBundle.effective_game_data(PatterBundle.game_data_fields(bundle, "scene"), ...)).
## Not inherited by the scene's blocks. A fresh Dictionary each call, its values normalised the way a
## step's gameData is; empty when the scene sets none or the ref does not resolve.
func game_data_for_scene(scene_ref: String) -> Dictionary:
	var scene_id := _resolve_scene_ref(scene_ref)
	if not _host.bundle["scenes"].has(scene_id):
		return {}
	return _own_game_data(_host.bundle["scenes"][scene_id])


## A block's own author gameData, by scene + block ref (id or gameId). Raw overrides, like
## game_data_for_scene(): the scene's gameData is not folded in, and no declared defaults are filled
## (see PatterBundle.effective_game_data for those). Empty when the block sets none or the ref does
## not resolve.
func game_data_for_block(scene_ref: String, block_ref: String) -> Dictionary:
	var block_id := _resolve_block_ref(_resolve_scene_ref(scene_ref), block_ref)
	if not _host.block_by_id.has(block_id):
		return {}
	return _own_game_data(_host.block_by_id[block_id])


# A node's own gameData as a fresh, normalised copy (the same per-value rule as PatterFlow's step
# gameData), or {} when it sets none.
static func _own_game_data(node: Dictionary) -> Dictionary:
	var out := {}
	var gd = node.get("gameData", null)
	if gd is Dictionary:
		for k in gd.keys():
			out[k] = PatterValues.to_value(gd[k])
	return out


# -- scene / block extension values --------------------------------------------

## A scene's own Patter extension values, by internal id or gameId address, by extension id: raw and
## sparse, exactly as the bundle carries them, any JSON, never read by the engine (fill in the defaults
## with PatterBundle.effective_game_data(PatterBundle.extension_decls(bundle, id, "scene"), ...)). Not
## inherited by the scene's blocks. A fresh Dictionary each call; empty when the scene has none or the
## ref does not resolve.
func extensions_for_scene(scene_ref: String) -> Dictionary:
	var scene_id := _resolve_scene_ref(scene_ref)
	if not _host.bundle["scenes"].has(scene_id):
		return {}
	return _own_extensions(_host.bundle["scenes"][scene_id])


## A block's own Patter extension values, by scene + block ref (id or gameId). Raw, like
## extensions_for_scene(): the scene's are not folded in. Empty when the block has none or the ref does
## not resolve.
func extensions_for_block(scene_ref: String, block_ref: String) -> Dictionary:
	var block_id := _resolve_block_ref(_resolve_scene_ref(scene_ref), block_ref)
	if not _host.block_by_id.has(block_id):
		return {}
	return _own_extensions(_host.block_by_id[block_id])


## A snippet's own Patter extension values, by snippet id (as a beat sequence or a step names it). Raw,
## like extensions_for_scene(): its scene's and block's are not folded in. Empty when the snippet has none,
## the id is unknown, or it names a node that isn't a snippet.
func extensions_for_snippet(snippet_id: String) -> Dictionary:
	var node: Dictionary = _host.node_index.get(snippet_id, {})
	if node.get("type", "") != "snippet":
		return {}
	return _own_extensions(node)


# A node's own extension values as a fresh shallow copy, or {} when it has none.
static func _own_extensions(node: Dictionary) -> Dictionary:
	var ext = node.get("extensions", null)
	return (ext as Dictionary).duplicate() if ext is Dictionary else {}


# -- cast ----------------------------------------------------------------------

# Every cast member the PROJECT declares, in authored order - the same list PatterDescribe counts.
# A superset of any scene's cast: a beat's character must be a declared member, so cast_for_scene()
# and cast_for_block() only ever return names from here.
func get_cast() -> Array:
	# "cast" is absent from a bundle whose project declares none, and a nameless member is junk from a
	# hand-edited bundle: both give an empty answer, not an error.
	var names: Array = []
	for c in _host.bundle.get("cast", []):
		var n: String = c.get("name", "")
		if n != "":
			names.append(n)
	return names


# A scene's cast: the character ID of every speaker with a line anywhere in it, deduped, in
# first-appearance order. Static, like get_outline(): it walks the authored structure, so a speaker
# behind a condition, inside any group, or voicing a choice prompt counts - this is who CAN speak in
# the scene, not who a given playthrough heard. Empty for an unknown ref or a scene with no dialogue.
# Character IDs, not character names: read those off a delivered step.
func cast_for_scene(scene_ref: String) -> Array:
	var cast: Array = []
	var scene_id := _resolve_scene_ref(scene_ref)
	if not _host.bundle["scenes"].has(scene_id):
		return cast
	var scene: Dictionary = _host.bundle["scenes"][scene_id]
	var seen := {}
	for block in scene["blocks"]:
		_collect_cast(block.get("children", []), seen, cast)
	return cast


# One block's cast, by scene + block ref (id or gameId). cast_for_scene(), block-scoped.
func cast_for_block(scene_ref: String, block_ref: String) -> Array:
	var cast: Array = []
	var block_id := _resolve_block_ref(_resolve_scene_ref(scene_ref), block_ref)
	if not _host.block_by_id.has(block_id):
		return cast
	var block: Dictionary = _host.block_by_id[block_id]
	_collect_cast(block.get("children", []), {}, cast)
	return cast


# Collect speakers under a run of nodes in document order. A group contributes its option prompt's
# speaker (a prompt is a line | text beat) before its children.
func _collect_cast(nodes: Array, seen: Dictionary, into: Array) -> void:
	for n in nodes:
		if n.get("type", "") == "group":
			var prompt: Dictionary = n.get("prompt", {})
			var pc: String = prompt.get("character", "")
			if prompt.get("kind", "") == "line" and pc != "" and not seen.has(pc):
				seen[pc] = true
				into.append(pc)
			_collect_cast(n.get("children", []), seen, into)
			continue
		for beat in n.get("beats", []):
			var c: String = beat.get("character", "")
			if beat.get("kind", "") == "line" and c != "" and not seen.has(c):
				seen[c] = true
				into.append(c)


# -- static structure introspection (editor / dev tooling) ---------------------

# The authored structure as a nested tree: scenes -> blocks -> children (groups + snippets, groups
# preserved) -> a snippet's beats. Static (no flow); per-beat data at the source locale. For dev
# tooling that builds against the writer's structure (see also get_beat_sequence()).
func get_outline() -> Array:
	var out: Array = []
	for sid in _host.bundle["scenes"].keys():
		var scene: Dictionary = _host.bundle["scenes"][sid]
		var os := {"id": scene["id"]}
		# An address that comes out empty (no gameId, and a name with nothing to derive one from) is
		# left out, as the reference leaves it out; it was an empty string here until 2026-10-06.
		var sgid := PatterBundle.effective_game_id(scene)
		if sgid != "":
			os["gameId"] = sgid
		os["name"] = scene.get("name", "")
		os["blocks"] = []
		# The node's own raw overrides, omitted when empty (parity with a beat's gameData).
		var sgd := _own_game_data(scene)
		if not sgd.is_empty():
			os["gameData"] = sgd
		var sext := _own_extensions(scene)
		if not sext.is_empty():
			os["extensions"] = sext
		var st: Array = (_host.tag_index.get(scene["id"], []) as Array).duplicate()
		if not st.is_empty():
			os["tags"] = st
		for block in scene["blocks"]:
			var ob := {"id": block["id"]}
			var bgid := PatterBundle.effective_game_id(block)
			if bgid != "":
				ob["gameId"] = bgid
			ob["name"] = block.get("name", "")
			ob["children"] = []
			var bgd := _own_game_data(block)
			if not bgd.is_empty():
				ob["gameData"] = bgd
			var bext := _own_extensions(block)
			if not bext.is_empty():
				ob["extensions"] = bext
			var bt: Array = (_host.tag_index.get(block["id"], []) as Array).duplicate()
			if not bt.is_empty():
				ob["tags"] = bt
			for n in block.get("children", []):
				ob["children"].append(_outline_node(n))
			os["blocks"].append(ob)
		out.append(os)
	return out


# Every beat in document order, flattened through groups, each with the scene/block/snippet it belongs
# to and its static data. The linear view of get_outline(), for a tool that lays one item per beat.
func get_beat_sequence() -> Array:
	var seq: Array = []
	for sid in _host.bundle["scenes"].keys():
		var scene: Dictionary = _host.bundle["scenes"][sid]
		for block in scene["blocks"]:
			_collect_beats(block.get("children", []), scene["id"], block["id"], seq)
	return seq


func _collect_beats(nodes: Array, scene_id: String, block_id: String, into: Array) -> void:
	for n in nodes:
		if n.get("type", "") == "group":
			_collect_beats(n.get("children", []), scene_id, block_id, into)
			continue
		for beat in n.get("beats", []):
			into.append({
				"sceneId": scene_id,
				"blockId": block_id,
				"snippetId": n["id"],
				"beat": _beat_info(beat),
			})


func _outline_node(n: Dictionary) -> Dictionary:
	if n.get("type", "") == "group":
		var g := {"type": "group", "id": n["id"], "children": []}
		var gt: Array = (_host.tag_index.get(n["id"], []) as Array).duplicate()
		if not gt.is_empty():
			g["tags"] = gt
		if n.has("selector"):
			g["selector"] = n["selector"]
		if n.has("prompt"):
			g["prompt"] = _beat_info(n["prompt"])
		for c in n.get("children", []):
			g["children"].append(_outline_node(c))
		return g
	var s := {"type": "snippet", "id": n["id"], "beats": []}
	var stg: Array = (_host.tag_index.get(n["id"], []) as Array).duplicate()
	if not stg.is_empty():
		s["tags"] = stg
	for b in n.get("beats", []):
		s["beats"].append(_beat_info(b))
	if n.has("jump"):
		s["jumpTo"] = n["jump"]["to"]
		if n["jump"].has("mode"):
			s["jumpMode"] = n["jump"]["mode"]
	return s


# One beat's static data (source locale), the same shape a delivered step carries.
func _beat_info(beat: Dictionary) -> Dictionary:
	var kind: String = beat.get("kind", "")
	var info := {"id": beat["id"], "kind": kind}
	if kind == "line":
		if beat.has("character"):
			info["character"] = beat["character"]
			var nm = PatterFlow._character_name_of(_host, str(beat["character"]), true)
			if nm != null:
				info["characterName"] = nm
		if beat.has("direction"):
			info["direction"] = beat["direction"]
		if beat.has("qualifier"):
			info["qualifier"] = beat["qualifier"]
			var qn = PatterFlow._qualifier_name_of(_host, str(beat["qualifier"]), true)
			if qn != null:
				info["qualifierName"] = qn
		var label = PatterFlow._speaker_label_of(_host, beat.get("character"), beat.get("qualifier"), true)
		if label != null:
			info["speakerLabel"] = label
	if kind == "line" or kind == "text":
		# Line padding: the resolved pause (what a delivered step carries), and the beat's own when it sets one.
		var pad: Dictionary = _host.pad_index.get(beat["id"], {})
		info["padAfter"] = float(pad.get("resolved", PatterBundle.DEFAULT_PAD_AFTER))
		if pad.has("own"):
			info["ownPadAfter"] = pad["own"]
		var src = _host.default_strings.get(beat["id"])  # source text, un-interpolated
		if src != null:
			info["text"] = src
	# The game's own copy of the gameData; extension values are the bundle's own, read-only by contract.
	if beat.has("gameData") and not (beat["gameData"] as Dictionary).is_empty():
		info["gameData"] = _own_game_data(beat)
	if beat.get("extensions") is Dictionary and not (beat["extensions"] as Dictionary).is_empty():
		info["extensions"] = beat["extensions"]
	var tg: Array = (_host.tag_index.get(beat["id"], []) as Array).duplicate()
	if not tg.is_empty():
		info["tags"] = tg
	return info
