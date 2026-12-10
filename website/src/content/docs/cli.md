---
title: The patter CLI
sidebar:
  label: Overview
description: Validate, format, compile, play, localise, and merge Patter projects from the terminal.
---

The **`patter`** CLI runs the same operations the editor does, so what you author and
what you automate never drift apart. It's the natural fit for gating a pull request,
running a build, or scripting a localisation hand-off.

```sh
npm install -g @patterkit/cli
patter validate ./my-project.patter
```

Every command writes through your version control (checking a file out first, adding
new files), so a locked or read-only file fails the write rather than being
overwritten. **Exit codes** are consistent. Exit **0** means success, **1** means the operation found
problems or failed, and **2** means a usage error. `fmt` is an alias for `format`, and `stats`
for `report`.

`patter <command> --help` (or `-h`, or `patter help <command>`) prints that command's usage. Flags
take their value as the next word or inline (`--seed=-5`); anything starting with `-` is a flag, so a
mistyped one is refused rather than read as a path. Every usage error is printed under `usage:`,
followed by the command's whole form.

### Which build am I running?

```sh
patter --version    # also -v, or `patter version`
```

Worth knowing if you use the [standalone binary](/download/): it has no
`package.json` beside it and npm never installed it, so the tool itself is the only
thing that can tell you which build you have.

### Licences

```sh
patter licences    # also `patter licenses`
```

Prints patter's own licence (MIT), then the licence of each font the PDF export embeds (Newsreader,
Inter, IBM Plex Mono, and Noto for other scripts and emoji, all under the SIL Open Font License). The
[standalone binary](/download/) also lists every open-source library compiled into it, with its licence
and copyright notice; installed from npm, those libraries sit in `node_modules` with their own.

## Authoring & validation

### `patter init [dir]`
Scaffold a new project: `<dir>.patter` with a starter scene and VCS config.
Options: `--name X`, `--vcs git|perforce|plastic|svn`, and `--bundle commit|ignore`. (`init .`
in place stays a plain folder.)

