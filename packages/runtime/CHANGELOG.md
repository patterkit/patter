# Changelog

All notable changes to `@patterkit/runtime` (Patterplay JS) are documented here. The Patterplay runtimes - JS, Unity, Unreal, and Godot - share their first two version numbers, which name the features, API, and formats they all have. The last number is each runtime's own fixes, so this runtime releases only when it has something new. This package is versioned by `npm run bump:play`, not by Changesets.

## [Unreleased]

## [1.1.4] - 2026-12-17

### Changed

- **The runtime's code is split into smaller files.** Nothing changes for your game, since the API, saves, and behaviour are the same. If you step into the runtime in a debugger, or read its source maps, you'll find the code in different files. `docs/architecture.md` in the Patter repository shows where each part lives.

## [1.1.3] - 2026-12-13

### Changed

- **One package fewer to install.** The specificity scorer the runtime uses now comes from `@wildwinter/expr` itself (its `specificity` entry, from expr 1.1.0), so `@wildwinter/expr-specificity` is no longer a dependency. Nothing in how lines and options are chosen has changed.

## [1.1.2] - 2026-12-13

### Changed

- **The helpers now come with the runtime.** Import them from `@patterkit/runtime/helpers` and remove `@patterkit/play-helpers`, which isn't published any more. The helpers themselves haven't changed: `Runner`, save and load, the property setters, the state logger, the Live Link client, the inspectors, and audio resolution all work as before. The Unity, Unreal, and Godot runtimes already carried theirs inside the plugin.
  - The `patterplay.min.js` drop-in is now served from this package: `https://unpkg.com/@patterkit/runtime/dist/patterplay.min.js`. The old address keeps serving the last version it had.
  - The release zip holds one package folder, `@patterkit/runtime`, with the engine and the helpers in it.
  - Don't keep the old `@patterkit/play-helpers` beside a newer runtime: its last version pins runtime 1.1.1, so an install would hold two runtimes.
  - `@patterkit/dialect` is now part of `@patterkit/model`, which the runtime already depended on, so an install has one package fewer.

## [1.1.1] - 2026-11-29

### Changed

- **No changes in this runtime.** This lockstep release ships Patterplay for Unreal's fix for Reimport, which now shows on a bundle's menu in the Content Browser.

## [1.1.0] - 2026-11-22

### Added

- **Show a letter, a book page, or a sign in one call.** `engine.runText(scene, block)` plays a block and gives you its text as one string, a line per text beat, with values filled in and in the player's language (a `separator` option changes what goes between them). It plays on a flow of its own that's thrown away afterwards, so the same block reads the same each time and nothing lands in your save. Pass a `flow` name to reuse that flow instead, so variations move on. A text block shouldn't hold dialogue or choices, so if it reaches either it stops there and throws.

## [1.0.5] - 2026-11-21

### Fixed

- **A bound World's unset names read their declared defaults.** A name your game hasn't set yet in a World you bind through `hostScopes` now reads the default the project declares for it, as it would with nothing bound, where it used to read as unset (false in a condition, a failed sum). Reading a default writes nothing to your World.

## [1.0.4] - 2026-11-17

### Changed

- **No changes in this runtime.** This lockstep release lets Unity, Unreal, and Godot games bind `@world` in the editor, with a Patter World their game fills, and ships the Godot runtime's second fix for C# games that crashed as they quit.

## [1.0.3] - 2026-11-15

### Changed

- **No changes in this runtime.** This lockstep release ships the Godot runtime's fix for C# games that crashed as they quit.

## [1.0.2] - 2026-11-15

### Changed

- **Installing it brings the story model up to date.** This version needs `@patterkit/model` 1.3.0 or later, so an older one your lockfile holds is updated with it. Nothing about how a story plays changes.

## [1.0.1] - 2026-11-10

### Changed

- **`+` on two strings is now an error at play**, as it already was at compile. Text built from pieces can't be translated, so put the value into the line's own text instead. It comes from expr 1.0.1, on every runtime; the Unreal plugin's expr kernel id moves to `ke14a776a`.

## [1.0.0] - 2026-11-08

### Changed

- **Patterplay 1.0.0 is 0.46.2 with a new number and a promise: every 1.x will play the bundles and load the saves your game has today.** From here a patch fixes, a minor adds, and only a major may change behaviour your game relies on, with its notes saying what and why. Every 1.x reads `patter/bundle@0` bundles and `patter/save@0` saves. On `@patterkit/model` and `@patterkit/dialect` 1.x (`>=1.0.0 <2.0.0`) and the 1.x of `@wildwinter/expr`, `expr-specificity`, and `scoperegistry` (a peer, `>=1.0.0 <2.0.0`).

## [0.46.2] - 2026-11-06

### Changed

- **Nothing changed in the runtime**, which is released alongside Patterpad 0.47's Ogg Vorbis recordings: a `.ogg` take resolves like any other, and the Unity and Godot Tour demos play `.ogg` and `.mp3` takes.

## [0.46.1] - 2026-11-06

### Changed

- **Nothing changed in the runtime**, which is released alongside Patterplay for Unreal's bundle import: other plugins hear a `.patterc` import, and Reimport works.

## [0.46.0] - 2026-11-06

### Changed

- **The debug link to Patterpad reconnects by itself after a drop, on every runtime.** In JS it's `@patterkit/play-helpers`' `createDebugLink`. It tries again 1 s after a close or a failed attempt, doubling to 10 s, and back to 1 s once a hello goes; each new socket says hello again with the build and the open flows. One line is logged when an open link is lost and one when it's back, and a link that never opened logs nothing. Frames queue only while the first attempt connects. A link the editor closes with code 4000 (another game connected) stops until the game switches it off and on. Restart Patterpad, or turn its Live Link on after the game has started, and Follow, live edits, and Play in game come back by themselves.

## [0.45.0] - 2026-11-05

### Breaking

- **Speech units have moved to Patterstage.** `speechUnits`, `countSyllables`, and the types `SpeechUnit`, `SpeechUnitKind`, and `SpeechVowel` are gone from Patterplay, with the speech weights' constants and the generated speech table. They only served a mouth, and Patterstage now carries its own copy for that. Nothing else in Patter needs them.
- **A line with no recording is timed by its weighted characters at a speed.** `estimateLineDuration(text, locale?, speed?)` weighs each character (a code point) as 1, a Han character 3, kana 2, a Hangul syllable 2.5, and a soft hyphen 0, at 14 a second times `speed`, clamped to 0.5 to 18 seconds as before. `locale` is reserved and unused. A speed that isn't a finite positive number is 1. A silent line's length changes with the new rule; a line with a recording still lasts as long as the recording.
- **The project's timing setting is a speed now, not syllables a second.** `DEFAULT_ESTIMATE_SYLLABLES_PER_SECOND` is now `DEFAULT_ESTIMATE_SPEED` (1), the bundle's `estimateSyllablesPerSecond` is now `estimateSpeed` (present only when the project sets one, 0.5 to 2.5, higher is faster), and a line or text step's `estimateRate` is now `estimateSpeed`. `spokenText` and `spokenLocale` are unchanged.
- The conformance corpus is version 17: its speech section is gone, and its duration cases are re-pinned for the new rule, with Chinese, Japanese, Korean, soft hyphen, speed, and floor and ceiling cases.

