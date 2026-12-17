# PatterEngine: the world and flow manager. It owns the compiled bundle, the shared state (the shared halves of
# @patter and @scene, and the host scopes), and a set of named flows. All play happens on a PatterFlow; the
# engine opens and closes flows, saves and loads the game, and handles the locale, live refresh, properties,
# and checkpoints. docs/architecture.md describes how the pieces fit together.
#
#   var engine := PatterEngine.new(bundle)            # bundle = PatterBundle.load_from_string(json)
#   var flow := engine.open_flow("main", "demo")
#   var step := flow.advance()                         # {"type": "line"/"text"/"gameEvent"/"choice"/"end", ...}
class_name PatterEngine
extends RefCounted

## Internal option: a hot_swap replacement of an engine that made its own registry is still its own game (it
## self-backs host scopes and saves the registry's values), though it's handed that registry.
const _OWNS_REGISTRY := "_owns_registry"
## Internal option: set on a hot swap's fallback engine, whose replacement has already made its set-up reports.
const _SETUP_REPORTED := "_setup_reported"

const FlowHost := preload("res://addons/patterplay/runtime/flow_host.gd")
const Addresses := preload("res://addons/patterplay/runtime/addresses.gd")
const BundleIndex := preload("res://addons/patterplay/runtime/bundle_index.gd")
const Journal := preload("res://addons/patterplay/runtime/checkpoint.gd")
const Keys := preload("res://addons/patterplay/runtime/keys.gd")
const Locale := preload("res://addons/patterplay/runtime/locale.gd")
const Outline := preload("res://addons/patterplay/runtime/outline.gd")
const Properties := preload("res://addons/patterplay/runtime/properties.gd")
const SaveState := preload("res://addons/patterplay/runtime/save_state.gd")
const Scopes := preload("res://addons/patterplay/runtime/scopes.gd")

## Every key the options Dictionary takes. Another is reported ("setup"): the options are an untyped
## Dictionary, so a mistyped or retired key would otherwise be ignored in silence.
const ENGINE_OPTIONS := ["rng", "seed", "locale", "host_scopes", "registry", "replay_prompt_on_choose",
	"closed_captions", "on_dry_choice", "steer", "on_error", "on_refit", "log"]

## The id of run_text()'s throwaway flow, as errors and the trace name it. Never registered as a flow.
const RUN_TEXT_FLOW := "(runText)"

## The save version this engine writes. Version 3 still loads (its cursor names the next beat by index, and
## its pending choice's prompt text is discarded); version 2 no longer does.
const SAVE_VERSION := SaveState.SAVE_VERSION

## The state this engine's flows share with it; see flow_host.gd.
var _host: FlowHost
## Why construction was refused ("" when it wasn't): see init_error().
var _init_error := ""
var _default_seed: int = 0x9e3779b9
var _flows: Dictionary = {}
## A source-only debug build: the strings are the source language, embedded only so the build can be played.
var _source_debug: bool = false
## The options this engine was built with, reused by hot_swap() for the replacement.
var _creation_options: Dictionary = {}
## Every locale's string table, kept so the locale can change live; replaced by replace_strings().
var _all_strings: Dictionary = {}
## The locale in use, as Locale.resolve_locale found it.
var _current_locale: Dictionary = {}
## The locale the game asked for (the "locale" option, or the last set_locale), which hot_swap() and
## replace_strings() resolve again against the bundle they take; null when it asked for none.
var _requested_locale = null
## Set-up problems found while building, reported as the constructor ends: [node, message] pairs.
var _setup: Array = []
## Host scopes the game bound through the "host_scopes" option, so _release() can remove them again.
var _bound_scopes: Array = []
## The run's ordered decision stream; see log().
var _engine_log: Array = []


## An open checkpoint, from checkpoint(). Opaque: hand it back to rollback() or commit().
class Checkpoint extends RefCounted:
	## The undo journal it opened (see checkpoint.gd); internal.
	var journal: Dictionary

	func _init(j: Dictionary) -> void:
		journal = j


func _init(bundle: Dictionary, options: Dictionary = {}) -> void:
	_creation_options = options
	_setup = _unknown_option_keys(options)
	_choose_locale(bundle, options.get("locale"))
	_source_debug = Locale.is_source_debug(bundle)
	if _source_debug:
		push_warning("[Patterplay] source-only DEBUG build: strings are the source language for debugging, not a shippable localised build.")
	_host = _make_host(bundle, options)
	_add_speaker_tables(bundle)
	if options.has("seed"):
		_default_seed = PatterMulberry32.to_uint32(float(options["seed"]))
	BundleIndex.build_scene_indexes(_host, bundle)
	Scopes.split_patter_properties(_host, bundle)
	# "@patter." so a row addresses itself the way get_property takes it (`@gold` is the shorthand).
	_host.patter_bag = PatterPropertyBag.new(_host.patter_shared_decls, {"path_prefix": "@patter."})
	_mount_scopes(bundle, options)
	_host.scene_shared_names = Scopes.shared_scene_names(bundle)
	# After the host scopes, so a bad steerer is reported after their problems.
	_host.steer = _usable_steerer(options.get("steer"))
	# The `patter` bag (and any self-backed host scope) claimed values the game may have loaded first.
	_host.report_refits()
	# Last, so the game's handler and the log hear about an engine that's ready to be asked.
	if not options.get(_SETUP_REPORTED, false):
		for s in _setup:
			_report_setup(s[0], s[1])
	_setup = []


