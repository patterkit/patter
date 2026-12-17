# PatterFlow: one playable conversation. It has its own cursor, PRNG, visit counts, and selector cursors, and
# its own half of `@patter` and `@scene` (the not-shared properties); it shares everything else through the
# engine's FlowHost. advance() returns a step Dictionary (line, text, gameEvent, choice, or end), the shape
# the conformance corpus pins. docs/architecture.md describes how the pieces fit together.
class_name PatterFlow
extends RefCounted

const FlowHost := preload("res://addons/patterplay/runtime/flow_host.gd")
const Addresses := preload("res://addons/patterplay/runtime/addresses.gd")
const BundleIndex := preload("res://addons/patterplay/runtime/bundle_index.gd")
const Checkpoint := preload("res://addons/patterplay/runtime/checkpoint.gd")
const Keys := preload("res://addons/patterplay/runtime/keys.gd")
const Properties := preload("res://addons/patterplay/runtime/properties.gd")
const SaveState := preload("res://addons/patterplay/runtime/save_state.gd")
const Scopes := preload("res://addons/patterplay/runtime/scopes.gd")
const Selectors := preload("res://addons/patterplay/runtime/selectors.gd")
const Steps := preload("res://addons/patterplay/runtime/steps.gd")

var id: String
var _host: FlowHost
var _local   # PatterPropertyBag: this flow's not-shared @patter half, registered under Keys.flow_globals
var _scene_bags: Dictionary = {}
## The registry keys this flow has registered (its globals and each scene bag), in order.
var _registered: Dictionary = {}
## The eval context's scopes are rebuilt from the registry only when its revision moves.
var _ctx_revision := -1
var _registry_qualities = null   # the registry context's quality lookup, or null when none
var _prng := PatterMulberry32.new(0)  # its `a` is the saved rngState

var _started := false
var _flow_ended := false
## The choice that last ran dry, while nothing has been delivered since: if the flow ends with it set, it
## ended because that choice ran dry. "" = none.
var _dry_choice := ""
## The choice whose running dry ended this flow, once it has (the end step's reason "ran-dry"); saved.
var _ran_dry := ""
## Closed by the engine: terminal, where an ENDED flow is only out of content and goto() revives it.
var _closed := false
var _current_scene_id := ""           # "" = none
## The continuation stack, of {"scene", "container", "index"}: each frame a position within a block's (or
## run group's) children. The top frame is the run in progress, lower ones are pending call returns.
var _stack: Array = []
var _active_snippet = null            # node Dictionary or null
var _beat_index := 0

## This flow's decision trace; see log(). `_seq` keeps counting across clear_log().
var _log: Array = []
var _seq := 0
## The pending choice, or null: {"group_id", "options": [{"id", "eligible", "gameData"?}] (what a save keeps),
## "by_id": {id: node}, "shown": {id: prompt or null} (each prompt as last delivered, for a replay to speak
## exactly what the player saw)}.
var _pending = null
var _pending_prompt_beat = null       # the chosen option's authored prompt beat still to replay, or null
var _pending_prompt_shown = null      # ...as the choice showed it; null only after a save that didn't carry it
var _pending_prompt_owner: String = "" # the option owning _pending_prompt_beat, found again across a save
var _selectors: Dictionary = {}
var _visit_counts: Dictionary = {}
var _eval_ctx: Dictionary
var _dialect: Dictionary = PatterDialect.dialect()
## Why the last advance() or choose() was refused, or "" when it wasn't: see last_error().
var _last_error := ""
## A steerer's answer was refused during the settle under way: the steerer is asked nothing more, and the
## settle stops at its next transition (see _steer_refuse).
var _steer_refused := false
## A steerer's refused answer that no advance() has reported yet (one refused while open_flow, choose(), or
## goto settled the flow). The next advance() reports it.
var _steer_error := ""


func _init(host: FlowHost, seed_value: float) -> void:
	_host = host
	_prng = PatterMulberry32.new(seed_value)
	_local = _fresh_local()   # registered by begin() / restore()
	# Every entry is a method Callable, never a lambda: a lambda reading a member holds this flow, and the
	# flow holds the context, so the flow would never be freed.
	_eval_ctx = {
		"scopes": {},   # filled from the registry by _context()
		"next_random": _rng,
		"visits": _own_visits,
		"patter_visits": _shared_visits,
		"qualities": _quality_ladder,
	}


# -- Starting, moving, and closing ---------------------------------------------

## Engine-only: begin this flow at a scene (empty: the project's start, else the first scene), and optionally
## a block within it. open_flow, and goto on an unstarted flow, begin here. A game calls reset().
func begin(scene_id: String = "", block_id: String = "") -> void:
	if _start_refused():
		return
	var start := _start_address(scene_id, block_id)
	# This flow's bags go, and so does anything a load left waiting for them.
	release_bags(false)
	_host.registry.discard_parked(Keys.flow(id))
	_mount_local()
	_reset_cursor()
	if _land(start[0], start[1]):
		_settle()


## With no address, the project's start when the bundle carries one (passed over when it names a scene or
## block the bundle doesn't have); else the address as given. [scene_id, block_id].
func _start_address(scene_id: String, block_id: String) -> Array:
	var start = _host.bundle.get("start")
	if scene_id != "" or block_id != "" or not (start is Dictionary) or not _host.bundle["scenes"].has(str(start.get("scene", ""))):
		return [scene_id, block_id]
	var start_scene := str(start["scene"])
	var start_block = start.get("block")
	if start_block != null and str(_host.block_index.get(str(start_block), "")) == start_scene:
		return [start_scene, str(start_block)]
	return [start_scene, ""]


## Everything a start clears: the cursor, visits, selector cursors, and a steerer refusal not yet reported.
func _reset_cursor() -> void:
	_selectors = {}
	_visit_counts = {}
	_stack = []
	_current_scene_id = ""
	_flow_ended = false
	_dry_choice = ""
	_ran_dry = ""
	_clear_place()
	_steer_error = ""
	_started = true


## Enter the start: a block, or a scene's first block (the bundle's first scene when none is named). False
## (with push_error) when it isn't there.
func _land(scene_id: String, block_id: String) -> bool:
	if block_id != "":
		if not _host.block_index.has(block_id):
			push_error("unknown block: " + block_id)
			return false
		var bsid: String = _host.block_index[block_id]
		_enter_scene(bsid)
		_stack.append({"scene": bsid, "container": block_id, "index": 0})
		_count_visit(block_id)
		return true
	var scenes: Dictionary = _host.bundle["scenes"]
	var sid := scene_id
	if sid == "" and not scenes.is_empty():
		sid = scenes.keys()[0]
	if not scenes.has(sid):
		push_error("unknown scene: " + sid)
		return false
	_enter_scene(sid)
	var blocks: Array = scenes[sid]["blocks"]
	if not blocks.is_empty():
		_stack.append({"scene": sid, "container": blocks[0]["id"], "index": 0})
		_count_visit(blocks[0]["id"])
	return true


