# @patterkit/play-helpers

## 1.0.9

### Patch Changes

- e02e74e: Uses `@patterkit/runtime` 1.1.1, the Patterplay 1.1.1 release.

## 1.0.8

### Patch Changes

- f3da522: The README reads cleanly as plain text: each paragraph is on one line. Nothing else changes.

## 1.0.7

### Patch Changes

- ac434c9: Uses `@patterkit/runtime` 1.1.0, the Patterplay 1.1.0 release.

## 1.0.6

### Patch Changes

- 008a4f4: Uses `@patterkit/runtime` 1.0.5, the Patterplay 1.0.5 release.

## 1.0.5

### Patch Changes

- 479cd37: Uses `@patterkit/runtime` 1.0.4, the Patterplay 1.0.4 release.

## 1.0.4

### Patch Changes

- b1703dd: Uses `@patterkit/runtime` 1.0.3, the Patterplay 1.0.3 release.

## 1.0.3

### Patch Changes

- e52d221: Uses `@patterkit/runtime` 1.0.2, the Patterplay 1.0.2 release.

## 1.0.2

### Patch Changes

- 535e944: **Works with app-shell 2.** play-helpers now accepts app-shell 2.0.0 as well as 1.x, so an app on the newest
  app-shell carries one copy of it rather than two.

## 1.0.1

### Patch Changes

- af3677d: Uses `@patterkit/runtime` 1.0.1, the Patterplay 1.0.1 release.
- Updated dependencies [cb64278]
- Updated dependencies [1405a9a]
  - @patterkit/model@1.0.1

## 1.0.0

### Major Changes

- 1.0.0: the API of the last 0.x release, unchanged, declared settled. From here the version follows semver: a patch fixes, a minor adds, and a major removes or changes a meaning. Built on the 1.x of the shared libraries (`@wildwinter/expr`, `toolkit`, `expr-specificity`, `app-shell`; `@wildwinter/scoperegistry` stays a peer, now `>=1.0.0 <2.0.0`, one copy per install).

### Patch Changes

- Updated dependencies
  - @patterkit/model@1.0.0

## 0.14.2

### Patch Changes

- f560869: Uses `@patterkit/runtime` 0.46.2, the Patterplay 0.46.2 release.
- Updated dependencies [5fd516a]
  - @patterkit/model@0.27.1

## 0.14.1

### Patch Changes

- ebdbaf2: Uses `@patterkit/runtime` 0.46.1, the Patterplay 0.46.1 release.

## 0.14.0

### Minor Changes

- 96c1bbf: The debug link reconnects. Until the game closes it, a socket that closes or never opens is tried again after 1 s,
  doubling to 10 s, and back to 1 s once a hello goes; each new socket says hello again with the build and the open
  flows. One line is logged when an open link is lost and one when it's back; a link that never opened logs nothing.
  A link the editor closes with code 4000 (another game connected) stops. `DebugSocketLike`'s `close` listener now
  takes the close event, for its code.

### Patch Changes

- b69125b: Uses `@patterkit/runtime` 0.46.0, the Patterplay 0.46.0 release.

## 0.13.2

### Patch Changes

- 112d973: Uses `@patterkit/runtime` 0.45.0, the Patterplay 0.45.0 release.
- Updated dependencies [d35fee2]
  - @patterkit/model@0.27.0

## 0.13.1

### Patch Changes

- 2978527: Uses `@patterkit/runtime` 0.44.0, the Patterplay 0.44.0 release.
- Updated dependencies [c78b591]
  - @patterkit/model@0.26.0

## 0.13.0

### Minor Changes

- 2186d3a: Play in game: Patterpad can ask the running game to start a block now. `createDebugLink` takes an `onPlay` handler, which gets `{ id, sceneId, blockId, takeOver, build? }`, and the link gains `replyPlay(id, { started, reason?, detail? })` to answer, at once or later. With no `onPlay` the link answers `{ started: false, reason: "unhandled" }` itself. New types `PlayRequest` and `PlayResult`.

### Patch Changes

- 346b225: Uses `@patterkit/runtime` 0.43.0, the Patterplay 0.43.0 release.
- Updated dependencies [2186d3a]
  - @patterkit/model@0.25.0

## 0.12.4

### Patch Changes

- b01c967: Uses `@patterkit/runtime` 0.42.0, the Patterplay 0.42.0 release.

## 0.12.3

### Patch Changes

- 3c8ce72: Uses `@patterkit/runtime` 0.41.0, the Patterplay 0.41.0 release.

## 0.12.2