## Option keys the engine doesn't take, as set-up problems.
static func _unknown_option_keys(options: Dictionary) -> Array:
	var setup: Array = []
	for key in options:
		if ENGINE_OPTIONS.has(key) or key == _OWNS_REGISTRY or key == _SETUP_REPORTED:
			continue
		setup.append([str(key), ('the engine option "world" has gone: bind the scope as "host_scopes": {"world": ...}'
			if str(key) == "world" else '"%s" isn\'t an engine option, so it\'s ignored' % key)])
	return setup


func _choose_locale(bundle: Dictionary, asked) -> void:
	_all_strings = bundle.get("strings", {})
	_requested_locale = str(asked) if asked != null else null
	_current_locale = Locale.resolve_locale(bundle, _requested_locale)
	if _current_locale.has("problem"):
		_setup.append([str(_requested_locale), _current_locale["problem"]])


## The host, with the settings taken from the options and the bundle; flow_host.gd says what each field is.
func _make_host(bundle: Dictionary, options: Dictionary) -> FlowHost:
	var h := FlowHost.new()
	h.log_enabled = bool(options.get("log", false))
	h.tracing = h.log_enabled
	h.engine_log = _engine_log   # the shared Array, not a callable closing over this engine: see flow_host.gd
	h.on_dry_choice = options.get("on_dry_choice")
	h.on_error = options.get("on_error")
	h.on_refit = options.get("on_refit")
	h.bundle = bundle
	h.emit_ids = Locale.emits_ids(bundle)
	h.strings = Locale.table_of(_all_strings, _current_locale)
	h.default_strings = _all_strings.get(bundle["locales"]["default"], {})
	h.external_scopes = PatterBundle.external_scopes(bundle)
	h.custom_rng = options.get("rng")
	h.replay_prompt_on_choose = bool(options.get("replay_prompt_on_choose", false))
	h.captions_on = bool(options.get("closed_captions", true))
	var captions: Dictionary = bundle.get("closedCaptions", {})
	h.caption_open = str(captions.get("open", "["))
	h.caption_close = str(captions.get("close", "]"))
	var caption_character = captions.get("character", "SFX")   # absent or empty: SFX
	h.caption_character = "SFX" if caption_character == null or str(caption_character) == "" else str(caption_character)
	return h


## The authored fallbacks for speaker names: each character's displayName, each qualifier's name, each
## overridden character and qualifier pair's own label, and the speaker pattern.
func _add_speaker_tables(bundle: Dictionary) -> void:
	for c in bundle.get("cast", []):
		if str(c.get("displayName", "")) != "":
			_host.cast_display[c["name"]] = c["displayName"]
	for q in bundle.get("qualifiers", []):
		if q is Dictionary and str(q.get("gameId", "")) != "" and q.get("name") != null:
			_host.qualifier_display[str(q["gameId"])] = str(q.get("name", ""))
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


## Take the game's registry (the "registry" option), or make one, and register this engine's scopes in it. A
## refusal (a token the game or another engine already holds) leaves the game's registry as it was and this
## engine inert, with the refusal kept for init_error().
func _mount_scopes(bundle: Dictionary, options: Dictionary) -> void:
	var given = options.get("registry")
	_host.registry = given if given != null else PatterScopeRegistry.new()
	_host.owns_registry = given == null or bool(options.get(_OWNS_REGISTRY, false))
	_host.ref_split_revision = _host.registry.revision
	var mounted := Scopes.mount_engine_scopes(_host, bundle, options.get("host_scopes", {}), _setup)
	_host.host_scopes = mounted["self_backed"]
	_bound_scopes = mounted["bound"]
	_init_error = mounted["refused"]


## The "steer" option if it's a steerer: an Object whose `gate` and `pick`, where it has members by those
## names, are methods. Anything else is reported ("setup") and ignored, so a mistyped steerer never
## half-steers a run.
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


## Report a set-up problem (a "setup" error, which belongs to no flow): to the game's on_error, and to the
## decision log.
func _report_setup(node: String, message: String) -> void:
	_host.report({"flow": "", "kind": "setup", "node": node, "message": message})
	_host.emit_engine("", {"type": "diagnostic", "kind": "setup", "node": node, "message": message})


## Why construction was refused, or "" when it wasn't. A registration the registry turned down (a token the
## game or another engine already holds, named in the message) leaves the game's registry as it was and this
## engine inert: check it after PatterEngine.new(bundle, {"registry": ...}).
func init_error() -> String:
	return _init_error


# -- Flows -------------------------------------------------------------------

