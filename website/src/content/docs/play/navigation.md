---
title: Sending the story somewhere
description: Move a running flow to any Game ID address from your game, with goto, runFlow, and named flows, on any Patterplay engine.
sidebar:
  label: Host navigation
---

Usually the **writing** decides where the story goes: a jump at the end of a snippet, an option the
player picks. Sometimes the **game** needs to decide. The player walks into a room and the guard
should say his room-specific line. Combat starts and the conversation has to stop. A debug menu wants
to drop you at chapter four.

Every Patterplay engine can send a running flow to an **address** ([Game IDs](/format/gamedata-and-addressing/)) and carry
on playing from there.

## Play an address

For the common case, one call does everything. It opens the flow if it doesn't exist yet, moves it
if it does, plays until the content stops, and hands you what played:

```js
const engine = new Engine(bundle);

// Each time the game wants a bark at a location:
const lines = engine.runFlow("guard-42", "npc-barks", "greet");
for (const line of lines) speak(line.character, line.text);
```

An **empty array** means that address had nothing left to give (an exhausted variation list, say),
which is your cue to fall back to other content. An address that doesn't exist is an error, not an
empty result, so the two never look alike.

### Name the flow, one per speaker

The name is the important part, and it's worth understanding why.

A flow remembers things: which variation of a **shuffle** or a **once each** list it has reached, how
many times it has visited each piece, and its own properties. `runFlow` **reuses** the flow with that
name, so those keep their place from call to call:

```js
engine.runFlow("guard-42", "npc-barks", "greet");   // "Morning."
engine.runFlow("guard-42", "npc-barks", "greet");   // "Cold today."   <- the next one, not the first again
engine.runFlow("guard-7", "npc-barks", "greet");    // "Morning."      <- a different speaker, its own place
```

Use **one name per independent speaker**. Two names never share this state, so two guards can work
through the same written list separately.

:::caution
**`openFlow` does the opposite.** Opening a flow with a name that already exists **replaces** it with
a fresh one, which starts that variation state over and closes the old flow. That's the right thing
when you genuinely mean "begin again", but don't mix the two on one name by accident, or a speaker
will keep repeating its first line.
:::

## Show a block of text

A letter, a book page, a sign, or a computer terminal is usually just prose: no one speaks and there's
nothing to choose. `runText` plays an address and hands you its text as **one string**, ready to put
on screen:

```js
const letter = engine.runText("correspondence", "from-mother");
letterView.setText(letter);
```

Every text beat is there, with its values filled in and in the player's language, one per line. Pass
a separator if you want something else between them, such as a blank line between paragraphs:

```js
const page = engine.runText("library", "old-diary", { separator: "\n\n" });
```

Game events in the block are skipped.

`runText` is a convenience wrapper around `runFlow`: it plays the same way and keeps only the text.
If you want more from the block, such as its game events, or the tags and game data on each beat (a
signature styled differently, a paragraph marked as a postscript), go back to `runFlow` and interpret
the beats yourself.

### It reads the same each time

You don't name a flow. `runText` plays the block on a flow of its own that it throws away
afterwards, so it never shows up in your flows or your save. Reading the same letter twice gives the
same text, unless the state behind it has changed. Anything the block writes to a shared property
still happens, so a block can count how often it's been read.

If you *want* the text to move on each time, so that a shelf reads "Dusty." and then "Still dusty.",
name a flow and it's reused exactly as `runFlow` reuses one:

```js
engine.runText("study", "shelf", { flow: "shelf" });   // "Dusty."
engine.runText("study", "shelf", { flow: "shelf" });   // "Still dusty."
```

### Dialogue and choices are mistakes here

A text block holds no dialogue and no choices, so `runText` treats either as an authoring mistake.
It stops at the line or the choice, so nothing after it runs, and throws an error naming the beat.
An address that doesn't exist throws too. An empty string means the address had nothing to give.

## Moving a flow you are already holding

If you're driving a flow yourself, `goto` moves its cursor and leaves everything else alone:

```js
const flow = engine.openFlow("main", { scene: "market" });
// ...play for a while...
if (!flow.goto("throne-room", "audience")) {
  // The address didn't resolve; the cursor hasn't moved.
}
```

Both parts of the address are **Game IDs** (an internal id works too). The block is **scene-scoped**,
which means it's looked up inside the scene you named, and two scenes can both have a block called `intro`
without ambiguity. To move within the scene you're already in, pass that scene's address again.
Passing `"END"` as the scene ends the flow.

### What it does, exactly

`goto` behaves **exactly like a jump the writer could have written**:

