# Save state: a flow's cursor as a snapshot, and back again against the bundle now loaded. A save keeps what
# isn't a property (cursors, PRNGs, visits, selectors); property values are the registry's. The shape is the
# family's `patter/save@0`, defined in @patterkit/model, so a save crosses runtimes.
#
# Against an edited bundle, a place that has gone resumes at the nearest safe point (content drift, spec 9.8):
# each restore step says what it found gone as a drift, {"node", "instead", "reoffer"?: a choice group to offer
# again}, which the flow reports once its bags are back.
extends RefCounted

const BundleIndex := preload("res://addons/patterplay/runtime/bundle_index.gd")
const Steps := preload("res://addons/patterplay/runtime/steps.gd")

## The save version this runtime writes. Version 3 still loads: its cursor names the next beat by index,
## and its pending choice's prompt text is discarded.
const SAVE_VERSION := 4


# -- Checking before loading ---------------------------------------------------

## "" when `version` is one a load reads (exactly 3 or SAVE_VERSION), else the refusal, naming `what` (a
## save, or a flow state).
static func version_refusal(what: String, version) -> String:
	var v := float(version) if (version is int or version is float) else -1.0
	if v == 3.0 or v == float(SAVE_VERSION):
		return ""
	return "unsupported %s version: %s" % [what, str(int(v)) if v == floorf(v) and v >= 0.0 else str(version)]


## "" when a save is one this runtime reads, with its flows in place, else the refusal.
static func check_save(save: Dictionary) -> String:
	var unreadable := version_refusal("save", save.get("version"))
	if unreadable != "":
		return unreadable
	return "" if save.get("flows") is Dictionary else "malformed save: no flows"


## "" when a captured flow state is one this runtime reads, with its cursor in place, else the refusal.
static func check_flow_state(state: Dictionary) -> String:
	var unreadable := version_refusal("flow state", state.get("version"))
	if unreadable != "":
		return unreadable
	return "" if state.get("cursor") is Dictionary else "malformed flow state: no cursor"


# -- Snapshot ------------------------------------------------------------------

## A flow's snapshot, from the parts of it `s` holds: {"rng_state", "visits", "flow_ended", "ran_dry",
## "current_scene_id", "stack", "active_snippet", "beat_index", "pending", "pending_prompt_shown",
## "pending_prompt_owner", "selectors"} ("" for an id that's unset). Each frame is stamped with the id of
## the child it runs next (`nextId`) and the next beat is named by id, so a restore against an edited bundle
## finds its place by id rather than by index. A frame an option's content runs in carries its choice
## (`choiceId`), to offer again if the option has gone.
static func snapshot_of(host, s: Dictionary) -> Dictionary:
	var cursor := {
		"flowEnded": s["flow_ended"],
		"currentSceneId": s["current_scene_id"] if s["current_scene_id"] != "" else null,
		"stack": _saved_stack(host, s["stack"]),
		"activeSnippetId": s["active_snippet"]["id"] if s["active_snippet"] != null else null,
		"pendingChoice": _saved_choice(s["pending"]),
		"pendingPromptOwnerId": s["pending_prompt_owner"] if s["pending_prompt_owner"] != "" else null,
		"selectors": serialise_selectors(s["selectors"]),
	}
	if s["ran_dry"] != "":
		cursor["ranDry"] = s["ran_dry"]
	if s["active_snippet"] != null:
		var beats: Array = s["active_snippet"].get("beats", [])
		if s["beat_index"] < beats.size():
			cursor["beatId"] = beats[s["beat_index"]]["id"]
	# Written only between choose() and the next advance(): the prompt still to replay, as the choice showed it.
	if s["pending_prompt_shown"] != null:
		cursor["pendingPrompt"] = (s["pending_prompt_shown"] as Dictionary).duplicate()
	return {"rngState": s["rng_state"], "visits": (s["visits"] as Dictionary).duplicate(true), "cursor": cursor}