## Open (and start) a named flow, with its own cursor, PRNG, and per-flow half of the scopes. Opening an id
## that's already open replaces it with a fresh flow and closes the old one, so it's a reset; contrast
## run_flow(), which reuses a flow of the same name.
##
## Returns null (with push_error, and nothing changed) when this engine was refused its registration, when the
## content names another engine's scope that nothing on this registry registered, or when the address doesn't
## resolve: an unknown scene, or a block that isn't in the named scene.
func open_flow(id: String, scene: String = "", block: String = "", seed_value = null) -> PatterFlow:
	if _refused_unready("open_flow"):
		return null
	var address := Addresses.resolve_open_address(_host, scene, block)
	if address.has("error"):
		push_error("open_flow: " + address["error"])
		return null
	var prior: PatterFlow = _flows.get(id)
	var journal = _host.journal
	if journal != null and prior != null and not prior.is_closed():
		push_error("open_flow would replace the open flow '%s', which can't be undone while a checkpoint is open" % id)
		return null
	if prior != null:
		prior.close()
	var flow := _new_flow(id, float(seed_value) if seed_value != null else float(_default_seed))
	# Opened inside a checkpoint: rolling back closes it and puts back whatever the name meant. Bound to the
	# flows Dictionary, not the engine, which the journal would otherwise keep alive.
	Journal.record_opened_flow(journal, flow, _undo_open_flow.bind(_flows, id, flow, prior))
	_flows[id] = flow
	flow.begin(address["scene"], address["block"])
	return flow


## The undo of an open_flow made inside a checkpoint: close the new flow and give the name back to whatever it
## meant before (the prior flow, or nothing).
static func _undo_open_flow(flows: Dictionary, id: String, flow: PatterFlow, prior: PatterFlow) -> void:
	flow.close()
	if prior != null:
		flows[id] = prior
	else:
		flows.erase(id)


func _new_flow(id: String, seed_value: float) -> PatterFlow:
	var flow := PatterFlow.new(_host, seed_value)
	flow.id = id
	return flow


## True (with push_error, naming `what`) when no flow may open or load: this engine was refused its
## registration, or the content names another engine's scope that nothing on this registry registered.
func _refused_unready(what: String) -> bool:
	if _init_error != "":
		push_error("%s: this engine was refused its registration (%s)" % [what, _init_error])
		return true
	var unregistered := Scopes.external_scope_refusal(_host)
	if unregistered != "":
		push_error(what + ": " + unregistered)
		return true
	return false


## Play an address and return every beat it produced: the one-call form for barks and one-shots. The named
## flow is reused if it exists (moved there with goto) and opened at the address if not, then run to its next
## stop. Reusing the flow is the point: it owns its selector cursors, so a shuffle keeps its bag and a "once
## each" list its place. [] means nothing left to play. Pushes an error and returns [] if the address doesn't
## resolve.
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


## Play an address and return just its text: the one-call form for a letter, a book page, a sign, or any other
## prose with no dialogue in it. The text of every text beat delivered, interpolated and in the shown language,
## joined with `separator`. Game events are skipped; "" means nothing to give.
##
## With no `flow_name`, it plays on a throwaway flow that's never registered or saved, so reading an address
## twice gives the same text unless the state behind it has changed. Its writes to shared properties and
## shared selectors stay, as any play's do. Name a flow to play on that flow instead, reused as run_flow()
## reuses it.
##
## Pushes an error and returns null when the address doesn't resolve, and when the content reaches a line of
## dialogue or a choice, where it stops. A named flow is left where it stopped; a throwaway one is closed.
func run_text(scene: String, block: String = "", flow_name: String = "", separator: String = "\n") -> Variant:
	var where := "%s%s" % [scene, "" if block == "" else " / " + block]
	var throwaway := flow_name == ""
	var f: PatterFlow = _throwaway_flow(scene, block) if throwaway else _flow_at(flow_name, scene, block, where)
	if f == null:
		return null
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


## run_text's named flow: reused and moved, or opened at the address. null (reported) when it doesn't resolve.
func _flow_at(id: String, scene: String, block: String, where: String) -> PatterFlow:
	if not _flows.has(id):
		return open_flow(id, scene, block)
	var f: PatterFlow = _flows[id]
	if not f.goto(scene, block):
		push_error("run_text: address not found: " + where)
		return null
	return f


## run_text's throwaway flow, started at the address. Inside a checkpoint it may begin, since it's closed
## before run_text returns, and its bags with it. null (reported) when it can't open.
func _throwaway_flow(scene: String, block: String) -> PatterFlow:
	if _refused_unready("run_text"):
		return null
	var address := Addresses.resolve_open_address(_host, scene, block)
	if address.has("error"):
		push_error("run_text: " + address["error"])
		return null
	var f := _new_flow(RUN_TEXT_FLOW, float(_default_seed))
	Journal.record_opened_flow(_host.journal, f)
	f.begin(address["scene"], address["block"])
	return f


## Every open flow.
func flows() -> Array:
	return _flows.values()


## An open flow by id, or null.
func get_flow(id: String) -> PatterFlow:
	return _flows.get(id)


## Close (remove) a flow. The flow is finished, not merely forgotten, so a reference the game still holds
## can't keep advancing it.
func close_flow(id: String) -> void:
	if _refused_in_checkpoint("close_flow"):
		return
	if _flows.has(id):
		_flows[id].close()
	_flows.erase(id)


## Reset the whole game to its initial state: close every flow, reseed the shared @patter globals to their
## declared defaults, and clear all shared state (shared @scene bags, shared visit counts and selectors).
## Host-owned properties are untouched. Open fresh flows with open_flow afterwards.
func reset() -> void:
	if _refused_in_checkpoint("reset"):
		return
	for fid in _flows:
		_flows[fid].close()
	_flows = {}
	# Reseeded in place: the bag stays the one registered under `patter`.
	_host.patter_bag.reseed(_host.patter_shared_decls)
	_host.shared_visits = {}
	_host.shared_selectors = {}
	_drop_shared_scene_bags(false)
	# Values loaded for bags nobody has claimed yet are the old game's too. Other engines' stay.
	_host.registry.discard_parked("patter/")


