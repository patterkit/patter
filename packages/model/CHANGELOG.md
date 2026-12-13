# @patterkit/model

From 1.4.0 the Patter tools (`model`, `core`, `ops`, and `cli`) share one version and release together.

## [Unreleased]

## [1.4.0] - 2026-12-13

### Changed

- **The Patter dialect is now part of this package.** Everything `@patterkit/dialect` exported (the dialect itself,
  `buildSchema`, `interpolate`, `stripCaptions`, `splitRef`, and the rest) comes from `@patterkit/model` under the
  same names, so change the import and remove `@patterkit/dialect`, which isn't published any more. Nothing about the
  dialect has changed.
- **The Patter tools now share one version.** `model`, `core`, `ops`, and `cli` have always released together; from
  this release they carry the same number, so one version tells you the whole set.

## 1.3.0

### Minor Changes

- c964518: **One walk over every line, and quicker exports.** `@patterkit/model` adds `walkBeats`, which visits every line,
  text, and choice prompt under a scene's content, and `beatsOf`, a single node's own. The tools use them in place of
  their own copies, so a new kind of line can't be missed in one place and caught in another.

  - `export`, `format`, and `pack` look through the project folder once instead of once per kind of file, and export
    rereads only the files that changed since the last check, which saves time on every Auto Rebuild of a project
    with many voice clips beside it.
  - `validate` and `export` now share one set of content checks, so a check added later reaches both.

## 1.2.0

### Minor Changes

- bdd7e2b: **Placeholder Speech can use HD voices.** A project can choose Google's Chirp 3 HD voices, which read lines far more
  naturally, in place of the Standard ones. They cost more on your own Google account, so they're opt-in: Standard stays
  the default, and a project on Standard makes exactly the same files as before.

  - `placeholderSpeech.tier` is `"standard"` (or absent) or `"hd"`. HD has its own frozen voice lists for every accent,
    30 voices each, and its files are 24 kHz.
  - A character's own voice from the other tier is used as chosen, and `patter placeholder-speech` notes it, and notes
    when a run uses HD voices.

## 1.1.1

### Patch Changes

