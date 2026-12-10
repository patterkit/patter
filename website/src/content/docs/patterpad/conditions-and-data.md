---
title: Conditions, effects and data
description: Edit a story's logic and memory in the inspector, from conditions and effects to properties, Game Data, tags, and addresses.
sidebar:
  label: Conditions, effects and data
---

The story's logic (its conditions, its memory, its data) lives in the **inspector**
(`⌘2`), never tangled into the words on the page. That keeps the script clean to read,
and keeps logic and prose in separate places, so two people can work on each without
stepping on the other.

## Conditions

A **condition** decides whether a piece of content shows. Click a snippet or group's
**Condition** row (or **+ add condition**) to open the visual editor:

- Build each test from **pills**, a property, a comparison, and a value.
- Join them with **and / or**.
- Pick properties and built-ins from a menu, with no need to remember names.

It checks as you build, and the finished test shows on the snippet as a quiet `if …`
tag. With no condition, the content always shows.

<figure class="doc-shot">
  <img src="/doc-images/ConditionEditor.png" alt="The visual condition editor: one pill clause, visits(The Crossroads) is 1, with a NOT toggle beside it, and beneath it the Add a condition menu listing check flags, property comparison, property is true, node seen, visit count, and random chance." />
  <figcaption>The visual expression editor. Each test is built from <strong>pills</strong> (a function or property, its values, a comparison) and combined with an and / or tree. <strong>+ Add condition</strong> offers ready-made shapes (property comparison, node seen, visit count, random chance), so you never have to remember the syntax. Node names show as their titles (here <code>The Crossroads</code>).</figcaption>
</figure>

Conditions read the **properties** you've set up (below) and built-ins like `seen()`
and `visits()`, which track where the player has been.

## Effects: making something happen

A snippet can change what the story remembers, either when the player **reaches** it
(*On begin*) or when they **leave** it (*On end*); a scene can do the same on the way in.
Open the row and list the changes you want (set `@gold` to 10, turn `@metTheCaptain` on),
using the same visual editor as conditions. In the scene file, *On begin* and *On end*
are a snippet's `onEnter` and `onExit`, and a scene's are its `onEntry` (see
[Choices & logic](/format/choices-and-logic/)).

A property that doesn't exist yet can be made right there: type its name in the property
picker and choose **+ New property**. Patterpad asks what kind of value it holds (a number,
true or false, or text) and adds it to the Properties page.

Effects change what the story remembers. To make something happen out in your **game**
(play a sound, start a quest), you don't use an effect. Instead you leave a **game event** or
some **Game Data** on a beat (below) for your game to act on when the beat plays.

## Properties: the story's memory

Properties are what your story remembers and checks as it plays, such as gold, reputation,
or whether a door has been opened. You give each one a name and a type up front, so the
editor can offer it to you by name and catch a typo before it turns into a bug.

There are three kinds, told apart by who owns them.

A `@patter` property is remembered for the whole story. You declare it on the
**Properties** page, at the top of the navigator.

A `@scene` property works the same way, but belongs to a single scene. You declare it on that
scene.

A `@world` property is owned by your **game**, not the story, such as the player's class or the
current threat level. The story only reads these; your game supplies the values while it
runs. Declare them in Project Settings ▸ Game scopes so the editor knows they exist.

A property can be a **yes/no**, a **number**, some **text**, a **pick-list** (choose one
value, or choose several), or a **Quality**. And two built-ins, `seen()` and `visits()`,
always know whether, and how often, the player has been somewhere.

**Quality** is the one worth knowing about, because it saves the most work. It holds an
ordered ladder, say `unaware → suspicious → certain → confronted`, and you get to use that
order. A line can be gated on "at or past *suspicious*" instead of listing every
stage that counts, and an effect moves the story on one rung without naming where it
lands. That last part is why you can add a stage in the middle later, after the lines
around it are written and recorded, and nothing you already wrote needs revisiting.

As a rule of thumb, **a flag records that something happened; a Quality records how far
along a story is.** If asking "or past it" makes sense, use a Quality.
[Property types](/format/property-types/) goes through all six with examples.

### What a property chip can tell you

Wherever a property appears as a chip (in a condition, in an effect, in the read-only rows
on the inspector), it can tell you two things about itself.

Hover it for the note written on its declaration (the **Purpose** field), and, for a
Quality, its ladder of stages. That note is worth filling in, because it's what everyone
else on the project reads when they meet the property in a line you wrote.

Right-click it for **Go to definition**, which opens where it's declared (the Properties
page, the scene's own properties, or Settings ▸ World Properties), and **Find usages**,
which opens the search window's property mode listing every read and write of it, each
with its location.

## Game Data: your own fields

**Game Data** is where you hang your own details on the story, things Patter doesn't
model itself, such as a mood for a line, a camera angle, or the id of a sound to play.

1. In **Project Settings ▸ Game Data**, decide what fields each kind of beat can carry
   (a name, a type, a default value), and the same for scenes, blocks, snippets, and a
   choice's options.
2. In the inspector, fill them in on any beat, or whatever you've selected. You only store what you change, so adjusting
   a default updates everywhere you left it alone.

Your game reads these off each beat as it plays. That's how a story hands over its cues (what
to play, where to point the camera, which quest to nudge) without baking your engine into the
script. The [Game Data & addressing](/format/gamedata-and-addressing/) page has the game
side.

## Tags

**Tags** are freeform labels you can stick on anything: a beat, a snippet, a group, a block,
or a whole scene. There's no setup, you just type a word. Use them for whatever cuts across your story:
"act 1", "combat", "tutorial", "barked".

Add them in the inspector's **Tags** row: type a tag and press **Return** or **comma** to add it,
and click the **×** to remove it. Each tag gets its own colour. A tag on a scene counts for
everything inside it, so tagging a scene "act1" tags every line in it at once. Your game can
read tags too (see [Game Data & addressing](/format/gamedata-and-addressing/#tags)).

## Addresses (Game IDs)

Scenes and blocks have a readable **address** your game uses to start them ("play this
scene"). At first it follows the name and shows muted, until it's pinned. Pinning keeps
the address steady even if you rename the scene later. **Publish Bundle** pins it for you the
first time the scene goes out, since that's when your game can start relying on it, so until
then you can rename freely. Either way, renaming never breaks a jump inside the story. Edit it
in the inspector at the scene or block level.

### Storylet cards that play a scene

When a Storylets project nearby is paired with this one, its storylet cards play scenes by their
addresses. Patterpad reads the paired project's cards when the project opens and whenever you come
back to the window, and keeps an eye on them:

- **Deleting** a scene that cards play asks first, naming them: *2 storylet cards play this scene:
  Tavern Brawl, Last Orders.*
- **Changing the Game ID** of a scene that cards play asks the same question before the change.
- **Renaming** a scene that cards play, while its address still follows its name, pins the address
  it had, so the cards still find it. A toast says so (*Kept its Game ID 'tavern' so 2 storylet cards
  still play it.*), and its **Undo** takes back the rename and the pin together.

## When something's off

The **problems bar** along the bottom flags issues in plain language as you type, with `‹ ›`
to step through them, and the spot itself is underlined. Many come with a one-click fix: *Add
«name» to cast*, *Set up «prop»*, *Choose where it goes…* for a jump with no target, *Add a
label* for a choice missing its prompt, or *Pick a valid value…*. Spelling suggestions appear
here too, and never block a build.