### Patch Changes

- 0049356: Uses `@patterkit/runtime` 0.40.0, the Patterplay 0.40.0 release.

## 0.12.1

### Patch Changes

- 1e2deaf: Uses `@patterkit/runtime` 0.39.0, the Patterplay 0.39.0 release.
- Updated dependencies [4e3910a]
  - @patterkit/model@0.24.0

## 0.12.0

### Minor Changes

- a8bcc86: The runner's `ended` event hands its handler a `FlowEndReason`, the runtime's new name for what was `EndReason` (`"ended"` or `"ran-dry"`). Only code that names the type needs the change.

### Patch Changes

- e3d2239: Uses `@patterkit/runtime` 0.38.0, the Patterplay 0.38.0 release.

## 0.11.0

### Minor Changes

- 50b18ba: The runner's `ended` event hands its handler the reason the flow ended, as the `end` step says: `"ended"`, or `"ran-dry"` when a choice had nothing left to offer and nothing came after it. A handler that takes no argument works as before. The same in the Unity, Unreal, and Godot runners.

### Patch Changes

- 32e1ae3: Uses `@patterkit/runtime` 0.37.0, the Patterplay 0.37.0 release.
- Updated dependencies [e1c5d38]
- Updated dependencies [3545cbe]
  - @patterkit/model@0.23.0

## 0.10.1

### Patch Changes

- 5b2347e: Uses `@patterkit/runtime` 0.36.0, the Patterplay 0.36.0 release.
- Updated dependencies [5a0609b]
  - @patterkit/model@0.22.0

## 0.10.0

### Minor Changes

- 605d6a5: **A thin runner for straightforward games.** `new Runner(engine, flowId?)` plays a flow a beat at a time as events
  (`line`, `text`, `gameEvent`, `choice`, `ended`): `begin(scene?, block?)`, then `next()` for each beat and
  `choose(id)` at a choice, with `stop()` and `rebind(engine)` after a hot swap. Every beat waits for `next()`;
  handlers may call it themselves without deepening the stack. It keeps no save state and dictates no UI or audio.
  The same runner is in Unity, Godot, and Unreal.

### Patch Changes

- b226f49: Uses `@patterkit/runtime` 0.35.0, the Patterplay 0.35.0 release.
- Updated dependencies [b7325b5]
- Updated dependencies [28540ab]
- Updated dependencies [3190418]
- Updated dependencies [3190418]
  - @patterkit/model@0.21.0

## 0.9.6

### Patch Changes

- eb11df2: Uses `@patterkit/runtime` 0.34.0, the Patterplay 0.34.0 release.
- Updated dependencies [af73dcf]
  - @patterkit/model@0.20.0

## 0.9.5

### Patch Changes

- 00db6be: Uses `@patterkit/runtime` 0.33.0, the Patterplay 0.33.0 release.

## 0.9.4

### Patch Changes

- b1e5e0b: A host scope's declarations (`@world`) ship in the bundle with their defaults resolved, as every other declaration's are. Nothing plays differently: a bound resolver still supplies the game's values, and the default is only the fallback the runtime self-backs with.
- 5a36907: Uses `@patterkit/runtime` 0.32.0, the Patterplay 0.32.0 release.
- Updated dependencies [0e0708a]
  - @patterkit/model@0.19.0

## 0.9.3

### Patch Changes

- f09d1c6: Uses `@patterkit/runtime` 0.31.0, the Patterplay 0.31.0 release.
- Updated dependencies [f5775c7]
  - @patterkit/model@0.18.0

## 0.9.2

### Patch Changes

- 4e3e2d6: Uses `@patterkit/runtime` 0.30.0, the Patterplay 0.30.0 release.
- Updated dependencies [e6aa49e]
  - @patterkit/model@0.17.0

## 0.9.1

### Patch Changes

- e31f3db: Uses `@patterkit/runtime` 0.29.0, the Patterplay 0.29.0 release.
- Updated dependencies [54fb3be]
- Updated dependencies [247a652]
  - @patterkit/model@0.16.0

## 0.9.0

### Minor Changes

- f3e1277: The property inspector shows a quality as its ladder, the current stage marked, as both editors do: the family's rung strip from `@wildwinter/app-shell/value-control`, a new dependency with no Electron in it. Picking a rung sets the stage.

### Patch Changes

- cd8a91a: Uses `@patterkit/runtime` 0.28.0, the Patterplay 0.28.0 release.
- Updated dependencies [f3e1277]
  - @patterkit/model@0.15.0

## 0.8.10

### Patch Changes

