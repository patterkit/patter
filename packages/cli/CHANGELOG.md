# @patterkit/cli

From 1.4.0 the Patter tools (`model`, `core`, `ops`, and `cli`) share one version and release together.

## [Unreleased]

## [1.4.0] - 2026-12-13

### Changed

- **Three fewer packages to install.** The dialect is now part of `@patterkit/model`, the compiler part of
  `@patterkit/core`, and the JavaScript helpers part of `@patterkit/runtime`. No command changes in what it does.
- **The Patter tools now share one version.** `model`, `core`, `ops`, and `cli` have always released together; from
  this release they carry the same number, so one version tells you the whole set.

## 1.2.7

### Patch Changes

- Updated dependencies [e02e74e]
  - @patterkit/ops@1.2.7

## 1.2.6

### Patch Changes

- Updated dependencies [ac434c9]
  - @patterkit/ops@1.2.6

## 1.2.5

### Patch Changes

- Updated dependencies [008a4f4]
  - @patterkit/ops@1.2.5

## 1.2.4

### Patch Changes

- Updated dependencies [479cd37]
  - @patterkit/ops@1.2.4

## 1.2.3

### Patch Changes

- Updated dependencies [b1703dd]
  - @patterkit/ops@1.2.3

## 1.2.2

### Patch Changes

- Updated dependencies [e52d221]
  - @patterkit/ops@1.2.2

## 1.2.1

### Patch Changes

- c964518: **One walk over every line, and quicker exports.** `@patterkit/model` adds `walkBeats`, which visits every line,
  text, and choice prompt under a scene's content, and `beatsOf`, a single node's own. The tools use them in place of
  their own copies, so a new kind of line can't be missed in one place and caught in another.

  - `export`, `format`, and `pack` look through the project folder once instead of once per kind of file, and export
    rereads only the files that changed since the last check, which saves time on every Auto Rebuild of a project
    with many voice clips beside it.
  - `validate` and `export` now share one set of content checks, so a check added later reaches both.

- 2b2b238: **Writes to a file someone else has locked on Perforce now say so.** When another person has a file opened exclusively,
  the CLI reports that write as refused and names who holds it, where before it counted the write as done.
- Updated dependencies [c964518]
  - @patterkit/ops@1.2.1
  - @patterkit/core@1.2.1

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

- Updated dependencies [357a698]
- Updated dependencies [bdd7e2b]
  - @patterkit/core@1.2.0
  - @patterkit/ops@1.2.0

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
  - @patterkit/core@1.1.1
  - @patterkit/ops@1.1.1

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

- Updated dependencies [d5739af]
- Updated dependencies [8125396]
  - @patterkit/ops@1.1.0
  - @patterkit/core@1.1.0

## 1.0.1

### Patch Changes

- 1405a9a: **Extensions can start a group of fields closed.** The toolkit moves to ^1.1.0, so a manifest's `groups` table is
  checked and read rather than warned of as a key it doesn't know.
- Updated dependencies [cb64278]
- Updated dependencies [af3677d]
- Updated dependencies [1405a9a]
  - @patterkit/core@1.0.1
  - @patterkit/ops@1.0.1

## 1.0.0

### Major Changes

- 1.0.0: the API of the last 0.x release, unchanged, declared settled. From here the version follows semver: a patch fixes, a minor adds, and a major removes or changes a meaning. Built on the 1.x of the shared libraries (`@wildwinter/expr`, `toolkit`, `expr-specificity`, `app-shell`; `@wildwinter/scoperegistry` stays a peer, now `>=1.0.0 <2.0.0`, one copy per install).

### Patch Changes

- Updated dependencies
  - @patterkit/core@1.0.0
  - @patterkit/ops@1.0.0

## 0.14.14

### Patch Changes

- Updated dependencies [5fd516a]
- Updated dependencies [f560869]
  - @patterkit/ops@0.28.0
  - @patterkit/core@0.13.1

## 0.14.13

### Patch Changes

- Updated dependencies [ebdbaf2]
  - @patterkit/ops@0.27.2

## 0.14.12

### Patch Changes

- Updated dependencies [b69125b]
  - @patterkit/ops@0.27.1

## 0.14.11

### Patch Changes

- Updated dependencies [112d973]
- Updated dependencies [d35fee2]
  - @patterkit/ops@0.27.0
  - @patterkit/core@0.13.0

## 0.14.10

### Patch Changes

- Updated dependencies [2978527]
- Updated dependencies [c78b591]
  - @patterkit/ops@0.26.7
  - @patterkit/core@0.12.2

## 0.14.9

### Patch Changes