## Live frames are {scene, container, index}; the save carries {sceneId, containerId, index, nextId?,
## choiceId?}. A frame at its container's end has no next child and no stamp.
static func _saved_stack(host, stack: Array) -> Array:
	var out: Array = []
	for f in stack:
		var frame := {"sceneId": f["scene"], "containerId": f["container"], "index": int(f["index"])}
		var children = BundleIndex.children_of(host, f["container"])
		if children != null and int(f["index"]) < (children as Array).size():
			frame["nextId"] = (children[int(f["index"])] as Dictionary)["id"]
		if host.option_choice.has(f["container"]):
			frame["choiceId"] = host.option_choice[f["container"]]
		out.append(frame)
	return out


## Which options, never their text: a prompt is built again in the language in use whenever the choice is
## delivered. An option's extension values are the bundle's, read off its node again.
static func _saved_choice(pending):
	if pending == null:
		return null
	var options: Array = []
	for o in pending["options"]:
		var so := {"id": o["id"], "eligible": o["eligible"]}
		if o.get("gameData") is Dictionary:
			so["gameData"] = BundleIndex.copy_game_data(o["gameData"])
		options.append(so)
	return {"groupId": pending["group_id"], "options": options}


## Selector cursors in the save's shape: every key optional, present once used. The live `bag_init` isn't
## written: a present `bag` means the same thing.
static func serialise_selectors(live: Dictionary) -> Dictionary:
	var out := {}
	for id in live:
		var st: Dictionary = live[id]
		var s := {}
		if st.has("seq"):
			s["seq"] = st["seq"]
		if st.has("bag"):
			s["bag"] = (st["bag"] as Array).duplicate()
		if st.has("last"):
			s["last"] = st["last"]
		out[id] = s
	return out


static func deserialise_selectors(saved) -> Dictionary:
	var out := {}
	if not (saved is Dictionary):
		return out
	for id in saved:
		var s: Dictionary = saved[id]
		var st := {}
		if s.has("seq"):
			st["seq"] = int(s["seq"])
		if s.has("bag"):
			st["bag"] = (s["bag"] as Array).duplicate()
			st["bag_init"] = true
		if s.has("last"):
			st["last"] = s["last"]
		out[id] = st
	return out


# -- Restore, step by step -------------------------------------------------------

## The saved snippet's id, or "" when the cursor had none.
static func _saved_snippet(c: Dictionary) -> String:
	var asid = c.get("activeSnippetId")
	return str(asid) if asid != null and str(asid) != "" else ""


## Re-bind each saved frame to the current bundle: by the saved next-child id when it's still there, else by
## the raw index. A frame whose option has gone, with its choice still there, ends the stack: the choice is
## offered again. {"stack", "drift": {} when nothing had gone}.
static func restore_stack(host, c: Dictionary) -> Dictionary:
	var stack: Array = []
	var pc = c.get("pendingChoice")
	for saved_frame in (c.get("stack", []) as Array):
		var sf: Dictionary = saved_frame
		var f := {"scene": str(sf.get("sceneId", "")), "container": str(sf.get("containerId", "")), "index": int(sf.get("index", 0))}
		var children = BundleIndex.children_of(host, f["container"])
		var choice_id = sf.get("choiceId")
		if children == null and choice_id != null and host.node_index.has(str(choice_id)):
			var choice: Dictionary = host.node_index[str(choice_id)]
			if choice.get("type", "") == "group" and choice.get("selector", "") == "choice":
				var node := _saved_snippet(c)
				if node == "":
					node = str(pc.get("groupId", "")) if pc is Dictionary else f["container"]
				return {"stack": stack, "drift": {"node": node, "reoffer": choice,
					"instead": "option %s has gone, so choice %s is offered again" % [f["container"], choice["id"]]}}
		var next_id = sf.get("nextId")
		if next_id != null and children != null:
			var kids: Array = children
			for i in range(kids.size()):
				if (kids[i] as Dictionary)["id"] == str(next_id):
					f["index"] = i
					break
		stack.append(f)
	return {"stack": stack, "drift": {}}