## [0.44.0] - 2026-11-04

### Added

- **Each syllable now carries its vowel, for lip-sync.** `speechUnits(text, locale)` gives a `syllable` unit a `vowel` now: `"a"`, `"e"`, `"i"`, `"o"`, `"u"`, or `"ə"` for a vowel the script shows that isn't one of the five. Move a mouth to a shape at each syllable's peak with it. It's absent on pauses and shut beats, and where the script doesn't say (Han, digits, and scripts outside the set). Latin takes the first vowel of the syllable's vowel group with its accent dropped, which is rough for English and close for languages spelt as they're spoken; Cyrillic the vowel letter; kana its vowel row; Hangul the block's medial vowel; Arabic the written short vowel; Thai the vowel sign. Every runtime reads the same generated table, so they agree. Nothing else about the units changes, so no timing moves. New type `SpeechVowel`.
- The conformance corpus is version 16: its speech cases carry each syllable's vowel, with new cases for the vowel rules.

## [0.43.0] - 2026-11-04

### Added

- **Play in game: Patterpad can ask your running game to start a block.** It's a `play` message on the debug link. Pass `onPlay` to play-helpers' `createDebugLink`; it gets `{ id, sceneId, blockId, takeOver, build? }`. Start the block however your game plays conversations, and answer with `link.replyPlay(id, { started, reason?, detail? })`, at once or later. `reason` is a short code (`busy`, `unknownBlock`, `staleBuild`, or your own) and Patterpad words it. With no `onPlay` the link answers `unhandled` itself.

### Changed

- **A line with no recording can now last half a second, not 1.5, so short exchanges play at speaking pace.** `estimateLineDuration` now clamps to 0.5 to 18 seconds: the shortest a line lasts is a speaking time, the least a spoken word plausibly takes, not a reading time, so an unvoiced "No." answered by "Yes." no longer takes three seconds. The new `SUBTITLE_READING_MIN` (with `LINE_DURATION_MIN` and `LINE_DURATION_MAX`, now exported too) (1.5 seconds) is the least time a line's text should stay on screen to be read: if you show lines as subtitles or overhead text, keep each one up at least that long after a shorter line ends, overlapping the next if you must. The line itself still ends when it's said. The conformance corpus re-pins its duration cases at the floor.
- The conformance corpus is version 15: its new `applyLiveBundle` op holds that play-helpers' `applyLiveBundle` picks the same tier (`"text"` or `"structure"`) as the other runtimes for the same pair of bundles.

## [0.42.0] - 2026-11-03

### Added

- **Your game can read which Patterplay version it's running, so an extension can check it at start-up.** `PATTERPLAY_VERSION` is the runtime's version, as in its `package.json`, and `versionInRange(version, min, maxExclusive)` says whether a version is at least `min` and below `maxExclusive`, by semantic-version order (a prerelease before its release, build metadata ignored, and anything that isn't a version out of range). An extension that ships apart from Patterplay, such as Patterstage or Pattershot, checks the Patterplay it's running on at start-up: `versionInRange(PATTERPLAY_VERSION, "0.41.0", "0.42.0")`. Unity, Unreal, and Godot have the same pair. `npm run bump:play` writes the version, and a check fails if it drifts from the manifests. The conformance corpus is version 14, with the section `versions`.

## [0.41.0] - 2026-11-02

### Added

- **Steering an engine that's already made.** `engine.setSteer(steerer)` sets the steerer on a live engine, as the `steer` option does when it's made, and `engine.setSteer(null)` clears it. It takes effect from the next decision a flow makes, and a hot swap keeps whichever is set. Something that isn't a steerer is reported (`setup`) and leaves the engine unsteered. For tools whose engine a game's director has already built. The conformance corpus is version 13 (a steering case's `setLater`).

## [0.40.0] - 2026-11-01

### Added

- **Steering, for tools.** The engine option `steer` takes a steerer with `gate(point)` and `pick(point)`, for a bake or a test that has to reach content whatever the game's data says. `gate` decides each condition a run, a choice option, or a fallback reaches, and `pick` decides each branch and sequence pick, and each hears every point as it's passed, with its default. An option steered true is offered as eligible, and a hidden one is offered. Steering changes no values, and the log's new `steered` entry says when an answer overruled the engine. Never for a shipped game. The conformance corpus is version 12, with the section `steers`.

## [0.39.0] - 2026-10-31

### Added

- **The units a line is spoken in.** `speechUnits(text, locale)`, re-exported from `@patterkit/model`, breaks a line into its syllables, its beats with the mouth shut (Japanese っ), and its pauses at punctuation, in order, each with a weight and its code-point offsets. A game lays them over a line's length to move a mouth, whether the length is a recording's or the estimate. `countSyllables(text, locale)` gives the syllable count. Counted per script from one generated table every runtime carries: Latin, Cyrillic, Han, kana, Hangul, Arabic, and Thai, with any other script counted roughly by its letters.
- **How each line is spoken.** Every line and text step carries `spokenText`, the line in the project's main language whatever language is shown (interpolated as the shown text is, with caption cues left out, and empty for the caption character's lines), `spokenLocale`, that language, and `estimateRate`, the project's syllables a second for an estimate. An IDs-only bundle has no text, so it carries only the rate.

### Changed

- **`estimateLineDuration(text, locale, syllablesPerSecond)` counts syllables, not characters.** A line with no recording lasts the total weight of its speech units (short pauses weigh 1, long ones 2) at the project's rate, 4 syllables a second unless it sets its own (`estimateSyllablesPerSecond`, 2 to 10), clamped to 1.5 to 18 seconds as before. Pass the step's `spokenText`, `spokenLocale`, and `estimateRate`, so a line is timed in the language it's spoken in, not a translation being shown. A Chinese, Japanese, Korean, Arabic, or Thai line now stays up about as long as it would take to say. A line with a recording still lasts as long as the recording. The conformance corpus is version 11.

## [0.38.0] - 2026-10-30

### Changed

- **`EndReason` is now `FlowEndReason`**, in all four runtimes: the type of an `end` step's `reason` (`"ended"` or `"ran-dry"`). The name said too little, and in C# it clashed with a game's own `EndReason` when a file used both namespaces. The values are unchanged; only code that names the type needs the new name.

## [0.37.0] - 2026-10-30

### Added

- **A choice that runs dry and ends the flow says so.** It still gathers and never throws, but when nothing is delivered after it before the flow ends (a hub whose once-only options have all been used, with no fallback), `onError` hears a `PlayError` of the new kind `dry-choice`, naming the choice, once. A dry choice that play carries on past stays silent: that's the "ask until there's nothing left, then move on" idiom.
- **Why a flow ended.** The `end` step carries `reason`: `"ran-dry"` in that case (an `END` straight after the dry choice still counts), `"ended"` otherwise, including the host's `goto("END")`. The new type `EndReason` names the two. The reason survives save and load (the flow cursor's optional `ranDry`), and a load doesn't report it again. The conformance corpus is version 10, with two cases that hold all four runtimes to it.