## Remove every shared @scene bag from the registry, keeping their values parked when `keep`.
func _drop_shared_scene_bags(keep: bool) -> void:
	var reg = _host.registry
	for sid in _host.shared_scene_bags:
		var key := Keys.shared_scene(sid)
		if reg.has(key):
			reg.remove(key, {"keep": keep})
	_host.shared_scene_bags = {}


## Remove every bag this engine registered, keeping the values parked when `keep` (a live reload handing its
## state to a replacement), and close its flows. The engine is inert afterwards.
func _release(keep: bool) -> void:
	for fid in _flows:
		_flows[fid].release_bags(keep)
		_flows[fid].close()
	_flows = {}
	if _init_error != "":
		return   # registered nothing: `patter` in this registry is somebody else's
	_drop_shared_scene_bags(keep)
	var reg = _host.registry
	for t in ["patter"] + _host.host_scopes:
		if reg.has(t):
			reg.remove(t, {"keep": keep})
	for t in _bound_scopes:
		if reg.has(t):
			reg.remove(t)


# -- Locale, captions, and steering --------------------------------------------

## The locale in use (string and character-name lookups resolve in it): the one the game asked for, or the one
## it fell back to ("fr" for "fr-FR", the default for a locale the bundle doesn't have).
func locale() -> String:
	return str(_current_locale["locale"])


## The bundle's locales: {"default": its default, "included": every locale it includes}. A fresh copy each call.
func locales() -> Dictionary:
	var l: Dictionary = _host.bundle.get("locales", {})
	return {"default": str(l.get("default", "")), "included": (l.get("included", []) as Array).duplicate()}


## The bundle's build identity (its content hash), the one a debug link handshakes with, or "" for a bundle
## compiled without one.
func build_id() -> String:
	return str(_host.bundle.get("content", {}).get("hash", ""))


## True for a source-only debug build: the embedded strings are the source language, not a shippable localised
## build. An IDs-only ship build is false.
func is_source_debug() -> bool:
	return _source_debug


## Switch the locale live. From now on, string lookups, a pending choice's options, character names, and
## `{@ref}` interpolation render in the new locale, in every open flow; nothing else changes.
##
## Case and `_` / `-` don't matter: an exact match wins, then the language alone ("fr" for "fr-FR"), then the
## bundle's default, whose text then keeps the `<Untranslated: id>` marker so the gap shows. Anything but an
## exact match is reported ("setup"). An IDs-only bundle takes the locale as given.
func set_locale(locale: String) -> void:
	_requested_locale = locale
	_use_locale(Locale.resolve_locale(_host.bundle, locale))
	if _current_locale.has("problem"):
		_report_setup(locale, _current_locale["problem"])


func _use_locale(choice: Dictionary) -> void:
	_current_locale = choice
	_host.strings = Locale.table_of(_all_strings, choice)


## Whether closed captions are shown (full dialogue text).
func closed_captions() -> bool:
	return _host.captions_on


## Turn closed captions on or off live. When off, later dialogue lines have their caption cues (between the
## project's delimiters) and the space around them stripped; text and choice prompts are untouched. It reaches
## every open flow and isn't saved.
func set_closed_captions(on: bool) -> void:
	_host.captions_on = on


## Tooling only (a bake, a test): set or clear the steerer, as the "steer" option does. It takes effect from
## the next decision; a hot_swap replacement keeps it. null clears it. Anything that isn't a steerer is
## reported ("setup") and leaves the engine unsteered. Never call it in a shipped game.
func set_steer(steerer) -> void:
	_host.steer = _usable_steerer(steerer, "set_steer was given something that isn't a steerer (an object with gate and pick methods), so the engine is left unsteered")
	for s in _setup:
		_report_setup(s[0], s[1])
	_setup = []


# -- Live refresh --------------------------------------------------------------

## Live refresh, strings only: swap every locale's string table from a freshly compiled bundle whose structure
## is unchanged (the same content.structureHash). Nothing restarts: the next beat reads the new text. A
## structural edit needs hot_swap().
func replace_strings(bundle: Dictionary) -> void:
	_all_strings = bundle.get("strings", {})
	# A fallback is reported only when it changed, so a live text edit doesn't repeat what the game has heard.
	var was = _current_locale.get("problem")
	_use_locale(Locale.resolve_locale(bundle, _requested_locale))
	_host.default_strings = _all_strings.get(_host.bundle["locales"]["default"], {})
	var now = _current_locale.get("problem")
	if now != null and now != was:
		_report_setup(str(_requested_locale), now)


