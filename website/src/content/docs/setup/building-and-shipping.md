---
title: Building and shipping
description: Compile a project to the .patterc bundle your game loads, choose how localised strings travel, and hand a project to someone without your VCS.
sidebar:
  label: Building and shipping
---

Writers work in a [project folder](/format/overview/); the thing you ship is a single
compiled **bundle**. This page covers turning one into the other and getting it to your game.

## Building the bundle

**Publish ▸ Publish Bundle** (`⇧⌘B`) compiles the whole project to a `.patterc`: a single JSON file,
with nothing else attached, and the only file a runtime needs. A toast confirms where it wrote.

Set the output path in **Project Settings ▸ Publish**. The default is a `patter-dist/` folder
next to the project; point it at your game's assets folder so a build drops straight in.

Inside are the scenes, the compiled conditions and effects, the cast, the Game Data fields, the
addresses your game uses to start scenes, the text (or none, in IDs-only mode), and a content hash.
You don't commit the bundle to your repo. You rebuild it, you don't merge it.

From the terminal, `patter export` runs the same compile for CI, and `patter validate` re-checks the
bundle's hash to catch a stale build, as [the CLI](/cli/) page describes.

## How localised strings travel

The one build decision that affects integration is the **localisation mode** (Project Settings
▸ General):

| Mode | The bundle carries | Your game | Best when |
|---|---|---|---|
| **Embedded** | Every language's text | Reads text straight from the runtime; can switch language live | You want the simplest integration and built-in language switching |
| **IDs-only** | Beat ids, no text | Looks each id up in *your* localisation system | You already have a localisation pipeline and want one source of text |

Both are fully supported, and the runtime works the same way either way
(see [Localisation at runtime](/play/localisation/)). A **source-debug** option adds the
source text alongside the ids, handy while you're developing.

## A readable script (PDF / Word)

To hand someone the script to *read* (a producer, an editor, a reviewer who wants it on paper),
**Publish ▸ Publish Readable Script…** writes a screenplay-style document of the whole project in
reading order. It has scene and block headings, dialogue (speaker, any performance direction, the
line), text, and the branching laid out plainly, with choices as a labelled list (with
their conditions and once-only / repeatable flags) and jumps as “go to …”. A line with a
[speaker qualifier](/setup/cast/#speaker-qualifiers) prints it in the cue, `TAM (O.S.)`, as the
[editable script](/production/editable-script/) does. Pick **PDF** or **Word (.docx)** in the Save
dialog.

It reads top to bottom. Branches sit indented under each choice; it doesn't try to trace every
path, because it's the document of record rather than a playthrough (that's the playable HTML).

You get the source language only. Cut lines and engine-only beats are omitted.

The PDF embeds its own fonts, so it shows any script or emoji your source language uses. The Word
file uses fonts every computer has, so Word opens it without a missing-font warning.

From the terminal, `patter export-script [path] -o script.pdf` (or `.docx`) writes the same
document, and the format follows the extension, as [the CLI](/cli/) page describes.

## A playable HTML to send anyone

When a stakeholder just wants to *play* the story (a producer, a publisher, a client) they don't
need your repo, the editor, or a game build. **Publish ▸ Publish Playable HTML…** writes a single
self-contained **`.html`** file, with the Patterplay runtime, the whole compiled story, and a small
reader UI all inlined. There's no server, no network, and no build step. Double-click it and it
plays in any browser, online or off. Email it, drop it in a shared folder, open it on a phone.

It's the real runtime. Choices, conditions, sequences, and jumps behave exactly as they do in your
game, because it's the same engine the bundle ships with rather than an approximation. There's a
Restart, and Save/Load (kept in that browser).