### Changed

- Every `end` step now has `reason`, so code that compares one deeply with `{ type: "end" }` needs updating; checking `step.type === "end"` is unaffected.

## [0.36.0] - 2026-10-29

### Added

- **How long a line with no recording lasts.** `estimateLineDuration(text, locale?)`, re-exported from `@patterkit/model`, gives it in seconds: the line's characters at 14 a second, clamped to 1.5 to 18 seconds, a character outside the Basic Multilingual Plane counted once and soft hyphens (U+00AD) not counted. It's Patter's one rule, the same in all four runtimes, in Patterpad's Play window, and in the playable HTML page. The locale is reserved for per-language reading rates and changes nothing yet. The conformance corpus is version 9, whose `durations` section holds every runtime to it.

## [0.35.0] - 2026-10-29

The runtime foundations before 1.0, from the hands-on review of October 2026. Changes marked **Breaking (1.0)** change what an existing game sees. The conformance corpus is version 8.

### Added

- **The project's start scene.** A flow opened, or reset, without a scene starts at the bundle's `start`, at its block when it names one, so a game opens where the writer chose. A bundle without one starts at the first scene, as before.
- **Set-up problems and moved saves are reported.** `PlayError.kind` gains `"setup"` (how the engine was set up: a locale the bundle doesn't have, a host scope it doesn't declare, an engine option it doesn't take; `flow` is `""` and `node` is the locale, token, or option) and `"save"` (a load whose place has gone from the build; `node` is the saved snippet, or the pending choice's group). Both reach `onError` and the decision log as a `diagnostic` entry, as a content error does. A report found while the engine is built is made as the constructor ends, so the handler hears it. The default handler, with no `onError`, still writes each to `console.warn`.
- **`engine.locales`**: the bundle's `{ default, included }`, a fresh copy each call.
- **One rule for a locale**, used by the `locale` option, `setLocale`, `replaceStrings`, and `hotSwap`: case and `_` / `-` don't matter, so the locale itself wins, then its language (`fr` for `fr-FR`), then the bundle's default, whose text keeps the `<Untranslated: id>` marker. Anything but an exact match (a case-only one included) is reported as `setup`. `fr` never looks for `fr-FR`. A hot swap resolves the locale asked for against the new bundle and reports again; `replaceStrings` reports only a fallback that changed. An IDs-only bundle takes the locale as given, unreported.
- **A host scope bound under a token the bundle doesn't declare is reported** (`setup`), naming the declared spelling when only the case differs. Tokens stay case-sensitive: nothing is folded.
- **An engine option the engine doesn't take is reported** (`setup`), so a plain-JS caller's mistyped or retired key (`world`, say) isn't ignored in silence.
- **A save loaded into an edited build resumes at the nearest safe point**, reported as `save` only when its place has really gone: a gone snippet is skipped; a gone next beat ends its snippet there (its onExit and jump run), so nothing plays twice; a gone option offers its choice again; a pending choice none of whose options survive is offered again with what its group has now, or play carries on after it.

### Changed