- Updated dependencies [346b225]
- Updated dependencies [2186d3a]
  - @patterkit/ops@0.26.6
  - @patterkit/core@0.12.1

## 0.14.8

### Patch Changes

- Updated dependencies [56463da]
- Updated dependencies [b01c967]
  - @patterkit/ops@0.26.5

## 0.14.7

### Patch Changes

- Updated dependencies [3c8ce72]
  - @patterkit/ops@0.26.4

## 0.14.6

### Patch Changes

- Updated dependencies [0049356]
  - @patterkit/ops@0.26.3

## 0.14.5

### Patch Changes

- Updated dependencies [1e2deaf]
- Updated dependencies [4e3910a]
  - @patterkit/ops@0.26.2
  - @patterkit/core@0.12.0

## 0.14.4

### Patch Changes

- Updated dependencies [e3d2239]
  - @patterkit/ops@0.26.1

## 0.14.3

### Patch Changes

- e1c5d38: A choice that can run dry is judged by what follows it. `validateProject` now follows jumps and calls across blocks and scenes to find a choice that can be played again (a hub reached round a hall, say), and leaves out one inside a once-only option, which plays at most once. Where nothing follows a choice that can run dry, so the dialogue would end there, it's the new warning `choice-ends-dry`; where play carries on after it, `choice-can-empty` is now a note, the new severity `info`, which never counts as an error or a warning (`patter validate` prints it as `note:`). The model's flow cursor gains an optional `ranDry`, and the conformance corpus is version 10: the runtime's `end` step reason and the `dry-choice` problem. The Coverage Test lists a choice that ran dry once, as a dry choice, not again as a content error.
- 3545cbe: Folders for organising the scene list. The project file gains `sceneFolders` (each folder's id, name, and optional parent) and `sceneFolder` (scene id to folder id), and `sceneOrder` now holds folder ids as well as scene ids, so folders and scenes mix in one order. They're navigation only: no file moves and nothing reaches the bundle. The model's `sceneFolderLayout` and `sceneFolderPath` lay the list out, forgiving a missing folder or a loop of parents; the loader sorts scenes as the list shows them (`applySceneNavOrder`). A merge now merges `sceneOrder` by moves, so two people moving different scenes both land, and only one scene moved two ways clashes; folders merge field by field, and filing scene by scene. The report, voice script, and loc spreadsheets gain a Folder column when a project has folders (`sceneFolderPaths`); the loc import never reads it.
- Updated dependencies [e1c5d38]
- Updated dependencies [c69d799]
- Updated dependencies [32e1ae3]
- Updated dependencies [3545cbe]
  - @patterkit/core@0.11.0
  - @patterkit/ops@0.26.0

## 0.14.2

### Patch Changes

- Updated dependencies [5a0609b]
- Updated dependencies [5b2347e]
  - @patterkit/ops@0.25.2
  - @patterkit/core@0.10.1

## 0.14.1

### Patch Changes

- Updated dependencies [e6c7d61]
  - @patterkit/ops@0.25.1

## 0.14.0

### Minor Changes

- aced374: **Translation import checks the file.** `applyLoc` skips a line the project doesn't have (it isn't written,
  counted, or stamped) and returns a `report` listing those lines and every translation whose `{@ref}`
  placeholders or `<b>`/`<i>`/`<bi>` markup don't match the source as it is now (those still import).
  `describeLocImport` turns the report into lines to show, and `importLocale` decides the language: a file for
  one language is refused as another, and one naming none imports as the language chosen, with a warning. The
  Excel export now carries its language on a hidden "Patter" sheet. `patter loc-import` refuses a file whose
  language differs from `--locale` unless `--force-locale` is given, and prints the report after its counts.

### Patch Changes

- aced374: **Plainer labels in script exports and the CLI's help.** The Word, PDF, and editable scripts no longer use "·" as a
  separator: `game event: door.open`, `One of (first match wins)`, `In sequence (shuffled)`, `else (catch-all)`, and
  an option's flags joined with commas. The editable script's header reads `Name: editable script. Handoff X,
exported D.` Re-importing an edited script is unaffected.
- 28540ab: On `@wildwinter/toolkit` 0.4, with the rest of the family.
- aced374: **Direction in the voice script.** `VoiceLine` gains the line's inline `direction`, and the voice script
  spreadsheet (`patter voice-export`) has a Direction column before the Text.
- Updated dependencies [28540ab]
- Updated dependencies [b7325b5]
- Updated dependencies [b7325b5]
- Updated dependencies [28540ab]
- Updated dependencies [b226f49]
- Updated dependencies [aced374]
- Updated dependencies [3190418]
- Updated dependencies [3190418]
- Updated dependencies [aced374]
- Updated dependencies [aced374]
- Updated dependencies [aced374]
  - @patterkit/ops@0.25.0
  - @patterkit/core@0.10.0