## Forget everything in this flow and begin again: its own properties (the not-shared @patter globals and
## @scene props), cursor, call stack, selector cursors, visit counts, and anything waiting to be delivered.
## Shared state is untouched.
func reset(scene_id: String = "", block_id: String = "") -> void:
	begin(scene_id, block_id)


## Send this flow's cursor to an address, as an authored `go` jump would: the target scene's onEntry effects
## run, entering counts as a visit, and the call stack is replaced. `scene` and `block` are gameIds or
## internal ids; `block` is looked up within `scene`. "END" ends the flow.
##
## It takes effect at once: beats left in the snippet being delivered are abandoned, and a pending choice is
## dropped. A flow that never started starts here; one that ended resumes here. Returns false, leaving the
## cursor where it was, when the address doesn't resolve. It moves, never resets.
func goto(scene: String, block: String = "") -> bool:
	if _closed:
		return false
	_touch()
	if scene == "END":
		_started = true
		_clear_place()
		_flow_ended = true
		_stack = []
		_dry_choice = ""
		_ran_dry = ""   # the host ended it: "ended", whatever ran dry before
		return true
	# Both addresses resolve before any state changes, so a bad one moves nothing.
	var scene_id := Addresses.resolve_scene(_host, scene)
	if scene_id == "":
		return false
	var block_id: String = ""
	if block != "":
		block_id = Addresses.resolve_block(_host, scene_id, block)
		if block_id == "":
			return false
	if not _started:
		if _start_refused():
			return false
		begin(scene_id, block_id)
		return true
	_clear_place()
	_flow_ended = false
	_dry_choice = ""
	_ran_dry = ""
	_enter_target(block_id if block_id != "" else scene_id, "jump")
	_settle()
	return true


## Finish this flow for good. The engine calls it on a flow it drops (close_flow, reset, and re-opening a
## name). A closed flow is inert: advance() reports the end and goto() refuses, so a reference a game still
## holds can't change the shared world. Unlike ending, a close is never revived.
func close() -> void:
	release_bags(false)
	_closed = true
	_flow_ended = true
	_stack = []
	_clear_place()


## True once the engine has closed this flow.
func is_closed() -> bool:
	return _closed


## The scene the flow is in, or null before it enters one.
func current_scene():
	return null if _current_scene_id == "" else _current_scene_id


func is_ended() -> bool:
	return _flow_ended


# -- Playing -----------------------------------------------------------------

## Run until the next line, text, game event, choice, or the end of the flow. A refusal (the flow hasn't
## started, a jump to nowhere, a jump cycle, a steerer's bad answer) returns {"type": "end", "reason":
## "ended"} and says why in last_error().
func advance() -> Dictionary:
	_last_error = ""
	if _closed:
		return {"type": "end", "reason": "ended"}
	if not _started:
		_refuse("flow has not been started")
		return {"type": "end", "reason": "ended"}
	_touch()
	if _steer_error != "":
		# Refused as the flow last settled (in open_flow, choose(), or goto): this advance reports it.
		_last_error = _steer_error
		_steer_error = ""
		return {"type": "end", "reason": "ended"}
	if _pending_prompt_beat != null:
		return _deliver_prompt()
	_settle()
	if _last_error != "":
		_steer_error = ""   # reported by this advance, not held for the next
		return {"type": "end", "reason": "ended"}
	if not _flow_ended and _active_snippet == null and _pending == null:
		_flow_ended = true
	if _flow_ended:
		return _end_result()
	_dry_choice = ""   # a choice or a beat comes after it: play carried on past the dry choice
	if _pending != null:
		return {"type": "choice", "groupId": _pending["group_id"], "options": _offer()}
	var beat = _active_snippet.get("beats", [])[_beat_index]
	_beat_index += 1
	return Steps.step_of(_host, beat, interpolate)


## A replayed prompt is delivered first, before the chosen option's content.
func _deliver_prompt() -> Dictionary:
	var beat = _pending_prompt_beat
	var shown = _pending_prompt_shown
	_pending_prompt_beat = null
	_pending_prompt_shown = null
	_pending_prompt_owner = ""
	return Steps.replayed_step(_host, beat, shown, interpolate) if shown != null else Steps.step_of(_host, beat, interpolate)


## The end step. The first time a flow reports its end straight after a choice ran dry, that choice is why it
## ended: say so through on_error, once (kind "dry-choice").
func _end_result() -> Dictionary:
	if _dry_choice != "":
		var group := _dry_choice
		_dry_choice = ""
		_ran_dry = group
		_report({"flow": id, "kind": "dry-choice", "node": group,
			"message": "choice '%s' ran dry (no option left to take, and no fallback) with nothing after it, so the flow ended there" % group})
	return {"type": "end", "reason": "ran-dry" if _ran_dry != "" else "ended"}


## Advance until a choice or the end, collecting every beat played on the way: {"played": [step, ...],
## "stop": the choice or end step}. Always terminates: each advance() makes progress, or refuses a jump cycle.
func advance_to_stop() -> Dictionary:
	var played: Array = []
	while true:
		var r: Dictionary = advance()
		var t: String = r.get("type", "end")
		if t == "choice" or t == "end":
			return {"played": played, "stop": r}
		played.append(r)
	return {"played": played, "stop": {"type": "end", "reason": "ended"}}


## The step this flow would deliver for beat `beat_id` now, as advance() would give it: text in the active
## locale, interpolated against this flow's values (unless the project is voiced), captions applied, with its
## speaker, pause, Game Data, extension values, and tags. It doesn't move the flow, count a visit, or run an
## effect. null for an id that is neither a beat nor an option's prompt.
func step_for(beat_id: String):
	var beat = _host.beat_by_id.get(beat_id)
	return Steps.step_of(_host, beat, interpolate) if beat != null else null


## Why the last advance() or choose() was refused (also push_error'd), or "" when it wasn't. Set on a refusal
## and cleared by the next of those calls that succeeds. GDScript can't throw, so this is where the reason is.
func last_error() -> String:
	return _last_error


## Refuse the call under way: push_error the message and keep it for last_error().
func _refuse(message: String) -> void:
	_last_error = message
	push_error(message)