## Live refresh, full swap: rebuild on an edited bundle with the whole run carried over. The game is saved, a
## new engine is made on `bundle` with this engine's options on the same registry, and the save is loaded into
## it. The locale asked for and the captions setting carry over too. A place under the cursor that has gone
## resumes at the nearest safe point, reported ("save").
##
## Returns the replacement engine. This one hands its bags over and closes its flows: discard it, and get flows
## again with next.get_flow(id). If the load fails, the swap falls back to a fresh engine with each saved flow
## restarted at the top of the scene it was in; shared properties carry over. Refused while a checkpoint is
## open (push_error, and this engine is returned unchanged).
func hot_swap(bundle: Dictionary) -> PatterEngine:
	if _refused_in_checkpoint("hot_swap"):
		return self
	var snapshot := save_game()
	# On a game's registry this engine's values are parked again, to be refitted as the replacement claims
	# them: the edit may have deleted a stage or an enum value one of them holds, and the snapshot doesn't
	# carry the game's registry. A standalone engine's snapshot carries its own.
	var values := {} if _host.owns_registry else _own_registry_values()
	_release(true)
	if not values.is_empty():
		_host.registry.load(values, {"keep_parked": true, "refit": true})
	var next := _replacement(bundle, false)
	if next.init_error() != "" or not next.load_game(snapshot):
		next = _fallback_replacement(bundle, next, snapshot, values)
	return _carry_over(next)


## This engine's own values in the game's registry: `@patter`, its self-backed host scopes, and every bag
## under `patter/`.
func _own_registry_values() -> Dictionary:
	var own := {}
	var saved: Dictionary = _host.registry.save()
	for key in saved:
		if key == "patter" or str(key).begins_with("patter/") or _host.host_scopes.has(key):
			own[key] = saved[key]
	return own


## A new engine on `bundle` with this one's options, registry, steerer, and requested locale. `reported`
## marks a fallback, whose replacement has already made its set-up reports.
func _replacement(bundle: Dictionary, reported: bool) -> PatterEngine:
	var opts := _creation_options.duplicate()
	opts["registry"] = _host.registry
	opts[_OWNS_REGISTRY] = _host.owns_registry
	opts["steer"] = _host.steer   # the steerer in use now (set_steer may have changed the option's)
	if reported:
		opts[_SETUP_REPORTED] = true
	else:
		opts.erase(_SETUP_REPORTED)
	if _requested_locale != null:
		opts["locale"] = _requested_locale
	return PatterEngine.new(bundle, opts)


## When a hot swap's load fails: hand back what `failed` took, park the saved values again (refitted, so a
## stage the edit deleted is put back here too), and restart each saved flow at the top of the scene it was
## in (dropped when that scene has gone).
func _fallback_replacement(bundle: Dictionary, failed: PatterEngine, snapshot: Dictionary, values: Dictionary) -> PatterEngine:
	failed._release(true)
	var again = snapshot.get("registry") if _host.owns_registry else values
	if again is Dictionary and not (again as Dictionary).is_empty():
		_host.registry.load(again, {"keep_parked": true, "refit": true})
	var fresh := _replacement(bundle, true)
	var flows: Dictionary = snapshot.get("flows", {})
	for id in flows:
		var sid = (flows[id].get("cursor", {}) as Dictionary).get("currentSceneId")
		if sid == null:
			fresh.open_flow(str(id))
		elif (bundle.get("scenes", {}) as Dictionary).has(str(sid)):
			fresh.open_flow(str(id), str(sid))
	return fresh


## What a hot swap carries over that isn't save state: the captions setting.
func _carry_over(next: PatterEngine) -> PatterEngine:
	next.set_closed_captions(_host.captions_on)
	return next


## Live refresh for a bundle the editor pushed over the debug link: picks the tier by content.structureHash.
## The same structure: replace_strings (this engine, nothing restarts); a changed one: hot_swap (a replacement
## engine, so get flows again with get_flow). Returns {"engine", "bundle": the bundle now playing, "kind":
## "text" | "structure" | "error"}; on "error" (unparseable JSON) the engine and its bundle are untouched.
## Wire it up with a method (never an inline func) on the signal:
##
##   link.bundle_pushed.connect(_on_bundle_pushed)
##
##   func _on_bundle_pushed(build: String, data: String) -> void:
##       var r := engine.apply_live_bundle(data)
##       if r["kind"] == "structure":
##           engine = r["engine"]
##           flow = engine.get_flow("main")
##       if r["kind"] != "error":
##           link.set_build(build)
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


# -- Addresses and the authored structure --------------------------------------

## A scene's host-facing address (gameId) by internal id, or null if unknown.
func scene_address(scene_id: String):
	return Addresses.scene_address(_host, scene_id)


## A block's host-facing address (gameId) by internal id, or null if unknown.
func block_address(block_id: String):
	return Addresses.block_address(_host, block_id)


## The authored structure as a nested tree: scenes -> blocks -> children (groups kept) -> a snippet's beats.
## Static (no flow); per-beat data at the source locale. For tooling that builds against the writer's
## structure.
func get_outline() -> Array:
	return Outline.outline(_host)


## Every beat in document order, flattened through groups, each with the scene, block, and snippet it's in and
## its static data: the linear view of get_outline().
func get_beat_sequence() -> Array:
	return Outline.beat_sequence(_host)


## Every cast member the project declares, in authored order.
func get_cast() -> Array:
	return Outline.project_cast(_host)


## A scene's cast: the character ID of every speaker with a line anywhere in it (a choice prompt's too),
## deduped, in first-appearance order. Who can speak there, not who a given playthrough heard. Empty for an
## unknown ref or a scene with no dialogue.
func cast_for_scene(scene_ref: String) -> Array:
	return Outline.cast_for_scene(_host, scene_ref)


