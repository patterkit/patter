# Building what a flow hands the game: a step for a beat, a choice option's prompt, and the strings, speaker
# names, captions, and pauses they carry. `interp` is the flow's own interpolate, so `{@ref}` slots read its
# values.
extends RefCounted

const BundleIndex := preload("res://addons/patterplay/runtime/bundle_index.gd")

## The speaker fields a line step or a line prompt carries, in this order.
const SPEAKER_FIELDS := ["character", "characterName", "direction", "qualifier", "qualifierName", "speakerLabel"]


## A beat as a step. Text beats always interpolate `{@ref}` slots; line beats do only in a project that isn't
## voiced. Closed captions apply to dialogue lines only. With captions off, a line goes silent when the caption
## character speaks it or stripping its cues leaves nothing: it still fires (its audio plays), with no text
## and no speaker. A text beat marked "action" is a direction for whoever stages the scene, never shown.
static func step_of(host, beat: Dictionary, interp: Callable) -> Dictionary:
	var kind: String = beat["kind"]
	if kind == "gameEvent":
		var ev := {"type": "gameEvent", "id": beat["id"]}
		_put_tail(ev, host, beat)
		return ev
	if kind == "text":
		var t := {"type": "text", "id": beat["id"], "text": interp.call(resolve_string(host, beat["id"])), "padAfter": pad_of(host, beat["id"])}
		if beat.get("action", false) == true:
			t["action"] = true
		_put_spoken(t, host, beat, interp)
		_put_tail(t, host, beat)
		return t
	var raw := resolve_string(host, beat["id"])
	var off: bool = not host.captions_on
	var caption_char: bool = off and beat.get("character", "") == host.caption_character
	var text := "" if caption_char else caption_line(host, raw if host.bundle.get("voiced", false) else interp.call(raw))
	var r := {"type": "line", "id": beat["id"], "text": text}
	if not (off and text == ""):
		_put_speaker(r, host, beat)
	r["padAfter"] = pad_of(host, beat["id"])   # a silent line still fires, so it still carries its pause
	_put_spoken(r, host, beat, interp)
	_put_tail(r, host, beat)
	return r


## A replayed prompt as a step: the beat's id, gameData, extension values, and tags, with the text and speaker
## the choice showed.
static func replayed_step(host, beat: Dictionary, shown: Dictionary, interp: Callable) -> Dictionary:
	var r := {"type": "text" if shown.get("kind", "") == "text" else "line", "id": beat["id"], "text": str(shown.get("text", ""))}
	if r["type"] == "line":
		for k in SPEAKER_FIELDS:
			if shown.has(k):
				r[k] = str(shown[k])
	r["padAfter"] = pad_of(host, beat["id"])
	_put_spoken(r, host, beat, interp)
	_put_tail(r, host, beat)
	return r


## What every step ends with: the game's copy of the beat's gameData, its extension values, and its tags,
## each left off when it has none.
static func _put_tail(out: Dictionary, host, beat: Dictionary) -> void:
	if beat.has("gameData"):
		out["gameData"] = BundleIndex.copy_game_data(beat["gameData"])
	BundleIndex.put_extensions(out, beat)
	BundleIndex.put_tags(out, host, beat["id"])


## A line's speaker fields, resolved in the active locale, each left off when it has none.
static func _put_speaker(out: Dictionary, host, beat: Dictionary) -> void:
	if beat.has("character"):
		out["character"] = beat["character"]
	var cn = _character_name(host, beat)
	if cn != null:
		out["characterName"] = cn
	if beat.has("direction"):
		out["direction"] = beat["direction"]
	if beat.has("qualifier"):
		out["qualifier"] = beat["qualifier"]
	var qn = _qualifier_name(host, beat)
	if qn != null:
		out["qualifierName"] = qn
	var label = speaker_label_of(host, beat.get("character"), beat.get("qualifier"))
	if label != null:
		out["speakerLabel"] = label


## How a line or text beat is spoken, onto its step, for timing a line with no recording and for moving a
## mouth: "spokenText", its text in the project's main language, interpolated as the shown text is (a voiced
## project's lines aren't), caption cues always left out, and empty for the caption character's lines;
## "spokenLocale", that language; and "estimateSpeed", always there. The first two are left off in an IDs-only
## bundle, and for a beat the main language has no string for.
static func _put_spoken(out: Dictionary, host, beat: Dictionary, interp: Callable) -> void:
	var speed = host.bundle.get("estimateSpeed")
	out["estimateSpeed"] = float(speed) if speed is float or speed is int else PatterBundle.DEFAULT_ESTIMATE_SPEED
	var source = null if host.emit_ids else host.default_strings.get(beat["id"])
	if source == null:
		return
	var spoken: String
	if beat["kind"] == "text":
		spoken = interp.call(str(source))
	elif beat.get("character", "") == host.caption_character:
		spoken = ""
	else:
		spoken = strip_captions_for(host, str(source) if host.bundle.get("voiced", false) else interp.call(str(source)))
	out["spokenText"] = spoken
	out["spokenLocale"] = str(host.bundle["locales"]["default"])


## An option's prompt (spec 5): its prompt beat, resolved and interpolated, as {"kind": "line" | "text",
## "text", the speaker fields for a line when set, "padAfter"}. An option with no authored prompt falls back
## to its first content line; null only when even that is absent. A line prompt is dialogue, so captions
## apply to it.
static func prompt_of(host, node: Dictionary, interp: Callable):
	var beat = _prompt_beat_of(node)
	if beat == null:
		return null
	var text: String = interp.call(resolve_string(host, beat["id"]))
	var pad := pad_of(host, beat["id"])
	if beat["kind"] != "line":
		return {"kind": "text", "text": text, "padAfter": pad}
	var p := {"kind": "line", "text": caption_line(host, text), "padAfter": pad}
	_put_speaker(p, host, beat)
	return p