## Drive the cursor to the next stop: a beat ready on the active snippet, a pending choice, or the end. Runs
## onExit and jump seams and walks the block's run; a finished run returns to its caller or ends the flow.
func _settle() -> void:
	_steer_refused = false
	var transitions := 0
	while true:
		if _steer_refused:
			break   # a steerer's answer was refused: advance() says so, as a refused choose() does
		# Conditions can gate jumps, so validation can't rule out a jump cycle: one is a refusal, not a hang.
		transitions += 1
		if transitions > 10000:
			_refuse("flow did not settle after 10000 transitions - likely a jump cycle with no deliverable content")
			break
		if _flow_ended or _pending != null:
			break
		if _active_snippet != null:
			if _beat_index < _active_snippet.get("beats", []).size():
				break   # a beat is ready
			_leave_snippet()
			continue
		if _stack.is_empty():
			_flow_ended = true
			break
		_walk_run(_stack[_stack.size() - 1])
	_steer_refused = false   # a choice offered again outside a settle (a restore) asks the steerer afresh


## The active snippet has delivered every beat: run its onExit and follow its jump.
func _leave_snippet() -> void:
	var snippet: Dictionary = _active_snippet
	_run_effects(snippet.get("onExit", []), snippet["id"])
	_active_snippet = null
	_beat_index = 0
	_resolve_jump(snippet.get("jump"))


## One step of the run on top of the stack: skip the children whose condition doesn't hold, then enter the
## next one, or return to the caller when the run is done. The children skipped are traced, since "why didn't
## my line play?" is answered here.
func _walk_run(frame: Dictionary) -> void:
	if frame["scene"] != _current_scene_id:
		_current_scene_id = frame["scene"]   # a resumed scene: no reseed
	var children = BundleIndex.children_of(_host, frame["container"])
	if children == null:
		_stack.pop_back()   # the container has gone since the save
		return
	var from: int = frame["index"]
	while frame["index"] < children.size() and not _eligible(children[frame["index"]], "run"):
		frame["index"] += 1
	if _host.tracing and frame["index"] != from:
		var seen: Array = []
		for i in range(from, mini(frame["index"] + 1, children.size())):
			seen.append({"id": children[i]["id"], "eligible": i == frame["index"]})
		var picked_id = children[frame["index"]]["id"] if frame["index"] < children.size() else null
		_emit({"type": "select", "group": frame["container"], "selector": "run",
			"children": seen, "picked": picked_id})
	if frame["index"] >= children.size():
		_stack.pop_back()   # run done: back to the caller
		return
	var child = children[frame["index"]]
	frame["index"] += 1   # past it now: that's where an option's content gathers back to
	_enter_child(child)


## Set the current scene, count the entry, seed its `@scene` props, and run its onEntry (every entry).
func _enter_scene(scene_id: String) -> void:
	if not _host.bundle["scenes"].has(scene_id):
		push_error("unknown scene: " + scene_id)
		return
	var scene: Dictionary = _host.bundle["scenes"][scene_id]
	_current_scene_id = scene_id
	_count_visit(scene_id)
	_seed_scene(scene)
	_run_effects(scene.get("onEntry", []), scene_id)


## Play one child of the run. A snippet begins delivering. A `run` group pushes a nested run; a `choice` stops
## for the host; a branch or sequence picks one child and plays it, and picking nothing adds nothing.
func _enter_child(node: Dictionary) -> void:
	_count_visit(node["id"])
	if node.get("type", "") == "snippet":
		_begin_snippet(node)
		return
	var selector: String = node.get("selector", "run")
	if selector == "run":
		_stack.append({"scene": _current_scene_id, "container": node["id"], "index": 0})
		return
	if selector == "choice":
		_setup_choice(node)
		return
	var pick = _select_child(node)
	if pick != null:
		_enter_child(pick)


func _begin_snippet(snippet: Dictionary) -> void:
	_run_effects(snippet.get("onEnter", []), snippet["id"])
	_active_snippet = snippet
	_beat_index = 0


## No jump: the snippet falls through and the run carries on.
func _resolve_jump(jump) -> void:
	if jump == null:
		return
	_enter_target(jump["to"], "call" if jump.get("mode", "") == "call" else "jump")


## Go to a scene, a block, or END. A "call" pushes a frame, so the caller's run (already past its child)
## resumes after; a "jump" replaces the whole stack. END ends the flow whatever the stack holds.
func _enter_target(to: String, mode: String) -> void:
	if _host.tracing:
		_emit({"type": "jump", "to": to, "mode": mode})
	if to == "END":
		_flow_ended = true
		_stack = []
		return
	var scene_id := ""
	var container_id := ""
	if _host.bundle["scenes"].has(to):
		_enter_scene(to)
		var blocks: Array = _host.bundle["scenes"][to]["blocks"]
		if blocks.is_empty():
			if mode == "jump":
				_stack = []
			return   # an empty scene
		scene_id = to
		container_id = blocks[0]["id"]
	else:
		if not _host.block_index.has(to):
			_refuse("jump target not found: " + to)
			return
		var sid: String = _host.block_index[to]
		if sid != _current_scene_id:
			_enter_scene(sid)
		scene_id = sid
		container_id = to
	_count_visit(container_id)
	var frame := {"scene": scene_id, "container": container_id, "index": 0}
	if mode == "call":
		_stack.append(frame)
	else:
		_stack = [frame]


# -- Choices -----------------------------------------------------------------

## The options of the pending choice ([] when not at one), their prompts built in the language in use, as
## advance() delivers them. Re-readable, after loading a save for one.
func get_choices() -> Array:
	return _offer() if _pending != null else []


## Pick an eligible option by id; the next advance() runs it. A refusal (no choice pending, an unknown option,
## a greyed one) is push_error'd and kept for last_error(), and changes nothing.
func choose(option_id: String) -> void:
	_last_error = ""
	if _pending == null:
		_refuse("no choice is pending")
		return
	if not _pending["by_id"].has(option_id):
		_refuse("unknown choice option: " + option_id)
		return
	for o in _pending["options"]:
		if o["id"] == option_id and not o["eligible"]:
			_refuse("choice option is not eligible: " + option_id)
			return
	_touch()
	var choice: Dictionary = _pending
	var node: Dictionary = choice["by_id"][option_id]
	if _host.tracing:
		_emit({"type": "chose", "group": choice["group_id"], "option": option_id})
	_pending = null
	_queue_prompt_replay(choice, node)
	# The run is already past the choice group, so an option that ends without a jump carries on from there.
	_enter_child(node)