- the destination scene's **on-entry** effects run,
- arriving **counts as a visit**, so `visits()` conditions see it,
- the **call stack is replaced**, so if the story had been "called" and owed a return, that return is
  dropped, just as an authored jump would drop it.

Two things follow from it being a *game* action rather than a written one.

It happens immediately. If a snippet was part-way through being delivered, its remaining lines
aren't played, and a choice waiting for the player is dropped. Interrupting is usually what you want,
but if it isn't, finish reading the current content before you move.

It moves the flow but doesn't reset it. Variation, visit counts, and properties all carry on. A flow that had
run out of content resumes at the new address.

## Per engine

```js
// JavaScript
const lines = engine.runFlow("guard-42", "npc-barks", "greet");
const letter = engine.runText("correspondence", "from-mother");
const moved = flow.goto("throne-room", "audience");   // false = address not found
const { played, stop } = flow.advanceToStop();        // play to the next choice / end
```

```csharp
// Unity
List<StepResult> lines = engine.RunFlow("guard-42", "npc-barks", "greet");
string letter = engine.RunText("correspondence", "from-mother");
bool moved = flow.Goto("throne-room", "audience");
AdvanceToStopResult res = flow.AdvanceToStop();
```

```gdscript
# Godot
var lines: Array = engine.run_flow("guard-42", "npc-barks", "greet")
var letter = engine.run_text("correspondence", "from-mother")   # null if refused
var moved: bool = flow.goto("throne-room", "audience")
var res: Dictionary = flow.advance_to_stop()   # { "played": [...], "stop": {...} }
```

```cpp
// Unreal (Blueprint or C++). Every one of these is BlueprintCallable.
TArray<FPatterStep> Lines = Engine->RunFlow(TEXT("guard-42"), TEXT("npc-barks"), TEXT("greet"));
FString Letter = Engine->RunText(TEXT("correspondence"), TEXT("from-mother"));
bool bMoved = Flow->Goto(TEXT("throne-room"), TEXT("audience"));
FPatterStep Stop;
TArray<FPatterStep> Played = Flow->AdvanceToStop(Stop);
```

All four engines agree on every behaviour above, and the shared conformance corpus checks that they do.

:::note
In C++ the method is `gotoAddress` on the underlying engine core, because `goto` is a reserved word.
The Blueprint-facing name is `Goto`, like everywhere else.
:::

## Trying an address without consequences

Finding out whether an address has anything to say means going there, and going there counts. The
scene's on-entry effects run, the visit counts, and a shuffle draws. If it turns out there was nothing
to say, all of that has still happened.

A **checkpoint** lets you look without touching. Take one, try the address, and roll back if you
don't want the result:

```js
const cp = engine.checkpoint();
flow.goto("npc-barks", "rumour");
const step = flow.advance();
if (step.type === "end") engine.rollback(cp);   // nothing to say: as if you never asked
else engine.commit(cp);                          // keep it, and play the line
```

A rollback puts back everything the story changed since the checkpoint:
- every property, including your game's `@world` values, which are written back through your game;
- visit counts;
- where each shuffle and sequence had reached;
- each flow's position and random state.

A flow opened since the checkpoint is closed, and its name is free again. A commit keeps everything.

A checkpoint is cheap enough to take for every lookahead. Nothing is copied when it opens: each
change records how to undo itself as it happens, so the cost depends on what the steps inside it do,
not on how long the game has been running. The record is let go as soon as you roll back or commit.

One checkpoint is open at a time. While it is, the calls that would replace or drop flows wholesale
are refused, because a rollback couldn't undo them: resetting the engine, loading a save, closing a
flow, opening a flow over one that's still open, and restarting or restoring a flow. Two things a
rollback doesn't undo: log and trace events already sent, and draws from a random number generator
your game supplied.

```csharp
// Unity
Checkpoint cp = engine.Checkpoint();
engine.Rollback(cp);   // or engine.Commit(cp)
```

```gdscript
# Godot
var cp = engine.checkpoint()
engine.rollback(cp)    # or engine.commit(cp)
```

```cpp
// Unreal (Blueprint or C++): the engine holds the open checkpoint for you.
Engine->Checkpoint();
Engine->Rollback();    // or Engine->Commit()
```

## Finished flows

Closing a flow (with `closeFlow`, by resetting the engine, or by replacing its name) **finishes**
it. If you're still holding one, it's inert: advancing reports the end, and `goto` refuses to move
it. This is deliberate, so a reference you forgot to drop can't quietly keep running scene entry
effects and moving shared state behind your back.