- **Breaking (1.0): `setProperty` refuses a value that doesn't fit its declaration**, on the engine and on a flow, by throwing and changing nothing, as the Storylet Engine does: the kernel's `valueFits`, so a value a game may set is exactly one a save may carry, and an enum whose own default is `""` takes `""` back. A name the content doesn't declare (in `@patter`, `@scene`, or a host scope the bundle declares) is refused too. The message says what the property takes: `"@patter.gold" takes a number; "lots" doesn't fit`. Another engine's scope is that engine's to check.
- **Breaking (1.0): a pending choice follows the language and the values.** Its options' prompts are built each time the choice is delivered (`advance`, `getChoices`), so `setLocale` reaches a choice already on screen, a property the game sets shows in its prompts, and a save loads in the language of the engine that loads it. The replayed prompt (`replayPromptOnChoose`) is the documented exception: it's spoken exactly as the choice showed it.
- **Breaking (1.0): `engine.locale` is the locale in use**, the one the rule resolved to (`fr` after asking for `fr-FR`; the default after asking for a locale the bundle doesn't have), rather than the string asked for.
- **Breaking (1.0): the gameData the engine hands out is the game's own copy**, flags lists included: on every step, option, `getOutline` and `getBeatSequence` entry, and from `gameDataForScene` and `gameDataForBlock`. A game that edits one changes nothing the engine, or another engine on the same bundle, hands out next. Extension values are not copied: they're the bundle's own, documented as read-only.
- **Breaking (1.0): saves are version 4.** A pending choice keeps its options' ids, eligibility, and gameData, not their prompts; the cursor names the next beat by id (`beatId`, absent when none is left) instead of its index (`beatIndex`); and a frame inside a choice's option carries the choice's id (`choiceId`). Every runtime reads versions 3 and 4 and writes 4; a version 3 save's prompt text is discarded as it loads. `captureFlow` writes version 4, and `restoreFlow` reads 3 and 4.

### Removed

- **Breaking (1.0): version 2 saves no longer load**, nor the `SaveGameV2` and `FlowSnapshotV2` types. Load a version 2 save with a 0.x runtime and save it again to bring it forward.
- **Breaking (1.0): the deprecated API.** `engine.save()` and `engine.load()` (save the registry, or call `saveGame()`), `flow.start()` (use `flow.reset()`), the `world` option (use `hostScopes: { world }`), and the `WorldResolver` and `TraceHandler` types (use `HostScope` and `EngineTraceHandler`).

## [0.34.0] - 2026-10-21

### Removed

- **`extensionSettings(bundle, extension)`** and the bundle's `extensions[id].settings`: extension settings named the gameData field a claim presented, and claims and settings are gone from the extensions spec (2026-10-20). A bundle an older compiler wrote still loads, its settings ignored. On all four runtimes, in the API parity check and the conformance corpus (version 7: the op `expectExtensionSettings` and its cases are gone).

## [0.33.0] - 2026-10-19

### Added

- **`engine.extensionsForSnippet(snippetId)`** reads a snippet's own Patter extension values, beside `extensionsForScene` and `extensionsForBlock`: raw and sparse, a fresh object, empty when the snippet has none, the id is unknown, or it names a node that isn't a snippet. A snippet is named by its id, as a beat sequence or a step names it. On all four runtimes, in the API parity check and the conformance corpus (version 6: `expectExtensions` with `snippet`).

## [0.32.0] - 2026-10-19

### Added

- **`resolveSceneRef` and `sceneAddressIndex`**, re-exported from the model: the one rule for a scene reference (its address first, then its internal id) that openFlow, goto and every engine lookup already used, now one function the engine calls and a tool can too. The Storylet Engine's pairing check and Patterpad's Show Card take it, rather than copies that tried the internal id first (family parity item 1). Nothing plays differently.

## [0.31.0] - 2026-10-19

### Added

- **Action text**: a text step can be action, `action: true` on the step (absent otherwise). It's a dialogue scene's text in a project that doesn't localise it (the new project setting "Localise text lines in dialogue scenes", off by default): a direction for whoever stages the scene, never shown to the player, so a game stages it rather than showing it as on-screen text. Its text is the source in every locale, and it keeps its `padAfter`. A replayed option prompt is never action. The conformance corpus (version 5) pins it on all four runtimes.

## [0.30.0] - 2026-10-18

### Added

- **An extension's settings**: a bundle now carries each Patter extension's settings, every one its manifest declares, with the project's value or else the setting's default. `extensionSettings(bundle, extension)` reads them, by setting name, so a game can tell which gameData field holds what the extension claims (the probe's `deliveryField`, say). It's `{}` for an extension the bundle doesn't have or one that declares no settings. Pinned by the corpus (version 4).

## [0.29.0] - 2026-10-18

### Added

- **A choice's options have game-data fields of their own**: `option` is a node kind, so a project declares fields for options as for any other node, and `effectiveGameData(gameDataFields(bundle, "option"), option.gameData)` resolves the gameData an option arrives with. Pinned by the corpus.
- **Patter extension values**: a bundle can carry the values a Patter extension gives each node, and the runtime hands them over where it hands over gameData: `extensions` on a line, text and game event step, a prompt spoken back, a choice's option, and each beat, block and scene of the outline, by extension id, raw as the bundle wrote them (any JSON: records, maps and lists as well as the seven field types). `engine.extensionsForScene(sceneRef)` and `engine.extensionsForBlock(sceneRef, blockRef)` read a scene's and a block's own. `extensionDecls(bundle, extension, kind)` gives an extension's declarations for a node kind, every default resolved, so `effectiveGameData(extensionDecls(...), step.extensions?.[id])` fills in what a node leaves out, and `extensionsOf(bundle, kind, address)` reads any node's values: the project, a scene, a block, a snippet, an option or a beat. A saved pending choice doesn't carry them: they're read off the bundle as it loads. Bundles without extensions are unchanged. Pinned by the corpus (version 3).


## [0.28.0] - 2026-10-18

### Added

- **Drifted saves are put back, and said.** A saved value its declaration no longer takes (a stage, an enum value or a flag deleted since the save, or a value of another type) goes back to its default as the save loads, instead of reaching the first gate that orders it. Each is reported: the `onRefit` option hears the list of `LoadMisfit`s (scope, name, what the save held); unset, each goes to `console.warn`. A hot swap onto a game's shared registry refits this engine's values too, as does a hot swap that falls back on a fresh engine. An engine reports only its own scopes' values; the rest of a shared registry's stay for their owners.
- **Game data takes flags and quality**, the family's field types: a game-data field's declaration carries `stages` for a quality, and the stage helpers take one.

### Changed

- The value check, the type defaults and the refitting load now come from the shared kernel (`@wildwinter/expr` 0.6.0, `@wildwinter/scoperegistry` 0.9.0), as in every port. Kernel `k1a333a0e`: the Storylet Engine ships the same kernel in the same release round.

## [0.27.0] - 2026-10-17

### Added

- **A quality's stages from game code.** A game holding a quality's value can put it in the story's order without keeping a copy of the ladder: `engine.stageIndex(ref, value)`, `engine.compareStages(ref, a, b)` and `engine.nextStage(ref, value)`, and the same on a `Flow`, which also reaches `@scene`. They give a stage's position (-1 when the value isn't a stage), how two stages compare (-1, 0 or 1, as a condition compares them), and the stage after one, staying on the top rung as `advance()` does. The runtime also exports `stageIndex`, `compareStages` and `nextStage` over a plain list of stages, as the Storylet Engine's runtime does.

## [0.26.1] - 2026-10-17

### Fixed

- **Dependency floors**: the runtime now asks for `@patterkit/model` 0.14.0 or later and `@patterkit/dialect` 0.2.11 or later. It said 0.4.0 and 0.1.6, so npm could keep an older model from an existing lockfile, and the runtime broke on the speaker-label exports it imports from model 0.14.0. Each Patterplay release raises the floors to the versions it was built against.

## [0.26.0] - 2026-10-14

### Added

- **`flow.stepFor(beatId)`**: the step this flow would deliver for a beat right now, built by the same function `advance` uses, so it carries the text in the active locale (interpolated, unless the project is voiced, with closed captions applied) and the speaker's names and label, its pause, Game Data, and tags. It doesn't move the flow, count a visit, or run an effect. Undefined for an id that is neither a beat nor an option's prompt. The conformance corpus pins it on every runtime.

## [0.25.0] - 2026-10-14

### Added

- **Speaker labels**: a line step, a line choice prompt, and a beat's info carry `speakerLabel`, the name to show for the speaker, localised. With a qualifier it is the character's own label for that pair when the project gives one (`speaker:<NAME>:<qualifier>`), else the project's speaker pattern (`speaker:pattern`, `{name} ({qualifier})` by default) filled with the shown name and the qualifier's shown name; with none, the shown name (the token when the cast gives none). Each piece follows the active locale, then the default, then the authored value. A translated pair label counts only for a pair the project overrides. Absent with no speaker, on a silenced line, and in IDs-only mode. Saved choice prompts carry it, and an older save works it out again on load.

## [0.24.0] - 2026-10-11

### Added

- **Flow capture and restore**: `engine.captureFlow(id)` takes one flow out as a `FlowState`, plain data in the save's own spelling (its snapshot, a `version`, and its own values as a version 2 save's per-flow `scopes` and `sceneBags`, without its id), and `engine.restoreFlow(id, state)` opens it again under any id, as `loadGame` restores each flow. Shared state isn't in it, so a restore rewinds nothing else, and anything a load left waiting under the id is dropped first, as when a flow starts. Refused over an open id, while a checkpoint is open, and for a state with no cursor, changing nothing; capturing is allowed in a checkpoint. The conformance corpus holds every runtime to it.

## [0.23.0] - 2026-10-10

### Added

- **Line padding**: the writer's pause after a line, in seconds. A `line` or `text` step carries `padAfter`, resolved from the beat's own value, else the nearest `padAfterDefault` above it (its snippet, each group around it, innermost first, its block, its scene), else the project's, else the built-in 0.6. Negative is a cut-in, the next line (or game event) starting that long before this one ends; it is clamped to zero only on a snippet's last line or text beat, where nothing certain follows. A choice option's `prompt` carries its `padAfter` too, resolved through its option and never clamped, for a game that voices the prompts itself. The outline and beat sequence carry `padAfter` and, when the beat sets its own, `ownPadAfter`. `DEFAULT_PAD_AFTER` (0.6) is exported. What to do with it is the game's: the docs give the timing rules a writer expects.

## [0.22.0] - 2026-10-10

### Added

- **Speaker qualifiers**: a line can say how it is delivered, a screenplay's `TAM (O.S.)`, without becoming a second character. A `line` step, and a line-kind choice prompt, carries `qualifier`, the qualifier's `gameId` (`vo`, `os`, `radio`, or the project's own), and `qualifierName`, its shown name, resolved as `characterName` is: the active locale's `qualifier:<gameId>` string, then the default locale's, then the authored name. `qualifierName` is absent in an IDs-only build, and both are dropped on a line silenced by closed captions. Saves and the outline and beat sequence carry them too. What a qualifier means is the game's to decide.

## [0.21.0] - 2026-10-07

### Changed

- **A new `Engine` on a bundle another engine already uses no longer rebuilds the tag index.** It is built once per bundle and shared, so a tool that starts a fresh engine for every run (coverage does) starts each in about a third of the time: 0.5 ms rather than 1.6 ms on a 100-scene project.
- **The conformance corpus covers more, and every runtime is held to it**: the outline and beat sequence, the audio resolver's joins, `listProperties`, what a checkpoint refuses while it is open, a save taken inside one, and a block named under another scene.

### Fixed

- **Tags handed out are the caller's own.** `tagsForBeat`, `tagsForScene`, `tagsForBlock`, and a delivered line's `tags` are copies, so a game that edits one changes nothing the engine says afterwards.

## [0.20.0] - 2026-10-06

### Added

- **`hostScopes`, the engine option every other runtime takes**: the scopes the game binds, by token, each a `{ get, set? }` over values it owns, as in `hostScopes: { world: { get, set } }`. A resolver's type is `HostScope`.
- **`engine.buildId`**, as the other runtimes have: the bundle's content hash, the build a debug link handshakes with.
- **A bundle-description section in the conformance corpus.** What `describeBundle` says about one bundle, field for field, held on every runtime.
- **`getVisitCounts()` on the engine and on a flow**, on every runtime: how many times each node has been entered, across every flow or in this one, read without a save.

### Changed

- **Less work per step.** A decision's log entry is built only while the log is on or something is tracing, and a quality's stage ladder is looked up once per set of declarations rather than scanned for on every comparison.

### Deprecated

- **`flow.start()` is deprecated: use `flow.reset()`.** They were the same call under two names. `flow.reset()` is the one public name for beginning a flow again on every runtime (opening a flow begins a new one); `flow.start()` goes in a later release.
- **The `world` option and the `WorldResolver` type: use `hostScopes: { world }` and `HostScope`.** `world` is still the world scope, and goes in a later release.
- **The `TraceHandler` type.** Nothing takes one: `onTrace` takes an `EngineTraceHandler`. It goes in a later release.

### Fixed

- **`reset()` no longer replays a prompt from the run it abandoned.** With prompt replay on, `choose()` leaves the chosen option's prompt waiting for the next `advance()`. `reset()` in between cleared only the choice, so the old prompt played as the restarted run's first beat. Every move that leaves the flow's place (`reset()`, `goto`, `close`) now drops both, through one helper.
- **`onTrace` hears every decision with the log off.** A `run` walk past a snippet whose condition failed, and a write's previous value, were only worked out when the log was on, so a tool tracing a run without the log missed the one and got a write without the other. They are now worked out whenever anything is tracing.

## [0.19.0] - 2026-10-06

### Added

- **`EngineOptions.onError` and `PlayError`.** Each condition or effect that fails while the story plays is reported to `onError` with the flow, what failed (`condition`, `effect`, or `best-match`), the node, the expression's source, and the error. With no `onError`, each goes to `console.warn`. With the log on, each is also a `diagnostic` entry in the decision log.

### Changed

- **A condition or effect that fails no longer stops the story.** A failing condition counts as false, and a failing effect is skipped while the rest of its list still runs, including a story write a read-only `@world` value refuses. This is the same on all four runtimes; JS used to throw out of `advance()`.
- **A part of a Best-match condition that fails scores as false**, as on the other three runtimes. JS threw while scoring.
- **A selector evaluates each condition once.** It evaluated each child's condition twice, so a condition calling `random(a, b)` drew twice and the logged verdict could disagree with the pick.
- **A shuffle draws only from the children in its bag that are still eligible.** A child whose condition went false after the bag was filled could be drawn, and the group then played nothing. When no child left in the bag is eligible, the pass ends as if the bag were empty. Seeded results do not change while every child in the bag stays eligible.
- **`openFlow`, `goto` and the engine's lookups read an address the same way:** a scene's game id first, then its internal id, and a block only within its scene. `openFlow` tried the internal id first, so the two could land in different scenes when one scene's id was another's game id.
- **A choice whose every remaining option is greyed out runs dry**, as a choice with no options does: the fallback follows if there is one, otherwise the flow moves on and `onDryChoice` fires. It used to be offered with nothing the player could take.
- **An option's prompt beat carries tags**: its own and the option's. A replayed prompt and the outline lost them.
- **`loadGame` checks a save before changing anything.** A save missing its flows used to close every flow and load the registry before failing, leaving the engine half-loaded.

### Fixed

- **`@wildwinter/expr` 0.5.1 and `@wildwinter/scoperegistry` 0.8.1 (kernel `k492cf234`):** a listener's own error is no longer reported as a read-only refusal, every listener registered when a write starts hears it exactly once, and the hot path allocates less, with no leaks.
- **A rollback after a load keeps a scene's saved `@scene` values.** After a load, a scene the flow is not standing in keeps its saved values waiting until the flow enters it. Entering it inside a checkpoint and then rolling back used to drop those values, so the next real entry found the defaults and the next save left them out. A new corpus case pins this on all four runtimes.
- **The decision log's `seq` keeps counting after a clear.** The engine's log numbered entries by its length, so after `clearLog()` the numbers started again at 0 and entries read either side of the clear could not be put in order.

## [0.18.0] - 2026-10-05

### Changed

- **`replayPromptOnChoose` speaks back only an authored prompt, and exactly what the choice showed.** A game that turns the option on will see the difference, which is why this is a minor release rather than a patch:
  - An option whose prompt the choice borrowed from its own first content line (a bare-snippet option, or an Option group with no prompt of its own) is no longer spoken back. That line used to play twice in a row, once as the replay and once as content. It now plays once.
  - The replayed prompt carries the text, `character`, `characterName`, and `direction` the choice displayed, instead of resolving the prompt again when it is delivered. So if choosing runs effects first (an Option group that picks a snippet runs its onEnter at once), or the language changes between `choose()` and the next `advance()`, the replay still says what the player saw. In a voiced project a replayed line prompt is now interpolated, as the choice showed it.
  - A save taken between `choose()` and the next `advance()` carries that prompt as shown, in a new optional `pendingPrompt` on the flow's cursor, so the replay after a load is the same. Every Patterplay runtime writes and reads it. A save from an earlier version, without it, still loads and resolves the prompt when it is delivered, as before. The save shape's `FlowCursor.pendingPrompt` is typed in `@patterkit/model`.

## [0.17.0] - 2026-10-05

### Fixed

- **`openFlow` at an address that does not resolve changes nothing.** It threw, but only after closing any flow already open under that name and putting a broken one in its place. It now throws before anything changes. The block must be in the scene you named, as `goto` has always required: a block from another scene used to open there, and now throws. Held across all four runtimes by the conformance corpus, which now also pins a choice step whole (its `groupId` and each option's `prompt`), as this runtime already gave it.

## [0.16.0] - 2026-10-04

### Added

- **Checkpoints: try something, then undo it.** `engine.checkpoint()` opens a checkpoint; `engine.rollback(checkpoint)` puts the game back exactly as it was then, and `engine.commit(checkpoint)` keeps everything. A rollback undoes every change the story made in between: property values in every scope (a game's own `@world` store is written back through the game), visit counts, shuffle and sequence positions, `@scene` bags made since, and every flow's position and random state; a flow opened since is closed, and its name is free again. `engine.inCheckpoint` says whether one is open. The use is asking "would this say anything?" without consequences: move a flow to an address, step it, and roll back if it had nothing to give, so the scene's on-entry effects, the visits, and the shuffle draws never happened. Each change records how to undo itself as it happens, so a checkpoint costs what the steps inside it do, not what the game has built up, and the record is let go when it closes. One is open at a time; while it is, the calls a rollback couldn't undo are refused (`reset`, `loadGame`, `hotSwap`, `closeFlow`, `openFlow` over an open flow, and a flow's own `start`, `reset`, and `restore`). Held across all four runtimes by the conformance corpus.

### Fixed

- **`Flow.restore()` on a running flow keeps that flow's own property values.** It used to drop them back to their defaults, since a snapshot holds a flow's position and memory, not its property values. Loading a save is unchanged.

## [0.15.0] - 2026-10-03

### Added

- **Scene and block gameData you can read at runtime.** The bundle always carried a scene's and a block's gameData, but nothing handed it to the host. Two static reads now do, by internal id or gameId address. They return the node's own overrides, raw, the same rule as a beat's `step.gameData`: the project's field defaults are not merged in (resolve them with `effectiveGameData`), and a block does not inherit its scene's. A node that sets none, or a ref that does not resolve, gives an empty object. `getOutline()` carries the same overrides as `gameData` on each scene and block, left out when empty. Held across all four runtimes by the conformance corpus. `engine.gameDataForScene(sceneRef)`, `engine.gameDataForBlock(sceneRef, blockRef)`.

## [0.14.3] - 2026-09-27

### Fixed

- **The JS zip's module builds work without npm.** The zip carried the npm package's module build, which imports five other packages the zip never included, so copying it into a project and importing it failed until you installed them from npm. The zip now carries builds of the runtime and of `@patterkit/play-helpers` with their dependencies inside them, under `@patterkit/runtime/dist/` and `@patterkit/play-helpers/dist/`. They carry their own registry as a result; to share one registry between engines, install from npm. The npm package is unchanged.

## [0.14.2] - 2026-09-27

### Changed

- **`@wildwinter/scoperegistry` is a peer dependency.** Your game and every engine in it share one registry, so there must be exactly one copy in the install. As a peer, npm installs it once for all of them, and if two packages ever need versions that can't be one copy, the install stops and says so instead of quietly adding a second. npm installs it for you; with a package manager that doesn't install peer dependencies, add `@wildwinter/scoperegistry` yourself.

## [0.14.1] - 2026-09-27

### Fixed

- **One copy of `@wildwinter/scoperegistry` again.** 0.14.0 asked for `^0.7.0` while `@patterkit/dialect` 0.2.1 asks for `^0.8.0`, so an install got two copies, and a `ScopeRegistry` your game made was not the one the runtime used. The runtime now accepts any version from 0.7.0 up to 1.0, so it shares whichever copy the rest of your install has, and a later registry release cannot split it again. The runtime's behaviour is unchanged.

## [0.14.0] - 2026-09-24

### Added

- **Other engines' scopes, with no setting.** A Patter line can name another engine's game-wide scope from the family's shared list (`@story.act` in a condition, an effect, or a `{@story.act}` slot) in any project. It is opaque to the compiler, recorded in the bundle (`externalScopes`), and never self-backed. Content that names one runs only where that engine is on the same registry: without it, `openFlow` and `loadGame` refuse before anything changes (`this content names @story, which no engine on this registry registered: give every engine the game's one registry`), and a write to a scope another engine has since removed fails naming the scope instead of landing in `@patter`.