## One block's cast, by scene and block ref (id or gameId).
func cast_for_block(scene_ref: String, block_ref: String) -> Array:
	return Outline.cast_for_block(_host, scene_ref, block_ref)


## A beat's accumulated tags (its own and every ancestor's), the same value its step carries. Empty for an
## unknown id or a beat with no tags anywhere up the chain.
func tags_for_beat(beat_id: String) -> Array:
	return BundleIndex.tags_of(_host, beat_id)


## A scene's own tags, by internal id or gameId address. A copy, as every tag list handed out is.
func tags_for_scene(scene_ref: String) -> Array:
	return Outline.tags_for_scene(_host, scene_ref)


## A block's accumulated tags (the scene's and its own), by scene and block ref (id or gameId).
func tags_for_block(scene_ref: String, block_ref: String) -> Array:
	return Outline.tags_for_block(_host, scene_ref, block_ref)


## A scene's own gameData, by internal id or gameId address: the raw overrides, as a beat's step carries its
## own, not merged with the project's declared field defaults (fill those in with
## PatterBundle.effective_game_data(PatterBundle.game_data_fields(bundle, "scene"), ...)). Not inherited by the
## scene's blocks. A fresh copy; empty when the scene sets none or the ref doesn't resolve.
func game_data_for_scene(scene_ref: String) -> Dictionary:
	return Outline.game_data_for_scene(_host, scene_ref)


## A block's own gameData, by scene and block ref (id or gameId). Raw overrides, like game_data_for_scene():
## the scene's aren't folded in.
func game_data_for_block(scene_ref: String, block_ref: String) -> Dictionary:
	return Outline.game_data_for_block(_host, scene_ref, block_ref)


## A scene's own Patter extension values, by internal id or gameId address, by extension id: raw, as the
## bundle carries them (fill in the defaults with PatterBundle.effective_game_data(PatterBundle.extension_decls(
## bundle, id, "scene"), ...)). Not inherited by the scene's blocks. A fresh copy; empty when it has none or
## the ref doesn't resolve.
func extensions_for_scene(scene_ref: String) -> Dictionary:
	return Outline.extensions_for_scene(_host, scene_ref)


## A block's own Patter extension values, by scene and block ref (id or gameId). The scene's aren't folded in.
func extensions_for_block(scene_ref: String, block_ref: String) -> Dictionary:
	return Outline.extensions_for_block(_host, scene_ref, block_ref)


## A snippet's own Patter extension values, by snippet id. Empty when it has none, the id is unknown, or it
## names a node that isn't a snippet.
func extensions_for_snippet(snippet_id: String) -> Dictionary:
	return Outline.extensions_for_snippet(_host, snippet_id)


# -- Properties --------------------------------------------------------------

## Read a shared property by ref: a `@patter` global, a host scope, or any scope another engine registered in
## the game's registry. `@scene` refs are refused (push_error, null): they're a flow's.
func get_property(ref: String):
	var sp := Addresses.split_host_ref(_host, ref)
	if sp[0] == "scene":
		push_error(Properties.scene_on_engine(ref))
		return null
	return _host.registry.get_value(sp[0], sp[1])


## Write a shared property by ref, as the game: a host declaration's "writable": false is the story's promise
## not to write the value, never a lock on the game that owns it.
##
## Returns "" when the value was written, else why it was refused (also push_error'd), with nothing changed: a
## value that doesn't fit the property's declaration, a name the content doesn't declare in @patter or a scope
## it declares, an @scene ref (those are a flow's), or a write the registry turns down. A scope that declares
## no names takes anything; another engine's scope is that engine's to check.
func set_property(ref: String, value) -> String:
	var sp := Addresses.split_host_ref(_host, ref)
	if sp[0] == "scene":
		var msg := Properties.scene_on_engine(ref)
		push_error(msg)
		return msg
	var unfit := Properties.check_host_write(_host, sp[0], sp[1], value, "")
	if unfit != "":
		push_error(unfit)
		return unfit
	return Properties.write_registry(_host, sp[0], sp[1], value, true)


## The position of `value` on the ladder of the quality `ref` names (@patter or a host scope such as @world),
## or -1 when it isn't one of the stages. A ref that isn't a quality is push_error'd, and gives -1. @scene
## qualities are read on a flow.
func stage_index(ref: String, value) -> int:
	return Properties.stage_index(_ladder_of(ref), value)


## -1, 0 or 1 as stage `a` is below, at or above stage `b` on that ladder, the order a condition compares them
## in; an EvalError when either isn't a stage, or `ref` isn't a quality.
func compare_stages(ref: String, a, b) -> Variant:
	return Properties.compare_stages(ref, _ladder_of(ref), a, b)


## The stage after `value` on that ladder, staying on the top rung, as advance() does; an EvalError when
## `value` isn't a stage, or `ref` isn't a quality.
func next_stage(ref: String, value) -> Variant:
	return Properties.next_stage(ref, _ladder_of(ref), value)


## The ladder of a quality outside any flow: a @patter global's, or another scope's. @scene is refused.
func _ladder_of(ref: String):
	var sp := Addresses.split_host_ref(_host, ref)
	if sp[0] == "scene":
		push_error("'%s': @scene properties are scene-scoped - read them on a Flow" % ref)
		return null
	var registry_qualities = null if sp[0] == "patter" else _host.registry.to_eval_context().get("qualities")
	return Properties.ladder_of(_host, ref, sp, "", registry_qualities)