### `patter validate [path]`
Check structure, expressions, interpolation, encoding, the localisation files, a stale bundle, and
unresolved merges. It warns, naming the scene, when a scene's text has become
[action](/production/localisation/#what-gets-translated) since its translations were imported, or
stopped being action. Exits **1** if anything is wrong, so it's the command to gate a PR on. A choice that can run
dry is a warning, as in Patterpad, and never fails the run. A bundle counts as stale when it no longer
matches the source or is not strict JSON, wherever the project writes it. Where the game
[shares its scopes](/setup/properties-and-data/#sharing-scopes-with-the-games-other-tools),
it also checks the other tools' names and types against their files, and reports the folder
itself (`[game-scopes]`): a file that won't parse or a scope two files claim is an error, while
another tool's name, `patter.scopes.json` being out of date, or the project's copy of a game
scope differing from `game.scopes.json` is a warning, printed as one, which never fails the run.

### `patter format [paths…]` (alias `fmt`)
Rewrite Patter source (`.patterflow`, `.patterloc`, `.patterx`, `.patterproj`) to canonical form. A
folder means every shard in that project; any other file is left alone, so the bundle and the
scopes files stay the strict JSON a game reads, and `patter format $(git ls-files)` is safe. `--check`
reports what *would* change and writes nothing, exiting **1** if anything differs, which makes it a CI formatting gate.

## Build & play

### `patter export [path] [-o file]`
Compile to a `.patterc` bundle (a single JSON file). Defaults to the project's configured
output, else `patter-dist/<name>.patterc` beside the project folder, where Patterpad's **Publish Bundle**
writes too; `-o -` writes to stdout. `--ids` builds an IDs-only bundle (ships no strings);
`--source-debug` is IDs-only but embeds the source language for debug playback. If `validate` finds
errors in the project (a jump to nowhere, a condition that doesn't parse), the export is refused and the
problems listed; `--allow-invalid` builds it anyway, for looking at, never for shipping. Where the game
shares its scopes, it also writes `game-scopes/patter.scopes.json`, but only when its content would
change. In an **Audio Folders** project it also writes the `patteraudio.json` manifest beside the audio.
It writes neither with `-o -`. The manifest names only voice clips whose line is in the project.

`--audio-manifest-out file` writes the audio manifest there instead of beside the audio: a shipping
manifest, in your build folder, whose files are still named relative to the audio root.
`--no-placeholder-speech` leaves [Placeholder Speech](/production/placeholder-speech/) out of it, so it names
no file you didn't package; it needs `--audio-manifest-out`, so the development manifest keeps it.

### `patter export-script [path] [-o file.pdf|.docx]`
Export a **readable screenplay** of the script + flow: dialogue, text, choices (with their
conditions / flags), and jumps, in reading order, with a speaker qualifier in the cue (`TAM (O.S.)`).
The extension sets the format, and the
default is `<name>.pdf` beside the bundle. The PDF embeds its fonts and covers any script or emoji; the `.docx`
uses fonts every computer has, so Word opens it without a missing-font warning. The document's layout is described on [Building & shipping](/setup/building-and-shipping/).

### `patter export-html [path] [-o file]`
Export a single self-contained, **playable** `.html`: the runtime, the whole story, and
a reader UI inlined, so it plays offline in any browser with no server, timed by a reading estimate
and the writer's pauses, with a Speed control. Hand one file to a
stakeholder. Defaults to `<name>.html` beside the bundle; `-o -` writes to stdout. Like `export`, it refuses
a project that `validate` finds errors in. The page reads in the project's
source language, as [Building & shipping](/setup/building-and-shipping/) describes.

### `patter play [path]`
Run the story through Patterplay **non-interactively** and print a transcript, for
scripted checks and CI, not for exploring (to actually play through a story, use Patterpad's Play
window). Choices come from `--choices a,b,c` (option ids taken in order; otherwise the first
eligible is picked). Also `--scene id`, `--block id`, and `--seed N`. A line with a speaker qualifier
prints it after the name, `TAM (O.S.): …`. Exits **1** if the playthrough
didn't reach the end, or if a condition or effect failed on the way (the engine plays on past it, and
the transcript marks it with `!`), which makes it a completion gate for CI. A line that names another
engine's scope (`@story.act`) plays where the game shares its scopes, using the defaults in that engine's
file in place of the engine itself; without the folder it is refused, since Patter is playing alone.

### `patter coverage [path]`
Narrative coverage: play the story many times with random choices and tally how often each
beat is reached, flagging never-reached content (`‼`, or `?` when it may just need an input) and
content reached in fewer than 5% of runs (`~`). The table lists each beat's **reached** (the share of
runs that played it) and **played** (times it played in all runs), least reached first; `--order
script` lists them in the script's order instead, scene by scene. Also `--runs N`, `--max-steps M`,
`--seed S`, `--scene id`, and `--block id`. `--json` for pipelines; `--fail-on-gap` exits **1** if any
beat is never reached (a CI gate). `--propose` prints auto-proposed `@world` coverage drivers instead
of running. The same check has a window in Patterpad (**Review ▸ Coverage Test…**); see
[Coverage testing](/production/coverage-testing/) for how to read it.

### `patter resolve <query> [path]`
Find the line (or node) a query names and print where it lives + what it says. The query can be an
opaque **`id`** (e.g. from a locale string, an audio filename, or a runtime log), a **Game ID** address,
or a scene/block **name**. Each hit prints `id  [kind]  Game-ID  Scene > Block  «text»  (file)`, so an
id resolves straight to the line it refers to.

### `patter usage <query> [path]`
Find every node that references a property: in a **condition**, an **effect**, or **interpolated
text**. Handy when coverage flags a dead branch and you want to know where else its gating property is
used. The query is a property ref (`@gold`, `world.threat`); add a value to narrow the matches, quoting
it as one argument (`"faction rebels"`). `--json` emits the hits for scripting.

## Production & localisation

### `patter report [path]` (alias `stats`)
A production report: status, burndown, recording coverage, and an `action lines` count when the
project has [action text](/production/tracking-and-reports/#action-text), counted beside the written
lines rather than in them. `--xlsx file` also writes
a spreadsheet; `--json` emits JSON to stdout (for pipelines). In an **Audio Folders**
project, recording status is derived from the voice clips on disk, the same numbers Patterpad
shows.

### `patter loc-export [path] -o file`
Export strings for translation. `--format json|xlsx|po` (required), and `--locale xx`
(omit for a blank template / POT). `-o -` writes JSON or PO to stdout. Each string carries its translator context, including
the speaker's [grammatical
gender](/production/localisation/#who-is-speaking-grammatical-gender).
[Action text](/production/localisation/#what-gets-translated) is left out: the export says how many
text lines it left out and that `localiseDialogueText` is off (see [Why lines are missing from an
export](/production/localisation/#why-lines-are-missing-from-an-export)), then lists every text line
that has dropped out of the loc files or come into them since, by id and scene.

### `patter loc-import <file> [path] [--locale xx] [--force-locale]`
Import a translated file back; the format is read from the extension. `--locale` names the language
to import as. Every export records its language (JSON `locale`, PO `Language:`, and a hidden "Patter"
sheet in Excel), and a file for a different language than `--locale` is refused, writing nothing,
unless you add `--force-locale`. Without `--locale`, the file's own language is used. A file that
names no language (an Excel export from before this check) imports as `--locale`, with a warning.

A file naming a scene the project doesn't have, or a language it doesn't declare, is refused and
nothing is written. Lines the project no longer has are skipped and listed. A translation whose
`{@…}` placeholders or `<b>`/`<i>`/`<bi>` formatting don't match the current source is imported and
listed, after the counts. Any translation of a line that's now action is dropped, and the import says
how many.

### `patter voice-export [path] -o file.xlsx`
A voice-recording script. Requires a **Voiced** project (`voiced: true`), or it exits with an
error. `--all` includes every voiced line (otherwise only those ready to record). In an
**Audio Folders** project, each line's status column is derived from the voice clips on disk. The
spreadsheet has a Direction column with each line's performance direction.

### `patter placeholder-speech [path]`
Make [Placeholder Speech](/production/placeholder-speech/) for every spoken line that has none, or whose speech
no longer matches its words or voice, as Patterpad does: the same files, so a team can keep the key on one build
machine and make the speech there. The key comes from the project's key file, else
`GOOGLE_APPLICATION_CREDENTIALS`. It exits 1 when there's no key, or when Google stops the run (a refused key, a
project without the Text-to-Speech API, no network). It uses the project's voices, Standard or
[HD](/production/placeholder-speech/#hd-voices), and notes when they're HD, which Google bills at a higher rate.

- `--scene id|name` makes one scene's.
- `--dry-run` lists what it would make, and needs no key.
- `--force` makes every line again, even unchanged ones.
- `--soft` treats no key as a note and exits 0, for a shared CI job some machines run without one.

## Sharing & merging

### `patter export-editable [path] -o file.docx`
An [editable script](/production/editable-script/) to send to an editor outside Patter, plus its handoff
record in `handoffs/`. `--scene name` (repeatable; a name or an id) limits it to those scenes;
`--recipient "Sam"` names who it's for; `--status`, `--cast`, and `--all-notes` add writing status, a
cast page, and every classed note; `--by` names who's exporting.

### `patter import-editable <file.docx> [path]`
Bring a returned editable script back as suggestions and comments, and print what it held. `--dry-run`
writes nothing; `--direct` accepts the clean changes on the way in; `--as name` credits changes made
without Track Changes; `--strict-quotes` counts quote style as an edit. Under lock-based version control it
writes everything or nothing. A refused file exits 1.

### `patter suggestions [path]`
List the open suggestions, each marked clean or out of date. `--handoff H-7Q2K` keeps one handoff's;
`--accept-clean` accepts every clean one; `--json` prints the list for a pipeline.

### `patter share-scopes [path] [--at dir]`
Share the project's scopes with the game's other editing tools, as Patterpad's **File > Share Scopes
with Other Tools** does: makes the game's `game-scopes/` folder (in `--at`, else at the
version-control root above the project) with `patter.scopes.json` and a `game.scopes.json` holding
the project's game scopes, which the project keeps as its synced copy. A folder another tool
already made is joined, not replaced: its `game.scopes.json` keeps every scope it holds and gains only
the ones it lacks. If the folder isn't anywhere a search up from the project would find it, the project
records where it is in `gameScopes`.

### `patter pack [path] -o file` / `patter unpack <file> -o dir`
Pack a project into a portable `.patterpack`, or explode one back into source shards.
`unpack --merge --base sent.patterpack` folds a returned pack's edits into the project
(a 3-way merge using `--base` as the common ancestor). Where the project has a `game-scopes/`
folder, `pack` carries a snapshot of it and `unpack` writes that into `game-scopes/` inside the new
project; `unpack --merge` never writes the snapshot back, but when the returned pack changed World
properties it writes that change to your `game.scopes.json` and prints a `game scopes:` line.

A pack may come from outside the team, so `unpack` writes only what Patter itself puts in a pack: the
source shards, the game's scopes files, and open handoff records. Any other file in it is named in a
warning and left unwritten, and a pack holding a dot-file or dot-folder (`.git/config`, say) is refused
outright. `unpack` also refuses a folder that already holds a different project. `unpack --merge`
writes only the shards the merge changed, and never brings back a scene you deleted after sending the
pack.

### `patter merge BASE OURS THEIRS`
A 3-way structural merge of Patter source **by node id**. `-o out` (otherwise stdout),
`--type flow|loc|authoring|project|extension` (otherwise auto-detected), and `--json`. Conflicts
write a provisional result (our side) with each clash recorded under its `unresolved` entry, plus a
`.patterconflict` sidecar saying what each side had, and exit **1**. Validate, export, and pack refuse
both until the clash is resolved. From the command line, that's by hand: make the content right,
remove its entry from `unresolved`, and delete the sidecar once the list is empty. Patterpad's
**File ▸ Resolve Clashes…** does the same one clash at a time (keep yours, take theirs, or edit it),
each as a step you can undo. As git's merge driver
it runs as `patter merge %O %A %B -o %A --path %P`: `-o` is git's temporary file, and `--path`
names the real one, so the sidecar lands beside the shard where validate finds it. Input that is not
Patter source exits **2**, so the version control can fall back to its own merge.

### `patter mergetool BASE THEIRS OURS OUT`
A version-control merge-driver wrapper: Patter source goes through the structured
merge, and anything else is handed to your normal tool via `--fallback cmd`. One driver
serves the whole repository.
