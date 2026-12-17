# Checkpoints. While one is open, each piece of state records how to undo its own change in the journal
# (a value, a count, a cursor), never a copy of everything, so a checkpoint costs what the steps inside it do.
# Every helper here does nothing when no checkpoint is open (`journal` is null).
#
# An undo step is kept until the checkpoint closes, so it's always a static function or an object's method
# with its data bound, never a lambda: a kept lambda can abort a .NET game as it quits (godotengine/godot#122532).
#
# The journal: {"undo": [Callable, ...] run newest first, "flows": {PatterFlow: true} whose cursor is already
# recorded (or opened inside the checkpoint), "opened": {PatterFlow: true} opened inside it, "selectors":
# {group id: true} shared selector cursors already copied, "flow_selectors": {PatterFlow: {group id: true}}
# each flow's own selector cursors already copied}.
extends RefCounted


static func open_journal() -> Dictionary:
	return {"undo": [], "flows": {}, "opened": {}, "selectors": {}, "flow_selectors": {}}


## Run every undo, newest first.
static func roll_back(journal: Dictionary) -> void:
	var undo: Array = journal["undo"]
	for i in range(undo.size() - 1, -1, -1):
		var c: Callable = undo[i]
		if c.is_valid():   # invalid only when the flow that recorded it is gone, and its state with it
			c.call()


## Let go of what a closed checkpoint recorded, so a handle the game keeps holds nothing.
static func forget_journal(journal: Dictionary) -> void:
	for k in ["undo", "flows", "opened", "selectors", "flow_selectors"]:
		journal[k].clear()


## Record how to undo a change.
static func on_rollback(journal, undo: Callable) -> void:
	if journal != null:
		journal["undo"].append(undo)


## Before a write to `bag`, record how to put back its current value of `name` (nothing when it has none).
static func record_bag_value(journal, bag, name: String) -> void:
	if journal == null or bag == null:
		return
	var prev = bag.get_value(name)
	if prev != null:
		journal["undo"].append(_set_bag_value.bind(bag, name, prev))


static func _set_bag_value(bag, name: String, prev) -> void:
	bag.set_value(name, prev)


## Before a change to `map`, record how to put back its entry for `key` (or remove it, if it has none).
static func record_map_entry(journal, map: Dictionary, key) -> void:
	if journal != null:
		journal["undo"].append(put_back.bind(map, key, map.get(key)))


## Put `key` in `map` back to `was`, or remove it when it was absent (null).
static func put_back(map: Dictionary, key, was) -> void:
	if was == null:
		map.erase(key)
	else:
		map[key] = was


## A flow opened inside the checkpoint: it needs no snapshot, and its bags may be made and dropped freely.
## `undo`, when given, is how a rollback forgets it.
static func record_opened_flow(journal, flow, undo := Callable()) -> void:
	if journal == null:
		return
	journal["flows"][flow] = true
	journal["opened"][flow] = true
	if undo.is_valid():
		journal["undo"].append(undo)


## The selector cursors the checkpoint has already copied: the shared ones, or `flow`'s own.
static func copied_selectors(journal: Dictionary, flow, shared: bool) -> Dictionary:
	if shared:
		return journal["selectors"]
	if not journal["flow_selectors"].has(flow):
		journal["flow_selectors"][flow] = {}
	return journal["flow_selectors"][flow]
