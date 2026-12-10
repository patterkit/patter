---
title: Projects and settings
description: Find every tab of Project Settings, from version control and localisation to building a bundle and spell-check.
sidebar:
  label: Projects and settings
---

## Project Settings

**File ▸ Project Settings…** (`⌘,`) opens a tabbed dialog.

<figure class="doc-shot">
  <img src="/doc-images/ProjectSettings.png" alt="The Project settings dialog: a grouped tab list on the left (Project, Story data, Writing and audio, Localisation) with the Recording status tab open, showing a Track audio status checkbox, Use Audio Folders and its audio root folder, and a ladder of recording-status folders." />
  <figcaption>Project settings, with tabs grouped down the left (Project / Story data / Writing &amp; audio / Localisation). The <strong>Recording status</strong> tab is shown here, mapping each recording stage to a folder on disk.</figcaption>
</figure>

The **General** tab holds the **Project name**, the **Start** scene (where the story begins,
used by **Play ▸ Play from Start** and the coverage test), **Pad after**, the project's default
[pause between lines](/patterpad/writing-surface/#pauses-between-lines) (0.6 seconds unless you
change it), **Timing for lines without audio**, the **Voiced** flag, and the **Inline formatting** (bold
and italic) toggle. **Timing for lines without audio** sets how fast a line with no recording plays compared with
the default. It's 1 unless you change it, it runs from 0.5 to 2.5, and higher is faster (2 is twice as fast).
The timing is worked out from the line's text in the project's main language, and Play, the playable HTML page,
and your game all use it. A line with a recording always lasts as long as the recording. Back when this
setting was a speed in syllables a second, projects stored that number, and they now open with it divided by 4.

The **Publish** tab holds the **Bundle path**, where **Publish ▸ Publish Bundle** writes the
`.patterc`, and the **Localisation** mode (Embedded or IDs only), with a source-debug option for an
IDs-only build.

The **Version control** tab picks your version-control system.

