---
title: The JavaScript helpers
description: Add optional host-wiring helpers for save/load, property setters, and a state logger with @patterkit/runtime/helpers.
sidebar:
  label: JavaScript helpers
---

[`@patterkit/runtime/helpers`](https://github.com/patterkit/patter/tree/main/packages/runtime/src/helpers) is an
optional part of the JavaScript runtime that smooths common host wiring. It comes with `@patterkit/runtime`
(before Patterplay JS 1.1.2 it was a separate package, `@patterkit/play-helpers`; change the import and
remove that package). You don't need any of it
to play, because the core `Engine` does everything, but it saves you a little boilerplate.

For save and load there's `saveState` / `loadState`, plus `serializeState` / `deserializeState` for a
string you can drop straight into `localStorage` or a file. See
[Save and load](/play/integration/#save-and-load).

For properties there's `getProperty`, `setProperty`, and a batched
`setProperties(engine, { "@hp": 10 })`. Pass a flow instead of the engine for `@scene` properties,
since each flow has its own: `setProperties(flow, { "@scene.locked": false })`.

For debugging there's `createStateLogger(engine)`, which traces each step and diffs state over time
while you're working.

There are a few more helpers, each covered where you'd use it:

- `Runner`, which plays a flow a beat at a time and hands each beat to your game: [The runner](/play/runner/).
- `createAudioResolver`, which finds the voice clip for a line: [Audio](/play/audio/).
- `createDebugLink` and `applyLiveBundle`, for Patterpad's Live Link: [Live refresh and debug](/play/live-debug/).
- `createPropertyInspector`, an on-screen view of your properties while you work: [JavaScript](/play/javascript/).