## With replay_prompt_on_choose, queue the chosen option's authored prompt, exactly as the choice showed it
## (the one prompt that doesn't follow a language change). A prompt borrowed from the option's first line
## isn't replayed, since that line is about to play anyway. A choice not delivered since a load shows its
## prompt as it would be now.
func _queue_prompt_replay(choice: Dictionary, node: Dictionary) -> void:
	var authored = Steps.authored_prompt_of(node) if _host.replay_prompt_on_choose else null
	var shown = null
	if authored != null:
		var was: Dictionary = choice["shown"]
		shown = was[node["id"]] if was.has(node["id"]) else Steps.prompt_of(_host, node, interpolate)
		if shown != null:
			shown = (shown as Dictionary).duplicate()
	_pending_prompt_beat = authored if authored != null and shown != null else null
	_pending_prompt_shown = shown if _pending_prompt_beat != null else null
	_pending_prompt_owner = node["id"] if _pending_prompt_beat != null else ""


## The pending choice's options as the game is handed them: each prompt built now (and remembered, for a
## replay to speak as shown), the game's own copy of each option's gameData, and its extension values.
func _offer() -> Array:
	var out: Array = []
	for o in _pending["options"]:
		var node: Dictionary = _pending["by_id"][o["id"]]
		var opt := {"id": o["id"], "eligible": o["eligible"]}
		var prompt = Steps.prompt_of(_host, node, interpolate)
		_pending["shown"][o["id"]] = prompt
		if prompt != null:
			opt["prompt"] = prompt
		if o.get("gameData") is Dictionary:
			opt["gameData"] = BundleIndex.copy_game_data(o["gameData"])
		BundleIndex.put_extensions(opt, node)
		out.append(opt)
	return out


## Reach a choice group. It's offered only when the player can take something; otherwise its eligible
## fallback plays, or with none the choice runs dry and the run carries on past it.
func _setup_choice(group: Dictionary) -> void:
	var found := _options_of(group)
	var options: Array = found["options"]
	if options.any(func(o): return o["eligible"]):
		# The offered set, greyed options too: "why is that greyed out" is asked of the moment it was built.
		if _host.tracing:
			var offered: Array = []
			for o in options:
				offered.append({"id": o["id"], "eligible": o["eligible"]})
			_emit({"type": "choice", "group": group["id"], "options": offered})
		_pending = {"group_id": group["id"], "options": options, "by_id": found["by_id"], "shown": {}}
		return
	for f in found["fallbacks"]:
		if _eligible(f, "fallback"):
			_enter_child(f)
			return
	_run_dry(group)


## A choice's options as they stand: {"options", "by_id", "fallbacks"}. A followed option is gone unless it's
## `sticky`; an ineligible one shows greyed unless it's `secretUntilEligible`. Fallbacks are never options.
## Each option is which it is and whether it can be taken: its prompt is built when the choice is delivered.
func _options_of(group: Dictionary) -> Dictionary:
	var options: Array = []
	var by_id: Dictionary = {}
	var fallbacks: Array = []
	for child in group.get("children", []):
		if child.get("fallback", false):
			fallbacks.append(child)
			continue
		if not child.get("sticky", false) and _visit_counts.get(child["id"], 0) >= 1:
			continue
		var elig := _eligible(child, "option")
		if not elig and child.get("secretUntilEligible", false):
			continue
		var opt := {"id": child["id"], "eligible": elig}
		if child.get("gameData") is Dictionary:
			opt["gameData"] = child["gameData"]
		options.append(opt)
		by_id[child["id"]] = child
	return {"options": options, "by_id": by_id, "fallbacks": fallbacks}


## A choice with nothing to take and no fallback: traced, heard live through on_dry_choice, and remembered as
## why the flow ended if it ends before anything else plays.
func _run_dry(group: Dictionary) -> void:
	if _host.tracing:
		_emit({"type": "dry", "group": group["id"]})
	var on_dry = _host.on_dry_choice
	if on_dry is Callable and (on_dry as Callable).is_valid():
		(on_dry as Callable).call(group["id"])
	_dry_choice = str(group["id"])


# -- Selectors (branch and sequence) -------------------------------------------

## Pick one child of a branch or sequence. Each child's condition is evaluated once, for both the trace's
## verdicts and the pick. A steerer, when set, is asked after the selector has run.
func _select_child(group: Dictionary):
	var eligible: Array = []
	var verdicts: Array = []
	for c in group.get("children", []):
		var ok := _holds(c)   # a pick is one steering point, so its children's conditions aren't asked as gates
		verdicts.append({"id": c["id"], "eligible": ok})
		if ok:
			eligible.append(c)
	var sel: String = group.get("selector", "")
	var o: Dictionary = group.get("options", {})
	var order: String = o.get("order", "sequential")
	var exhaust: String = o.get("exhaust", "once")
	var picked = null
	if not eligible.is_empty():
		var st := _selector_state(group)
		if sel == "branch":
			picked = eligible[0]
		elif sel == "sequence":
			if order == "shuffle":
				picked = Selectors.pick_shuffle(eligible, exhaust, st, _rng)
			elif order == "specificity":
				picked = Selectors.pick_specificity(eligible, exhaust, st, _rng, _spec_score)
			else:
				picked = Selectors.pick_sequential(eligible, exhaust, st)
		else:
			return null   # run and choice are handled in _enter_child
	# Asked even when nothing is eligible: a bake may want a child whose condition is false.
	if (sel == "branch" or sel == "sequence") and _steerer_has("pick"):
		picked = _steer_pick(group, sel, verdicts, picked)
	if _host.tracing:
		var ev := {"type": "select", "group": group["id"], "selector": sel if sel != "" else "default",
			"children": verdicts, "picked": picked["id"] if picked != null else null}
		if sel == "sequence":
			ev["order"] = order
			ev["exhaust"] = exhaust
		_emit(ev)
	return picked


## The steerer's answer to a pick, which replaces the selector's (it has already run, so its cursor moved). An
## answer that isn't a String, or names a child the group doesn't have, is refused (see _steer_refuse), and
## the selector's pick stands.
func _steer_pick(group: Dictionary, sel: String, verdicts: Array, picked):
	var fallback: String = picked["id"] if picked != null else ""
	var answer = _host.steer.pick({"flow": id, "group": group["id"], "selector": sel,
		"children": verdicts.duplicate(true), "default": fallback})
	if not (answer is String or answer is StringName):
		_steer_refuse("steer: pick for %s answered %s, not a child id or \"\"" % [group["id"], str(answer)])
		return picked
	var ans := str(answer)
	if ans == fallback:
		return picked
	var child = null
	if ans != "":
		for c in group.get("children", []):
			if c["id"] == ans:
				child = c
				break
		if child == null:
			_steer_refuse("steer: pick for %s answered \"%s\", which isn't one of its children" % [group["id"], ans])
			return picked
	if _host.tracing:
		_emit({"type": "steered", "node": group["id"], "kind": "pick", "default": fallback, "answer": ans})
	return child


