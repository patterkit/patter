---
title: Writing status
description: Track how finished each line is with a per-beat status ladder, set from the context menu or the inspector.
---

Patterpad can track **how finished each line is**, from a first stub to a final, shippable
beat. You set a status as you draft and see it as you read. It's there for you to plan with. It lives
in the project's own files (in the source language), never ships to your game, and never touches
play. (How it rolls up into reports is covered under
[Running the project](/production/tracking-and-reports/).)

> Only **line** (dialogue) and **text** beats carry a status. **Game Event**
> beats, the silent cues to your game, are never tracked and never counted in production
> stats.

## The status ladder

Each project has an ordered ladder of stages, from not started to done. The default is:

**stub → draft 1 → draft 2 → edited → final**

(A beat with no status set reads as the lowest stage, **stub**.)

Two of the stages are **readiness thresholds**. One marks "ready to record" (everything at
that stage or later counts as recordable), and one marks "ready to ship". The production report
uses these to tell you how much of the script has crossed each line.

Edit the ladder in **Project Settings ▸ Status**, where you can rename stages, reorder them,
add or remove them, and move the two readiness markers. Each stage has a **colour** drawn from your
project's theme, so it adapts on its own to light and dark and to the colour themes. A beat
with no status set reads as the first stage (`stub`) in the report.

<figure class="doc-shot">
  <img src="/doc-images/StatusLadder.png" alt="The writing-status ladder editor: rows for stub, draft 1, draft 2, edited and final, each with Record and Ship radio buttons, a colour swatch, reorder arrows and a delete cross; edited is marked Record and final is marked Ship." />
  <figcaption>The status ladder in Project Settings. Each stage has a name and a colour; the two <strong>Record</strong> and <strong>Ship</strong> radios set the readiness thresholds (here <code>edited</code> = ready to record, <code>final</code> = ready to ship). Reorder stages with the arrows, or add your own.</figcaption>
</figure>

## Setting a status

Patterpad keeps the writing surface calm, so the status controls only show when you want them.
You set a status in one of three ways:

- Right-click a line or text beat and choose **Status ▸ …** to set that one beat. Each option
  shows its colour, so you can scan the ladder quickly.
- Right-click a snippet, group, block, or scene and choose **Status ▸ …** to **flow** the status
  down to every line and text beat inside (game event beats are skipped). It also works on a
  **selection** of several snippets, so you can mark a whole run at once.
- Select a line or text beat, and a **Writing** dropdown appears at the top of the inspector,
  tinted to its current stage. Pick a stage; picking the lowest one clears the status (a line with
  none set reads as the lowest stage).

## Seeing status in the script

While you write, the status stays out of sight. To see it, pick the stages to show from **Review ▸ Writing
Status**, and each line gets a small **colour badge in the left gutter**, tinted by its stage. It's a quiet,
optional overview. Flip it off for a clean page again, and it hides itself in **Writing View**.

<figure class="doc-shot">
  <img src="/doc-images/StatusPills.png" alt="The writing surface with coloured status badges (stub, edited, final, draft 1) in the left gutter beside each line, and the inspector on the right showing a Writing dropdown set to stub." />
  <figcaption>Line status in the script. Coloured badges in the left gutter (<code>stub</code>, <code>edited</code>, <code>final</code>) tint each line by its stage, while the inspector's <strong>Writing</strong> dropdown (top right) sets the status for the selected beat.</figcaption>
</figure>

## Where it rolls up

Writing status feeds the **Production Information** report: line counts by stage, scene by
scene, and how much has crossed "ready to record" and "ready to ship". That reporting side
lives under **Running the project** (see
[Tracking & reports](/production/tracking-and-reports/#the-writing-status-rollup)). To
list and jump to every line at a given stage while you write, open **Review ▸ Find Lines by
Status…** or switch the [search window](/search/#browsing-by-writing-status) to its
**Writing** mode.

## Recording a scratch voice clip

Voiced projects track a second, separate **recording status** for each spoken line. Most of
that is a producer's job, but one piece is worth knowing about as a writer. In Audio Folders
mode, you can record a quick **scratch voice clip** of a line in your own voice, right at your desk,
and hear the scene read back before anyone books a booth. The inspector shows a **● Record**
button on the line. Press it and you get a short **3, 2, 1** countdown, then Patterpad records from your
microphone and saves the voice clip, with no files to shuffle.

The rest of the recording pipeline (the status ladder, audio folders, table-read playback, and
the scratch setup) lives under **Running the project** (see
[Audio & recording](/production/audio/)).