## The shared @patter properties, for a live inspector: @wildwinter/scoperegistry's property row, {"name" (as
## declared), "path" ("@patter.<name>", what get_property and set_property take), "type", "values"? and
## "stages"? (where the declaration has them), "value", "default", "writable"}.
func list_properties() -> Array:
	var rows: Array = []
	for d in _host.patter_shared_decls:
		var nm: String = str(d["name"])
		var row := {"name": nm, "path": "@patter." + nm, "type": d.get("type", "boolean")}
		if d.has("values"):
			row["values"] = d["values"]
		if d.has("stages"):
			row["stages"] = d["stages"]
		row["value"] = _host.patter_bag.get_value(nm.to_lower())   # the bag keys it folded
		row["default"] = PatterBundle.prop_default(d)
		row["writable"] = d.get("writable", true)
		rows.append(row)
	return rows


## The shared bags, with the path each answers to in a log: the @patter globals, and one per scene for the
## shared @scene props, which a log names by scene ("@scene:<sceneId>.") where a flow addresses them as
## "@scene.". What a state logger mounts. load_game() replaces every bag, so list them again after a load.
func list_bags() -> Array:
	var mounts: Array = [{"bag": _host.patter_bag}]
	for sid in _host.shared_scene_bags:
		mounts.append({"bag": _host.shared_scene_bags[sid], "path_prefix": "@scene:%s." % sid})
	return mounts


## How many times each node has been entered across every flow, by node id: the shared count. A copy.
func get_visit_counts() -> Dictionary:
	return _host.shared_visits.duplicate()


# -- Checkpoints -------------------------------------------------------------

## Open a checkpoint: from here until rollback() or commit(), the engine keeps what it needs to undo every
## change the story makes. rollback() puts the game back as it was at the checkpoint: property values (every
## scope, a host's @world included, written back through the game), visit counts, shuffle and sequence
## positions, @scene bags made since, every flow's cursor and PRNG, and any flow opened since (closed and
## forgotten). commit() keeps everything and stops recording.
##
## The use is asking "would this say anything?" without consequences: move a flow to an address, advance it,
## and roll back if it had nothing to give.
##
## One checkpoint at a time: a second is refused (push_error, null). Inside one, the calls that replace or drop
## flows or their bags wholesale (reset, load_game, hot_swap, close_flow, open_flow on the name of an open
## flow, restore_flow, and a flow's own reset and restore) are refused the same way. Not undone: trace and log
## events already emitted, and draws from a custom "rng" the game supplied.
func checkpoint() -> Checkpoint:
	if _host.journal != null:
		push_error("a checkpoint is already open: roll it back or commit it first")
		return null
	var journal := Journal.open_journal()
	_host.journal = journal
	return Checkpoint.new(journal)


## Undo everything since checkpoint(), and close it.
func rollback(cp: Checkpoint) -> void:
	if _end_checkpoint(cp):
		Journal.roll_back(cp.journal)
		Journal.forget_journal(cp.journal)


## Keep everything since checkpoint(), and close it.
func commit(cp: Checkpoint) -> void:
	if _end_checkpoint(cp):
		Journal.forget_journal(cp.journal)


## True while a checkpoint is open.
func in_checkpoint() -> bool:
	return _host.journal != null


## An engine dropped with a checkpoint still open lets the checkpoint go with it. Its undo steps hold the flows,
## each flow holds the host, and the host holds the journal: a loop reference counting never frees.
func _notification(what: int) -> void:
	if what == NOTIFICATION_PREDELETE and _host != null and _host.journal != null:
		Journal.forget_journal(_host.journal)
		_host.journal = null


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


# -- Saving and loading --------------------------------------------------------

## Snapshot the game's non-property state: visit counts, shared selector cursors, and every open flow's cursor
## and PRNG. Property values are the registry's: a standalone engine (one that made its own registry) carries
## them here under "registry"; a game that passed a registry saves it once itself (registry.save()), beside
## each engine's save_game(). PatterSave wraps it in an envelope.
func save_game() -> Dictionary:
	var flows := {}
	for id in _flows.keys():
		flows[id] = _flows[id].snapshot()
	var out := {"version": SAVE_VERSION}
	if _host.owns_registry:
		out["registry"] = _host.registry.save()
	out["sharedVisits"] = _host.shared_visits.duplicate(true)
	out["sharedSelectors"] = SaveState.serialise_selectors(_host.shared_selectors)
	out["flows"] = flows
	return out


## Restore a save_game(): visit counts, shared selector cursors, and every flow. A save that carries property
## values (a standalone engine's) has them loaded into the registry here; otherwise the game loads its registry
## itself, before or after this call, since the restored flows claim their values as they register. A flow
## whose saved place has gone from this build resumes at the nearest safe point, reported ("save").
##
## Returns false (with push_error, and nothing changed) for a save version this engine can't read (exactly 3
## or 4), a save with no "flows" object, or when the content names another engine's scope that nothing on this
## registry registered. Everything a load reads is checked before anything changes.
func load_game(save: Dictionary) -> bool:
	if _refused_in_checkpoint("load_game"):
		return false
	var unreadable := SaveState.check_save(save)
	if unreadable != "":
		push_error(unreadable)
		return false
	if _refused_unready("load_game"):
		return false
	var saved_flows: Dictionary = save["flows"]
	_hand_back_for_load(saved_flows)
	_load_registry_values(save.get("registry"))
	_load_shared_counters(save)
	for id in saved_flows:
		_restore_into(str(id), saved_flows[id])
	_host.report_refits()
	return true