## Whether the steerer is there, still asked in this settle, and has the method `m` (a method it doesn't have
## answers the point's default).
func _steerer_has(m: String) -> bool:
	var s = _host.steer
	return s != null and not _steer_refused and is_instance_valid(s) and (s as Object).has_method(m)


## Refuse a steerer's answer that isn't one, as choose() refuses an unknown id. The steerer is asked nothing
## more in this settle, which stops at its next transition, and the advance() under way returns the end.
## Refused while open_flow, choose(), or goto settled the flow, it's held for the next advance() to report.
func _steer_refuse(message: String) -> void:
	_steer_refused = true
	_steer_error = message
	_refuse(message)


## A group's cursor: shared across flows (`shared`) or this flow's own.
func _selector_state(group: Dictionary) -> Dictionary:
	var shared: bool = group.get("shared", false)
	var journal = _host.journal
	var copied = Checkpoint.copied_selectors(journal, self, shared) if journal != null else null
	return Selectors.cursor_for(_host.shared_selectors if shared else _selectors, group["id"], journal, copied)


## A child's Best-match score: 0 with no condition (the filler tier), else how many of its condition's parts
## are holding it true now.
func _spec_score(node: Dictionary) -> int:
	if not node.has("condition"):
		return 0
	var ctx := _context()
	var truthy := func(n: Array) -> bool: return PatterValues.truthy(_spec_atom(n, ctx, node))
	return PatterSpecificity.matched_specificity(node["condition"]["ast"], truthy)


## One part's value for Best-match scoring. The scorer walks every part, including an `or` branch eligibility
## never evaluated, so a part can fail here that didn't fail there: it scores as false, and is reported.
func _spec_atom(atom: Array, ctx: Dictionary, owner: Dictionary) -> Variant:
	var v = PatterExpr.evaluate(atom, ctx, _dialect)
	if PatterExpr.is_error(v):
		_report_error("best-match", owner["id"], owner["condition"], v.message)
		return false
	return v


# -- Properties --------------------------------------------------------------

## Read a property by ref: `@patter` or `@scene` (each routed by its `shared` flag), or another scope.
func get_property(ref: String):
	var sp := Addresses.split_host_ref(_host, ref)
	if sp[0] == "patter":
		return _patter_get(sp[1])
	if sp[0] == "scene":
		return _scene_get(sp[1])
	return _host.registry.get_value(sp[0], sp[1])


## Write a property by ref, as the game: a host declaration's "writable": false binds the story, not the game
## that owns the value. Returns "" when the value was written, else why it was refused (also push_error'd),
## with nothing changed: a value that doesn't fit the property's declaration, a name the content doesn't
## declare (an @scene name in the scene this flow is in), an @scene write before the flow has entered a
## scene, or a write the registry turns down.
func set_property(ref: String, value) -> String:
	return _write_property(ref, value, true)


## The position of `value` on the ladder of the quality `ref` names (@patter, @scene in the scene this flow
## is in, or a host scope), or -1 when it isn't one of the stages. A ref that isn't a quality is
## push_error'd, and gives -1.
func stage_index(ref: String, value) -> int:
	return Properties.stage_index(_ladder_of(ref), value)


## -1, 0 or 1 as stage `a` is below, at or above stage `b` on that ladder; an EvalError when either isn't a
## stage, or `ref` isn't a quality.
func compare_stages(ref: String, a, b) -> Variant:
	return Properties.compare_stages(ref, _ladder_of(ref), a, b)


## The stage after `value` on that ladder, staying on the top rung, as advance() does; an EvalError when
## `value` isn't a stage, or `ref` isn't a quality.
func next_stage(ref: String, value) -> Variant:
	return Properties.next_stage(ref, _ladder_of(ref), value)


func _ladder_of(ref: String):
	var sp := Addresses.split_host_ref(_host, ref)
	_context()   # the registry's quality lookup, for a scope another engine or the game declares
	return Properties.ladder_of(_host, ref, sp, _current_scene_id, _registry_qualities)


## The evaluator's quality channel: a property's stage ladder. `@scene` declarations belong to whichever scene
## the flow is in at the time.
func _quality_ladder(scope: String, name: String):
	return Properties.quality_ladder(_host, scope, name, _current_scene_id, _registry_qualities)


## The write itself. `as_game` says who is writing, which is all "writable": false cares about. Returns "" when
## the write landed, else why it was refused (nothing written): an effect that gets a refusal is a failed
## effect. Inside a checkpoint, each write records how to undo itself against the bag it lands in.
func _write_property(ref: String, value, as_game: bool) -> String:
	var sp := Addresses.split_host_ref(_host, ref)
	# The game's value must fit what the content declared; the story's own writes were checked as they compiled.
	if as_game and not (sp[0] == "scene" and _current_scene_id == ""):
		var unfit := Properties.check_host_write(_host, sp[0], sp[1], value, _current_scene_id)
		if unfit != "":
			push_error(unfit)
			return unfit
	if sp[0] == "patter":
		return _patter_set(sp[1], value)
	if sp[0] == "scene":
		if _current_scene_id == "":
			# Reads with no scene are graceful, but a write with nowhere to land is refused: push_error'd for
			# the game, a failed effect for the story.
			var msg := "'%s': the flow has not entered a scene yet" % ref
			if as_game:
				push_error(msg)
			return msg
		return _scene_set(sp[1], value)
	return Properties.write_registry(_host, sp[0], sp[1], value, as_game)


## This flow's merged `@patter` view: a shared global from the engine's bag, the rest from the flow's.
func _patter_get(n: String):
	if _host.patter_shared_names.has(n):
		return _host.patter_bag.get_value(n)
	return _local.get_value(n)


## Returns "" or the refusal, as _write_property does.
func _patter_set(n: String, v) -> String:
	var journal = _host.journal
	if _host.patter_shared_names.has(n):
		var prev = _host.patter_bag.get_value(n) if journal != null else null
		if prev != null:
			Checkpoint.on_rollback(journal, Callable(_host.registry, "set_value").bind("patter", n, prev))
		return _host.registry.set_value("patter", n, v)
	Checkpoint.record_bag_value(journal, _local, n)
	var change: Dictionary = _local.set_value(n, v)
	return str(change["error"]) if change.has("error") else ""