### Changed

- **One registry per game.** Every property bag the engine holds now lives in a `ScopeRegistry` (`@wildwinter/scoperegistry` 0.7.0): `@patter` under `patter`, and each flow's and scene's bag under a key starting `patter/`. A new `registry` option takes the game's own registry, shared with any other engine in the game; without one the engine makes its own and acts as its own game, so a single-engine game needs no change.
- **The save is version 3.** `saveGame()` holds what is not a property (cursors, PRNGs, visit counts, selector cursors). An engine built without a registry also carries that registry's values under `registry`, so one call is still the whole game; an engine given the game's registry leaves them to the game, which saves the registry once. Version 2 saves still load, their values moving into the registry.
- **A self-backed `@world` is saved.** When the game binds no resolver, `@world` is a property the engine's registry stores, so it rides in the save. A resolver the game binds is still external and never saved. Given the game's registry, the engine self-backs nothing: `@world` is the game's to register there.
- **Every expression reads every registered scope**, so a condition can test another engine's `@story.act` in a combined game. A token two engines both want fails as the second is built, naming the first.
- `hotSwap` hands every bag to the replacement engine on the same registry. The engine it replaces is released and its flows are closed. If the restore fails, the fallback engine keeps the shared properties and restarts each flow, where it used to start everything cold.

