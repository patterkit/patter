---
title: Playtesting your story
description: Walk your story live in Patterpad's Play window, on the same engine your game will use, with step, speed, captions, and audio.
sidebar:
  label: Playtesting
---

Patterpad can *run* your story, not just show it. The **Play window** walks the real
runtime, the same engine your game will use, so you can take the choices, watch the
branches, and hear how a scene lands before anyone else sees it.

## Starting a playthrough

- Use **Play ▸ Play Scene** (`⌘P`) to open the play window and start from the scene
  you're editing.
- Use **Play ▸ Play from Start** (`⇧⌘P`) to run from the project's [start
  point](/patterpad/projects-and-settings/) instead (you'll be asked to set one
  the first time).
- To start partway in, right-click a block and choose **▶ Play block**.

The window is pinned by default, so it stays above the editor while you work. That is above Patterpad,
not above everything else on your screen. Unpin it from its own pin control.

<figure class="doc-shot">
  <img src="/doc-images/PlayWindow.png" alt="The Play window mid-run: a header reading Playing from the-patter-tour with speed, closed-caption, audio and pin controls, a transcript of played lines, and a tray of choice buttons at the foot." />
  <figcaption>The Play window walks the real runtime. The header shows where the run started, plus speed, closed-caption, audio, and pin controls; played beats build up as a transcript, and eligible choices appear as buttons in the tray at the foot.</figcaption>
</figure>

## The controls

Step (**▸**) plays one beat, whether that's a line, a piece of text, or a game event.

Auto-continue (the **▸▸ Continue** toggle in the header) turns Step into
**Continue to next stop**. It plays on to the next choice or the end, revealing one line
at a time. **◼ Stop** pauses the reveal, and Step/Continue picks it back up. Turn it off
to step one beat at a time. Until you set it yourself, it follows the project's
[Voiced](/patterpad/projects-and-settings/) setting, so it's on for a voiced project and off for an
unvoiced one, where nothing is meant to be heard at speaking pace. Your choice is remembered,
and the [playable HTML](/patterpad/publishing/) starts the same way.

**Continue** times the scene the way the game will. A line lasts as long as its recording, when
it has one, or as long as it would take to read, by [Patter's reading estimate](/play/engine/#step-shapes),
and then waits for its
[pause](/patterpad/writing-surface/#pauses-between-lines) before the next line starts. Text is
timed by the same reading estimate. Action (a dialogue scene's text, when the project doesn't
localise it) shows as a direction in muted italic and takes no time of its own, so, as with a game
event, only its pause comes before the next line. Recordings exist only in an [Audio Folders](/production/audio/)
project, and a line that has one is timed by it even with **Audio** off, so muting doesn't change the
timing. When a line has a negative pause, the next line cuts in before it finishes and
both play at once. The options appear as the line before them starts, so you can choose while it's
still playing. The end comes when every line has finished, and the reply after a choice starts at once. **Step** ignores pauses, since you decide when each beat plays.

Speed (Half / Normal / Double / Instant) speeds the whole timing up or slows it down, so you can
skim a scene without losing its shape. Half and Double also play each recording slower or faster,
with its pitch kept. Under Continue, **Instant** drops the waits entirely and plays no audio. At Instant,
Step still plays each line's clip, at the clip's own pace.

Options you can take are buttons; ones whose condition isn't met are shown faded and
can't be clicked. Pick one and the story moves on.

A line with a [speaker qualifier](/setup/cast/#speaker-qualifiers) shows it after the name, as the
script does, `TAM (O.S.)`.

A line that names another engine's scope, such as the Storylet Engine's `@story.act`, plays
if the game [shares its scopes](/setup/properties-and-data/#sharing-scopes-with-the-games-other-tools).
The window stands in for that engine and reads the defaults its file declares. Without the shared
folder, the window can't know those values, so it says it can't know them and tells you how to fix it (**File ▸ Share
Scopes with Other Tools**, or declaring the scope under World Properties). If the folder's there but
has no file for that engine yet, it names the missing file.

**Restart** (**↺**, top-left) starts the run again from the top at any time, and the same
**↺ Restart** shows up at the end.

The **CC** control shows or hides the non-spoken
[caption cues](/play/closed-captions/) (on by default). In an
[Audio Folders](/production/audio/) project an **Audio** toggle also appears, turning
Continue into a table-read that plays each line's recording, overlapping where one line cuts in on
another.

## The editor follows along

As it plays, the editor keeps pace. The current line gets a gliding marker and a soft
wash, everything it's already played picks up a faint "visited" dot, and the editor
changes scenes when the story does. The speaker colours match the ones you see while
writing.

Edit the scene mid-run and the change **applies live**. A reworded line plays its new text the
next time it comes up, and even structural edits keep the run going (the playthrough keeps its
place, and a quiet "Edits applied live" note confirms it). Only an edit that doesn't compile yet, say
a half-finished line of logic, pauses the controls with a "Scene changed: restart" note until you
restart or finish the edit.

## Playing in another language

If your project has more than one language, the play window gains a language switcher;
changing it replays the story in that language (lines that aren't translated yet show as
`<Untranslated>`). This is the one place Patterpad renders anything but your source
language. See [Localisation](/production/localisation/).

## Playtesting inside your actual game

The Play window runs the story, but sooner or later you'll want to feel a line inside the **real game**,
with its voices, pacing, and presentation. You can have the same live-edit loop there too: run the
game on your machine, and **saving in Patterpad pushes your edit straight into the running game**,
no rebuild, no restart, no losing your place. Reword a line, save, and the game speaks the new words
the next time it comes up; the editor also follows the game's cursor, highlighting the line being
played.

This needs a one-time hookup on the game side (the **live refresh & debug link**), so ask your
developer to wire it in; it's a few lines, described in
[Live refresh & debug](/play/live-debug/). Once it's in, writers just save.

With the game connected, right-click a block and choose **Play in game** to have the game start that
block straight away (see [Play in game](/play/live-debug/#play-in-game)). A pushed edit lives only in
the running game, so publish the bundle to keep it. The link goes by a few names: **Live Link** in
Patterpad, the **debug link** on Patterstage's director, and **Follow in Patterpad** on
Patterstage's Gym switch.

## Testing every path, not just the one you took

Playing walks *one* route at a time. If a run ends because a choice ran dry (its options all
used, no fallback, and nothing after it), the play window says the choice ran dry rather than "The End", and
moves the editor to the choice. To check that *every* line is reachable, and to catch
choices that can run dry on any route, use the **Coverage Test** (Review ▸ Coverage Test…). See
[Coverage testing](/production/coverage-testing/).
