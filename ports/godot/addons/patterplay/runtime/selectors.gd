# How a `sequence` picks among its eligible children: in order, shuffled, or by Best match. Each picker reads
# and moves the group's cursor, shared across flows or the flow's own: {"seq"?, "bag"?, "bag_init"?, "last"?}.
# `bag_init` marks a bag that has been filled; a save writes only `seq`, `bag`, and `last`.
extends RefCounted

const Checkpoint := preload("res://addons/patterplay/runtime/checkpoint.gd")


## The group's cursor in `map`, made if missing. Inside a checkpoint, the first time it sees a cursor
## (`copied` says which it has) it records a copy to put back.
static func cursor_for(map: Dictionary, id: String, journal, copied) -> Dictionary:
	if journal != null and copied != null and not copied.has(id):
		copied[id] = true
		var was = (map[id] as Dictionary).duplicate(true) if map.has(id) else null
		Checkpoint.on_rollback(journal, Checkpoint.put_back.bind(map, id, was))
	if not map.has(id):
		map[id] = {}
	return map[id]


## order "sequential": walk the children in authored order. `repeat` cycles, `stick` holds the last, `once`
## gives nothing after one pass.
static func pick_sequential(eligible: Array, exhaust: String, st: Dictionary):
	var n: int = st.get("seq", 0)
	st["seq"] = n + 1
	var ln := eligible.size()
	if exhaust == "repeat":
		return eligible[n % ln]
	if n < ln:
		return eligible[n]
	if exhaust == "stick":
		return eligible[ln - 1]
	return null


## order "shuffle": draw without replacement (a bag), never repeating the previous pick when another is
## drawable. `stick` holds the last authored child back as the permanent terminal; `once` stops after one
## pass; `repeat` reshuffles. The bag was filled from the children eligible then, so only those still
## eligible now are drawn; when none is, the pass is over. `rng` gives the next float in [0, 1).
static func pick_shuffle(eligible: Array, exhaust: String, st: Dictionary, rng: Callable):
	var ln := eligible.size()
	var stick := exhaust == "stick"
	var eligible_ids := {}
	for c in eligible:
		eligible_ids[c["id"]] = true
	if not st.has("bag_init"):
		st["bag"] = _fill(eligible, stick)
		st["bag_init"] = true
	if not (st["bag"] as Array).any(func(bid): return eligible_ids.has(bid)):
		if exhaust == "once":
			return null
		if stick:
			var last_node = eligible[ln - 1]
			st["last"] = last_node["id"]
			return last_node
		st["bag"] = _fill(eligible, stick)   # repeat: reshuffle
		if (st["bag"] as Array).is_empty():
			return null
	# With every bag member still eligible the pool is the bag itself, in its order, so a seeded draw
	# lands where it always did.
	var bag: Array = st["bag"] as Array
	var pool: Array = bag.filter(func(bid): return eligible_ids.has(bid))
	var avoid := pool.find(st["last"]) if (st.has("last") and pool.size() > 1) else -1
	var pick = pool[draw_avoiding(pool.size(), avoid, rng)]
	bag.remove_at(bag.find(pick))   # without replacement, in place
	st["last"] = pick
	for c in eligible:
		if c["id"] == pick:
			return c
	return null


## order "specificity" (Best match): score every eligible child with `score` (a Callable taking the node),
## keep the top tier, and break ties with `rng`, never repeating the previous pick. A child with no
## condition scores 0: the filler that wins only when nothing more specific is eligible. `repeat` re-scores
## the full set every draw; `once` uses each pick up; `stick` does the same but holds its final pick.
static func pick_specificity(eligible: Array, exhaust: String, st: Dictionary, rng: Callable, score: Callable):
	var repeat := exhaust == "repeat"
	var pool: Array = eligible
	if not repeat:
		if not st.has("bag_init"):
			var ids: Array = []
			for c in eligible:
				ids.append(c["id"])
			st["bag"] = ids
			st["bag_init"] = true
		var bag: Array = st["bag"] as Array
		pool = eligible.filter(func(c): return bag.has(c["id"]))
		if pool.is_empty():
			if exhaust == "stick" and st.has("last"):
				for c in eligible:
					if c["id"] == st["last"]:
						return c   # hold the last pick if still eligible
			return null
	var best := -1
	var scores: Array = []
	for c in pool:
		var s: int = score.call(c)
		scores.append(s)
		if s > best:
			best = s
	var tier: Array = []
	for k in pool.size():
		if scores[k] == best:
			tier.append(pool[k])
	# A lone top-tier child is picked without a draw, so a clear winner consumes no randomness.
	var pick
	if tier.size() == 1:
		pick = tier[0]
	else:
		var avoid := -1
		if st.has("last"):
			for k in tier.size():
				if tier[k]["id"] == st["last"]:
					avoid = k
					break
		pick = tier[draw_avoiding(tier.size(), avoid, rng)]
	if not repeat:
		(st["bag"] as Array).erase(pick["id"])
	st["last"] = pick["id"]
	return pick


## A random index below `length`, never `avoid` (when it's an index).
static func draw_avoiding(length: int, avoid: int, rng: Callable) -> int:
	var i := int(floor(float(rng.call()) * (length - 1 if avoid >= 0 else length)))
	if avoid >= 0 and i >= avoid:
		i += 1
	return i


## A shuffle's fresh bag: every eligible child's id, but the last when `stick` holds it back.
static func _fill(eligible: Array, stick: bool) -> Array:
	var ids: Array = []
	for i in (eligible.size() - 1 if stick else eligible.size()):
		ids.append(eligible[i]["id"])
	return ids