- 9c2b88b: Uses `@patterkit/runtime` 0.27.0, the Patterplay 0.27.0 release.

## 0.8.9

### Patch Changes

- 68302a3: Uses `@patterkit/runtime` 0.26.1, the Patterplay 0.26.1 release.

## 0.8.8

### Patch Changes

- 1c849f7: Uses `@patterkit/runtime` 0.26.0, the Patterplay 0.26.0 release.

## 0.8.7

### Patch Changes

- 6c805cd: Uses `@patterkit/runtime` 0.25.0, the Patterplay 0.25.0 release.
- Updated dependencies [1a3f2db]
  - @patterkit/model@0.14.0

## 0.8.6

### Patch Changes

- db35050: Each package now carries the MIT licence text (LICENSE) in its own folder, so the licence travels with every install.
- Updated dependencies [db35050]
  - @patterkit/model@0.13.1

## 0.8.5

### Patch Changes

- 07e5628: Uses `@patterkit/runtime` 0.24.0, the Patterplay 0.24.0 release.
- Updated dependencies [b3ecb18]
  - @patterkit/model@0.13.0

## 0.8.4

### Patch Changes

- 6d88383: Uses `@patterkit/runtime` 0.23.0, the Patterplay 0.23.0 release.
- Updated dependencies [09f4abc]
- Updated dependencies [9630c0e]
  - @patterkit/model@0.12.0

## 0.8.3

### Patch Changes

- 73cbed5: Uses `@patterkit/runtime` 0.22.0, the Patterplay 0.22.0 release.
- Updated dependencies [a4db109]
  - @patterkit/model@0.11.0

## 0.8.2

### Patch Changes

- aba7994: Uses `@patterkit/runtime` 0.21.0, the Patterplay 0.21.0 release.

## 0.8.1

### Patch Changes

- Updated dependencies [caaf755]
  - @patterkit/model@0.10.0

## 0.8.0

### Minor Changes

- 2cfd00e: A debug link says what it is doing, as on every other runtime: `link.state` (`connecting`, `connected`, or `closed`), `link.build`, and `link.url`.

### Patch Changes

- 1892462: Uses `@patterkit/runtime` 0.20.0, the Patterplay 0.20.0 release.
- b19593d: The audio resolver keeps a base path that is a root: a base of `"/"` used to lose its slash, so a take resolved to a relative path.
- 73087eb: The state logger reads visit counts with the engine's `getVisitCounts()` rather than saving the whole game on every capture.

## 0.7.10

### Patch Changes

- 6a30def: Uses `@patterkit/runtime` 0.19.0, the Patterplay 0.19.0 release.
- e49e5e3: The debug link no longer queues messages once the editor is gone: with no editor running it kept one message per step for the rest of the game. The property helpers (`getProperty`, `setProperty`, `setProperties`) now take a flow as well as the engine, which `@scene` properties need, since each flow has its own. The documented `setProperties(engine, { "@scene.locked": false })` threw.

## 0.7.9

### Patch Changes

- c062a42: Uses `@patterkit/runtime` 0.18.0, the Patterplay 0.18.0 release.
- Updated dependencies [5ac9fb2]
  - @patterkit/model@0.9.0

## 0.7.8

### Patch Changes

- 7ea470f: Uses `@patterkit/runtime` 0.17.0, the Patterplay 0.17.0 release.

## 0.7.7

### Patch Changes

- 65c1fe4: Uses `@patterkit/runtime` 0.16.0, the Patterplay 0.16.0 release.

## 0.7.6

### Patch Changes

- 2797c6f: Uses `@patterkit/runtime` 0.15.0, the Patterplay 0.15.0 release.

## 0.7.5

### Patch Changes

- Updated dependencies [6da8b0c]
  - @patterkit/model@0.8.0

## 0.7.4

### Patch Changes

- d899437: Uses `@patterkit/runtime` 0.14.3, the Patterplay 0.14.3 release.
- e3c7063: The Patterplay JS zip now carries this package's module build too, with its dependencies inside it (except `@patterkit/runtime`, which the zip ships beside it), so it can be copied into a project and used without npm. The npm package is unchanged.

## 0.7.3

### Patch Changes

- 446c2ca: Uses `@patterkit/runtime` 0.14.2, the Patterplay 0.14.2 release.
- dc7ff54: `@wildwinter/scoperegistry` is now a peer dependency, as it is of `@patterkit/runtime`: a game and every engine in it share one registry, so an install must hold exactly one copy. npm installs it for you; if two packages ever need versions that cannot be one copy, the install stops and says so instead of adding a second.