## 0.13.4

### Patch Changes

- 4452407: An extension's manifest can say which other extensions it requires (`requires`, with `@wildwinter/toolkit` 0.3.1). The extension pass, and so `patter validate`, warns of a project that takes an extension without one it requires (`requires-missing`), naming what to add. A field of an extension can name one of its views as its `editor`, which the toolkit checks.
- Updated dependencies [4452407]
  - @patterkit/core@0.9.6
  - @patterkit/ops@0.24.1

## 0.13.3

### Patch Changes

- af73dcf: Claims on host fields, and the manifest settings that named them, are gone from Patter extensions (ruled 2026-10-20, with `@wildwinter/toolkit` 0.3.0, which warns `removed-key` on a manifest that still has `settings` or a target's `claims`, and ignores them). The model drops `ProjectExtension.settings` and `BundleExtension.settings`. The compiler no longer checks a pin's settings or a claim on a gameData field, and the bundle carries no `extensions[id].settings`. `patter validate` warns once per extension whose pin in the project file still has `settings`, since nothing reads them now; the compile ignores them. The project file's three-way merge no longer merges a pin's settings key by key: each key of a pin merges as one value.
- Updated dependencies [eb11df2]
- Updated dependencies [af73dcf]
  - @patterkit/ops@0.24.0
  - @patterkit/core@0.9.5

## 0.13.2

### Patch Changes

- 105884d: Patter extensions can declare a `pick` field (`@wildwinter/toolkit` 0.2.5): one choice from fixed words, the nodes of a reference kind such as the cast, and lists of text on the extension's own project node. The compiler checks each value against them, from the extension's project entry wherever its shard sits: a value no source holds is an error (`not-a-choice`), one two sources hold a warning (`pick-ambiguous`), and each name two sources hold is reported once for the project (`pick-clash`), so `patter validate` catches a misspelt name. A cast rename rewrites the pick values naming the member (`renameCastKeys`), as it rewrites references; a renamed entry of a project list isn't followed, so a value naming the old entry is reported missing.
- 35964cc: Version-control setup and `patter mergetool` now come from `@wildwinter/toolkit` 0.2.3's shared `vcs` module, the same copy Storylets uses. Every pattern, attribute, and command in the generated files is unchanged; their wording is tidied and their rows are column-aligned. `mergetool` keeps its order and exit codes.
- Updated dependencies [b0e8f5e]
- Updated dependencies [00db6be]
- Updated dependencies [105884d]
- Updated dependencies [3b48e93]
- Updated dependencies [35964cc]
  - @patterkit/ops@0.23.0
  - @patterkit/core@0.9.4

## 0.13.1

### Patch Changes

- Updated dependencies [b1e5e0b]
- Updated dependencies [0e0708a]
- Updated dependencies [5a36907]
  - @patterkit/ops@0.22.0
  - @patterkit/core@0.9.3

## 0.13.0

### Minor Changes

- f5775c7: `patter loc-export` says how many text lines it left out as action and that `localiseDialogueText` is off, then lists the text lines that have dropped out of the loc files (now action) or come into them, by id and scene; `patter loc-import` says how many translations of action text it dropped; `patter report` prints an action lines count; `patter validate` warns when a scene's kind no longer matches its loc files.

### Patch Changes

- Updated dependencies [f5775c7]
- Updated dependencies [f09d1c6]
  - @patterkit/ops@0.21.0
  - @patterkit/core@0.9.2

## 0.12.1

### Patch Changes

- Updated dependencies [e6aa49e]
- Updated dependencies [4e3e2d6]
  - @patterkit/core@0.9.1
  - @patterkit/ops@0.20.1

## 0.12.0

### Minor Changes

- 247a652: `patter validate` prints the project's extension issues under `[extension]`. `patter merge` and `patter mergetool` merge an extension data shard field by field by its manifest, read from the project the real file is in (`--path`, git's `%P`), and `--type` takes `extension`. `patter format` on a project folder takes an extension at its manifest's new version and says what it renamed, and `patter unpack --merge` says when it kept the project's own copy of an extension's manifest.

### Patch Changes

- Updated dependencies [54fb3be]
- Updated dependencies [54fb3be]
- Updated dependencies [247a652]
- Updated dependencies [247a652]
- Updated dependencies [247a652]
- Updated dependencies [e31f3db]
  - @patterkit/core@0.9.0
  - @patterkit/ops@0.20.0

## 0.11.5

### Patch Changes