## This flow's `@scene` view, in the scene it's in now: null before it enters one.
func _scene_get(n: String):
	var bag = _scene_bag_for(n)
	# get_value, not get: Object.get(n) would look up the bag's MEMBER named n.
	return bag.get_value(n) if bag != null else null


## Returns "" or the refusal, as _write_property does.
func _scene_set(n: String, v) -> String:
	var bag = _scene_bag_for(n)
	Checkpoint.record_bag_value(_host.journal, bag, n)
	if bag != null:
		var change: Dictionary = bag.set_value(n, v)   # the engine's own write, so it notifies subscribers
		if change.has("error"):
			return str(change["error"])
	return ""


## Expand inline `{@ref}` slots against this flow's current values. For an IDs-only game that looked a string
## up in its own localisation: flow.interpolate(text).
func interpolate(text: String) -> String:
	return PatterInterp.expand(text, func(ref): return get_property(ref))


## Apply the project's caption rule to a string, whatever the captions setting: remove every cue between the
## project's delimiters and collapse the whitespace. For an IDs-only game with captions off:
## flow.strip_captions(flow.interpolate(text)). Embedded play does this for dialogue lines itself.
func strip_captions(text: String) -> String:
	return Steps.strip_captions_for(_host, text)


# -- Logs, visits, and bags ----------------------------------------------------

## This flow's own bags: its not-shared @patter half and its per-scene @scene props, each prefixed with the
## flow id so one path space holds every flow. The shared halves are the engine's list_bags.
func list_bags() -> Array:
	var mounts: Array = [{"bag": _local, "path_prefix": "%s/@patter." % id}]
	for sid in _scene_bags:
		mounts.append({"bag": _scene_bags[sid], "path_prefix": "%s/@scene:%s." % [id, sid]})
	return mounts


## This flow's decisions, in order. Empty unless the engine was made with {"log": true}. The engine's log
## carries the same events tagged with the flow.
func log() -> Array:
	return _log


## Drop the retained entries. `seq` keeps counting, so order survives a clear.
func clear_log() -> void:
	_log.clear()


## How many times this flow has entered each node, by node id. A copy.
func get_visit_counts() -> Dictionary:
	return _visit_counts.duplicate()


# -- Save and restore (engine-driven) ------------------------------------------

## Snapshot this flow's cursor, PRNG, visits, and selector cursors. Its properties are the registry's.
func snapshot() -> Dictionary:
	return SaveState.snapshot_of(_host, {
		"rng_state": _prng.a, "visits": _visit_counts, "flow_ended": _flow_ended, "ran_dry": _ran_dry,
		"current_scene_id": _current_scene_id, "stack": _stack, "active_snippet": _active_snippet,
		"beat_index": _beat_index, "pending": _pending, "pending_prompt_shown": _pending_prompt_shown,
		"pending_prompt_owner": _pending_prompt_owner, "selectors": _selectors,
	})


## Restore this flow from a snapshot: its cursor, PRNG, visits, and selector cursors. Its property values are
## the registry's and stay as they are (a load puts the saved ones there first). A place that has gone from
## the build resumes at the nearest safe point, reported through on_error ("save"). Refused (push_error,
## nothing changed) while a checkpoint is open.
func restore(snap: Dictionary) -> void:
	if _host.journal != null:
		push_error("a flow can't be restored while a checkpoint is open")
		return
	var drift := _restore_cursor(snap)
	# Register this flow's bags, each claiming the values the registry holds for it. Released keeping their
	# values, so a live flow restored in place keeps them. The scenes the cursor stands in are registered now;
	# any other scene's bag is claimed on entry.
	release_bags(true)
	_mount_local()
	var here := {}
	if _current_scene_id != "":
		here[_current_scene_id] = true
	for f in _stack:
		here[f["scene"]] = true
	for s in here:
		if _host.bundle["scenes"].has(s):
			_ensure_scene_bags(s)
	# Only now, with the values back, can a choice be offered again: its conditions read them.
	if not drift.is_empty():
		_report({"flow": id, "kind": "save", "node": drift["node"],
			"message": "the save's place has gone from this build: " + str(drift["instead"])})
		if drift.has("reoffer"):
			_setup_choice(drift["reoffer"])


## The cursor half of restore(), without touching the bags: the stack, the active snippet, the pending
## choice, and the pending prompt, in that order, each saying where the saved place had gone, if it had.
## Returns that drift, or {} when nothing had gone.
func _restore_cursor(snap: Dictionary) -> Dictionary:
	var c: Dictionary = snap["cursor"]
	# Through to_uint32: saves from older JS builds carry this state signed.
	_prng.a = PatterMulberry32.to_uint32(float(snap.get("rngState", 0)))
	_visit_counts = (snap.get("visits", {}) as Dictionary).duplicate(true)
	_started = true
	_flow_ended = bool(c.get("flowEnded", false))
	_dry_choice = ""
	var rd = c.get("ranDry")
	_ran_dry = str(rd) if _flow_ended and rd is String else ""
	var csid = c.get("currentSceneId")
	_current_scene_id = str(csid) if csid != null else ""

	var restored := SaveState.restore_stack(_host, c)
	_stack = restored["stack"]
	var drift: Dictionary = restored["drift"]
	var reoffered := drift.has("reoffer")   # the stack ends at a choice to offer again

	var snippet: Dictionary = {"snippet": null, "beat_index": 0, "drift": {}} if reoffered else SaveState.restore_active_snippet(_host, c)
	_active_snippet = snippet["snippet"]
	_beat_index = snippet["beat_index"]
	if not (snippet["drift"] as Dictionary).is_empty():
		drift = snippet["drift"]

	_selectors = SaveState.deserialise_selectors(c.get("selectors", {}))

	var choice: Dictionary = {"pending": null, "drift": {}} if reoffered else SaveState.restore_pending_choice(_host, c)
	_pending = choice["pending"]
	if not (choice["drift"] as Dictionary).is_empty():
		drift = choice["drift"]

	var prompt: Dictionary = {"beat": null, "shown": null, "owner": ""} if drift.has("reoffer") else SaveState.restore_pending_prompt(_host, c)
	_pending_prompt_beat = prompt["beat"]
	_pending_prompt_shown = prompt["shown"]
	_pending_prompt_owner = prompt["owner"]
	return drift


