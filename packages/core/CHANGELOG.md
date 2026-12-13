# @patterkit/core

From 1.4.0 the Patter tools (`model`, `core`, `ops`, and `cli`) share one version and release together.

## [Unreleased]

## [1.4.0] - 2026-12-13

### Changed

- **The compiler is now part of this package.** Everything `@patterkit/compiler` exported (`exportBundle`,
  `compileExpression`, `validateConditions`, the extension pass, and the rest) comes from `@patterkit/core` under the
  same names, so change the import and remove `@patterkit/compiler`, which isn't published any more. Nothing about
  the compiler has changed, and a project compiles to the same bundle as before.
- **The Patter tools now share one version.** `model`, `core`, `ops`, and `cli` have always released together; from
  this release they carry the same number, so one version tells you the whole set.

## 1.2.1

### Patch Changes

- Updated dependencies [c964518]
  - @patterkit/model@1.3.0

## 1.2.0

### Minor Changes

- bdd7e2b: **Placeholder Speech can use HD voices.** A project can choose Google's Chirp 3 HD voices, which read lines far more
  naturally, in place of the Standard ones. They cost more on your own Google account, so they're opt-in: Standard stays
  the default, and a project on Standard makes exactly the same files as before.

  - `placeholderSpeech.tier` is `"standard"` (or absent) or `"hd"`. HD has its own frozen voice lists for every accent,
    30 voices each, and its files are 24 kHz.
  - A character's own voice from the other tier is used as chosen, and `patter placeholder-speech` notes it, and notes
    when a run uses HD voices.

### Patch Changes

- 357a698: **One dependency fewer.** core no longer installs json5, which it had stopped using once reading source moved to the
  toolkit. Nothing you call changes.
- Updated dependencies [bdd7e2b]
  - @patterkit/model@1.2.0

## 1.1.1

### Patch Changes

