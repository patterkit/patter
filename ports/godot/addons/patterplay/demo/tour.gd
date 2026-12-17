# The Godot tour demo: play the interactive Patter tour. Mirrors the web / Unity / Unreal tour
# demos: a PatterRunner hands over each beat, the demo shows it and offers Next or the choices, and
# (optionally) plays each line's WINNING take via the patteraudio.json resolver (PatterAudioResolver) -
# whatever rung the audio folder holds; no rung is hard-coded here. The UI and the audio are the demo's
# own: the runner dictates neither.
#
# The bundle ships INSIDE the addon (demo/tour.patterc), so the demo runs straight from the
# downloaded zip. Audio files are NOT bundled (playback is your platform call): inside the
# Patterkit repo the demo picks up the shared scratch takes from examples/projects/audio
# automatically; anywhere else it plays silently unless you point _audio_base at your own
# Patter audio folder.
#
# Open addons/patterplay/demo/tour.tscn and press Play (F6 with the scene focused).
extends Control

# Preloaded by path so the demo also runs headless with a cold class cache.
const PatterAudioResolverScript := preload("res://addons/patterplay/runtime/audio_resolver.gd")

var _engine: PatterEngine
var _runner := PatterRunner.new()
var _audio = null  # PatterAudioResolver, or null when the manifest is missing
var _audio_base: String = ""

@onready var _transcript: VBoxContainer = $Layout/Scroll/Transcript
@onready var _scroll: ScrollContainer = $Layout/Scroll
@onready var _controls: VBoxContainer = $Layout/Controls
@onready var _audio_toggle: CheckBox = $Layout/Header/AudioToggle
@onready var _player: AudioStreamPlayer = $Player


func _ready() -> void:
	add_child(_runner)
	# The bundle ships with the addon, so the demo runs straight from a downloaded zip.
	var json := FileAccess.get_file_as_string("res://addons/patterplay/demo/tour.patterc")
	if json == "":
		_append("[demo] tour bundle missing beside this scene (addons/patterplay/demo/tour.patterc)")
		return
	var bundle = PatterBundle.load_from_string(json)
	if bundle == null:
		_append("[demo] tour bundle failed to parse")
		return
	_engine = PatterEngine.new(bundle)
	_runner.attach(_engine)
	_runner.line.connect(_on_line)
	_runner.text.connect(_on_text)
	_runner.game_event.connect(_on_game_event)
	_runner.choice.connect(_on_choice)
	_runner.ended.connect(_on_ended)

	# Audio is optional and NOT bundled: inside the Patterkit repo the shared scratch takes are
	# picked up automatically; elsewhere, point _audio_base at your own Patter audio folder.
	if _audio_base == "":
		_audio_base = ProjectSettings.globalize_path("res://").path_join("../../examples/projects/audio")
	var manifest := FileAccess.get_file_as_string(_audio_base.path_join("patteraudio.json"))
	if manifest != "":
		_audio = PatterAudioResolverScript.new(manifest, _audio_base)

	_start()


func _start() -> void:
	for child in _transcript.get_children():
		child.queue_free()
	_runner.begin()  # the project's start scene; a later begin() starts the story again


func _on_line(step: Dictionary) -> void:
	# The speaker's label: the shown name, with its qualifier as the project words it.
	var who: String = step.get("speakerLabel", step.get("character", ""))
	_append("[b]%s[/b]  %s" % [who.to_upper(), _fmt(step["text"])])
	_play_clip(step["id"])
	_show_next()


func _on_text(step: Dictionary) -> void:
	_append("[i]%s[/i]" % _fmt(step["text"]))
	_play_clip(step["id"])
	_show_next()


func _on_game_event(step: Dictionary) -> void:
	_append("[color=#8a8069]⚙ game event %s[/color]" % step["id"])
	_show_next()


func _on_ended(_reason: String) -> void:
	_append("[center]The End[/center]")
	_show_restart()


## Fire the beat's winning take, if the manifest resolves one for it.
func _play_clip(beat_id: String) -> void:
	if _audio == null or not _audio_toggle.button_pressed:
		return
	var path = _audio.resolve(beat_id)
	if path == null:
		return
	# `load_from_file` is 4.4+, which is this addon's floor. Naming it costs nothing above that and
	# everything below it: Godot parses every script when a project OPENS, so on 4.3 this one line
	# would stop the whole project loading - addon, runtime and the author's own game with it. That
	# is why the floor is stated rather than assumed, and why CI parses every script in the addon.
	# A take is a .wav, .ogg or .mp3; each has its own stream type.
	var stream: AudioStream
	match path.get_extension().to_lower():
		"ogg": stream = AudioStreamOggVorbis.load_from_file(path)
		"mp3": stream = AudioStreamMP3.load_from_file(path)
		_: stream = AudioStreamWAV.load_from_file(path)
	if stream != null:
		_player.stream = stream
		_player.play()


# Patter's formatting markup is a fixed, flat vocabulary (<b>/<i>/<bi>) handed over verbatim;
# mapping it is the host's job. Here: onto BBCode.
func _fmt(s: String) -> String:
	return s.replace("<bi>", "[b][i]").replace("</bi>", "[/i][/b]") \
		.replace("<b>", "[b]").replace("</b>", "[/b]") \
		.replace("<i>", "[i]").replace("</i>", "[/i]")


# Buttons render plain text, so there the tags just come off.
func _plain(s: String) -> String:
	for tag in ["<bi>", "</bi>", "<b>", "</b>", "<i>", "</i>"]:
		s = s.replace(tag, "")
	return s


func _append(bbcode: String) -> void:
	var label := RichTextLabel.new()
	label.bbcode_enabled = true
	label.fit_content = true
	label.text = bbcode
	_transcript.add_child(label)
	await get_tree().process_frame  # let the label size before jumping to the end
	_scroll.scroll_vertical = int(_scroll.get_v_scroll_bar().max_value)


func _show_next() -> void:
	_set_controls([_button("▸ Next", _runner.next)])


func _on_choice(step: Dictionary) -> void:
	_show_choices(step["options"])


func _show_choices(options: Array) -> void:
	var buttons: Array = []
	for o in options:
		var opt: Dictionary = o
		var prompt: Dictionary = opt.get("prompt", {})
		var label: String = _plain(prompt.get("text", "(choice)"))
		var b := _button(label, _runner.choose.bind(opt["id"]))
		b.disabled = not opt.get("eligible", true)
		buttons.append(b)
	_set_controls(buttons)


func _show_restart() -> void:
	_set_controls([_button("↺ Play again", _start)])


func _button(label: String, on_pressed: Callable) -> Button:
	var b := Button.new()
	b.text = label
	b.pressed.connect(on_pressed)
	return b


func _set_controls(buttons: Array) -> void:
	for child in _controls.get_children():
		child.queue_free()
	for b in buttons:
		_controls.add_child(b)
