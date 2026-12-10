---
title: Versions, compatibility, and conformance
description: What Patter's versions promise from 1.0, and how one bundle schema and a shared test suite keep a story playing identically on every engine.
sidebar:
  label: Versions and compatibility
---

"Write once, play everywhere" is only worth anything if it's actually *true*. Patter
backs it up with one versioned contract and a shared test suite every runtime has to
pass, so parity is something you can check, not just hope for.

<svg viewBox="0 0 760 288" role="img" aria-labelledby="pk-compat-title" style="width:100%;height:auto;font-family:var(--sl-font,sans-serif)">
  <title id="pk-compat-title">One .patterc bundle loads into each Patterplay runtime (JavaScript, Unity, Unreal, Godot); every runtime is checked against one shared corpus.json on each release, so a story behaves the same wherever it runs.</title>
  <defs>
    <marker id="pk-c-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6 Z" fill="var(--sl-color-gray-3)"/></marker>
  </defs>
  <!-- bundle -->
  <rect x="290" y="16" width="180" height="44" rx="6" fill="var(--sl-color-bg-sidebar)" stroke="var(--sl-color-gray-5)"/>
  <text x="380" y="37" text-anchor="middle" fill="var(--sl-color-white)" font-family="var(--sl-font-mono,monospace)" font-size="13">.patterc</text>
  <text x="380" y="52" text-anchor="middle" fill="var(--sl-color-gray-3)" font-size="10">one schema: patter/bundle@N</text>
  <!-- bundle -> runtimes: fan from one point -->
  <g stroke="var(--sl-color-gray-3)" fill="none">
    <path d="M380 60 V84 H130 V102" marker-end="url(#pk-c-arrow)"/>
    <path d="M380 60 V84 H290 V102" marker-end="url(#pk-c-arrow)"/>
    <path d="M380 60 V84 H450 V102" marker-end="url(#pk-c-arrow)"/>
    <path d="M380 60 V84 H610 V102" marker-end="url(#pk-c-arrow)"/>
  </g>
  <!-- runtimes -->
  <g font-size="12.5" text-anchor="middle" fill="var(--sl-color-white)">
    <rect x="60" y="104" width="140" height="40" rx="6" fill="var(--sl-color-bg-sidebar)" stroke="var(--sl-color-gray-5)"/><text x="130" y="129">JS / Web</text>
    <rect x="220" y="104" width="140" height="40" rx="6" fill="var(--sl-color-bg-sidebar)" stroke="var(--sl-color-gray-5)"/><text x="290" y="129">Unity</text>
    <rect x="380" y="104" width="140" height="40" rx="6" fill="var(--sl-color-bg-sidebar)" stroke="var(--sl-color-gray-5)"/><text x="450" y="129">Unreal</text>
    <rect x="540" y="104" width="140" height="40" rx="6" fill="var(--sl-color-bg-sidebar)" stroke="var(--sl-color-gray-5)"/><text x="610" y="129">Godot</text>
  </g>
  <!-- runtimes -> corpus: converge to one point, one arrow in -->
  <g stroke="var(--sl-color-gray-3)" fill="none">
    <path d="M130 144 V172 H380"/>
    <path d="M290 144 V172 H380"/>
    <path d="M450 144 V172 H380"/>
    <path d="M610 144 V172 H380"/>
    <path d="M380 172 V194" marker-end="url(#pk-c-arrow)"/>
  </g>
  <!-- corpus -->
  <rect x="230" y="196" width="300" height="46" rx="6" fill="color-mix(in oklab, var(--sl-color-accent) 8%, var(--sl-color-bg-sidebar))" stroke="var(--sl-color-accent)"/>
  <text x="380" y="217" text-anchor="middle" fill="var(--sl-color-white)" font-family="var(--sl-font-mono,monospace)" font-size="12.5">corpus.json</text>
  <text x="380" y="233" text-anchor="middle" fill="var(--sl-color-gray-3)" font-size="10.5">the shared contract, checked on every release</text>
  <text x="380" y="270" text-anchor="middle" fill="var(--sl-color-gray-3)" font-size="11.5">The same language-neutral cases, pinned so a conforming runtime reproduces them exactly.</text>
</svg>

## Versions and compatibility

Patter is at 1.0, and its shape has settled. From here every public package, runtime, app, and library in the
family follows semantic versioning, with one meaning of "breaking" for all of them: a change that means you have
to do something before your game, your project, or your build pipeline works again.

- **A patch (1.0.x)** is fixes, in one runtime or several. On the runtimes it can also add an engine's own
  convenience, such as an Inspector component, when nothing it adds is shared API or format. Nothing that plays
  changes unless it was wrong.