## Engine-only: remove every bag this flow registered. With `keep`, their values wait in the registry for the
## flow that replaces this one.
func release_bags(keep: bool) -> void:
	for key in _registered:
		if _host.registry.has(key):
			_host.registry.remove(key, {"keep": keep})
	_registered = {}
	_scene_bags = {}


# -- Evaluation, effects, and visits -------------------------------------------

## The eval context, its scopes refreshed if the registry's set of scopes has moved since: another engine
## registering `@story` after this flow opened must still be readable. Every other constituent resolves live.
## `@patter` and `@scene` each span a shared bag and this flow's, so the flow composes those two itself.
func _context() -> Dictionary:
	var reg = _host.registry
	if reg.revision != _ctx_revision:
		var base: Dictionary = reg.to_eval_context()
		var scopes: Dictionary = (base.get("scopes", {}) as Dictionary).duplicate()
		scopes["patter"] = _patter_get   # method Callables, not lambdas: see _init
		scopes["scene"] = _scene_get
		_eval_ctx["scopes"] = scopes
		_registry_qualities = base.get("qualities")
		_ctx_revision = reg.revision
	return _eval_ctx


## Run an effect list. `owner` is the snippet or scene it belongs to, for a report. An effect that fails (its
## value doesn't evaluate, or the write is refused) writes nothing and is reported, with no `write` entry, and
## the rest of the list still runs.
func _run_effects(effects: Array, owner: String) -> void:
	for e in effects:
		var v = _eval_expr(e["value"])
		if PatterExpr.is_error(v):
			_report_error("effect", owner, e["value"], v.message)
			continue
		var prev = get_property(e["target"]) if _host.tracing else null
		# The story writes: a read-only host property refuses it, and a refused write is a failed effect.
		var refused := _write_property(e["target"], v, false)
		if refused != "":
			_report_error("effect", owner, e["value"], refused)
			continue
		if _host.tracing:
			var ev := {"type": "write", "target": e["target"], "value": v}
			if prev != null:
				ev["prev"] = prev
			_emit(ev)


## Whether a node's condition holds. A condition that fails to evaluate counts as false, and is reported.
func _holds(node: Dictionary) -> bool:
	if not node.has("condition"):
		return true
	var v = _eval_expr(node["condition"])
	if PatterExpr.is_error(v):
		_report_error("condition", node["id"], node["condition"], v.message)
		return false
	return PatterValues.truthy(v)


## Whether a run's child, a choice's option, or a choice's fallback (`where`) is taken: its condition, unless a
## steerer answers otherwise (asked only for a node that has a condition). An answer that isn't a bool is
## refused (see _steer_refuse) and the condition's verdict stands.
func _eligible(node: Dictionary, where: String) -> bool:
	var verdict := _holds(node)
	if not node.has("condition") or not _steerer_has("gate"):
		return verdict
	var cond = node["condition"]
	var src = cond.get("src") if cond is Dictionary else null
	var answer = _host.steer.gate({"flow": id, "node": node["id"], "where": where,
		"source": str(src) if src != null else "", "default": verdict})
	if not (answer is bool):
		_steer_refuse("steer: gate for %s answered %s, not true or false" % [node["id"], str(answer)])
		return verdict
	if answer != verdict and _host.tracing:
		_emit({"type": "steered", "node": node["id"], "kind": "gate", "default": verdict, "answer": answer})
	return answer


func _eval_expr(expr: Dictionary):
	return PatterExpr.evaluate(expr["ast"], _context(), _dialect)


## Count an entry of a node, for this flow and across every flow.
func _count_visit(nid: String) -> void:
	var journal = _host.journal
	Checkpoint.record_map_entry(journal, _visit_counts, nid)
	Checkpoint.record_map_entry(journal, _host.shared_visits, nid)
	_visit_counts[nid] = _visit_counts.get(nid, 0) + 1
	_host.shared_visits[nid] = _host.shared_visits.get(nid, 0) + 1


func _own_visits(nid):
	return _visit_counts.get(nid, 0)


func _shared_visits(nid):
	return _host.shared_visits.get(nid, 0)


## The next float in [0, 1): the game's custom "rng", or this flow's own serialisable PRNG.
func _rng() -> float:
	var custom = _host.custom_rng
	if custom != null:
		return custom.call()
	return _prng.next()


# -- Reporting ---------------------------------------------------------------

## Report a content error the flow is playing through. `node` is the snippet, group, or option whose
## condition failed, or the snippet or scene owning the effect; `expr` the compiled expression, whose `src`
## rides along when the bundle carries it.
func _report_error(kind: String, node: String, expr, message: String) -> void:
	var err := {"flow": id, "kind": kind, "node": node, "message": message}
	if expr is Dictionary and expr.get("src") != null and str(expr["src"]) != "":
		err["source"] = str(expr["src"])
	_report(err)


## Report a problem this flow carried on past: to the game's on_error (see FlowHost.report), and to the log
## as a `diagnostic` entry.
func _report(err: Dictionary) -> void:
	_host.report(err)
	if not _host.tracing:
		return
	var ev := {"type": "diagnostic", "kind": err["kind"], "node": err["node"], "message": err["message"]}
	if err.has("source"):
		ev["source"] = err["source"]
	_emit(ev)


## Record one decision, on this flow's log and the engine's, and hand it to any on_trace handler. With
## nothing listening the entry is never built.
func _emit(event: Dictionary) -> void:
	if not _host.tracing:
		return
	var entry := event.duplicate()
	if _current_scene_id != "":
		entry["scene"] = _current_scene_id
	var wide := entry.duplicate()
	wide["flow"] = id
	if _host.log_enabled:
		entry["seq"] = _seq
		_seq += 1
		_log.append(entry)
		# The engine's log is the same Array the engine holds, appended to directly: a callback would close
		# over the engine (see flow_host.gd). Each entry names its flow.
		wide["seq"] = _host.engine_log_seq
		_host.engine_log_seq += 1
		_host.engine_log.append(wide)
	# A copy: a handler may unsubscribe itself, or another, while being called.
	for h in _host.trace_handlers.duplicate():
		h[1].call(id, wide)


# -- This flow's bags ----------------------------------------------------------

## A fresh, unregistered bag for the not-shared @patter globals.
func _fresh_local():
	return PatterPropertyBag.new(_host.patter_local_decls, {"path_prefix": "@patter."})


## Register a fresh globals bag under this flow's key; it claims any values waiting there.
func _mount_local() -> void:
	_local = _fresh_local()
	var key := Keys.flow_globals(id)
	if _host.registry.mount_owned(key, _local, {"owner": Keys.OWNER}) == "":
		_registered[key] = true
	_host.report_refits()