The **Language** tab lists the languages your project supports and which one is the
source. It also holds **Localise text lines in dialogue scenes**, off by default: "When this is off, a
text line in a scene where characters speak is action: a direction for whoever stages the scene. It
isn't translated or shown to the player." Turn it on when your game shows that text, as a text game
does. A scene with no speaking lines is translated either way; see
[What gets translated](/production/localisation/#what-gets-translated). A project made before the
setting existed opens with it off, so if yours is localised and shows players the text in its
dialogue scenes, turn it on before your next localisation export.

The **Game Data** tab sets out the fields each kind of beat can carry (see
[Conditions, effects & data](/patterpad/conditions-and-data/)).

The **Game scopes** tab holds the `@world` values your game owns and your story
reads, and any other scope the game keeps them in, such as `@player` (declaring them is covered in
[Properties & Game Data](/setup/properties-and-data/#game-scopes-values-your-game-owns)), plus
the **coverage drivers** that stand in for them during a
[coverage test](/production/coverage-testing/#coverage-drivers). If the game shares its scopes
with its other editing tools, the tab tells you, and saving writes the game's `game.scopes.json`
first, then keeps a copy in the project (see
[Sharing scopes with the game's other tools](/setup/properties-and-data/#sharing-scopes-with-the-games-other-tools)).
**File ▸ Share Scopes with Other Tools** sets that sharing up.

The **Cast** tab lists your characters, each with a character ID, an optional character name
for translation, and an actor. Expand a row (▸) for two more fields.
**Grammatical gender** is free text (blank means not specified), with auto-suggest for the
everyday values (male / female / neuter) and any others already used in the cast. It's sent
to translators so a gendered language can inflect that character's lines (see
[Localisation](/production/localisation/#who-is-speaking-grammatical-gender)). **Notes** is
free text on casting, voice, or intent. When the character's lines use a speaker
qualifier, the expanded row also has a **Shown with** field for each one (**Shown with V.O.**),
greyed out with the label the game shows by default. Type in it to give that pair a label of its
own, and clear it to go back to the default (see [How a qualified speaker is shown](/setup/cast/#how-a-qualified-speaker-is-shown)).
Patterpad chooses each character's colour for you and shows it here.

The **Qualifiers** tab holds the project's [speaker qualifiers](/setup/cast/#speaker-qualifiers),
`V.O.`, `O.S.`, and `RADIO` to start with. Each row has a name, which the script shows, and a
Game ID, which your game relies on; expand a row for a description. A new qualifier's Game ID follows
its name until you edit it, and an existing one's stays as it is when you rename it. Add, remove, or
reorder them, or start from a standard set. **Screenplay set** (`V.O.`, `O.S.`, `O.C.`) and **Game
set** (`V.O.`, `O.S.`, `RADIO`, `PHONE`) each replace the list. Changing a Game ID updates every line
that uses it. Removing a qualifier leaves its lines flagged, with a fix that picks a replacement.
The **Speaker pattern** beside the list sets how a game shows a qualified speaker's name, and
it's `{name} ({qualifier})` unless you change it.

The **Writing status** and **Recording status** tabs hold the status ladders, each stage with
its own colour. Recording status is opt-in (a **Track audio status** switch) and needs the
project to be **Voiced**; see [Recording status &
audio](/production/audio/#recording-status). With Audio Folders on, the **Scratch recording** and
[**Placeholder Speech**](/production/placeholder-speech/) tabs set up recording voice clips in Patterpad and
stand-in speech for every spoken line.

The **Estimating** tab sizes still-unwritten scenes by a guess instead of their
placeholder lines, so the report shows the work ahead. See
[Estimating](/production/tracking-and-reports/#estimating).

The **Closed captions** tab sets the brackets (default `[` / `]`) and the caption
character (default `SFX`) your game uses to strip non-spoken cues from dialogue when a
player turns captions off. Avoid `(` as the opener, since parentheses open a performer
direction at the start of a line. See [Closed captions](/play/closed-captions/).

The **Dictionary** tab sets up spell-check (see below).

The `@patter` properties your story remembers aren't here. They're the story's working
vocabulary rather than configuration, so they have their own
[**Properties** page](/setup/properties-and-data/#properties-the-storys-variables) at the top of the
navigator. What stays in this dialog is the contract with your game (**Game scopes**) and the
settings around it.

The tabs are grouped down the left (Project / Story data / Writing & audio /
Localisation) so the list stays easy to read as it grows.

## Version control

Choose your VCS (git, Perforce, Plastic, SVN, or none) when you create the project or in
**Project Settings ▸ Version control**. Patterpad is lock- and merge-aware: a scene locked by someone else
goes read-only, your own edits check out when you save, and per-scene badges show each file's
state. The full picture (what needs the VCS tool installed, and how Patter merges changes) is on
its own page, [Version control](/setup/version-control/).

## Localisation export / import

**Production ▸ Export / Import Localisation…** hands your text out for translation and
folds it back in (also reachable from the Language settings tab):

- **Export** the text for a language, or a blank template for the source, as **JSON**,
  **Excel (.xlsx)**, or **PO/POT**. When **Localise text lines in dialogue scenes** is off, the
  dialog says how many text lines the export left out as action, and why (see [Why lines are
  missing from an export](/production/localisation/#why-lines-are-missing-from-an-export)), and
  lists any that have dropped out of the loc files or come into them since.
- **Import** a translated file back. The language comes from the file (or you set it), and
  Patterpad tells you how many lines it updated, and how many translations of action text it dropped.

Patterpad only ever shows and edits the **source** language; the translations live off
to the side and round-trip through this dialog. The full story is under
[Localisation](/production/localisation/).

## Building a bundle

**Publish ▸ Publish Bundle** (`⇧⌘B`) compiles your project into the `.patterc` file your game
loads (a toast confirms where it landed). This is what you ship to a
[Patterplay runtime](/play/overview/).

The same build runs from the terminal with `patter export`, so you can compile it in a script or a
CI pipeline without opening the app. See [Automation: the CLI](/cli/).

### Auto Rebuild

Turn on **Auto Rebuild** (the **Publish** menu's checkbox) and Patterpad recompiles the bundle for you a moment after you stop editing, so the `.patterc` on disk
stays current without you pressing **Publish Bundle**. Handy when your game reads the bundle straight
from disk and you want to see changes without a manual build. It's your own setting, not the
project's, so turning it on doesn't turn it on for everyone else working on the project.

It's careful, too. The rebuild only writes when the compiled bundle actually **changed** (so it
won't churn the file on cosmetic edits), and if the project is momentarily invalid mid-edit (a
half-written condition, say) it quietly **keeps the last good build** rather than failing. The
existing [stale-bundle check](/setup/building-and-shipping/) still flags a bundle that has fallen
behind.

It's **off by default**, and best left off if you **commit the `.patterc`** to a lock-based version
control system (Perforce or Plastic), because rebuilding on every change would keep checking the
file out. With git (or none), and the default gitignored `patter-dist/` output, it has no side effects.

## Spell-check

Patterpad checks your spelling as you write, and puts a red wavy underline under words it
doesn't know in dialogue and text (character names and your project word list are
left alone). Right-click a flagged word for up to five suggestions, **Add to dictionary**
(it saves to the project word list), or **Ignore** for the session. Set it up under
**Project Settings ▸ Dictionary**, where you can pick a built-in dictionary (en-US / en-GB) or
import your own, and manage your project words. The [Spell-check](/spell-check/) page has
the details.

## Updates

Patterpad keeps itself up to date. **Help ▸ Check for Updates…** downloads the next
version in the background, then asks to relaunch, taking care not to lose unsaved work.

On a Mac, a small helper installs the update once Patterpad has closed. The first time that
happens, macOS may show a notice that Patterpad is running in the background. Patterpad itself
isn't left running. The helper replaces the app and quits within a few seconds, and only
runs when an update is waiting.

The helper is listed under **System Settings ▸ General ▸ Login Items & Extensions**, in
**Allow in the Background**. If you switch it off, updates can't install when you quit, and
you'll need to fetch new versions from the [download page](/download/) instead.
