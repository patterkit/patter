# How the runtime is built

Patter plays its compiled bundles through four runtimes, for JavaScript, Unity (C#), Unreal (C++), and Godot (GDScript). They present the same API and behave the same way, which the conformance corpus in `packages/conformance` checks. They're built the same way too, so this page describes all four. The JavaScript runtime in `packages/runtime` is the reference, and the file names on this page are its own.

## Engine and flows

An `Engine` is made from one compiled bundle. It owns the bundle, the state every conversation shares, and a set of named flows. A `Flow` is one conversation in progress, with its own cursor, its own random number generator, its own visit counts and selector positions, and its own copy of the properties that aren't shared. You open one with `engine.openFlow(id)` and play it with `flow.advance()` and `flow.choose(id)`.

Several flows can run at once. Each one is addressed directly, so there's no "current flow", and a jump never crosses from one flow to another. When a game wants a different conversation, it switches flows itself.

A flow plays one child at a time:

- A block runs its children in order, skipping any whose condition doesn't hold.
- A group runs its selector. A run plays its children in order, a branch or a sequence picks one child, and a choice stops and waits for the player.
- A snippet runs its `onEnter` effects, delivers its beats one by one, runs its `onExit` effects, and follows its jump if it has one.

A `call` jump pushes a frame onto the flow's stack, so the run it came from carries on afterwards. A plain jump replaces the whole stack. When the stack runs out, the flow ends. Inside `advance()`, `settle()` walks the cursor forward to the next thing the game should see, which is a beat, a choice, or the end. It counts its steps, so a jump cycle with no content in it throws instead of hanging.

## Properties and the scope registry

Every property lives in one `ScopeRegistry` per game, from `@wildwinter/scoperegistry`. A game can hand the engine its registry with the `registry` option, and should when it runs more than one engine. Otherwise the engine makes its own. A scope in the registry is either owned, where the registry keeps the values in a property bag and saves them, or foreign, where the game keeps the values and gives the registry a resolver to read them through.

The story has two scopes of its own. `@patter` holds the project's globals (a bare `@name` is short for `@patter.name`), and `@scene` holds the props of the scene a flow is in. Each property also has a `shared` flag, which is on by default for `@patter` and off for `@scene`. So each scope has two halves:

- The shared half belongs to the engine. The shared `@patter` globals live in one bag, registered under `patter`. Each scene's shared props live in a bag under `patter/scene/<sceneId>`.
- The per-flow half belongs to each flow. A flow's own `@patter` globals live under `patter/flow/<flowId>/patter`, and its props for each scene under `patter/flow/<flowId>/scene/<sceneId>`.

A read or a write goes to the right half by the property's `shared` flag. `properties.ts` holds that rule once, for both classes. The engine reaches only the shared halves, and it refuses `@scene`, which needs a current scene. A flow passes in its own view, so its reads and writes reach both halves.

No expression can name a key that starts `patter/`. The ids in those keys are escaped, so a flow called `npc/bob` can't collide with another flow's scene. The keys are in every save, so every runtime writes the same ones.

Host scopes such as `@world` are declared in the bundle. When the game binds a resolver for one with the `hostScopes` option, the game keeps its values. A standalone engine backs any declared host scope that nobody bound with a bag of its own, saved like any other. On a registry the game passed in, an unbound host scope is the game's to register.

The story's writes and the game's writes follow different rules. A declaration marked `writable: false` refuses the story's writes but never the game's. A game's write must fit what the content declared, so a game can't set a value a save couldn't carry.

## FlowHost

As it's constructed, the engine builds one `FlowHost` and hands the same object to every flow it opens. Most of it is read-only: the bundle, the string tables, the speaker names, and the indexes built from the bundle. The rest is state that flows share and change as they play, such as the shared visit counts, the cursors of shared selectors, the shared `@scene` bags, and a few caches. The engine also changes some settings on it while the game runs, such as the string table when the locale changes, whether captions are shown, and the steerer. A flow holds the host, never the engine.

## Checkpoints and the journal

`engine.checkpoint()` lets a game ask whether some content would say anything, with no lasting effect. The game can move a flow, advance it, and roll back if nothing came of it.

While a checkpoint is open, the host holds a journal. Each piece of state records how to undo its own change at the moment it changes:

- A property write records the value it replaced.
- An entry into a node records the visit counts before it.
- A selector copies its cursor the first time the checkpoint sees it.
- A flow copies its cursor and random number generator the first time it moves.

Nothing copies the whole game, so a checkpoint costs only what the steps inside it do. A rollback runs the recorded undo steps, newest first. The calls that replace or drop flows or bags wholesale can't be undone, so they throw while a checkpoint is open. Those are `reset`, `loadGame`, `hotSwap`, `closeFlow`, `restoreFlow`, and opening a flow over an open one of the same name.

## Saving, and loading into a new build

A save holds what isn't a property. That's each flow's cursor, random number generator, visit counts, and selector cursors, and the visit counts and selector cursors every flow shares. Property values belong to the registry. A standalone engine puts its registry's values in its save, under `registry`. A game that passed in a registry saves that registry once, beside each engine's save. The save format is the same in every runtime, and it's defined in `@patterkit/model`.

A save is often loaded into a different build from the one that wrote it, so a cursor records where it is by id as well as by position. Each stack frame keeps the id of the child it runs next, the active snippet keeps the id of its next beat, and a frame inside a choice option keeps the id of its choice. A load restores the cursor in four steps (the stack, the active snippet, the pending choice, and any prompt waiting to be replayed), and each step finds its place by id.

When the content at the saved place has gone, the flow carries on from the nearest safe point:

- A snippet that has gone is skipped.
- A beat that has gone ends its snippet, so nothing plays twice.
- An option that has gone has its choice offered again.
- A pending choice with no options left is offered again, or carries on past if the choice itself has gone.

The flow reports what it found as a `save` problem through `onError`. It does so once its property bags are back, since offering a choice again reads their values.

A load checks everything it reads before it changes anything. A saved value that no longer fits its declaration, such as a stage deleted since the save, goes back to its default and is reported through `onRefit`.

## Live refresh

An editor can push a freshly compiled bundle to a running game. There are two tiers:

- `engine.replaceStrings(bundle)` is for an edit that changed only text, where the bundle's structure hash is the same. It swaps the string tables and nothing restarts. The next beat shows the new text.
- `engine.hotSwap(bundle)` is for an edit that changed the structure. It saves the game, builds a new engine on the new bundle with the same options and registry, and loads the save into it, so edits under the cursor work out as they would for any load. It returns the new engine, and the old one is finished. If the load fails, the new engine starts each flow again at the top of the scene it was in.

`applyLiveBundle` in `helpers/refresh.ts` picks the tier for you.

## Selectors

A group's selector decides which of its children play. `run` plays them in order, `branch` plays the first one whose condition holds, and `choice` offers them to the player. `sequence` picks one child each time the flow reaches it, in one of three orders:

- `sequential` walks the children in authored order.
- `shuffle` draws without replacement, and never plays the same child twice in a row when another could play.
- `specificity` (Best match) scores each eligible child by how many parts of its condition are holding it true now, plays from the top score, and breaks ties with the flow's random number generator.

A sequence's `exhaust` setting says what happens once every child has played. `once` stops, `stick` keeps playing the last one, and `repeat` starts again. Each sequence keeps a cursor that's saved with its flow, or with the engine for a group marked `shared`.

A steerer (the `steer` option) lets a tool such as a bake answer each condition and each pick itself. It's for tools, never for play.

## Debug link

`createDebugLink` in `helpers/debug.ts` connects a running game to the Patterpad editor over a WebSocket on the same computer (`ws://127.0.0.1:4471` by default), so the editor can follow the story as it plays. The editor listens only on 127.0.0.1, so there's no pairing step. The link never throws into the game loop, and with no editor running its messages go nowhere.

The protocol is `patterplay/debug@1`, with one JSON object per message.

| Message | Sent by | Shape | Sent when |
| --- | --- | --- | --- |
| `hello` | Game | `{ t: "hello", v: 1, build, project?, flows? }` | Each time it connects |
| `frame` | Game | `{ t: "frame", flow, sceneId, beatId, type, choiceId? }` | After each step |
| `flowOpen` | Game | `{ t: "flowOpen", flow }` | A flow opens |
| `flowClose` | Game | `{ t: "flowClose", flow }` | A flow closes |
| `bundle` | Editor | `{ t: "bundle", v: 1, build, data }` | The writer changed the project, and `data` is the whole compiled bundle |
| `play` | Editor | `{ t: "play", v: 1, id, sceneId, blockId, takeOver, build? }` | The writer asked the game to play a block now |
| `played` | Game | `{ t: "played", id, started, reason?, detail? }` | It answers a `play` |

A game handles `bundle` with an `onBundle` handler, usually by passing the bundle to `applyLiveBundle`. It then calls `link.setBuild(hash)`, so the editor knows which build is running.

A game handles `play` with an `onPlay` handler, which answers with `link.replyPlay(id, result)` when it's ready. `takeOver` asks the game to stop what the speakers are doing first, so it shouldn't answer that it's busy. `build` is the editor's bundle hash, so a game on another build can answer `staleBuild`. `reason` is a short code. Patterpad has plain words for `busy`, `unknownBlock`, `staleBuild`, and `unhandled`, and shows any other code as it is. With no `onPlay` handler, the link answers `{ started: false, reason: "unhandled" }` itself.

The link reconnects until the game closes it. When a socket closes or fails to open, the link tries again after a second, doubling the wait each time up to ten seconds, and goes back to one second once a `hello` has been sent. Each new socket sends its own `hello` with the build and the open flows. The link logs one line when an open connection is lost and one when it's back, and nothing for a connection that never opened. Frames wait in a queue only while the first socket is connecting, and after any attempt fails, nothing queues until a socket is open. When another game connects, the editor closes the game it replaced with code 4000. That game doesn't reconnect, so two games never take turns.

## Where each part lives

Each runtime splits the engine the same way, so you'll find the same part in the same place in all four. The
paths are under `packages/runtime/src` for JavaScript, `ports/unity/Patterplay/Runtime` for Unity,
`ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter` for Unreal's engine, and
`ports/godot/addons/patterplay/runtime` for Godot.

| What it holds | JavaScript | Unity | Unreal | Godot |
| --- | --- | --- | --- | --- |
| `Engine`: its construction, flows, locale and captions, live refresh, properties, checkpoints, saving and loading, and the decision log | `engine.ts` | `Engine.cs`, `Engine.Save.cs` | `Engine.h` | `engine.gd` |
| `Flow`: starting and moving, stepping, choices, branch and sequence picks, conditions and effects, and its own property bags | `flow.ts` | `Flow.cs`, `Flow.Evaluation.cs`, `Flow.Bags.cs`, `Flow.Save.cs` | `Flow.h` | `flow.gd` |
| The public types: steps, choice options, trace events, problems, and options | `types.ts` | `Types.cs`, `EngineOptions.cs` | `Types.h` | (dictionaries, documented on the engine) |
| `FlowHost`, and the internal types a flow keeps (a pending choice, a selector's cursor, drift) | `flow-host.ts` | `FlowHost.cs` | `FlowHost.h` | `flow_host.gd` |
| `Checkpoint`, the journal, and the helpers that record undo steps | `checkpoint.ts` | `Checkpoint.cs` | `Checkpoint.h` | `checkpoint.gd` |
| The registry keys the engine's bags live under, and a flow's values as registry sections and back | `keys.ts` | `Keys.cs` | `Keys.h` | `keys.gd` |
| Scene and block addresses to internal ids, and a property ref to its scope and name | `addresses.ts` | `Addresses.cs` | `Addresses.h` | `addresses.gd` |
| Bundle declarations as registry declarations, and mounting the engine's own scopes | `scopes.ts` | `Scopes.cs` | `Scopes.h` | `scopes.gd` |
| Reading and writing properties by ref, checking a game's write, and quality ladders | `properties.ts` | `Properties.cs` | `Properties.h` | `properties.gd` |
| Indexes over the bundle, and copies of the Game Data and tags a game is handed | `bundle-index.ts` | `BundleIndex.cs` | `BundleIndex.h` | `bundle_index.gd` |
| Choosing a locale, and the string tables it reads | `locale.ts` | `Locale.cs` | `Locale.h` | `locale.gd` |
| Steps and choice prompts, with their strings, speaker names, captions, and pauses | `steps.ts` | `Steps.cs` | `Steps.h` | `steps.gd` |
| The sequential, shuffle, and Best match pickers, and a selector's cursor in a checkpoint | `selectors.ts` | `Selectors.cs` | `Selectors.h` | `selectors.gd` |
| Checking a save, a flow's snapshot, and restoring its cursor step by step | `save-state.ts` | `SaveState.cs` | `SaveState.h` | `save_state.gd` |
| The outline, the beat sequence, the cast, and tags, Game Data, and extensions by address | `outline.ts` | `Outline.cs` | `Outline.h` | `outline.gd` |
| `describeBundle`: what a bundle offers a game, with no engine | `describe.ts` | `BundleDescription.cs` | `Describe.h` | `describe.gd` |
| The author tag index, and the pause after each line | `tags.ts`, `pads.ts` | `Tags.cs`, `Pads.cs` | `BundleIndex.h` | `bundle_index.gd` |
| The runtime's version, and the check an extension makes against it | `version.ts` | `PatterplayVersion.cs` | `Version.h` | `patterplay_version.gd` |

`index.ts` holds the JavaScript package's public exports, and `gamedata.ts` its Game Data and extension helpers.
The optional helpers (the runner, the debug link, live refresh, the save envelope, the state logger, the audio
resolver, and the inspectors) are in `helpers/` in JavaScript and beside the engine in each port.

Where a port differs, it's because of its language:

- Unity splits `Engine` and `Flow` into partial classes, so no one file gets long.
- Unreal's engine is header-only standard C++, so the Unreal Editor and a plain compiler both build it, and
  `Engine.h` includes the rest. The Unreal classes Blueprints use wrap it: `UPatterEngine` in `PatterEngine.h`
  and `UPatterFlow` in `PatterFlow.h`, one folder up.
- GDScript has no module-level state, so Godot's helper files are static functions that take the host as their
  first argument. They have no `class_name`, because Godot class names are project-wide. Undo steps are bound
  methods or static functions, never lambdas, since a kept lambda can crash a .NET build of Godot as it quits.
- Godot and Unreal give the host the engine's decision log as a list to add to, where JavaScript gives it a
  function. The host then never holds a function that refers back to the engine.
