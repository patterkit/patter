# PatterWorld: a ready-made store for the game's @world, as a node you add in the editor. Bind it as the
# "world" host scope:
#
#   @export var world: PatterWorld                         # drag the scene's Patter World in
#   var engine := PatterEngine.new(bundle, {"host_scopes": {"world": world}})
#   world.set_value("hasKey", true)                        # the story's "if @world.hasKey" sees it
#   world.changed.connect(_on_world_changed)               # and the game hears the story's writes
#
# A bound world is an external scope: the engine reads and writes it through this node and never saves it,
# so the values are the game's. A name it hasn't set reads as its declared default. Names match
# case-insensitively, as the compiler folds every reference; names() keeps the spelling first written.
#
# To keep the state elsewhere, subclass it and override get_property and set_property, or bind any object
# with those two methods. The engine keeps Callables to them, so the node must outlive the engines it's bound to.
#
# set_read_only is the game's policy (a name the story may read but not write), distinct from a declaration's
# `writable: false`, the story's promise. set_property answers a refused write with the reason, which the
# engine reports as a failed effect. The game's own set_value is bound by neither.
class_name PatterWorld
extends Node

## Fired on every change: the host's own set_value (from_story false) and every write that comes
## through the engine, a story's effect or the engine's set_property (from_story true).
signal changed(name: String, value: Variant, from_story: bool)

## Folded name -> value, in first-set order (Dictionaries keep insertion order).
var _values: Dictionary = {}
## Folded name -> the name as first written, for names().
var _written: Dictionary = {}
## Folded names the story may read but not write.
var _read_only: Dictionary = {}


# --- the host's side (never refused) ------------------------------------------------------------

## Set a value. A bool, a number, a String, or flags (an Array of Strings), as the declaration says.
func set_value(name: String, value: Variant) -> void:
	_put(name, value)
	changed.emit(name, value, false)


## The value set for `name`, or null when it's unset.
func get_value(name: String) -> Variant:
	return _values.get(name.to_lower())


func has_value(name: String) -> bool:
	return _values.has(name.to_lower())


## Every name with a value, in first-set order, as first written.
func names() -> PackedStringArray:
	return PackedStringArray(_written.values())


## Refuse the story's writes to `name` (the game's alone: a clock, a flag the story only reads). The
## host's own set_value still lands.
func set_read_only(name: String, read_only: bool) -> void:
	if read_only:
		_read_only[name.to_lower()] = true
	else:
		_read_only.erase(name.to_lower())


func is_read_only(name: String) -> bool:
	return _read_only.has(name.to_lower())


# --- the story's side (what the engine calls; override to read the game's own state) -------------

## A read; null when unset, and the engine then reads the name's declared default. The registry hands
## names lower-cased.
func get_property(name: String) -> Variant:
	return get_value(name)


## A write through the engine. Returns "" when it landed, else why it was refused (nothing lands, nothing
## fires): the game made the name read-only and the write would change it. The engine reports a refusal
## to its on_error as a failed effect. A write of the value it already holds, which a checkpoint's rollback
## makes, passes quietly. An override may return nothing (void), which the engine takes as landed: the
## return is left untyped so an override declared `-> void` still matches.
func set_property(name: String, value: Variant):
	var key := name.to_lower()
	if _read_only.has(key):
		if _values.has(key) and _same(_values[key], value):
			return ""
		return "@world.%s is the game's alone: a story tried to set it" % name
	_put(name, value)
	changed.emit(name, value, true)
	return ""


func _put(name: String, value: Variant) -> void:
	var key := name.to_lower()
	if not _written.has(key):
		_written[key] = name
	_values[key] = value


## Equal values, a number of either kind equal to the other (GDScript refuses == across some types).
static func _same(a: Variant, b: Variant) -> bool:
	var numeric := [TYPE_INT, TYPE_FLOAT]
	if numeric.has(typeof(a)) and numeric.has(typeof(b)):
		return float(a) == float(b)
	return typeof(a) == typeof(b) and a == b