- **A minor (1.x.0)** adds: new API, new format fields with defaults, new features. Everything that worked
  keeps working, unchanged.
- **A major (2.0.0)** removes or changes the meaning of something, collected together, with a migration guide
  and tooling. There's one when a break is worth it, not on a schedule.

What a minor may not break:

- **Bundles.** A bundle compiled by any 1.x compiler plays on the same or any later 1.x runtime. The other way
  round isn't promised: a minor may add to the format, so build with a compiler no newer than the Patterplay minor
  you ship, which the [Download](/download/) page keeps together.
- **Saves.** A save written by any 1.x runtime loads in any later 1.x runtime.
- **Projects.** A 1.x project opens in any later 1.x Patterpad, migrated in place where a field has changed.
- **The public API** of all four runtimes: the JavaScript exports, Unity's public members, Unreal's Blueprint nodes
  and public C++, and Godot's methods and signals. A removal or a change of meaning waits for a major. A rename
  adds the new name and marks the old one deprecated in each runtime's own way, and the old name stays until the
  next major.
- **The expression kernel**, which Patterplay shares with the Storylet Engine, so a kernel change is a major on
  every runtime that includes it.

Who shares a number:

- **The four Patterplay runtimes share their first two numbers.** Those name the features, API, and formats, and a
  feature lands in all four in one minor, or in none. The last number is each runtime's own fixes: a runtime
  releases a patch only when it has one, so Unity 1.1.3 beside Godot 1.1.0 is right, and both are Patterplay 1.1.
  The patch numbers of two runtimes say nothing about each other. This is the version your game sees, and the one
  an extension checks with `versionInRange`.
- **The libraries** (`@patterkit/*` on npm) have their own versions. **Patterpad and the CLI** have theirs, and
  release whenever a library they bundle moves, so a download never carries an older library than npm does.
- **Extensions** such as Patterstage have their own versions, each declaring the Patterplay range it runs on. That
  range is usually a minor (`1.1.0` up to `2.0.0`); an extension that needs one engine's fix raises its floor on
  that engine alone.

Deprecated API in force: none at 1.0.0. [What's new](/whats-new/) lists each release.

## The bundle schema names the shape, not the version

A compiled bundle declares a **schema** (`patter/bundle@0`), and a save declares its own (`patter/save@0`).
These name the shape of the data, not the product version, and they change only for a break the runtimes
can't read past, which is a major. Every 1.x runtime reads `patter/bundle@0`.

| Runtime | Artifact | Status |
|---|---|---|
| **Patterplay JS** | `@patterkit/runtime` (+ `patterplay.min.js`) | Available: corpus-verified |
| **Patter CLI** | `@patterkit/cli` | Available: corpus-verified |
| **Patterplay Unity** | GitHub Release (UPM) | Available: corpus-verified |
| **Patterplay Unreal** | GitHub Release (plugin) | Available: corpus-verified |
| **Patterplay Godot** | GitHub Release (addon) | Available: corpus-verified |

## The shared test suite

Every one of the four runtimes (JS, Unity, Unreal, Godot) has to pass the same set of
shared tests: a single, language-neutral `corpus.json` of hand-written cases that pin down the
exact behaviour a conforming engine must reproduce. It covers:

- **Expressions** cover the evaluator, the Patter dialect (`random`, `flags`, `seen`, `visits`, …),
  and the seeded random-number generator, giving identical results on every engine.
- **Playthroughs** cover scenes, blocks, groups, selectors, sticky/fallback options, call/return,
  conditions and effects, visit counts, `{@ref}` interpolation, and locale and character-name
  resolution (including the `<Untranslated: {id}>` fallback).
- **Scripted operations** cover save/load round-trips, multiple flows, and reset.
- **Game Data** covers filling in defaults as values are read.

Each port ships a small **test host** that replays the same `corpus.json` in its own language and
checks it gets identical results. **Every port passes the full set of tests**: the JavaScript
reference, the C# (Unity) port on .NET, the C++ (Unreal) port under clang, and the GDScript
(Godot) port on Godot 4.7, matching down to the random draws.

## Why this matters

You ship on one engine, and this is what makes **your** engine trustworthy. It plays the story
exactly as Patterpad's preview and every other Patterplay runtime do, with the same choices, conditions, and
saves, right down to the random draws. What your writers saw in the editor is what your players get, with
no "works in the editor, behaves differently on my engine" gap to chase.

For a new engine, adding a runtime is "build the engine, run the tests." If they pass, it's
conformant. The test suite is published as a versioned release asset, so a port author has an
exact target to hit.

It's not "should match." It's checked, case by case, and re-run on every release.

Back to [Playing in your game](/play/overview/).