- Updated dependencies [cd8a91a]
- Updated dependencies [f3e1277]
- Updated dependencies [f3e1277]
  - @patterkit/ops@0.19.0
  - @patterkit/core@0.8.0

## 0.11.4

### Patch Changes

- Updated dependencies [9c2b88b]
- Updated dependencies [6c7eb79]
- Updated dependencies [6c7eb79]
  - @patterkit/ops@0.18.0
  - @patterkit/core@0.7.1

## 0.11.3

### Patch Changes

- Updated dependencies [68302a3]
  - @patterkit/ops@0.17.2

## 0.11.2

### Patch Changes

- Updated dependencies [1c849f7]
- Updated dependencies [8ff7d3d]
  - @patterkit/ops@0.17.1

## 0.11.1

### Patch Changes

- Updated dependencies [6c805cd]
- Updated dependencies [1a3f2db]
  - @patterkit/ops@0.17.0
  - @patterkit/core@0.7.0

## 0.11.0

### Minor Changes

- db35050: The readable-script PDF fonts now come from their upstream npm packages (Fontsource for Newsreader, Inter and Noto; IBM's own release of Plex Mono) instead of a copy inlined into ops, so ops drops from 2.9 MB to 0.4 MB and the fonts arrive with their own licences. Greek, Cyrillic, arrows and maths fall back to Noto Sans and Noto Sans Math instead of DejaVu Sans. The npm CLI is now a thin build (43 KB, down from 8.4 MB) whose dependencies install from npm beside it; the standalone binaries are still one self-contained file each, fonts included. New `patter licences` (also `licenses`) prints patter's own licence, the licence of every font the PDF export embeds, and, in a standalone binary, the licence and copyright notice of every library compiled into it.

### Patch Changes

- db35050: Each package now carries the MIT licence text (LICENSE) in its own folder, so the licence travels with every install.
- Updated dependencies [db35050]
- Updated dependencies [db35050]
  - @patterkit/ops@0.16.2
  - @patterkit/core@0.6.2

## 0.10.2

### Patch Changes

- Updated dependencies [b3ecb18]
- Updated dependencies [07e5628]
  - @patterkit/ops@0.16.1
  - @patterkit/core@0.6.1

## 0.10.1

### Patch Changes

- Updated dependencies [09f4abc]
- Updated dependencies [9e20199]
- Updated dependencies [6d88383]
- Updated dependencies [9630c0e]
  - @patterkit/core@0.6.0
  - @patterkit/ops@0.16.0

## 0.10.0

### Minor Changes

- a4db109: Speaker qualifiers in the exports. The screenplay (PDF and DOCX), the playable HTML, and `patter play` print a qualified cue as `TAM (O.S.)`; the voice script gains a Qualifier column, with lines still under the one character; localisation exports carry a line's qualifier as read-only context and the qualifier names as project-level strings; and the editable script handoff sends the qualifier in the cue and reads a changed one back as a suggestion. `patter suggestions` lists a qualifier change. `@patterkit/ops` exports `cueLabel` and `qualifierNamer`.

### Patch Changes

- 62abf4f: In a Plastic SCM workspace, a file already checked out is now recognised as checked out, so writing it again no longer fails as locked by your own checkout (`@wildwinter/simple-vc-lib` 0.5.2, which reads `cm status` in the format `cm` actually prints).
- Updated dependencies [73cbed5]
- Updated dependencies [a4db109]
- Updated dependencies [a4db109]
  - @patterkit/ops@0.15.0
  - @patterkit/core@0.5.0

## 0.9.3

### Patch Changes

- d6f22c4: In a Plastic SCM workspace, writing a file the workspace has already checked out no longer fails as locked, and an unchanged file is checked out before it is written rather than only made writable (`@wildwinter/simple-vc-lib` 0.5.1).

## 0.9.2

### Patch Changes

- Updated dependencies [b4a4a39]
  - @patterkit/core@0.4.1
  - @patterkit/ops@0.14.2

## 0.9.1

### Patch Changes

- Updated dependencies [aba7994]
  - @patterkit/ops@0.14.1

## 0.9.0

### Minor Changes

- 873585e: The CLI review of October 2026.

  - Flags follow the family's grammar: `patter <command> --help` (or `-h`, or `patter help <command>`) prints that command's usage, every token starting with `-` is a flag, `--flag=value` works, a stray argument or two flags that contradict each other are usage errors, and every usage error is printed under `usage:` with the command's whole form. An unknown command is named on stderr.
  - `export` writes the bundle to `patter-dist/<name>.patterc` beside the project folder, where Patterpad's Build Bundle writes, unless the project names its own path. It refuses a project `validate` finds errors in, listing them; `--allow-invalid` builds it anyway. It also writes the Audio Folders manifest, `patteraudio.json`.
  - `export-html` and `export-script` land beside the bundle whatever its extension, and never on it.
  - `merge` takes `--path` (git's `%P`), so the conflict sidecar lands beside the real shard; merge results are written directly rather than through version control, which holds its own locks during a merge. Re-register the driver as `patter merge %O %A %B -o %A --path %P`.
  - `unpack` writes only shards, scopes files, and handoff records, refuses a pack holding a dot-file or dot-folder, refuses a folder that holds a different project, and says when a file is not a pack. `unpack --merge` writes only the shards that changed, sidecars first.
  - `format` leaves anything that is not Patter source alone, and takes a project folder.
  - `-o -` streams JSON and PO from `loc-export` and the merged source from `merge`, and is refused where the output is not text. Binary outputs create their folder.
  - `coverage --runs` and `--max-steps` must be whole numbers of at least 1; `--propose` says which flags it ignores.
  - `validate` prints localisation problems, and a choice that can run dry as a warning.
  - `init` writes everything or nothing, the project file last; `mergetool` says when its fallback cannot start; `suggestions --json` is compact like every other `--json`.

### Patch Changes

- Updated dependencies [873585e]
- Updated dependencies [873585e]
  - @patterkit/core@0.4.0
  - @patterkit/ops@0.14.0

## 0.8.1

### Patch Changes

- a79d018: Piped output is no longer cut short: on macOS, `-o -` and `--json` output stopped at 64 KB when stdout was a pipe, because the process exited before the pipe drained.
- Updated dependencies [6e115b2]
- Updated dependencies [360912a]
- Updated dependencies [2cfd00e]
- Updated dependencies [1892462]
  - @patterkit/ops@0.13.1

## 0.8.0

### Minor Changes

- c7dad40: `patter play` exits 1 when a condition or effect fails on the way, as well as when the playthrough does not reach the end, since the engine now plays on past such a failure instead of stopping. The transcript marks each one with `!`. `patter coverage` lists them.

### Patch Changes

- Updated dependencies [c7dad40]
- Updated dependencies [076831c]
- Updated dependencies [a7ab2f3]
- Updated dependencies [6a30def]
  - @patterkit/ops@0.13.0

## 0.7.5

### Patch Changes

- Updated dependencies [c062a42]
- Updated dependencies [5ac9fb2]
  - @patterkit/ops@0.12.5
  - @patterkit/core@0.3.2

## 0.7.4

### Patch Changes

- Updated dependencies [05e5456]
- Updated dependencies [7ea470f]
  - @patterkit/ops@0.12.4

## 0.7.3

### Patch Changes

- Updated dependencies [808e57c]
- Updated dependencies [65c1fe4]
  - @patterkit/ops@0.12.3

## 0.7.2

### Patch Changes

- Updated dependencies [2797c6f]
  - @patterkit/ops@0.12.2

## 0.7.1

### Patch Changes

- Updated dependencies [1224219]
  - @patterkit/ops@0.12.1

## 0.7.0

### Minor Changes

- 3f0fd1c: Three commands for the editable script handoff. `patter export-editable` writes a `.docx` an editor outside Patter can change (with `--scene` repeatable, `--recipient`, `--status`, `--cast`, and `--all-notes`) and its handoff record. `patter import-editable` brings the file back as suggestions and comments, with `--dry-run`, `--direct` to accept clean changes, `--as` to credit untracked edits, and `--strict-quotes`; under lock-based version control it writes everything or nothing. `patter suggestions` lists open suggestions, clean or out of date, and `--accept-clean` accepts the clean ones.

### Patch Changes

- Updated dependencies [94903d5]
- Updated dependencies [29de2d9]
- Updated dependencies [2284691]
- Updated dependencies [da2fa9d]
- Updated dependencies [fcdf695]
- Updated dependencies [70727ec]
- Updated dependencies [e7b78e9]
- Updated dependencies [ed6e4ec]
- Updated dependencies [8a8f4bd]
- Updated dependencies [3f0fd1c]
- Updated dependencies [5cc052b]
- Updated dependencies [20c4fca]
- Updated dependencies [bc4e31e]
- Updated dependencies [48a9a9e]
  - @patterkit/ops@0.12.0
  - @patterkit/core@0.3.1

## 0.6.0

### Minor Changes

- 72c625f: Coverage leads with what it reached least. A beat that played, but in fewer than 5% of runs, is now flagged as rarely reached (`rare` on the beat, `totals.rare` and `rareThresholdPct` on the report, `~` in the text), and `leastReachedFirst` gives the ordering. `patter coverage` now lists beats least reached first, with `--order script` for the script's order; its table labels its two columns (reached, played) and says in words how the runs ended.

### Patch Changes

- Updated dependencies [72c625f]
  - @patterkit/ops@0.11.0

## 0.5.5

### Patch Changes

- Updated dependencies [d899437]
  - @patterkit/ops@0.10.4

## 0.5.4

### Patch Changes

- Updated dependencies [446c2ca]
- Updated dependencies [dc7ff54]
  - @patterkit/ops@0.10.3

## 0.5.3

### Patch Changes

- Updated dependencies [ba3d8ec]
  - @patterkit/ops@0.10.2

## 0.5.2

### Patch Changes

- Updated dependencies [2984ec6]
  - @patterkit/core@0.3.0
  - @patterkit/ops@0.10.1

## 0.5.1

### Patch Changes

- Updated dependencies [e4e7921]
  - @patterkit/ops@0.10.0

## 0.5.0

### Minor Changes

- 18da398: `@patterkit/cli`: `share-scopes [path] [--at dir]`, the terminal's version of Patterpad's File > Share Scopes with Other Tools. It makes the game's `game-scopes/` folder (in `--at`, else at the version-control root above the project) with `patter.scopes.json` and a `game.scopes.json` holding the project's World properties, names a folder the project wouldn't find by looking up in its `gameScopes`, and refuses a project that already shares its scopes.

  `@patterkit/ops`: `planShareScopes` joins a folder another tool already made instead of replacing its `game.scopes.json`: every scope the file holds is kept, and only the project's game scopes it lacks are added. It returns `{ error }`, and plans nothing, when that file won't parse.

### Patch Changes

- Updated dependencies [18da398]
  - @patterkit/ops@0.9.0

## 0.4.0

### Minor Changes

- 40befdb: Packs carry the game's shared scopes (patterkit/design/shared-scopes.md, "Packs").

  `@patterkit/ops`: where the project has a game scopes folder (found as the loaders find it, `gameScopes` override included), `runPack` carries every `*.scopes.json` in it as `game-scopes/<name>` entries, as the files are on disk, and the manifest (`DocumentManifest`) gains an optional sorted `gameScopes` list of their names. A project with no folder packs to the same bytes as before. `runUnpack` now returns `{ shards, scopes }` (it returned the shard writes as an array): `scopes` plans the snapshot into `<targetDir>/game-scopes/`, where the unpacked project finds it first, and is empty for a pack without one. `runUnpackMerge` never writes a returned pack's snapshot; when the project has a game scopes folder and the returned project file's copy of the game's scopes differs from the base pack's (the recipient edited World properties), it adds a write of the scopes they changed to `game.scopes.json`, keeping the file's other scopes, and reports it as `gameScopes: { path }` (with `error`, and no write, when that file won't parse). New helpers: `gameScopesSnapshot`, `planReturnedWorld`, and the `UnpackResult` type.

  `@patterkit/cli`: `unpack` writes and lists a pack's game scopes snapshot, and `unpack --merge` prints a `game scopes:` line when it writes the recipient's World edit to `game.scopes.json` (or a warning when that file won't parse).

- 40befdb: Shared game scopes (requires `@wildwinter/scoperegistry` ^0.8.0). A game can keep one `game-scopes/` folder where each editing tool writes the properties it declares and reads the others'.

  `@patterkit/model`: `ProjectFile.gameScopes`, a path (relative to the project file) naming the folder when the walk-up from the project would not find it.

  `@patterkit/compiler`: `validateConditions` and `validateInterpolation` take `gameScopes` (the merged folder) and check every scope in it the host spec doesn't hold, with warnings only: an undeclared name (worded by `referenceNote`), a type mismatch, or a write to a read-only property. `exportBundle` takes `gameScopes` too: `game.scopes.json` wins over the project's copy of a host scope, its `@world` is baked into `scopeRegistry` even when the project doesn't declare it, and every other scope in the folder compiles as another engine's does, named in `externalScopes` and never baked in. New exports: `projectScopes`, `externalGameScopes`, `PATTER_SCOPE`, and `EXTERNAL_SCOPES` (re-exported from the dialect).

  `@patterkit/ops`: the loaders discover the folder (`LoadedProject.gameScopes`, `gameScopesMissing`), and export, validate, play, coverage, and reachability pass it on. `runValidate` gains `gameScopes` issues (a file that won't parse, a token two files claim, and a missing override are errors; `patter.scopes.json` out of date and the project's copy of a game scope differing are warnings), and `ok` now counts only errors among condition and interpolation issues. `runPlay` and coverage stand other engines in from the folder (`previewRegistry`) when the bundle names them. New helpers for editors: `patterScopesFile`, `patterScopesWrite`, `planWorldSave`, `planShareScopes`, `worldSettingsScopes`, `defaultGameScopesDir`, `gameScopesCatalogue`, `gameScopeTokens`.

  `@patterkit/cli`: `export` writes `game-scopes/patter.scopes.json` when there is a folder and the file would change; `validate` prints the folder's issues as `[game-scopes]`, and prints warnings as such without failing; `play` and `coverage` run content naming another engine's scope where the folder declares it.

### Patch Changes

- Updated dependencies [40befdb]
- Updated dependencies [40befdb]
  - @patterkit/ops@0.8.0
  - @patterkit/core@0.2.6

## 0.3.9

### Patch Changes

- Updated dependencies [b91b7e1]
  - @patterkit/ops@0.7.7
  - @patterkit/core@0.2.5

## 0.3.8

### Patch Changes

- Updated dependencies [df4cd3a]
  - @patterkit/core@0.2.4
  - @patterkit/ops@0.7.6

## 0.3.7

### Patch Changes

- Updated dependencies [2e81c41]
  - @patterkit/ops@0.7.5

## 0.3.6

### Patch Changes

- Updated dependencies [38dcf54]
  - @patterkit/ops@0.7.4

## 0.3.5

### Patch Changes

- 14a0ccc: A Patter file outside the project's folders is reported by name: the message gives its path relative to the project and the folder this project reads that kind from (`Move it under scenes/, or delete it.`), and a second project file names the one that is read. The CLI prints that message as is.
- Updated dependencies [27d92dc]
- Updated dependencies [14a0ccc]
  - @patterkit/ops@0.7.3

## 0.3.4

### Patch Changes

- Updated dependencies [44e9696]
  - @patterkit/ops@0.7.2
  - @patterkit/core@0.2.3

## 0.3.3

### Patch Changes

- Updated dependencies [a958b9e]
  - @patterkit/ops@0.7.1

## 0.3.2

### Patch Changes

- Updated dependencies [bd33b5c]
  - @patterkit/ops@0.7.0

## 0.3.1

### Patch Changes

- Updated dependencies [2a16584]
- Updated dependencies [2a16584]
  - @patterkit/ops@0.6.0
  - @patterkit/core@0.2.2

## 0.3.0

### Minor Changes

- 156ea39: `patter --version` (also `-v`, `patter version`) prints the CLI's version.

  The CLI ships as a self-contained per-platform binary: no `package.json` beside it, no npm that installed it, and a filename that is whatever the downloader called it. The tool was the only thing that could answer "which build is this?" and it printed the usage text instead, which reads as a refusal. The number is inlined from the manifest at build time rather than kept in a constant, and both shipping paths (tsup and Bun `--compile`) were run to confirm it, since a JSON import a bundler fails to inline is a runtime `undefined` rather than a build error. Reported from the Storylet Studio side.

### Patch Changes

- c37067b: Coverage: a never-reached beat now says when its gate is written only by content that was itself never reached.

  `needsInput` asks whether anything writes a gate and stops there, so a gate written only by a beat nobody reaches read as perfectly wired. `CoverageBeat.blockedBy` names the gate and the writers, turning two silent beats with one cause into a single question. Gates are keyed by individual flag (`@world.mood:armed`) rather than by property, since a property half the story writes always looks fed. The check refuses to speak where it cannot refute: an unwitnessed writer, or a property assigned wholesale, drops out rather than being guessed at.

- 7004f48: `validate` now reports conditions that provably can never hold.

  A snippet gated on `@connected && !@seen`, where the only writer of `@connected` is itself gated on `@seen` and nothing sets `@seen` back, is unsatisfiable. `ValidateResult.reachability` names the chain, and `patter validate` prints it as `[unreachable]`. The analysis covers monotonic latches only (a boolean only ever written `true`, a flag only ever `+set`); anything written another way, host-driven, `temporary`, or already true by default drops out rather than being guessed at, because a false "this can never happen" is worse than silence. Warnings, deliberately outside `ok`: they never fail a build. Adapted from a design contributed by the Storylet Studio side.

- Updated dependencies [c37067b]
- Updated dependencies [7004f48]
  - @patterkit/ops@0.5.0

## 0.2.7

### Patch Changes

- 144311e: Close four holes in the merge path (from-storylets/merge-holes-worth-checking).

  **An authoring merge no longer drops fields.** `mergeAuthoring` built its result from a fixed key
  list, so `suggestions` and `rerecord` - added to the model after it was written - were discarded
  outright, from both sides, with no conflict and no warning. Suggestions are what a reviewer sends
  back in a pack, so the loss landed on the workflow packs exist for. Both now have real strategies
  (a 3-way union by id, and a per-key 3-way), and any field the merger does not name travels through a
  plain 3-way rather than vanishing.

  **An unresolved merge cannot reach an export or a pack.** patter-merge.md §3.6 says so and only
  `validate` enforced it. Pack was the worse of the two: it carries shards and not sidecars, so sending
  one handed the recipient conflicted values resolved provisionally to our side with nothing to say
  they were in dispute. `sidecarIssues` now lives beside the rule in `merge.ts` and all three callers
  use it.

  `AUTHORING_HANDLED` is exported so a test can hold the merger's own key list against the model's
  interfaces - the direction that found a live stale-key bug on the Storyletter side when they took
  this shape.

  **A malformed shard on the return leg says which shard and which side.** `runUnpackMerge` parsed
  ours, theirs and base bare, so one unreadable file aborted the whole return leg with a raw parse
  error naming neither.

  Separately, two answers to "which files on disk are the project?" (from-storylets/
  load-issues-and-the-strict-loader). `walkFiles` skips dot-entries, so a shard in an editor backup or
  a vendored checkout is no longer collected as real content - it could previously collide with a live
  scene id and fail the load outright. And `runValidate` gains `orphans`: a valid shard outside the
  project's layout was not malformed, merely not in the project, and nothing anywhere said so. The CLI
  reports it as `[not-in-project]`.

- Updated dependencies [144311e]
  - @patterkit/ops@0.4.0

## 0.2.6

### Patch Changes

- Updated dependencies [f97f6eb]
  - @patterkit/core@0.2.1
  - @patterkit/ops@0.3.6

## 0.2.5

### Patch Changes

- c3ca0c2: `export-script` works again in the published CLI: the bundled PDFKit tried to load its default font
  from disk via `__dirname`, which an ESM bundle does not define, so every PDF export failed with
  "\_\_dirname is not defined". Fixed in @patterkit/ops (no default font is loaded at all) and rebundled;
  a bundle smoke test now runs `dist/cli.js` end to end so a bundle-only fault cannot ship green again.
- Updated dependencies [c3ca0c2]
  - @patterkit/ops@0.3.5

## 0.2.4

### Patch Changes

- Updated dependencies [a89d0b8]
  - @patterkit/ops@0.3.4

## 0.2.3

### Patch Changes

- Updated dependencies [dca5b44]
  - @patterkit/ops@0.3.3

## 0.2.2

### Patch Changes

- Updated dependencies [614eaa8]
  - @patterkit/core@0.2.0
  - @patterkit/ops@0.3.2

## 0.2.1

### Patch Changes

- Updated dependencies [2d596c0]
  - @patterkit/ops@0.3.1

## 0.2.0

### Minor Changes

- f5645f5: `unpack --merge` checks that the returned pack, the base pack and the target project are the same project

  Every `.patterpack` manifest has always carried `project.id`, and nothing read it. Pointing a merge at an unrelated project's pack therefore merged by id, matched almost nothing, and produced a mountain of conflicts that read as though the other author had rewritten the whole project.

  `runUnpackMerge` now returns a `ProvenanceCheck` (`{ returned?, base?, target?, ok }`) comparing the three ids, and `patter unpack --merge` prints a warning before its writes when they disagree. It **warns and never refuses**: an id can legitimately differ across a fork or a reissue. A document with no readable manifest still merges, since an id that cannot be read cannot disagree.

  This is the weak half of pack provenance. It cannot detect the wrong _revision_ of the right project, which needs a content hash the format does not yet carry.

### Patch Changes

- Updated dependencies [f5645f5]
  - @patterkit/ops@0.3.0

## 0.1.7

### Patch Changes

- Updated dependencies [d488e49]
- Updated dependencies [4cbaa5a]
  - @patterkit/ops@0.2.3

## 0.1.6

### Patch Changes

- @patterkit/core@0.1.5
- @patterkit/ops@0.2.2

## 0.1.5

### Patch Changes

- Updated dependencies [087ceca]
- Updated dependencies [178967e]
  - @patterkit/ops@0.2.1
  - @patterkit/core@0.1.4

## 0.1.4

### Patch Changes

- Updated dependencies [34429f0]
- Updated dependencies [c61c146]
  - @patterkit/ops@0.2.0
  - @patterkit/core@0.1.3

## 0.1.3

### Patch Changes

- Updated dependencies [001c1d5]
  - @patterkit/ops@0.1.3
  - @patterkit/core@0.1.2

## 0.1.2

### Patch Changes

- @patterkit/core@0.1.1
- @patterkit/ops@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [34bdd67]
  - @patterkit/ops@0.1.1