- 3841b27: **An extension's built-in table entries count as choices.** Where an extension's manifest says what a table already
  holds (a map's `builtIn`), a pick that offers the table's names now offers those too, and `patter validate` accepts
  them, so an extension no longer has to repeat them as fixed words.

  - It comes with toolkit 1.3.0, which also checks the built-in entries themselves: one that doesn't fit the table is
    `built-in-misfit`, and `builtIn` on anything but a map with text keys is `built-in`.
  - A bundle carries the project's own table as it is: the built-in entries are for the editors, and the extension's
    runtime keeps its own copy.

- Updated dependencies [3841b27]
  - @patterkit/model@1.1.1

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

### Patch Changes

- Updated dependencies [8125396]
  - @patterkit/model@1.1.0

## 1.0.1

### Patch Changes

- cb64278: Uses `@wildwinter/expr` 1.0.1, where `+` on two strings is an error at play as it already was at compile: text built from pieces can't be translated.
- 1405a9a: **Extensions can start a group of fields closed.** The toolkit moves to ^1.1.0, so a manifest's `groups` table is
  checked and read rather than warned of as a key it doesn't know.
- Updated dependencies [cb64278]
- Updated dependencies [1405a9a]
  - @patterkit/model@1.0.1

## 1.0.0

### Major Changes

- 1.0.0: the API of the last 0.x release, unchanged, declared settled. From here the version follows semver: a patch fixes, a minor adds, and a major removes or changes a meaning. Built on the 1.x of the shared libraries (`@wildwinter/expr`, `toolkit`, `expr-specificity`, `app-shell`; `@wildwinter/scoperegistry` stays a peer, now `>=1.0.0 <2.0.0`, one copy per install).

### Patch Changes

- Updated dependencies
  - @patterkit/model@1.0.0

## 0.13.1

### Patch Changes

- Updated dependencies [5fd516a]
  - @patterkit/model@0.27.1

## 0.13.0

### Minor Changes

- d35fee2: **Breaking:** speech units have moved to Patterstage, and a line with no recording is timed by its weighted characters at a speed. model: `speechUnits`, `countSyllables`, `SpeechUnit`, `SpeechUnitKind`, `SpeechVowel`, and the `SPEECH_*` constants are removed; `estimateLineDuration(text, locale?, speed?)` weighs each code point as 1, a Han character 3, kana 2, a Hangul syllable 2.5, and a soft hyphen 0, at `LINE_CHARS_PER_SECOND` (14) times `speed`, clamped to 0.5 to 18 seconds (`locale` reserved, unused; a speed that isn't a finite positive number is 1), with the weights in `LINE_CHAR_WEIGHTS`; `DEFAULT_ESTIMATE_SYLLABLES_PER_SECOND` and its range become `DEFAULT_ESTIMATE_SPEED` (1), `ESTIMATE_SPEED_MIN` (0.5), and `ESTIMATE_SPEED_MAX` (2.5); the project file's and bundle's `estimateSyllablesPerSecond` is now `estimateSpeed`, and `normaliseEstimateSpeed` reads an old project's value as `estimateSpeed = old / 4`. core: the problem `invalid-estimate-rate` is now `invalid-estimate-speed`. compiler: the bundle carries `estimateSpeed` when the project sets one. ops: loading a project reads the old key as the new, and the playable HTML page times lines by the step's `estimateSpeed`. conformance: corpus version 17, the speech section removed and the duration cases re-pinned, with new ones; a spoken step records `estimateSpeed` in place of `estimateRate`.

### Patch Changes

- Updated dependencies [d35fee2]
  - @patterkit/model@0.27.0

## 0.12.2

### Patch Changes

- Updated dependencies [c78b591]
  - @patterkit/model@0.26.0

## 0.12.1

### Patch Changes

- Updated dependencies [2186d3a]
  - @patterkit/model@0.25.0

## 0.12.0

### Minor Changes

- 4e3910a: A line with no recording is timed by the syllables it would be spoken in, not its characters, so a Chinese, Japanese, Korean, Arabic, or Thai line no longer leaves the screen too soon. `@patterkit/model` gains `speechUnits(text, locale)` (the line's syllables, shut beats, and pauses, each weighed, with code-point offsets, from one generated table every runtime carries) and `countSyllables`; `estimateLineDuration(text, locale, syllablesPerSecond)` is their total weight at the project's rate (default 4 a second), clamped to 1.5 to 18 seconds as before. `locale` is the language the line is spoken in, the project's main language. The project's new `estimateSyllablesPerSecond` (2 to 10, the new problem `invalid-estimate-rate` outside that) reaches the bundle only when set. The playable HTML page times each line by its text in the project's main language, whatever language it shows. The conformance corpus is version 11: the `speech` section, the duration cases re-pinned, and the spoken fields of a line or text step.

### Patch Changes

- Updated dependencies [4e3910a]
  - @patterkit/model@0.24.0

## 0.11.0

### Minor Changes

- e1c5d38: A choice that can run dry is judged by what follows it. `validateProject` now follows jumps and calls across blocks and scenes to find a choice that can be played again (a hub reached round a hall, say), and leaves out one inside a once-only option, which plays at most once. Where nothing follows a choice that can run dry, so the dialogue would end there, it's the new warning `choice-ends-dry`; where play carries on after it, `choice-can-empty` is now a note, the new severity `info`, which never counts as an error or a warning (`patter validate` prints it as `note:`). The model's flow cursor gains an optional `ranDry`, and the conformance corpus is version 10: the runtime's `end` step reason and the `dry-choice` problem. The Coverage Test lists a choice that ran dry once, as a dry choice, not again as a content error.

### Patch Changes

- Updated dependencies [e1c5d38]
- Updated dependencies [3545cbe]
  - @patterkit/model@0.23.0

## 0.10.1

### Patch Changes

- Updated dependencies [5a0609b]
  - @patterkit/model@0.22.0

## 0.10.0

### Minor Changes

- 3190418: The project's start scene reaches the game (the hands-on review of October 2026). The bundle gains `start` (`{ scene, block? }`), written by the compiler when the project's start names a scene, and block, the bundle has, and folded into both hashes only when present, so bundles without one are unchanged. `validate` warns `no-start` when a project with scenes sets none, and `dangling-start` when it names a scene or block that has gone: either way a game that doesn't name a scene starts at the first one. `patter init`, and so Patterpad's New Project, sets the start to its one scene, and the playable HTML export opens at the bundle's start, block included.
- aced374: **A warning for content that can never run.** `validateProject` raises `unreachable-after-jump` (a warning) on
  anything after an unconditioned snippet that jumps (`END` included, beats or not) in the same run: a block's
  children, a plain group's, or an option's own run. A `call`, a jump with a condition, and a jump inside an
  option, a conditional group, or a `branch` or `sequence` child hide nothing outside it. The issue's `id` is the
  node that never runs and `jumper` the snippet that jumps. The walk is exported as `neverRunNodes`, and
  coverage's input hints now read it too, so a beat after an unconditioned jump no longer gets a `needsInput` or
  `blockedBy` hint.

### Patch Changes

- 28540ab: **One Game ID rule for the family.** `gameIdify` and `isValidGameId` now come from `@wildwinter/toolkit`
  (0.4), which Storylets addresses its cards by too, so a scene and the card that plays it can't disagree
  about an address. `@patterkit/model` takes the toolkit as a dependency and re-exports both, as
  `@patterkit/core` re-exports model's, so nothing that imports them changes. The rules are the same as
  before: lower case, apostrophes dropped, any other run of punctuation a single hyphen.
- Updated dependencies [b7325b5]
- Updated dependencies [28540ab]
- Updated dependencies [3190418]
- Updated dependencies [3190418]
  - @patterkit/model@0.21.0

## 0.9.6

### Patch Changes

- 4452407: An extension's manifest can say which other extensions it requires (`requires`, with `@wildwinter/toolkit` 0.3.1). The extension pass, and so `patter validate`, warns of a project that takes an extension without one it requires (`requires-missing`), naming what to add. A field of an extension can name one of its views as its `editor`, which the toolkit checks.

## 0.9.5

### Patch Changes

- af73dcf: Claims on host fields, and the manifest settings that named them, are gone from Patter extensions (ruled 2026-10-20, with `@wildwinter/toolkit` 0.3.0, which warns `removed-key` on a manifest that still has `settings` or a target's `claims`, and ignores them). The model drops `ProjectExtension.settings` and `BundleExtension.settings`. The compiler no longer checks a pin's settings or a claim on a gameData field, and the bundle carries no `extensions[id].settings`. `patter validate` warns once per extension whose pin in the project file still has `settings`, since nothing reads them now; the compile ignores them. The project file's three-way merge no longer merges a pin's settings key by key: each key of a pin merges as one value.
- Updated dependencies [af73dcf]
  - @patterkit/model@0.20.0

## 0.9.4

### Patch Changes

- 105884d: Patter extensions can declare a `pick` field (`@wildwinter/toolkit` 0.2.5): one choice from fixed words, the nodes of a reference kind such as the cast, and lists of text on the extension's own project node. The compiler checks each value against them, from the extension's project entry wherever its shard sits: a value no source holds is an error (`not-a-choice`), one two sources hold a warning (`pick-ambiguous`), and each name two sources hold is reported once for the project (`pick-clash`), so `patter validate` catches a misspelt name. A cast rename rewrites the pick values naming the member (`renameCastKeys`), as it rewrites references; a renamed entry of a project list isn't followed, so a value naming the old entry is reported missing.
- 35964cc: Version-control setup and `patter mergetool` now come from `@wildwinter/toolkit` 0.2.3's shared `vcs` module, the same copy Storylets uses. Every pattern, attribute, and command in the generated files is unchanged; their wording is tidied and their rows are column-aligned. `mergetool` keeps its order and exit codes.

## 0.9.3

### Patch Changes

- b1e5e0b: Merges follow the family's shared rules (`@wildwinter/toolkit` 0.2.2), as Storylets' do. Declaration lists (properties, cast, and each node type's gameData fields) keep the author's order instead of being re-sorted by name, so Move up and Move down survive a merge: the side that reordered wins, two different reorders clash, and the other side's additions go in after the entry they followed. Comment threads merge message by message and field by field, so an edit to a message and a moved anchor are no longer lost, and a message edited two ways is a conflict. A line's tags merge as a set, so two people tagging one line no longer clash. Conflict paths into a declaration list now name the entry in brackets (`cast[PLAYER]`).
- Updated dependencies [0e0708a]
  - @patterkit/model@0.19.0

## 0.9.2

### Patch Changes

- Updated dependencies [f5775c7]
  - @patterkit/model@0.18.0

## 0.9.1

### Patch Changes

- e6aa49e: Depends on `@wildwinter/toolkit` ^0.2.1, where a Patter extension's claim may leave out an enum's or flags' values, or a quality's stages, and take the project's gameData field's.
- Updated dependencies [e6aa49e]
  - @patterkit/model@0.17.0

## 0.9.0

### Minor Changes

- 54fb3be: An option's game-data values are checked against the project's `option` fields, as every other node kind's are. Any other group's gameData is still left alone.

### Patch Changes

- 247a652: Depends on `@wildwinter/toolkit` 0.2.0, which carries the shared extension spec and merge.
- Updated dependencies [54fb3be]
- Updated dependencies [247a652]
  - @patterkit/model@0.16.0

## 0.8.0

### Minor Changes

- f3e1277: Game data is checked by the family's rules. A field declaration: an enum or flags field lists its values, a quality field's ladder follows the shared quality rule, and a given default fits its type (an enum's may be `""`, none chosen). Every node's values: each fits its field, by `valueFits` from `@wildwinter/expr`; a quality value off its ladder is an `invalid-gamedata-value` error whose `offLadder` names the stages to offer instead. A key no field declares is left alone. A property's default is checked by the same `valueFits`.

### Patch Changes

- Updated dependencies [f3e1277]
  - @patterkit/model@0.15.0

## 0.7.1

### Patch Changes

- 6c7eb79: A quality's declaration is checked by the family's shared rule, `qualityDeclarationProblems` from `@wildwinter/expr` 0.5.2, so Patter and Storylets can't disagree about it: at least two stages, none empty, none twice, and a default on the ladder. The messages are the same as before.

## 0.7.0

### Minor Changes

- 1a3f2db: Speaker labels: how a game shows a qualified speaker's name.

  - `@patterkit/model`: `CastMember.qualifierLabels` (a character's own label with a qualifier, by the qualifier's Game ID), `ProjectFile.speakerPattern` and `Bundle.speakerPattern` (`{name} ({qualifier})` by default), `SavedChoicePrompt.speakerLabel`, and the helpers `speakerLabelKey`, `SPEAKER_PATTERN_KEY`, `DEFAULT_SPEAKER_PATTERN`, `formatSpeakerLabel`, and `usedSpeakerPairs`.
  - `@patterkit/core`: `validateProject` reports a speaker pattern or a character's labels that aren't text (`invalid-speaker-label`), and warns on a character's own label for a pair no line uses (`unused-speaker-label`).
  - `@patterkit/compiler`: the bundle carries the project's speaker pattern when it isn't the default, and each character's own labels for the pairs the lines use.
  - `@patterkit/ops`: localisation exports carry the speaker pattern (`speaker:pattern`, with a note for translators) when the lines use a qualifier, and a `speaker:<NAME>:<qualifier>` string for each pair the writer gave a label of its own; both read back on import. The playable HTML shows the step's speaker label. A project merge merges cast members field by field, and a character's labels pair by pair, so two branches that each change a different field, or each add a label, both land.
  - `@patterkit/ops`: `projectStringSources(project, sourceTable)` gives the source text of every project-level string (display names, qualifier names, the speaker pattern, and pair labels), the one rule the localisation export and an editor's stale tracking share; `authoringPath` is exported beside it.

### Patch Changes

- Updated dependencies [1a3f2db]
  - @patterkit/model@0.14.0

## 0.6.2

### Patch Changes

- db35050: Each package now carries the MIT licence text (LICENSE) in its own folder, so the licence travels with every install.
- Updated dependencies [db35050]
  - @patterkit/model@0.13.1

## 0.6.1

### Patch Changes

- Updated dependencies [b3ecb18]
  - @patterkit/model@0.13.0

## 0.6.0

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

- Updated dependencies [09f4abc]
- Updated dependencies [9630c0e]
  - @patterkit/model@0.12.0

## 0.5.0

### Minor Changes

- a4db109: Speaker qualifiers: a line can say how it is delivered, a screenplay's `TAM (O.S.)`, without becoming a second character.

  - `@patterkit/model`: `LineBeat.qualifier` (the qualifier's `gameId`), `ProjectFile.qualifiers` with `DEFAULT_QUALIFIERS` (`V.O.`, `O.S.`, `RADIO`), `projectQualifiers`, `usedQualifiers`, `qualifierStringKey`, `Bundle.qualifiers`, the qualifier on a saved choice prompt, and qualifier slots on handoff lines and suggestions.
  - `@patterkit/core`: `validateProject` reports a line whose qualifier isn't in the project's list (`unknown-qualifier`) and a malformed list (`invalid-qualifier`).
  - `@patterkit/compiler`: the bundle carries the qualifiers the lines use, and folds them into its hashes; a project that uses none compiles exactly as before.

### Patch Changes

- Updated dependencies [a4db109]
  - @patterkit/model@0.11.0

## 0.4.1

### Patch Changes

- b4a4a39: `validateProject` reports a block or scene with no id or no name (`missing-id`, `missing-name`) rather than throwing a TypeError on it.

## 0.4.0

### Minor Changes

- 873585e: `ValidationIssue` gains `severity: "warning"` for issues that still build: a choice that can run dry is now one, and a new `jump-cycle` warning flags snippets that jump to each other with nothing to deliver. A beat of a kind the runtime does not know is a `malformed-node` error.

### Patch Changes

- Updated dependencies [caaf755]
  - @patterkit/model@0.10.0

## 0.3.2

### Patch Changes

- Updated dependencies [5ac9fb2]
  - @patterkit/model@0.9.0

## 0.3.1

### Patch Changes

- Updated dependencies [6da8b0c]
  - @patterkit/model@0.8.0

## 0.3.0

### Minor Changes

- 2984ec6: `@patterkit/core`: `planProject({ name })` and `planScene(target, scaffold)`, for another tool to create a Patter project beside its own and hand a writer a stub scene. Storyletter uses it for a card in a box Patter performs that has no scene yet: the scene is named after the card, its address pinned to the card's gameId, the card's purpose as its opening line, and one option per outcome labelled with that outcome's gameId in its Game Data (no choice for a card with one outcome). Pure: it returns project-relative paths and canonical content for the caller to write.

## 0.2.6

### Patch Changes

- Updated dependencies [40befdb]
  - @patterkit/model@0.7.0

## 0.2.5

### Patch Changes

- Updated dependencies [b91b7e1]
- Updated dependencies [7f3db84]
  - @patterkit/model@0.6.0

## 0.2.4

### Patch Changes

- df4cd3a: The readable script (Publish ▸ Readable Script, .pdf and .docx) names the block a condition refers to, instead of printing its id: `‹ if not seen(Intro) ›`, the way the editor has always shown it. `visits()` / `seen()` take a node id and Patterpad writes it as a bareword, but the export's copy of the read-out-loud rule only matched a QUOTED id, so real scripts went out reading `‹ if not seen(blk_lcd858q2) ›`.

  The rule now lives once, in `@patterkit/core` as `humanizeNodeRefs`, and both the editor's condition tag and the script export take it from there. Reported by jlafos in #64.

## 0.2.3

### Patch Changes

- Updated dependencies [44e9696]
  - @patterkit/model@0.5.0

## 0.2.2

### Patch Changes

- 2a16584: Move to @wildwinter/expr 0.5.0 and the new @wildwinter/toolkit.

  Opaque ids, the FNV-1a hash, JSON5 source parsing, the find/replace matcher and
  the archive guards now come from @wildwinter/toolkit instead of being
  maintained here and, separately, in the Storylet Engine. No behaviour change:
  the implementations moved, they were not rewritten.

- Updated dependencies [2a16584]
  - @patterkit/model@0.4.1

## 0.2.1

### Patch Changes

- f97f6eb: The `quality` property type (from @wildwinter/expr 0.4.0): a story stage as an ORDERED ladder of named
  stages. Declarations carry `stages`; ordering operators compare by ladder position; `advance()` steps
  to the next stage, saturating at the last; a stage name off the ladder is a compile-time error, and a
  quality with fewer than two stages or duplicate stage names is an invalid declaration. Saves carry the
  stage NAME, so inserting a stage mid-production shifts nothing. Coverage proposals random-walk a
  quality's stages, and the play-helpers state inspector edits one as a dropdown of its ladder.
- Updated dependencies [f97f6eb]
  - @patterkit/model@0.4.0

## 0.2.0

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

### Patch Changes

- Updated dependencies [614eaa8]
  - @patterkit/model@0.3.0

## 0.1.5

### Patch Changes

- Updated dependencies [b14eadf]
  - @patterkit/model@0.2.1

## 0.1.4

### Patch Changes

- 178967e: `validate` no longer flags per-beat authoring metadata (writing/recording status, cut flag, documentation notes) keyed on an id that no longer exists. Deleting a beat leaves that metadata behind as harmless residue - it never ships and has no runtime effect, exactly like an orphaned comment - so it is now ignored rather than reported as a structural error (which also kept `patter validate` from returning ok on a project with any stale metadata). Status-value-not-in-ladder and undeclared-doc-class checks still apply to LIVE beats. The `unknown-status-id` issue code is removed.

## 0.1.3

### Patch Changes

- Updated dependencies [34429f0]
- Updated dependencies [34429f0]
- Updated dependencies [c61c146]
  - @patterkit/model@0.2.0

## 0.1.2

### Patch Changes

- Updated dependencies [65f6ccb]
  - @patterkit/model@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [00bc37f]
  - @patterkit/model@0.1.1