### Deprecated

- `Engine.save()` / `Engine.load()`, the shared `@patter` values alone. Save the registry instead.

## [0.13.0] - 2026-09-05

### Changed

- **A `writable: false` host declaration is the STORY's promise, and only the story's: the game writes it.** `Engine.setProperty` / `Flow.setProperty` are the game's surfaces, so they now write a read-only `@world` property whether it is self-backed or bound to a resolver; an effect that writes one is refused exactly as before, with the same sentence. Until now the runtime refused every caller alike, so a game could not advance its own clock through the engine and a Patterplay coverage driver on such a property killed the run - which is how both this project and the Storylet Engine found it, on the same day, in different content (from-storylets/host-writes-to-read-only-world). The rule now lives in the shared kernel (`@wildwinter/scoperegistry` ^0.6.0, an explicit host authority on `set`), so both products mean the same thing by the flag.

## [0.12.1] - 2026-09-04

### Changed

- Version bump only, to keep the four Patterplay runtimes in lockstep. The change in this release is the Godot addon's: it now states the Godot version it needs (4.4 or newer, verified on 4.7), which had never been stated and never been tested. Nothing in this runtime changed.

## [0.12.0] - 2026-09-04

### Changed

- **`patterplay.min.js` moved to `@patterkit/play-helpers`, and carries the helpers.** The browser drop-in used to be this package's own build, runtime alone, so a plain page with no bundler could play but not write the family's save text. It is now built by the play-helpers package (the one that depends on both) with the runtime AND the helpers under the one `Patterplay` global. The play-js release still ships it loose and in the zip; on a CDN it now lives at `@patterkit/play-helpers/dist/patterplay.min.js`, and this npm package no longer contains it. (Asked for by the Storylets side, whose drop-in took the same shape the same day.)

