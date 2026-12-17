# Choosing a locale: the one rule the constructor, set_locale, replace_strings, and hot_swap all use.
extends RefCounted


## How a requested locale (a String, or null for none) resolves: {"locale" in use, "table" it reads (absent:
## every string falls back to the default locale, marked untranslated), "problem" to report when it isn't an
## exact match}. Case and `_` / `-` don't matter: an exact match, then the language alone ("fr" for "fr-FR"),
## then the bundle's default. "fr" never looks for "fr-FR". An IDs-only bundle takes the locale as given.
static func resolve_locale(bundle: Dictionary, requested) -> Dictionary:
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
	for l in have:
		if _norm(l) == _norm(asked):
			return {"locale": l, "table": l,
				"problem": 'the locale "%s" is spelled "%s" in this bundle, so it\'s using "%s"' % [asked, l, l]}
	var language: String = _norm(asked).split("-")[0]
	for l in have:
		if _norm(l) == language:
			return {"locale": l, "table": l,
				"problem": 'this bundle has no locale "%s", so it\'s using its language, "%s"' % [asked, l]}
	return {"locale": def,
		"problem": 'this bundle has no locale "%s", so it\'s using the default, "%s", with every string marked untranslated' % [asked, def]}


static func _norm(l: String) -> String:
	return l.to_lower().replace("_", "-")


## The string table a resolved locale reads: empty when it fell back to the default.
static func table_of(all: Dictionary, choice: Dictionary) -> Dictionary:
	return all.get(choice["table"], {}) if choice.has("table") else {}


## Whether an engine emits beat IDs instead of text: an IDs-only build that isn't a source-debug one leaves
## localisation to the game.
static func emits_ids(bundle: Dictionary) -> bool:
	var loc: Dictionary = bundle.get("localisation", {})
	return loc.get("mode", "embedded") == "ids" and not loc.get("sourceDebug", false)


## A source-only debug build: the strings are the source language, embedded only so the build can be played.
static func is_source_debug(bundle: Dictionary) -> bool:
	var loc: Dictionary = bundle.get("localisation", {})
	return loc.get("mode", "embedded") == "ids" and loc.get("sourceDebug", false)