## Flows the save doesn't have are over, and their bags go. The rest, and the shared @scene bags, are handed
## back to the registry with their values: what a game that loaded its registry first has just laid the save's
## values over.
func _hand_back_for_load(saved_flows: Dictionary) -> void:
	for id in _flows:
		_flows[id].release_bags(saved_flows.has(id))
		_flows[id].close()
	_flows = {}
	_drop_shared_scene_bags(true)


## The engine's own registry takes a save's values wholesale. A game's registry may hold values loaded for
## other engines, still waiting to be claimed: add to those, never replace them.
func _load_registry_values(values) -> void:
	if not (values is Dictionary):
		return
	if _host.owns_registry:
		_host.registry.load(values, {"refit": true})
	else:
		_host.registry.load(values, {"keep_parked": true, "refit": true})


func _load_shared_counters(save: Dictionary) -> void:
	var visits = save.get("sharedVisits")
	_host.shared_visits = (visits as Dictionary).duplicate(true) if visits is Dictionary else {}
	_host.shared_selectors = SaveState.deserialise_selectors(save.get("sharedSelectors"))


## A new flow restored from `snap` and registered under `id`.
func _restore_into(id: String, snap: Dictionary) -> PatterFlow:
	var flow := _new_flow(id, float(_default_seed))
	flow.restore(snap)
	_flows[id] = flow
	return flow


## "" when `version` is one a load reads, else the refusal, naming `what` (a save, or a flow state).
static func _version_refusal(what: String, version) -> String:
	return SaveState.version_refusal(what, version)


## Take flow `id` out of the engine as plain data, to put back later with restore_flow(): its snapshot, a
## "version", and its own property values without its id ("scopes" and "sceneBags"), so it can come back under
## another. Shared state isn't in it. Doesn't close the flow: close it with close_flow() after capturing, since
## closing drops its values. Allowed while a checkpoint is open. {} (with push_error) when no flow of that id
## is open.
func capture_flow(id: String) -> Dictionary:
	var flow: PatterFlow = _flows.get(id)
	if flow == null:
		push_error("no open flow '%s' to capture" % id)
		return {}
	var out := {"version": SAVE_VERSION}
	out.merge(flow.snapshot())
	out.merge(Keys.flow_values_from(id, _host.registry.save()))
	return out


## Open flow `id` from a capture_flow() state, the per-flow half of load_game(): its values go into the
## registry, and the flow is restored as a load restores one. `id` needn't be the id it was captured from.
## Against an edited bundle it finds its place by id, as a load does.
##
## Returns the flow, or null (with push_error, and nothing changed) while a checkpoint is open, for a state
## version this engine can't read, a state with no cursor, when a flow of that id is open, or when the content
## names another engine's scope that nothing on this registry registered. Everything it reads is checked before
## anything changes.
func restore_flow(id: String, state: Dictionary) -> PatterFlow:
	if _refused_in_checkpoint("restore_flow"):
		return null
	var unreadable := SaveState.check_flow_state(state)
	if unreadable != "":
		push_error(unreadable)
		return null
	if _flows.has(id):
		push_error("a flow '%s' is already open; close it before restoring another under that id" % id)
		return null
	if _refused_unready("restore_flow"):
		return null
	# Anything a load left waiting under this id belonged to a flow that has gone, as when a flow starts. Then
	# the state's values, added to whatever else the registry holds, never replacing it.
	_host.registry.discard_parked(Keys.flow(id))
	_host.registry.load(Keys.flow_sections(id, state), {"keep_parked": true, "refit": true})
	var flow := _restore_into(id, state)
	_host.report_refits()
	return flow


# -- The decision log ----------------------------------------------------------

## The run's decisions, in order, each naming the flow it happened in. Empty unless the engine was made with
## {"log": true}. A flow's own log has its entries alone; this is where a story spanning several flows reads as
## one sequence.
func log() -> Array:
	return _engine_log


## Drop the retained entries. `seq` doesn't restart, so two reads either side of a clear agree on order.
func clear_log() -> void:
	_engine_log.clear()


## A live tap on the run's decisions, for tooling that wants them as they happen: `handler` is called with the
## flow id and the entry, with the log on or off. Returns its own unsubscribe, a Callable taking no arguments.
func on_trace(handler: Callable) -> Callable:
	var host = _host
	var handler_id: int = host.next_trace_handler
	host.next_trace_handler += 1
	host.trace_handlers.append([handler_id, handler])
	host.tracing = true
	# A static function with the data bound, never a lambda: a game may keep this until it quits.
	return _off_trace.bind(host, handler_id)


## on_trace's unsubscribe: drop the handler, and stop building entries if nothing else takes them.
static func _off_trace(host, handler_id: int) -> void:
	for i in range(host.trace_handlers.size() - 1, -1, -1):
		if host.trace_handlers[i][0] == handler_id:
			host.trace_handlers.remove_at(i)
	host.tracing = host.log_enabled or not host.trace_handlers.is_empty()