## [0.11.0] - 2026-09-03

### Changed

- **The `patter/save@0` shape is the family's contract, and its types live in `@patterkit/model`.** `SaveEnvelope`, `SaveGame`, `FlowSnapshot`, `FlowCursor` and the rest are exported from the model with `SAVE_SCHEMA`, and re-exported here so existing imports keep working. Nothing this runtime writes has changed: its output was always this shape. The three native ports now write and read it too, so a save crosses engines, and the conformance corpus carries a save this runtime wrote that every runtime must load, write back with the same key paths, and continue.
- **A host-scope declaration's `writable: false` is pinned as the story's promise**, refused whether the scope is bound by the game or self-backed. This runtime always did so; the test now says it in one place, and the three native ports match it from this version.

## [0.10.0] - 2026-09-02

### Added

- **`Engine.listBags()` and `Flow.listBags()`.** The kernel bags with the path each answers to in a log - the shared `@patter` globals and per-scene props on the engine, a flow's own halves prefixed with its id. Parity with the Storylet Engine's method of the same name; it is what a state logger mounts. A stage bag's LOG path is `@scene:<sceneId>.` where its address is `@scene.`, because a log spans scenes and has to say which one.

### Changed

- **The state logger watches the property bags instead of diffing save snapshots.** A property write is logged when it LANDS, on the bag's audit hook, rather than at the next capture. The visit counts live in no bag, so those are still diffed - which is all this logger used to do for everything. What it buys: a diff can only report the NET change between two captures, so a value that changed and changed back was invisible, and every write was reported late. The core is shared with the Storylet Engine, which has always worked this way.
- **Requires `@wildwinter/scoperegistry` ^0.5.0**, which carries the shared state logger.

## [0.9.0] - 2026-09-02

### Changed

- **BREAKING: a property row's address is `path`, not `ref`, and the row carries `name` and `writable`.** `listProperties()` returns the row type from `@wildwinter/scoperegistry` itself, rather than a local interface redeclaring it. `path` holds exactly what `ref` held: the reference `getProperty` / `setProperty` take. `name` is the bare declared name. `writable` is always true here, because Patter has no read-only shared property; it is carried because the row is shared with the Storylet Engine, which does declare them.

  The fork it replaces was not free. A quality's `stages` was added to the local copy and so never reached the shared type, and the Storylet Engine - reading the same property model through the same registry - could not carry a ladder at all: it edited a quality as free text on every platform it ships. One row, one place to add the next field.
- **BREAKING: a row's address is the qualified one, `@patter.gold`, not `@gold`.** Both forms have always resolved on input and still do - an unqualified name defaults to the `patter` scope - so `getProperty("@gold")` is unaffected. What changed is the address a row REPORTS, which is what a state panel displays and what an inspector writes back through. It matches what `@scene` and the other family's scopes have always looked like.

- **Scene and stage state is held in the shared property bag.** `@scene` properties lived in hand-rolled maps that duplicated the bag's own seeding, so they missed its guards: two flows entering one scene now never share a mutable flags list, and a `temporary` property's reset on re-entry goes through the bag, which means a state logger sees it. **The save format is unchanged** - a flat name/value map per scene, and a load that seeds from the bundle's declarations before laying saved values over, so a property a save predates keeps its default.
- **BREAKING: `PropertyView` is gone; `listProperties()` returns `PropertyRow`.** It was the shared row plus a `path`, and `path` is on the shared row now, so the name was a second name for one type. `PropertyRow` is re-exported from `@patterkit/runtime`, so naming a row needs no dependency on `@wildwinter/scoperegistry`.
- **Requires `@wildwinter/scoperegistry` ^0.4.0**, which is where the row's `path` lives.

### Added

- **A decision log, and `onDryChoice`.** Opening a run with `log: true` records what the engine decided and why - each choice with the options it offered, the ones it greyed out and the reason, each jump, each property write with the value it replaced. `Engine.log()` is the whole run in order, a `Flow`'s own log is flow-local, and `onTrace` streams entries live rather than retaining them. `onDryChoice` fires when a choice runs dry - no takeable option, no eligible fallback - so the silent fall-through is observable; it survives alongside the log because it is live feedback, not a record.

### Fixed

- **A quality row carries its ladder.** `stages` was on the row so an examiner could offer the stages instead of a free-text box, and the code that builds rows never filled it in - on this runtime and two others. Every quality row came out without one.

## [0.8.0] - 2026-09-01

### Changed

- **`rngState` is now written UNSIGNED in a save.** It was accumulated with `| 0`, so more than half of all saves carried a negative number where the schema says uint32. The draws were unaffected (signed and unsigned accumulation produce bit-identical draws), but the native ports could not read those saves back: Unity threw, and C++ read them through undefined behaviour.

  Old saves still load here, because restore already coerced, and the native ports now coerce too. No gameplay changes.

- **Flags compare as a SET.** `==` and `!=` on a flags value now ignore order. They are compared as multisets, so a duplicated flag still counts. A flags value IS a set, and its stored order was an artefact of the order somebody happened to add things in: `set_flags(@f, +red)` then `+blue` compared UNEQUAL to the same two flags added the other way round. An expression that relied on that will change answer.

- The PRNG is now `@wildwinter/expr`'s `makePrng` rather than a copy inline here. Same algorithm, same draws; mulberry32 existed thirteen times across the two product families and is a fixed published algorithm neither owns.


## [0.7.1] - 2026-08-30

### Fixed

- **A flow you forgot to announce still shows up in Patterpad's debug link.** `flowOpened` was the host's job and nothing could check it, so a game that opened a flow and did not announce it left the editor's follow list short - and the omission outlived a reconnect, because the link's hello carries that list. A flow now announces itself the first time it is observed; `flowOpened` remains worth calling for a flow that exists before it says anything. Reported from the Storylet Studio side, 2026-08-29. (Same fix in all four runtimes.)

## [0.7.0] - 2026-08-29

### Changed

- Version bump only, to keep the four Patterplay runtimes in lockstep. The fix in this release is Unreal's: a `UPatterFlow` held across a save load pointed at freed memory, because the core rebuilt its flows underneath the wrapper. This runtime is reference counted and never had that fault.