## An option's authored prompt beat: an Option group's own prompt. The only prompt a replay speaks.
static func authored_prompt_of(node: Dictionary):
	if node.get("type", "") == "group" and node.has("prompt"):
		return node["prompt"]
	return null


## The prompt beat of an option: the Option group's prompt, else its first content line.
static func _prompt_beat_of(node: Dictionary):
	var authored = authored_prompt_of(node)
	if authored != null:
		return authored
	var snippet = node if node.get("type", "") == "snippet" else _first_text_snippet_in(node.get("children", []))
	return null if snippet == null else _first_text_beat(snippet)


## The first snippet with a line or text beat within a child list, depth-first in authored order.
static func _first_text_snippet_in(children: Array):
	for n in children:
		if n.get("type", "") == "snippet":
			if _first_text_beat(n) != null:
				return n
		elif n.get("type", "") == "group":
			var found = _first_text_snippet_in(n.get("children", []))
			if found != null:
				return found
	return null


## A snippet's first line or text beat, or null.
static func _first_text_beat(snippet: Dictionary):
	for b in snippet.get("beats", []):
		if b["kind"] == "line" or b["kind"] == "text":
			return b
	return null


# -- Strings, names, captions, pauses -----------------------------------------

## A string in the active locale. A key it's missing falls back to the default locale's text, marked
## `<Untranslated: id>` so the gap shows; a key the default lacks too gives its bare id. An IDs-only build
## gives the id, for the game to look up itself.
static func resolve_string(host, sid: String) -> String:
	if host.emit_ids:
		return sid
	if host.strings.has(sid):
		return host.strings[sid]
	if host.default_strings.has(sid):
		return "<Untranslated: %s> %s" % [sid, host.default_strings[sid]]
	return sid


## A project-level string: the active locale's (unless `source`), else the default locale's. null when
## neither has it; an empty string is a value.
static func _loc_string(host, key: String, source := false):
	if not source and host.strings.has(key):
		return host.strings[key]
	return host.default_strings.get(key)


## A character's shown name: its `cast:<name>` string, else the cast's displayName. null when neither exists.
static func character_name_of(host, character: String, source := false):
	var nm = _loc_string(host, "cast:" + character, source)
	return nm if nm != null else host.cast_display.get(character)


## A qualifier's shown name: its `qualifier:<gameId>` string, else its authored name. null when neither exists.
static func qualifier_name_of(host, qualifier: String, source := false):
	var qn = _loc_string(host, "qualifier:" + qualifier, source)
	return qn if qn != null else host.qualifier_display.get(qualifier)


## A line beat's speaker name, or null with no character and in IDs-only mode (the game maps the ID itself).
## A character set to "" is a token like any other.
static func _character_name(host, beat: Dictionary):
	if not beat.has("character") or host.emit_ids:
		return null
	return character_name_of(host, str(beat["character"]))


## A line beat's speaker qualifier's shown name, resolved as a character's is.
static func _qualifier_name(host, beat: Dictionary):
	if not beat.has("qualifier") or host.emit_ids:
		return null
	return qualifier_name_of(host, str(beat["qualifier"]))


## The name to show for a line's speaker, its `speakerLabel`: with a qualifier, the character's own label for
## that pair when the bundle overrides it (its `speaker:<name>:<gameId>` string, else the authored label),
## else the speaker pattern (the `speaker:pattern` string, else the bundle's) filled with the character's and
## the qualifier's shown names; with none, the character's shown name. `source` reads the default locale only.
## The token stands in for a name the cast doesn't give, and the gameId for a qualifier's. null with no
## character (or an empty one), and in IDs-only mode.
static func speaker_label_of(host, character, qualifier, source := false):
	if character == null or str(character) == "" or host.emit_ids:
		return null
	var who := str(character)
	var nm = character_name_of(host, who, source)
	var shown_name: String = str(nm) if nm != null else who
	if qualifier == null:
		return shown_name
	var gid := str(qualifier)
	var own: Dictionary = host.speaker_labels.get(who, {})
	if own.has(gid):
		var label = _loc_string(host, "speaker:%s:%s" % [who, gid], source)
		return label if label != null else own[gid]
	var qn = qualifier_name_of(host, gid, source)
	var pattern = _loc_string(host, "speaker:pattern", source)
	return PatterBundle.format_speaker_label(str(pattern) if pattern != null else host.speaker_pattern, shown_name, str(qn) if qn != null else gid)


## Remove every caption cue between the project's delimiters, and collapse the whitespace.
static func strip_captions_for(host, text: String) -> String:
	return PatterInterp.strip_captions(text, host.caption_open, host.caption_close)


## A dialogue line's text with its caption cues stripped when captions are off.
static func caption_line(host, text: String) -> String:
	return text if host.captions_on else strip_captions_for(host, text)


## A line or text beat's resolved pause: its own `padAfter`, else the nearest default above it, else the
## project's, else the built-in one; clamped to zero on a snippet's last line.
static func pad_of(host, beat_id: String) -> float:
	var pad = host.pad_index.get(beat_id)
	return float(pad["resolved"]) if pad != null else PatterBundle.DEFAULT_PAD_AFTER


## A saved prompt's pause: the one it carries (an int or a float after a JSON round-trip), else the pause of
## its beat `beat_id` now (a save from before prompts carried one).
static func saved_pad(host, prompt: Dictionary, beat_id: String) -> float:
	var v = prompt.get("padAfter")
	var t := typeof(v)
	if t == TYPE_INT or (t == TYPE_FLOAT and is_finite(v)):
		return float(v)
	return pad_of(host, beat_id)