Lines arrive on the scene's own timing. With no recordings in the page, each line is held for
[Patter's estimate of its reading time](/play/engine/#step-shapes), then waits for the writer's
[pause](/patterpad/writing-surface/#pauses-between-lines), so a cut-in arrives before the line it
cuts into has finished. [Action](/production/localisation/#what-gets-translated) (the text in a
dialogue scene, when the project doesn't localise it) shows as a direction in muted italic, and takes
no time of its own, only its pause. A **Speed** control (Half / Normal / Double / Instant) slows the timing
down, speeds it up, or drops the waits, and that browser remembers the choice. A line with a
[speaker qualifier](/setup/cast/#speaker-qualifiers) shows it after the name, `TAM (O.S.)`.

The page reads in the project's source language, which is the version a stakeholder is reviewing.
(For translated text, send a localised build or the loc files instead.)

From the terminal, `patter export-html [path] -o story.html` produces the same file for a pipeline
(use `-o -` to write it to stdout), as [the CLI](/cli/) page describes.

This is for *reading and playing*, not editing, and there's no way back into the project from it. To
let someone **edit** and return changes, hand them a `.patterpack` instead (below).

## Handing the project to someone without your VCS

Not every stakeholder is in your repo: a freelance writer, a reviewer, a translator. For them,
`patter pack` produces a single **`.patterpack`** file (a zip, like a `.docx`) holding a full copy
of the project. They edit it, send it back, and `patter unpack --merge` folds their changes back
in, line by line. Both commands are on [the CLI](/cli/) page.

:::caution[Keep the pack you sent]
`unpack --merge` is a three-way merge, so it needs the version you sent as the common ancestor:

```sh
patter unpack their-return.patterpack --merge --base the-pack-you-sent.patterpack -o .
```

Keep every pack you hand out, in an outbox folder or in the repo. Without the original there is
nothing to merge against, and their return can only be unpacked over the top of your work, losing
anything you changed while they had it.
:::

### The same round trip in Patterpad

You don't need the terminal for any of it. The three moves are all in the **File** menu, and they are
three different acts:

| Move | Menu | What it does |
|---|---|---|
| Send | **Export as Patterpack…** | writes the file; your project is untouched |
| Receive | **Open Patterpack…** | unpacks into a *new* project folder and opens it |
| Take back | **Merge Returned Patterpack…** | folds their changes into the project you have open |

**Merge Returned Patterpack** asks for two files, in this order: the pack that came *back*, then the
pack you *sent*. It merges straight away and tells you what it did, with an **Undo** button on the
message (Edit ▸ Undo works too). It asks first only when something looks wrong, as below.

Where you both changed the same line, your version is kept for now and the clash is recorded in two
places:

- **An `unresolved` entry inside the shard itself.** It travels with the file: into version control,
  through CI, and into any pack you send on, so nobody can miss it. `patter validate`, `patter export`,
  and `patter pack` all refuse a project while one is there.
- **A `.patterconflict` file beside the shard**, saying what each side had. It's for you to read while
  you resolve the clash; don't commit it. A leftover one is refused too.

Patterpad shows a banner across the top of the window while the project holds clashes. Its
**Resolve…** button, and **File ▸ Resolve Clashes…**, open the resolver: one card per clash, saying
where it is ("Line L12 in The Tavern", "Property @gold"), what kind of clash it is, and both sides as
you'd read them. Each clash offers three choices:

- **Keep mine** keeps your side, which the shard already holds, and clears the clash.
- **Take theirs** writes their side in its place and clears the clash. A clash that isn't one value,
  such as two different reorderings of the same scenes or lines, can't take theirs: keep yours, or
  edit it.
- **Edit** takes you to the place, so you can make it read the way it should. Open the resolver again
  and that clash offers **Mark resolved**, which keeps what's there now.

Each choice is one step you can undo with Edit ▸ Undo. When a shard's last clash goes, so does its
`.patterconflict` file.

Without Patterpad, resolve a clash by hand: make the line read the way it should, remove its entry
from the shard's `unresolved` list, and delete the `.patterconflict` file once the list is empty.

If the pack that came back, the pack you sent, and your open project don't all belong to the same
project, Patterpad warns you first and makes **Cancel** the default. It's a warning rather than a
refusal, since a project can legitimately be forked, but usually it means one of the two files was
the wrong one. `patter unpack --merge` prints the same warning.

:::note
A merge edits the open project in place. **Undo** takes it back while Patterpad is open; after that,
your version control is the way back, so commit or check in before you run one.
:::

### The game's shared scopes travel too

If your game keeps a [`game-scopes/` folder](/setup/properties-and-data/#sharing-scopes-with-the-games-other-tools),
the pack carries a snapshot of it, and unpacking puts it in `game-scopes/` inside the new project
folder. The person you sent it to gets the same checks on `@story` names, the same properties in the
pickers, and previews that fill in for the other tools, without needing the rest of your game.

The snapshot is read-only in spirit. Merging their pack back never writes it anywhere, even if they
changed it, because your folder stays the source of truth. The one edit that does come home is to the **game scopes**,
which travels in the project file's own copy of the game's scopes. When the returned pack's game
scopes differ from the pack you sent, the merge writes their change to your `game.scopes.json`
(only the scopes they changed; the rest of the file stays as it is now), and reports it: Patterpad in the
merge summary, `patter unpack --merge` with a `game scopes:` line. Without that, your next save would
bring the project's copy back in line with the shared file and quietly drop their edit.

## A typical shipping loop

1. Writers finish a pass; you run **Production ▸ Production Information** to check coverage and
   draft status (see [Writing status](/writing-status/)).
2. You **Publish Bundle** to your game's assets folder.
3. Your game loads the `.patterc` with its [Patterplay runtime](/play/overview/).
4. In CI, `patter validate` gates the bundle, and `patter coverage` can fail the build if a flow
   can't reach its end.

The bundle is engine-agnostic. The *same* `.patterc` plays identically on JavaScript, Unity,
Unreal, and Godot, so you build once and ship everywhere.