## The snippet being delivered: {"snippet": node or null, "beat_index", "drift"}. A gone snippet is skipped
## (play carries on from the stack); a gone next beat in a surviving snippet finishes it (its onExit and jump
## run), so nothing plays twice. A version 3 save names the beat by its raw index.
static func restore_active_snippet(host, c: Dictionary) -> Dictionary:
	var saved := _saved_snippet(c)
	if saved == "":
		return {"snippet": null, "beat_index": 0, "drift": {}}
	var node: Dictionary = host.node_index.get(saved, {})
	if node.get("type", "") != "snippet":
		return {"snippet": null, "beat_index": 0,
			"drift": {"node": saved, "instead": "snippet %s has gone, so play carries on after it" % saved}}
	var beats: Array = node.get("beats", [])
	var beat_id = c.get("beatId")
	if beat_id == null:
		# None saved once every beat is delivered.
		var bi = c.get("beatIndex")
		return {"snippet": node, "beat_index": int(bi) if bi != null else beats.size(), "drift": {}}
	for i in range(beats.size()):
		if beats[i]["id"] == str(beat_id):
			return {"snippet": node, "beat_index": i, "drift": {}}
	return {"snippet": node, "beat_index": beats.size(),
		"drift": {"node": saved, "instead": "beat %s has gone from snippet %s, so the snippet ends there" % [beat_id, saved]}}


## The pending choice, its saved option set replayed as it was: {"pending": the live choice or null, "drift"}.
## Deriving it again would re-evaluate conditions (drawing from the PRNG twice) and could change the choice
## under the player. Options gone from the bundle are dropped; a choice with none left is offered again if
## its group is still there, or dissolves.
static func restore_pending_choice(host, c: Dictionary) -> Dictionary:
	var pc = c.get("pendingChoice")
	if not (pc is Dictionary):
		return {"pending": null, "drift": {}}
	var group_id := str(pc.get("groupId", ""))
	var options: Array = []
	var by_id: Dictionary = {}
	for o in (pc.get("options", []) as Array):
		var oid := str(o.get("id", ""))
		if not host.node_index.has(oid):
			continue
		by_id[oid] = host.node_index[oid]
		var opt := {"id": oid, "eligible": bool(o.get("eligible", false))}
		if o.get("gameData") is Dictionary:
			opt["gameData"] = o["gameData"]
		options.append(opt)
	if not options.is_empty():
		return {"pending": {"group_id": group_id, "options": options, "by_id": by_id, "shown": {}}, "drift": {}}
	var group: Dictionary = host.node_index.get(group_id, {})
	if group.get("type", "") == "group" and group.get("selector", "") == "choice":
		return {"pending": null, "drift": {"node": group_id, "reoffer": group,
			"instead": "none of choice %s's options is left, so it's offered again" % group_id}}
	return {"pending": null, "drift": {"node": group_id, "instead": "choice %s has gone, so play carries on after it" % group_id}}


## A prompt still to be replayed, from a save taken between choose() and the next advance(): {"beat": the
## chosen option's authored prompt found again by its owner, or null; "shown": the prompt as the save carries
## it, or null; "owner": its id, or ""}. A save from before it carried the prompt has only the owner, and the
## beat is resolved when delivered. Dropped when the option has gone or has no authored prompt.
static func restore_pending_prompt(host, c: Dictionary) -> Dictionary:
	var none := {"beat": null, "shown": null, "owner": ""}
	var ppo = c.get("pendingPromptOwnerId")
	var owner := str(ppo) if ppo != null else ""
	if owner == "" or not host.node_index.has(owner):
		return none
	var beat = Steps.authored_prompt_of(host.node_index[owner])
	if beat == null:
		return none
	var shown = null
	if c.get("pendingPrompt", null) is Dictionary:
		shown = (c["pendingPrompt"] as Dictionary).duplicate()
		shown["padAfter"] = Steps.saved_pad(host, shown, beat["id"])
		# A save from before prompts carried a speaker's label works it out again, in the current locale.
		if shown.get("kind", "") == "line" and not shown.has("speakerLabel"):
			var label = Steps.speaker_label_of(host, shown.get("character"), shown.get("qualifier"))
			if label != null:
				shown["speakerLabel"] = label
	return {"beat": beat, "shown": shown, "owner": owner}