## [0.6.0] - 2026-08-25

### Added

- **The `quality` property type: a story stage as an ordered ladder of named stages.** The value is a stage name; ordering operators compare by ladder POSITION, `advance(@q)` steps to the next stage saturating at the last, and a save carries the stage by name - so a stage inserted mid-production shifts nothing. Declared with `stages` on the property; seeds at the first stage. Corpus-locked across all four runtimes (gating, stepping, and the insertion story through a live hot swap).

## [0.5.0] - 2026-08-21

### Added

- **Cast lists you can query at runtime.** Three static reads answer "who is in this?": the cast the project declares, the speakers of a scene, and the speakers of one block. Scene and block refs take an internal id or a gameId address. The result is the character token a line beat carries, deduped and ordered by first appearance, and it is derived from the AUTHORED structure, so a speaker behind a condition, inside a group, or voicing a choice prompt is included: it answers who _can_ speak, not who a given playthrough heard. Held across all four runtimes by the conformance corpus. `engine.getCast()`, `engine.castForScene(sceneRef)`, `engine.castForBlock(sceneRef, blockRef)`.

## [0.4.5] - 2026-08-20

### Changed

- Version bump only, to keep the four Patterplay runtimes in lockstep. The change in this release is Godot-only (#45); this runtime is unchanged.

## [0.4.4] - 2026-08-20

### Changed

- Version bump only, to keep the four Patterplay runtimes in lockstep. The fix in this release is Godot-only (#45); this runtime is unchanged.

## [0.4.3] - 2026-08-19

### Changed

- Version bump only, to keep the four Patterplay runtimes in lockstep. This release brings the bundle inspector to Unity, Unreal and Godot; `describeBundle` has been in the JavaScript runtime since 0.4.1 and is unchanged.

## [0.4.2] - 2026-08-19

### Changed

- Version bump only, to keep the four Patterplay runtimes in lockstep. This release brings Unity, Unreal and Godot up to the JavaScript runtime's declared-host-scope behaviour; the JavaScript runtime itself is unchanged since 0.4.1.

## [0.4.1] - 2026-08-19

### Fixed

- **A declared host-scope property whose name carried a capital letter could never be read.** With no host resolver bound for a scope, `@world` is self-backed from its declaration defaults - and that bag was seeded with the declared name VERBATIM, while the compiler folds every property reference to lower case. So a bundle declaring `@world.isNight` compiled a reference to `isnight`, the bag held `isNight`, and the two never met: the read returned `undefined` and the gate took the falsy branch, silently playing a different story from the same bundle. Only all-lowercase names ever worked. The bag is now keyed lower case on seed, get and set. (`@patter` and `@scene` already normalised; this resolver was the one that did not.) Declaring such a name is now refused at compile time as well.

## [0.4.0] - 2026-07-30

### Added

- **State logger** (parity: previously JS-only). Watches the mutable runtime state - `@patter` globals, per-scene `@scene` props, and visit counts (shared + per-flow) - and reports what changed between captures, plus a per-step trace including `gameData`. Built on the engine's save-game, so what the logger sees is exactly what a save persists. Identical flattened-path and line format on every runtime.

### Fixed

- The download now includes the **MIT `LICENSE` file**; previously the zip shipped with no licence text at all.

## [0.3.1] - 2026-07-22

### Changed

- Version bump only, to keep the four Patterplay runtimes in lockstep. This release fixes Unreal-only build issues (see the Unreal changelog and #25); the JavaScript runtime is unchanged.

## [0.3.0] - 2026-07-21

### Added

- **Host navigation.** `flow.goto(scene, block?)` sends a running flow to a Game ID address, behaving exactly like an authored `go` jump: the target scene's `onEntry` runs, arriving counts as a visit, and the callstack is replaced (pending call-returns discarded). Being a host action it lands immediately - the rest of the snippet being delivered is abandoned and a pending choice dropped - and it MOVES the cursor without resetting the flow, so variation, visit counts and per-flow properties carry on. Returns `false` with the cursor untouched when the address does not resolve; a block address is scene-scoped.
- **`engine.runFlow(name, scene, block?)`**, the one-call form: opens the named flow if it does not exist, moves it if it does, runs to the next stop and returns the beats played. Reusing the name is the point - a flow owns its selector cursors, so a shuffle keeps its bag and a "once each" list keeps its place from call to call. `[]` means the address has nothing left to give; an unresolvable address throws, so the two are never confused.
- `flow.isClosed`, and `engine.sceneAddress` / `engine.blockAddress` are now matched by all four runtimes (they were JS-only).

### Changed

- Dropping a flow now FINISHES it. `closeFlow`, `engine.reset()` and re-opening a name all leave the old `Flow` inert (`advance()` reports the end, `goto()` refuses), so a stale reference a game still holds can no longer keep running scene entry effects and moving shared state. Re-opening a name still replaces (and so resets) that flow - use `runFlow` when a speaker's variation state should carry on.

## [0.2.2] - 2026-07-13

### Changed

- Internal: the Best match (`specificity`) selection metric now uses the shared `@wildwinter/expr-specificity` package instead of a per-engine inline copy. Behaviour is unchanged and conformance-verified across all four engines.

## [0.2.0] - 2026-07-07

### Added

- **Best match** selection (a new `sequence` order, `specificity`): among the eligible children, play the one whose condition most specifically fits the current state; equally-specific ties break by the seeded shuffle, and a condition-less child is the filler that wins only when nothing more specific applies. Composes with the exhaust axis (re-pickable, or graceful degradation to the filler). Locked by the conformance corpus, so all four runtimes agree.

## [0.1.0] - 2026-07-04

### Added

- The Patter runtime in JS/TS: `Engine` + `Flow` over a compiled `.patterc` bundle - scenes, blocks, run/choice/branch/sequence selectors, sticky/fallback options, call-return jumps, conditions + effects, visit counts, `{@ref}` interpolation, game events, tags, gameData merge-at-read, and whole-game save/load (`saveGame` / `loadGame`).
- The `patterplay.min.js` drop-in: the whole runtime as one self-contained `<script>` file (`window.Patterplay`), for plain HTML pages with no bundler.
- Localisation: play any locale of an Embedded bundle, switch live with `setLocale`, or ship an IDs-only bundle and localise in your own system (`flow.interpolate`). Closed-caption cue stripping via `setClosedCaptions`.
- Live refresh: `replaceStrings` (text-only edits, in place) and `hotSwap` (structural edits, state carried over) - the engine side of Patterpad's Live Link hot reload.
- Structure introspection: `getOutline()` / `getBeatSequence()` expose the authored tree (per-beat text, character, gameData, tags) for tooling.
- Companion helpers live in `@patterkit/play-helpers` (save envelopes, property setters, state logger, Live Link client, property inspector, audio resolution).
- Distribution: `patterplay-js-<version>.zip` on each `play-js-v*` GitHub Release (the runtime + module builds + two demos, no npm needed), npm, and the CDN drop-in - all the same version.