## 0.7.2

### Patch Changes

- ba3d8ec: Accept any `@wildwinter/scoperegistry` from 0.8.0 up to 1.0, so an install keeps one copy of the registry that a game and every engine share, and a later registry release cannot split it into two. `@patterkit/play-helpers` and `@patterkit/ops` also move to `@patterkit/runtime` 0.14.1, which accepts the same range; with 0.14.0 an install held two copies.

## 0.7.1

### Patch Changes

- 40befdb: Requires `@wildwinter/scoperegistry` ^0.8.0, whose new editing entry point (`@wildwinter/scoperegistry/scopes`) these packages do not use; no behaviour change.
- Updated dependencies [40befdb]
  - @patterkit/model@0.7.0

## 0.7.0

### Minor Changes

- b91b7e1: One registry per game. `SaveGame` is version 3 (`SAVE_VERSION`): it holds what is not a property, plus the engine's own registry's values under an optional `registry`, and the version 2 shape is kept as `SaveGameV2` / `FlowSnapshotV2` for readers. Registry keys for Patter's bags are documented beside the types.

  `@patterkit/play-helpers`: `snapshotState` reads the engine's bags directly rather than the save, so it keeps working now that a save carries no property values when the game owns the registry. Its path space is unchanged.

  `@patterkit/ops` carries the inlined runtime for playable-HTML exports, so its copy moves with the runtime.

### Patch Changes

- Updated dependencies [b91b7e1]
- Updated dependencies [7f3db84]
  - @patterkit/model@0.6.0

## 0.6.1

### Patch Changes

- 2e81c41: Requires `@wildwinter/scoperegistry` ^0.6.0, whose `set` now takes an explicit host authority. A host-scope declaration's `writable: false` is the STORY's promise not to write the value, and only the story's: the game writes it through `Engine.setProperty` / `Flow.setProperty` whether the property is self-backed or bound to a resolver. The story's effects are refused exactly as before. This unblocks any host tooling that drives a read-only `@world` property, Patterplay's coverage drivers included.

  `@patterkit/ops` carries the inlined runtime for playable-HTML exports, so its copy moves with the runtime.

## 0.6.0

### Minor Changes

- 38dcf54: `patterplay.min.js`, the zero-build browser drop-in, is now built by `@patterkit/play-helpers` and carries the helpers as well as the runtime on the one `Patterplay` global: `serializeState`, `deserializeState`, the state logger, the inspectors, the Live Link client and audio resolution. A plain page with no bundler can now write and read the family's save text. The file ships from this package on unpkg / jsDelivr (`@patterkit/play-helpers/dist/patterplay.min.js`) and, as before, loose on every play-js release and inside its zip. `@patterkit/ops` bundles the runtime for playable HTML exports itself (runtime alone, as those exports always were), since the shared drop-in grew the helpers.

## 0.5.1

### Patch Changes

- 44e9696: The save format is now the family's contract, owned by `@patterkit/model`.

  `SaveEnvelope`, `SaveGame`, `FlowSnapshot`, `FlowCursor` and the rest of the `patter/save@0` shape are exported from the model (with `SAVE_SCHEMA`), and re-exported from `@patterkit/runtime` and `@patterkit/play-helpers` so existing imports keep working. Nothing the JS runtime writes has changed: its output was always this shape. What changed is that the three native ports now write and read it too, so a save crosses engines, and the conformance corpus carries a save the JS reference wrote that every runtime must load, write back with the same key paths, and continue.

  `@patterkit/ops` ships a fresh snapshot of the playable runtime, so an exported HTML script writes this shape too.

- Updated dependencies [44e9696]
  - @patterkit/model@0.5.0

## 0.5.0

### Minor Changes

- a958b9e: The state logger watches the property bags instead of diffing save snapshots.

  `createStateLogger` is an adapter over the state logger in
  `@wildwinter/scoperegistry` now - the same core the Storylet Engine has always
  used. A property write is logged when it LANDS, on the bag's audit hook, rather
  than at the next `capture()`. The visit counts live in no bag, so those are still
  diffed, which is all this logger used to do for everything.

  What that buys, and why it was worth changing: a diff can only ever report the
  NET change between two captures. A value that changed and changed back was
  invisible, and every write was reported late.

  `capture()` returns the same changes and the line format is unchanged. The
  returned logger gains `dispose()`, which unhooks the auditors - call it when you
  are done with a logger, or it and the bags keep each other alive.

  `StateChange`, `StateSnapshot` and `diffState` are the kernel's types now, and
  re-exported here, so an import that named them from `@patterkit/play-helpers`
  still resolves. `StateValue` is an alias of the kernel's `ScalarValue`.

  Needs `@patterkit/runtime` 0.10.0 or later, whose `Engine.listBags()` and
  `Flow.listBags()` are what the logger mounts.