## The bag a `@scene` property of the current scene lives in (the shared one or this flow's), made if missing.
func _scene_bag_for(n: String):
	var s := _current_scene_id
	if s == "" or not _host.bundle["scenes"].has(s):
		return null
	_ensure_scene_bags(s)
	if _host.scene_shared_names.get(s, {}).has(n.to_lower()):
		return _host.shared_scene_bags.get(s)
	return _scene_bags.get(s)


## Make and register scene `s`'s shared bag and this flow's bag for it, if not made yet. A bag made here
## claims whatever values the registry holds for its key: that's how a loaded save reaches it.
func _ensure_scene_bags(s: String) -> void:
	var made_any := not _scene_bags.has(s) or not _host.shared_scene_bags.has(s)
	if not _scene_bags.has(s):
		_mount_flow_scene_bag(s)
	if not _host.shared_scene_bags.has(s):
		_mount_shared_scene_bag(s)
	if made_any:
		_host.report_refits()   # a bag that claimed refitted values says what was put back


## Inside a checkpoint a rollback unmakes the bag, so the scene seeds afresh on its next real entry; values the
## mount claimed go back to the registry rather than away.
func _mount_flow_scene_bag(s: String) -> void:
	var journal = _host.journal
	var bag = _scene_bag(s, false)
	var key := Keys.flow_scene(id, s)
	var mounted := Scopes.mount_claims(_host.registry, key, bag, journal != null)
	if mounted["refused"] == "":
		_registered[key] = true
	_scene_bags[s] = bag
	Checkpoint.on_rollback(journal, _unmount_flow_scene_bag.bind(s, bag, key, mounted["claimed"]))


func _unmount_flow_scene_bag(s: String, bag, key: String, claimed: bool) -> void:
	if not is_same(_scene_bags.get(s), bag):
		return   # already released with the flow
	if _host.registry.has(key):
		_host.registry.remove(key, {"keep": claimed})
	_registered.erase(key)
	_scene_bags.erase(s)


func _mount_shared_scene_bag(s: String) -> void:
	var journal = _host.journal
	var bag = _scene_bag(s, true)
	var mounted := Scopes.mount_claims(_host.registry, Keys.shared_scene(s), bag, journal != null)
	_host.shared_scene_bags[s] = bag
	Checkpoint.on_rollback(journal, _unmount_shared_scene_bag.bind(_host, s, bag, mounted["claimed"]))


## Static, with the host bound: the bag is the engine's, so its undo mustn't depend on this flow.
static func _unmount_shared_scene_bag(host: FlowHost, s: String, bag, claimed: bool) -> void:
	if not is_same(host.shared_scene_bags.get(s), bag):
		return   # already gone
	var key := Keys.shared_scene(s)
	if host.registry.has(key):
		host.registry.remove(key, {"keep": claimed})
	host.shared_scene_bags.erase(s)


## A fresh bag for scene `s`'s shared or not-shared props, seeded from their declared defaults.
func _scene_bag(s: String, shared: bool):
	var names: Dictionary = _host.scene_shared_names.get(s, {})
	var props: Array = _host.bundle["scenes"].get(s, {}).get("sceneProps", [])
	var decls := props.filter(func(d): return names.has(str(d["name"]).to_lower()) == shared)
	return PatterPropertyBag.new(decls, {"path_prefix": "@scene."})


## Seed a scene's `@scene` props on entry. Each bag is seeded with its defaults when it's made, and keeps its
## values after that, except for `temporary` props: back to their default on every entry.
func _seed_scene(scene: Dictionary) -> void:
	var shared: Dictionary = _host.scene_shared_names.get(scene["id"], {})
	_ensure_scene_bags(scene["id"])
	for decl in scene.get("sceneProps", []):
		if not decl.get("temporary", false):
			continue
		var name: String = str(decl["name"]).to_lower()
		var bag = _host.shared_scene_bags[scene["id"]] if shared.has(name) else _scene_bags[scene["id"]]
		Checkpoint.record_bag_value(_host.journal, bag, name)
		bag.set_value(name, PatterBundle.prop_default(decl))   # through set_value, so the reset is audited


# -- Checkpoint bookkeeping ----------------------------------------------------

## Drop everything waiting to be delivered: an open choice, and a chosen option's prompt still to be replayed.
## Every move that abandons the flow's place (start, goto, close) does this, so none leaves a stale prompt.
func _clear_pending() -> void:
	_pending = null
	_pending_prompt_beat = null
	_pending_prompt_shown = null
	_pending_prompt_owner = ""


## Abandon the flow's place: anything waiting to be delivered, and the rest of the snippet being delivered.
func _clear_place() -> void:
	_clear_pending()
	_active_snippet = null
	_beat_index = 0


## Starting resets this flow's property bags, which a rollback can't put back: only a flow opened inside the
## checkpoint may start in one. True (with push_error) when this start is refused.
func _start_refused() -> bool:
	var journal = _host.journal
	if journal == null or journal["opened"].has(self):
		return false
	push_error("a flow can't be started or reset while a checkpoint is open")
	return true


## Inside a checkpoint, the first change to this flow records its cursor and PRNG (a handful of fields and a
## copy of the call stack), so a rollback can put them back. Its visits, selector cursors, and property values
## record themselves change by change.
func _touch() -> void:
	var journal = _host.journal
	if journal == null or journal["flows"].has(self):
		return
	journal["flows"][self] = true
	var frames: Array = []
	for f in _stack:
		frames.append((f as Dictionary).duplicate())   # frames advance in place, so copy them
	journal["undo"].append(_put_cursor_back.bind([_prng.a, _started, _flow_ended, _current_scene_id,
		_active_snippet, _beat_index, _pending, _pending_prompt_beat, _pending_prompt_owner, frames, _pending_prompt_shown,
		_dry_choice, _ran_dry]))


## The undo of _touch(): the cursor fields and the stack as they were when the checkpoint first saw this flow.
func _put_cursor_back(c: Array) -> void:
	_prng.a = c[0]
	_started = c[1]
	_flow_ended = c[2]
	_current_scene_id = c[3]
	_active_snippet = c[4]
	_beat_index = c[5]
	_pending = c[6]
	_pending_prompt_beat = c[7]
	_pending_prompt_owner = c[8]
	_stack = c[9]
	_pending_prompt_shown = c[10]
	_dry_choice = c[11]
	_ran_dry = c[12]