- 3841b27: **An extension's built-in table entries count as choices.** Where an extension's manifest says what a table already
  holds (a map's `builtIn`), a pick that offers the table's names now offers those too, and `patter validate` accepts
  them, so an extension no longer has to repeat them as fixed words.

  - It comes with toolkit 1.3.0, which also checks the built-in entries themselves: one that doesn't fit the table is
    `built-in-misfit`, and `builtIn` on anything but a map with text keys is `built-in`.
  - A bundle carries the project's own table as it is: the built-in entries are for the editors, and the extension's
    runtime keeps its own copy.

## 1.1.0

### Minor Changes

- 8125396: **Placeholder Speech: hear a scene before anyone records it.** A project can turn on stand-in speech for every
  spoken line, made by Google's Text-to-Speech from the line's words into one recording status's folder, below
  scratch, so any real voice clip is heard instead. It sounds like a stand-in on purpose: Google's Standard voices only,
  16 kHz, trimmed of silence.

  - The project file gains `placeholderSpeech` (the status, the key file's path, the accent, and whether the speech
    stays out of version control), and each cast member an optional `placeholderVoice`. With no voice chosen, a
    hash of the name picks one, narrowed by a gender of male or female; `keepPlaceholderVoices` keeps a renamed
    character's voice.
  - `patter placeholder-speech` makes it from the command line, with the key from the project or
    `GOOGLE_APPLICATION_CREDENTIALS`, so a build machine can hold the one key: `--scene`, `--dry-run`, `--force`,
    and `--soft` (no key is a note, not a failure). A key is a service account's JSON key or a person's gcloud sign-in
    (`gcloud auth application-default login`, billed to its quota project), found where gcloud keeps it when nothing
    else names a key. The work is `planPlaceholderSpeech` and `runPlaceholderSpeech`
    in ops, shared with Patterpad.
  - **Voice clips are stamped `PTRK`, no longer `DINK`.** The text hash a voice clip was made from is now written to
    a `PTRK` chunk. `DINK`, from Dink and earlier Patterpads, is still read, so existing voice clips keep their
    out-of-date flag. Placeholder Speech adds `PTPS`, a hash of the whole request, so a changed voice remakes a
    line. The stamp helpers are in core (`textHash`, `readTextStamp`, `withStamps`).
  - **The audio manifest names only voice clips whose line is in the project.** A deleted line's voice clip, or a cut
    line's, is left out straight away, and a manifest is still written when every one is left out.
  - **`patter export --audio-manifest-out <file>`** writes a shipping manifest to a build folder, and
    `--no-placeholder-speech` leaves Placeholder Speech out of it, so the development manifest beside the audio keeps
    it.
  - The report counts lines still to record, with placeholder-only lines among them, when Placeholder Speech is on.

## 1.0.1

### Patch Changes

- cb64278: Uses `@wildwinter/expr` 1.0.1, where `+` on two strings is an error at play as it already was at compile: text built from pieces can't be translated.
- 1405a9a: **Extensions can start a group of fields closed.** The toolkit moves to ^1.1.0, so a manifest's `groups` table is
  checked and read rather than warned of as a key it doesn't know.

## 1.0.0

### Major Changes

- 1.0.0: the API of the last 0.x release, unchanged, declared settled. From here the version follows semver: a patch fixes, a minor adds, and a major removes or changes a meaning. Built on the 1.x of the shared libraries (`@wildwinter/expr`, `toolkit`, `expr-specificity`, `app-shell`; `@wildwinter/scoperegistry` stays a peer, now `>=1.0.0 <2.0.0`, one copy per install).

## 0.27.1

### Patch Changes

- 5fd516a: Audio Folders take Ogg Vorbis (`.ogg`) takes as well as WAV and MP3, so `patter export` writes them into `patteraudio.json`. When one folder holds more than one format for a line, WAV wins, then OGG, then MP3.

## 0.27.0

### Minor Changes

- d35fee2: **Breaking:** speech units have moved to Patterstage, and a line with no recording is timed by its weighted characters at a speed. model: `speechUnits`, `countSyllables`, `SpeechUnit`, `SpeechUnitKind`, `SpeechVowel`, and the `SPEECH_*` constants are removed; `estimateLineDuration(text, locale?, speed?)` weighs each code point as 1, a Han character 3, kana 2, a Hangul syllable 2.5, and a soft hyphen 0, at `LINE_CHARS_PER_SECOND` (14) times `speed`, clamped to 0.5 to 18 seconds (`locale` reserved, unused; a speed that isn't a finite positive number is 1), with the weights in `LINE_CHAR_WEIGHTS`; `DEFAULT_ESTIMATE_SYLLABLES_PER_SECOND` and its range become `DEFAULT_ESTIMATE_SPEED` (1), `ESTIMATE_SPEED_MIN` (0.5), and `ESTIMATE_SPEED_MAX` (2.5); the project file's and bundle's `estimateSyllablesPerSecond` is now `estimateSpeed`, and `normaliseEstimateSpeed` reads an old project's value as `estimateSpeed = old / 4`. core: the problem `invalid-estimate-rate` is now `invalid-estimate-speed`. compiler: the bundle carries `estimateSpeed` when the project sets one. ops: loading a project reads the old key as the new, and the playable HTML page times lines by the step's `estimateSpeed`. conformance: corpus version 17, the speech section removed and the duration cases re-pinned, with new ones; a spoken step records `estimateSpeed` in place of `estimateRate`.

## 0.26.0

### Minor Changes

- c78b591: Each syllable says its vowel: `speechUnits` gives a `syllable` unit a `vowel` (`"a"`, `"e"`, `"i"`, `"o"`, `"u"`, or `"ə"` for a vowel the script shows that isn't one of the five) where the script says it, for a tool or game that moves a mouth to a shape at each syllable's peak. It's absent on pauses and shut beats, and for Han, digits, and scripts outside the set. Latin takes the first vowel of the syllable's vowel group, its accent dropped (rough for English, close for languages spelt as they're spoken); Cyrillic the vowel letter; kana its vowel row; Hangul the block's medial vowel; Arabic the written short vowel; Thai the vowel sign. Nothing else about the units changes, so no timing moves. New type `SpeechVowel`. The conformance corpus is version 16: speech cases carry each syllable's vowel, with new cases for the vowel rules.

## 0.25.0

### Minor Changes

- 2186d3a: A line with no recording can be quick: `estimateLineDuration` now clamps to 0.5 to 18 seconds, not 1.5 to 18, since the shortest a line lasts is a speaking time, the least a spoken word plausibly takes, not a reading time. An unvoiced "No." answered by "Yes." no longer takes three seconds. `@patterkit/model` gains `SUBTITLE_READING_MIN` (1.5 seconds), the least time a line's text should stay on screen to be read, for a tool that shows lines as subtitles or overhead text: it keeps the text up at least that long after a shorter line ends, overlapping the next if it must, while the line itself still ends when it's said. The playable HTML page takes the new pace (its lines stay on the page as they play). The conformance corpus is version 15: the duration cases at the floor re-pinned, and the scripted op `applyLiveBundle`.

## 0.24.0

### Minor Changes

- 4e3910a: A line with no recording is timed by the syllables it would be spoken in, not its characters, so a Chinese, Japanese, Korean, Arabic, or Thai line no longer leaves the screen too soon. `@patterkit/model` gains `speechUnits(text, locale)` (the line's syllables, shut beats, and pauses, each weighed, with code-point offsets, from one generated table every runtime carries) and `countSyllables`; `estimateLineDuration(text, locale, syllablesPerSecond)` is their total weight at the project's rate (default 4 a second), clamped to 1.5 to 18 seconds as before. `locale` is the language the line is spoken in, the project's main language. The project's new `estimateSyllablesPerSecond` (2 to 10, the new problem `invalid-estimate-rate` outside that) reaches the bundle only when set. The playable HTML page times each line by its text in the project's main language, whatever language it shows. The conformance corpus is version 11: the `speech` section, the duration cases re-pinned, and the spoken fields of a line or text step.

## 0.23.0

### Minor Changes

- 3545cbe: Folders for organising the scene list. The project file gains `sceneFolders` (each folder's id, name, and optional parent) and `sceneFolder` (scene id to folder id), and `sceneOrder` now holds folder ids as well as scene ids, so folders and scenes mix in one order. They're navigation only: no file moves and nothing reaches the bundle. The model's `sceneFolderLayout` and `sceneFolderPath` lay the list out, forgiving a missing folder or a loop of parents; the loader sorts scenes as the list shows them (`applySceneNavOrder`). A merge now merges `sceneOrder` by moves, so two people moving different scenes both land, and only one scene moved two ways clashes; folders merge field by field, and filing scene by scene. The report, voice script, and loc spreadsheets gain a Folder column when a project has folders (`sceneFolderPaths`); the loc import never reads it.

### Patch Changes

- e1c5d38: A choice that can run dry is judged by what follows it. `validateProject` now follows jumps and calls across blocks and scenes to find a choice that can be played again (a hub reached round a hall, say), and leaves out one inside a once-only option, which plays at most once. Where nothing follows a choice that can run dry, so the dialogue would end there, it's the new warning `choice-ends-dry`; where play carries on after it, `choice-can-empty` is now a note, the new severity `info`, which never counts as an error or a warning (`patter validate` prints it as `note:`). The model's flow cursor gains an optional `ranDry`, and the conformance corpus is version 10: the runtime's `end` step reason and the `dry-choice` problem. The Coverage Test lists a choice that ran dry once, as a dry choice, not again as a content error.

## 0.22.0

### Minor Changes

- 5a0609b: How long a line with no recording lasts is Patter's own rule. The model gains `estimateLineDuration(text, locale?)`: the line's characters at 14 a second (`LINE_CHARS_PER_SECOND`), clamped to 1.5 to 18 seconds (`LINE_DURATION_MIN`, `LINE_DURATION_MAX`), a character outside the Basic Multilingual Plane counted once and soft hyphens (U+00AD) not counted. The locale is reserved for per-language reading rates and changes nothing yet. The playable HTML page times its lines by it, through the runtime it inlines, and ops no longer depends on `@wildwinter/game-subtitles`. A page's line timing is unchanged.

## 0.21.0

### Minor Changes

- b7325b5: **A character keeps their colour through a rename.** `CastMember` gains an optional, authoring-only `colour`:
  a slot of the editors' 12-colour palette (0 to 11). Absent, a character's colour still comes from a hash of
  their name, so a cast needs no setup; renaming a character in Patterpad stamps the slot their old name had,
  so their cues don't change colour. It never reaches a bundle: `BundleCastMember` leaves it out, and the
  compiler's cast allow-list doesn't copy it. In ops, `characterColour(name, stored?)` answers the stored slot
  when it's a valid one, `castColours(cast)` maps names to their stored slots, a `line` element of the readable
  script carries its speaker's `colour`, so the Word, PDF, and editable scripts paint the cue in it, and
  `keepCastColours(cast, renames)` stamps the old name's slot on each renamed member that has none.
- 3190418: Save format 4, for 1.0 (the hands-on review of October 2026). **Breaking:** a saved pending choice keeps its options' ids, not their text, so it shows in the current language; a flow's cursor saves the next beat's id (`beatId`) instead of its index, and a frame inside a choice's option its choice's id (`choiceId`), so a save loads into a patched build. `SAVE_VERSION` is 4; the model keeps the version 3 shape (`SaveGameV3`) for loading, and drops the version 2 shapes (`SaveGameV2`, `FlowSnapshotV2`). Coverage drops a saved driver value that no longer fits its declaration, and skips a write the engine refuses, rather than failing the run.
- 3190418: The project's start scene reaches the game (the hands-on review of October 2026). The bundle gains `start` (`{ scene, block? }`), written by the compiler when the project's start names a scene, and block, the bundle has, and folded into both hashes only when present, so bundles without one are unchanged. `validate` warns `no-start` when a project with scenes sets none, and `dangling-start` when it names a scene or block that has gone: either way a game that doesn't name a scene starts at the first one. `patter init`, and so Patterpad's New Project, sets the start to its one scene, and the playable HTML export opens at the bundle's start, block included.

### Patch Changes

- 28540ab: **One Game ID rule for the family.** `gameIdify` and `isValidGameId` now come from `@wildwinter/toolkit`
  (0.4), which Storylets addresses its cards by too, so a scene and the card that plays it can't disagree
  about an address. `@patterkit/model` takes the toolkit as a dependency and re-exports both, as
  `@patterkit/core` re-exports model's, so nothing that imports them changes. The rules are the same as
  before: lower case, apostrophes dropped, any other run of punctuation a single hyphen.

## 0.20.0

### Minor Changes

- af73dcf: Claims on host fields, and the manifest settings that named them, are gone from Patter extensions (ruled 2026-10-20, with `@wildwinter/toolkit` 0.3.0, which warns `removed-key` on a manifest that still has `settings` or a target's `claims`, and ignores them). The model drops `ProjectExtension.settings` and `BundleExtension.settings`. The compiler no longer checks a pin's settings or a claim on a gameData field, and the bundle carries no `extensions[id].settings`. `patter validate` warns once per extension whose pin in the project file still has `settings`, since nothing reads them now; the compile ignores them. The project file's three-way merge no longer merges a pin's settings key by key: each key of a pin merges as one value.

## 0.19.0

### Minor Changes

- 0e0708a: One exported rule for a scene reference: `resolveSceneRef(scenes, ref, byAddress?)` in the model resolves by the scene's address (its effective gameId) first, then its internal id, and `sceneAddressIndex(scenes)` builds the address lookup once for many references, so a tool that has to land where the game will calls the same function rather than keeping a copy. The runtime resolves with it, and ops' playable runtime is regenerated to match; nothing plays differently.

## 0.18.0

### Minor Changes

- f5775c7: Action text: the project setting `localiseDialogueText` (off by default), `action: true` on a bundle's text beat, `textAction` on a translated loc shard, and the helpers `isDialogueScene` and `textIsAction`. A dialogue scene is one with a line naming a character, an option's prompt included. With the setting off, its text beats are action: a direction for whoever stages the scene, never shown to the player, and never localised. A text scene's text, and an option's prompt, are localised whatever the setting says.

## 0.17.0

### Minor Changes

- e6aa49e: `BundleExtension.settings`: the bundle carries each Patter extension's settings, every one its manifest declares, by setting name, with the project's value or else the setting's default. It's present only when the manifest declares settings, so a bundle whose extensions declare none is unchanged.

## 0.16.0

### Minor Changes

- 54fb3be: `GameDataNodeKind` gains `option`: a choice's option (a group that is a direct child of a `choice` group) declares game-data fields like any other node kind.
- 247a652: The model takes Patter extensions: `ProjectFile.extensions` (the extensions a project takes, each pinned to a version, with its settings), the extension data shard (`ExtensionShard`, `EXTENSION_SCHEMA`, `.patterextension`, kept under the new `layout.extensions`, `extensions/` by default), where manifests live (`EXTENSIONS_DIR`, `MANIFEST_EXTENSION`), and the reserved `unresolved` key a merge marks a shard with (`UNRESOLVED_KEY`). The bundle types gain `Bundle.extensions` and an `extensions` value on each beat and compiled node, absent until a project takes an extension, so every bundle today is exactly what it was. `projectLayout` returns the new `ProjectLayout`.

## 0.15.0

### Minor Changes

- f3e1277: Game data takes the family's field types, shared with Storylets' card and outcome fields: `GameDataFieldType` gains `flags` and `quality`, and `GameDataField` gains `stages`, a quality field's ladder in order. A field's `default` stays optional, and is now documented as resolved into the bundle.

## 0.14.0

### Minor Changes

- 1a3f2db: Speaker labels: how a game shows a qualified speaker's name.

  - `@patterkit/model`: `CastMember.qualifierLabels` (a character's own label with a qualifier, by the qualifier's Game ID), `ProjectFile.speakerPattern` and `Bundle.speakerPattern` (`{name} ({qualifier})` by default), `SavedChoicePrompt.speakerLabel`, and the helpers `speakerLabelKey`, `SPEAKER_PATTERN_KEY`, `DEFAULT_SPEAKER_PATTERN`, `formatSpeakerLabel`, and `usedSpeakerPairs`.
  - `@patterkit/core`: `validateProject` reports a speaker pattern or a character's labels that aren't text (`invalid-speaker-label`), and warns on a character's own label for a pair no line uses (`unused-speaker-label`).
  - `@patterkit/compiler`: the bundle carries the project's speaker pattern when it isn't the default, and each character's own labels for the pairs the lines use.
  - `@patterkit/ops`: localisation exports carry the speaker pattern (`speaker:pattern`, with a note for translators) when the lines use a qualifier, and a `speaker:<NAME>:<qualifier>` string for each pair the writer gave a label of its own; both read back on import. The playable HTML shows the step's speaker label. A project merge merges cast members field by field, and a character's labels pair by pair, so two branches that each change a different field, or each add a label, both land.
  - `@patterkit/ops`: `projectStringSources(project, sourceTable)` gives the source text of every project-level string (display names, qualifier names, the speaker pattern, and pair labels), the one rule the localisation export and an editor's stale tracking share; `authoringPath` is exported beside it.

## 0.13.1

### Patch Changes

- db35050: Each package now carries the MIT licence text (LICENSE) in its own folder, so the licence travels with every install.

## 0.13.0

### Minor Changes

- b3ecb18: - `@patterkit/model`: `FlowState`, one flow taken out of a game as plain data (its `FlowSnapshot`, a `version`, and its own property values), and `FlowValues`, those values in a version 2 save's per-flow spelling (`scopes` and `sceneBags`). `FlowSnapshotV2` is now `FlowSnapshot` plus `FlowValues`, the same shape as before.

  - `@patterkit/ops`: the runtime inlined in playable HTML exports is refreshed to this one.

## 0.12.0

### Minor Changes

- 09f4abc: Line padding: the pause after a line, a writing decision every tool now times the same way.

  - `@patterkit/model`: `padAfter` on line and text beats, in seconds (negative cuts the next line in on this one); `padAfterDefault` on snippets, groups, blocks, scenes, the project, and the bundle; `DEFAULT_PAD_AFTER` (0.6), `PAD_AFTER_MIN` and `PAD_AFTER_MAX`.
  - `@patterkit/core`: `validateProject` reports a pause outside the range (`invalid-pad`), and warns on a negative pause on a snippet's last line, which can't cut in across the seam (`pad-overlaps-seam`).
  - `@patterkit/compiler`: the bundle carries the defaults, and the project's when it sets one, folded into its hashes; a project that sets none compiles exactly as before.

### Patch Changes

- 9630c0e: Speaker qualifiers and line padding, tidied after review.

  - `@patterkit/model`: `HandoffLine.qualifierName`, the qualifier's name as the editable script's cue printed it. Optional, so older handoff records still load.
  - `@patterkit/core`: `validateProject` warns on a qualifier on a line with no speaker (`qualifier-without-speaker`), and on a negative pause on an option's prompt when the option plays no beat (`prompt-pad-without-beat`); it reports a qualifier list that isn't a list, or holds an entry that isn't a qualifier, as `invalid-qualifier` instead of throwing.
  - `@patterkit/ops`: reimporting an editable script reads each cue against the qualifier name it was printed with, so renaming a qualifier in settings after export no longer reads an untouched cue as a change. The project merge merges `qualifiers` per `gameId`, so two branches each adding one both land.

## 0.11.0

### Minor Changes

- a4db109: Speaker qualifiers: a line can say how it is delivered, a screenplay's `TAM (O.S.)`, without becoming a second character.

  - `@patterkit/model`: `LineBeat.qualifier` (the qualifier's `gameId`), `ProjectFile.qualifiers` with `DEFAULT_QUALIFIERS` (`V.O.`, `O.S.`, `RADIO`), `projectQualifiers`, `usedQualifiers`, `qualifierStringKey`, `Bundle.qualifiers`, the qualifier on a saved choice prompt, and qualifier slots on handoff lines and suggestions.
  - `@patterkit/core`: `validateProject` reports a line whose qualifier isn't in the project's list (`unknown-qualifier`) and a malformed list (`invalid-qualifier`).
  - `@patterkit/compiler`: the bundle carries the qualifiers the lines use, and folds them into its hashes; a project that uses none compiles exactly as before.

## 0.10.0

### Minor Changes

- caaf755: The doc comment on `export.bundle` gives the new default, `../patter-dist/<name>.patterc` beside the project. New `DEFAULT_LAYOUT` and `projectLayout(project)`, the one statement of where a project keeps its shards, and the source schema tags as constants (`FLOW_SCHEMA`, `PROJECT_SCHEMA`, `STRINGS_SCHEMA`, `AUTHORING_SCHEMA`).

## 0.9.0

### Minor Changes

- 5ac9fb2: The save shape gains an optional `FlowCursor.pendingPrompt`: the prompt `replayPromptOnChoose` is still to speak back, as the choice showed it. The runtime inlined into playable HTML exports is refreshed to the current engine (only an authored prompt is replayed, exactly as shown).

## 0.8.0

### Minor Changes

- 6da8b0c: Groundwork for the editable script handoff, all additive:

  - A `Suggestion` can now also propose a new speaker (`proposedCharacter`), a new direction (`proposedDirection`), or cutting the beat (`proposedCut`), each with its own baseline for the staleness check. It can credit several people (`authors`, with `author` staying the primary), and record the handoff it arrived in (`handoff`).
  - New `HandoffFile` record (schema `patter/handoff@0`, exported as `HANDOFF_SCHEMA`), with `HandoffLine`, `HandoffRow`, and `HandoffImport`.
  - `DEFAULT_DOCUMENTATION_CLASSES` gains `editor`, delivered to the `editor` channel: notes meant for an outside editor.

## 0.7.0

### Minor Changes

- 40befdb: Shared game scopes (requires `@wildwinter/scoperegistry` ^0.8.0). A game can keep one `game-scopes/` folder where each editing tool writes the properties it declares and reads the others'.

  `@patterkit/model`: `ProjectFile.gameScopes`, a path (relative to the project file) naming the folder when the walk-up from the project would not find it.

  `@patterkit/compiler`: `validateConditions` and `validateInterpolation` take `gameScopes` (the merged folder) and check every scope in it the host spec doesn't hold, with warnings only: an undeclared name (worded by `referenceNote`), a type mismatch, or a write to a read-only property. `exportBundle` takes `gameScopes` too: `game.scopes.json` wins over the project's copy of a host scope, its `@world` is baked into `scopeRegistry` even when the project doesn't declare it, and every other scope in the folder compiles as another engine's does, named in `externalScopes` and never baked in. New exports: `projectScopes`, `externalGameScopes`, `PATTER_SCOPE`, and `EXTERNAL_SCOPES` (re-exported from the dialect).

  `@patterkit/ops`: the loaders discover the folder (`LoadedProject.gameScopes`, `gameScopesMissing`), and export, validate, play, coverage, and reachability pass it on. `runValidate` gains `gameScopes` issues (a file that won't parse, a token two files claim, and a missing override are errors; `patter.scopes.json` out of date and the project's copy of a game scope differing are warnings), and `ok` now counts only errors among condition and interpolation issues. `runPlay` and coverage stand other engines in from the folder (`previewRegistry`) when the bundle names them. New helpers for editors: `patterScopesFile`, `patterScopesWrite`, `planWorldSave`, `planShareScopes`, `worldSettingsScopes`, `defaultGameScopesDir`, `gameScopesCatalogue`, `gameScopeTokens`.

  `@patterkit/cli`: `export` writes `game-scopes/patter.scopes.json` when there is a folder and the file would change; `validate` prints the folder's issues as `[game-scopes]`, and prints warnings as such without failing; `play` and `coverage` run content naming another engine's scope where the folder declares it.

## 0.6.0

### Minor Changes

- b91b7e1: One registry per game. `SaveGame` is version 3 (`SAVE_VERSION`): it holds what is not a property, plus the engine's own registry's values under an optional `registry`, and the version 2 shape is kept as `SaveGameV2` / `FlowSnapshotV2` for readers. Registry keys for Patter's bags are documented beside the types.

  `@patterkit/play-helpers`: `snapshotState` reads the engine's bags directly rather than the save, so it keeps working now that a save carries no property values when the game owns the registry. Its path space is unchanged.

  `@patterkit/ops` carries the inlined runtime for playable-HTML exports, so its copy moves with the runtime.

- 7f3db84: Other engines' scopes, with no setting. `@patterkit/dialect` accepts every game-wide scope token in the family's shared list other than Patter's own (`@story`), opaque, and exports `ENGINE_SCOPES`, `EXTERNAL_SCOPES`, and `withEngineScopes`. The compiler and its validators let those tokens through, record the ones the content names in `Bundle.externalScopes`, and never list them in the bundle's `scopeRegistry`, so the runtime does not self-back them.

## 0.5.0

### Minor Changes

- 44e9696: The save format is now the family's contract, owned by `@patterkit/model`.

  `SaveEnvelope`, `SaveGame`, `FlowSnapshot`, `FlowCursor` and the rest of the `patter/save@0` shape are exported from the model (with `SAVE_SCHEMA`), and re-exported from `@patterkit/runtime` and `@patterkit/play-helpers` so existing imports keep working. Nothing the JS runtime writes has changed: its output was always this shape. What changed is that the three native ports now write and read it too, so a save crosses engines, and the conformance corpus carries a save the JS reference wrote that every runtime must load, write back with the same key paths, and continue.

  `@patterkit/ops` ships a fresh snapshot of the playable runtime, so an exported HTML script writes this shape too.

## 0.4.1

### Patch Changes

- 2a16584: Move to @wildwinter/expr 0.5.0 and the new @wildwinter/toolkit.

  Opaque ids, the FNV-1a hash, JSON5 source parsing, the find/replace matcher and
  the archive guards now come from @wildwinter/toolkit instead of being
  maintained here and, separately, in the Storylet Engine. No behaviour change:
  the implementations moved, they were not rewritten.

## 0.4.0

### Minor Changes

- f97f6eb: The `quality` property type (from @wildwinter/expr 0.4.0): a story stage as an ORDERED ladder of named
  stages. Declarations carry `stages`; ordering operators compare by ladder position; `advance()` steps
  to the next stage, saturating at the last; a stage name off the ladder is a compile-time error, and a
  quality with fewer than two stages or duplicate stage names is an invalid declaration. Saves carry the
  stage NAME, so inserting a stage mid-production shifts nothing. Coverage proposals random-walk a
  quality's stages, and the play-helpers state inspector edits one as a dropdown of its ladder.

## 0.3.0

### Minor Changes

- 614eaa8: Property names are held to the grammar of the expression language that resolves them.

  `@wildwinter/expr` lexes an identifier as `/[a-zA-Z_][a-zA-Z0-9_]*/` and folds it to
  lower case, so `isNight` is a declaration nothing can reach, `9lives` and `not` will
  not parse, and `is-night` is worse than either: it compiles to `@scope.is` MINUS the
  string `night`, quietly meaning something else. `@patterkit/model` now exports
  `propertyNameify`, `isValidPropertyName`, `isCaseOnlyPropertyName` and
  `RESERVED_PROPERTY_NAMES`; `validateProject` reports `invalid-declaration` for a name
  that breaks the rule, in all three places one can be declared (`@patter` globals,
  `@scene` props, host-scope declarations), naming what would actually happen and
  offering the coerced name.

  Existing projects keep working: `loadProject` folds a name that is legal apart from
  its case, since every reference was folded already and nothing observable changes. A
  name that needs more than folding is left alone and reported, rather than guessed at.

  The same rules ship as the defaults in `@wildwinter/app-shell` 0.29.0, and Storyletter
  holds the same pair, so a property name means one thing across both families.

## 0.2.1

### Patch Changes

- b14eadf: `GrammaticalGender` is now `string` (was the closed union `"male" | "female" | "neuter"`), because three genders don't cover every language (common/utrum, animate/inanimate, and so on). A new exported `COMMON_GENDERS` lists the everyday values for editors to offer as auto-suggest defaults. The value is still authoring-only translator context, dropped from the compiled bundle; every export format already carried it as an opaque string, so nothing downstream changes.

## 0.2.0

### Minor Changes

- 34429f0: Stop shipping the voice actor's name in the compiled bundle. `CastMember.actor` was documented as authoring-only but `exportBundle` only stripped `notes`, so every `.patterc` carried the real name of every actor cast. The compiler now copies the cast across field by field (an allow-list: `name`, `displayName`, `gameData`), so `actor`, `notes` and `gender` stay out, and a field added to `CastMember` later cannot start shipping by accident. The new `BundleCastMember` type states the contract for anyone reading a bundle. Note that this changes bundle content for any project that names actors, so `content.hash` / `structureHash` shift and old saves may be gated as stale.
- 34429f0: Add `CastMember.gender` (a new `GrammaticalGender` type: `male` / `female` / `neuter`, absent = not specified) and carry it into the localisation handoff as translator context, so gendered languages can inflect a character's own lines: a `Gender` column in the Excel export, a `#. Gender: <g>` extracted comment in PO/POT, and `context.gender` on each JSON `LocEntry`. It is export-only (regenerated from the cast each export, never read back by `applyLoc`) and the compiler strips it from the runtime bundle alongside `notes`.
- c61c146: Add a per-line "needs re-record" flag (#227). `AuthoringFile.rerecord` (beat id -> true) marks a dialogue take that exists but must be redone; the new reserved `RERECORD_STATUS` masks the line's recording status everywhere it is read, so a "recorded" line still surfaces as work. `mergeAuthoring` now returns the `rerecord` set and ops exposes `effectiveRecording()`, which the recording script (`runVoiceScript`), the production report (`runReport`, with its own re-record bucket), and status browse (`runStatusBrowse`, filterable by `rerecord`) all resolve through. Authoring-only; never compiled into a bundle.

## 0.1.2

### Patch Changes

- 65f6ccb: Add the `autoRebuild` field to `ProjectFile` (Patterpad's opt-in auto-recompile setting). Editor-only, never reaches the bundle; this just lets the published model types describe it.

## 0.1.1

### Patch Changes

- 00bc37f: Add the `specificity` value to `SelectorOrder` (the Best match sequence selector). Type-only: the Best-match runtime behaviour ships in `@patterkit/runtime`, and the compiler carries the mode verbatim; this just lets the published model types describe it.
