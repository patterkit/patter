# PatterStateLogger: this addon's name for the shared state logger (vendored as expr/state_logger.gd), plus
# the two Patterplay-shaped pieces the kernel asks for, and log_step, this product's own. Property writes are
# pushed from each bag's audit hook as they land; only the visit counts, which have no hook, are diffed on
# capture(). The path scheme (`@patter.x`, `@scene:scene.x`, `visit:nodeId`, `flowId/...`) and the line
# format (`tag path: from -> to`, `<unset>` for missing) are the same on every runtime.
#
#   var logger := PatterStateLogger.new(engine)          # sink defaults to print
#   var step = flow.advance()
#   logger.log_step(step)
#   logger.capture()                                     # visit counts; writes logged already
class_name PatterStateLogger
extends "res://addons/patterplay/runtime/expr/state_logger.gd"

var _engine


func _init(engine, sink: Callable = Callable(), label: String = "") -> void:
	_engine = engine
	var opts := {"label": "[%s] " % label if label != "" else ""}
	if sink.is_valid():
		opts["sink"] = sink
	# Re-read on every capture: open_flow and load_game both replace bags, and the core
	# re-mounts whatever it is handed. Static functions with the engine bound, never lambdas: the core
	# keeps both for the logger's life, and in Godot's .NET build a kept lambda aborts the process on
	# quit (godotengine/godot#122532).
	super._init(_all_mounts.bind(engine), _visit_state.bind(engine), opts)


## Every bag the engine and its flows hold, with the path each answers to in a log.
static func _all_mounts(engine) -> Array:
	var mounts: Array = engine.list_bags()
	for f in engine.flows():
		mounts.append_array(f.list_bags())
	return mounts


## Flatten the engine's whole-game state into a path -> value map (shared scopes + every live flow).
## It reads the same mounts the logger does, so the two agree on the path space. A bag loaded into the
## registry but not yet claimed (a scene no flow has re-entered since a load) appears once it is.
static func snapshot_state(engine) -> Dictionary:
	var out := {}
	for m in _all_mounts(engine):
		var bag = m["bag"]
		var prefix: String = str(m.get("path_prefix", bag.path_prefix))
		var values: Dictionary = bag.save()
		for name in values:
			out["%s%s" % [prefix, name]] = values[name]
	out.merge(_visit_state(engine), true)
	return out


## The visit counts, which live in no bag and so have no audit hook: the core diffs these on capture().
static func _visit_state(engine) -> Dictionary:
	var out := {}
	var shared: Dictionary = engine.get_visit_counts()
	for id in shared:
		out["visit:%s" % id] = shared[id]
	for flow in engine.flows():
		var own: Dictionary = flow.get_visit_counts()
		for id in own:
			out["%s/visit:%s" % [flow.id, id]] = own[id]
	return out


## The current flattened state (no logging): the whole game, off the save envelope.
func snapshot() -> Dictionary:
	return PatterStateLogger.snapshot_state(_engine)


## Trace one played step (line / text / game-event / choice / end), including any gameData.
func log_step(step: Dictionary) -> void:
	_sink.call(_label + _describe(step))


static func _describe(step: Dictionary) -> String:
	var data := ""
	if step.has("gameData") and not (step["gameData"] as Dictionary).is_empty():
		data = " gameData=%s" % JSON.stringify(step["gameData"])
	match step.get("type", ""):
		"line":
			return "line %s: %s%s" % [step.get("character", "?"), JSON.stringify(step.get("text", "")), data]
		"text":
			return "text: %s%s" % [JSON.stringify(step.get("text", "")), data]
		"gameEvent":
			return "game event %s%s" % [step.get("id", ""), data]
		"choice":
			var n: int = (step.get("options", []) as Array).size()
			return "choice (%d option%s)" % [n, "" if n == 1 else "s"]
		"end":
			return "end"
	return str(step.get("type", "?"))