## 0.4.0

### Minor Changes

- bd33b5c: BREAKING: a property row's address is `path`, not `ref`, and the row now carries `name` and `writable`.

  `listProperties()` returns the row type from `@wildwinter/scoperegistry` itself,
  rather than a local interface redeclaring it. The inspector reads `row.path`
  where it read `row.ref`.

  This shipped briefly as a `PropertyView` that extended the shared row to add
  `path`. `path` is on the shared row now - both product families had forked it to
  add exactly that field - so `PropertyView` was a second name for one type, and it
  is gone rather than left as an alias. `PropertyRow` is re-exported from
  `@patterkit/runtime`, so naming a row needs no dependency on the kernel.

  The two are the same row: `path` is the addressable reference `getProperty` and
  `setProperty` already take (`@patter.gold`), which is exactly what `ref` held.
  What is new is `name`, the bare declared name, and `writable`, which the local
  interface dropped so an inspector could not tell a read-only property from a
  writable one.

  The fork is why this mattered. The shared type lacked a quality's `stages`,
  which was added here instead, so the Storylet Engine - reading the same expr
  property model through the same registry - edited a quality as free text on
  every platform it ships. One row type, one place to add the next field.

## 0.3.3

### Patch Changes

- 2a16584: Move to @wildwinter/expr 0.5.0 and the new @wildwinter/toolkit.

  Opaque ids, the FNV-1a hash, JSON5 source parsing, the find/replace matcher and
  the archive guards now come from @wildwinter/toolkit instead of being
  maintained here and, separately, in the Storylet Engine. No behaviour change:
  the implementations moved, they were not rewritten.

## 0.3.2

### Patch Changes

- 6fbc90c: The debug link announces a flow the host never opened. `flowOpened` was the host's job and nothing
  could check it, so a game that opened a flow and forgot to announce it left Patterpad's follow list
  short - and the omission outlived a reconnect, because the link's hello carries its own flow set.
  A flow the link has not seen now announces itself the first time it is observed; `flowOpened` still
  lists a flow before its first step, and `flowClosed` is still the only thing that ends one.

## 0.3.1

### Patch Changes

- f97f6eb: The `quality` property type (from @wildwinter/expr 0.4.0): a story stage as an ORDERED ladder of named
  stages. Declarations carry `stages`; ordering operators compare by ladder position; `advance()` steps
  to the next stage, saturating at the last; a stage name off the ladder is a compile-time error, and a
  quality with fewer than two stages or duplicate stage names is an invalid declaration. Saves carry the
  stage NAME, so inserting a stage mid-production shifts nothing. Coverage proposals random-walk a
  quality's stages, and the play-helpers state inspector edits one as a dropdown of its ladder.
  - @patterkit/runtime@0.5.1

## 0.3.0

### Minor Changes

- 7bc40af: `createBundleInspector`: the bundle inspector's web view.

  A read-only DOM panel over `describeBundle`, in the same visual grammar as
  `createPropertyInspector`: identity, the addresses game code may call, the `@world` properties the
  host must supply, the story's own declarations, gameData and counts, in collapsible sections.

  The other three runtimes hang this off an imported asset (a Unity CustomEditor, an Unreal details
  customisation, a Godot EditorInspectorPlugin). JS has no asset pipeline, so this is the JS half of
  the same surface: somewhere to LOOK at a bundle rather than only a function that returns one.

  Two rows carry warnings that are otherwise easy to miss: a declared property with no default is
  tagged, since that is a value the host must supply, and a source-debug build says it is not shippable.

## 0.2.1

### Patch Changes

- @patterkit/runtime@0.4.1

## 0.2.0

### Minor Changes

- 97f56aa: The property inspector gains Save/Load state buttons: download the run as a tagged `patter/save@0` envelope file, or restore one - the parity of the Unity, Godot, and Unreal examiner panels.

## 0.1.2

### Patch Changes

- 91b154f: Re-pin `@patterkit/runtime` to the 0.2.2 lockstep release (the four runtimes were realigned to 0.2.2 after a Changesets cascade briefly published `@patterkit/runtime@0.2.1` out of step with the native ports).

## 0.1.1

### Patch Changes

- @patterkit/runtime@0.2.1
