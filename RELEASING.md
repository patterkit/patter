# Releasing

One repo, several deliverables, each on its own cadence. Every one is released the same way: a `bump:` script
writes the version and dates the CHANGELOG, and a tag starts the pipeline that builds and publishes. The
`release:` scripts do both in one command.

| What | Version | Look first | Release |
| --- | --- | --- | --- |
| Patterpad, the app | its own | `npm run bump:app -- 1.6.0` | `npm run release:app -- 1.6.0` |
| The Patterplay runtimes (JS, Unity, Unreal, Godot) | one shared MAJOR.MINOR, a PATCH each | `npm run bump:play -- patch unity` | `npm run release:play -- patch unity` |
| The Patter tools on npm (`model`, `core`, `ops`, `cli`) | one, shared by the four | `npm run bump:tools -- patch` | `npm run release:tools -- patch` |
| The standalone `patter` CLI | the tools' | | `npm run release:cli`, or `release:tools -- patch --cli` |

Until December 2026 the npm packages were versioned one by one with Changesets. They aren't any more: there are
no changesets, no Version Packages pull request, and no `ship:npm`.

## Before you start: `npm run release:status`

```sh
npm run release:status
```

One read-only summary of every train: each published package's repo version against the registry,
Patterpad's version and whether it is tagged, each runtime's, the tools' version and what's written for
their next release, unpushed commits, and the last few pipeline runs. Run it before and after anything below.

It queries npm with `--prefer-online` deliberately. **npm caches package metadata, so for a few
minutes after a publish a plain `npm view` reports the version you just replaced.** That has twice
made a successful publish look like a failed one. If you check by hand, use `--prefer-online`.

**A green run is not proof that anything was published.** After any release that should reach npm, run
`release:status` and see the versions there.

## The Patter tools: `npm run release:tools`

`@patterkit/model`, `@patterkit/core`, `@patterkit/ops`, and `@patterkit/cli` share **one version** and
release together. They pin each other exactly, so a change to one has always meant a new version of the rest;
sharing the number says so.

**As you work:** write what changed under `## [Unreleased]` in the CHANGELOG of the package it changes, in the
family's changelog style (a short bold lede in the reader's words, then what it means).

**To release:**

```sh
npm run release:tools -- patch            # or minor, major, or an explicit 1.5.0
npm run release:tools -- patch --dry-run  # the bump, shown and then put back; nothing kept or pushed
npm run release:tools -- patch --cli      # and the standalone CLI executables, from the same commit
```

It refuses unless you're on `main` with a clean tree, level with origin. Then it runs `bump:tools`, commits
"Patter tools X.Y.Z", tags `tools-vX.Y.Z`, and pushes. The tag starts the **Release** workflow, which
typechecks, builds, tests, and publishes.

`bump:tools` by itself (`npm run bump:tools -- patch`) writes the same changes and stops, for a look first:

- the version in the four manifests, and every exact pin on a tools package (theirs on each other, and
  Patterpad's and its surface's)
- the floor of ops's range on `@patterkit/runtime`, moved up to the runtime in the workspace
- the same in `package-lock.json`
- each CHANGELOG: `## [Unreleased]` becomes `## [X.Y.Z] - <date>`. A package with nothing of its own gets a line
  saying it has no changes. If none of the four has an entry, the bump is refused.

### What the Release workflow publishes

`.github/workflows/release.yml` runs on a `tools-v*` or a `play-js-v*` tag, and publishes **every package
whose version npm doesn't have yet**, in dependency order: model, core, runtime, ops, cli
(`scripts/publish-npm.mjs`). Not "what the tag names", on purpose: the tools and the JS runtime depend on each
other across the two tags, and this way neither can go out against a version of the other that isn't there.
A run with nothing new says so and passes. A tag that doesn't match the manifests is refused before anything
publishes.

If a run fails part-way, fix the cause and run the workflow again by hand (Actions, Release, Run workflow, with
the tag as the ref). It skips what npm already has.

**No npm secret is needed.** Publishing authenticates with npm **trusted publishing
(OIDC)**: each `@patterkit` package trusts this repo + `.github/workflows/release.yml` on
npmjs.com, so no token is stored anywhere and provenance is attested automatically. The
job needs `id-token: write` and an OIDC-aware npm (>= 11.5.1 - it is pinned to the 11.x
line because npm 12.0.0 ships a broken provenance path, npm/cli#9722). The workflow's file name is part of
that trust, so don't rename it. Adding a package to the scope means registering it as a trusted
publisher on npmjs.com first, or its publish step will fail to authenticate.

`npm run publish:npm -- --dry-run` runs the same steps locally and publishes nothing.

### A tools release beside a JS runtime release

When both are going out, the runtime needs the new `model` as its floor and ops needs the new runtime as its
floor, so bump the tools first and let the runtime's release carry both to npm:

```sh
npm run bump:tools -- minor          # writes the tools' version; commit it ("Patter tools X.Y.Z")
npm run release:play -- patch js     # bumps the runtime against that model, moves ops's floor to it, tags, pushes
npm run release:tools                # no version: tags the tools version already committed
```

The `play-js-v*` tag publishes all five packages in order. The `tools-v*` tag that follows finds nothing left to
publish, and is there so the tools' release has its tag.

## The release-notes guard

A push that changes the source of a tools package is refused when none of the four CHANGELOGs has anything under
`## [Unreleased]`, by a pre-push hook (`scripts/git-hooks/pre-push`) and again by CI on `main`
(`scripts/release-guard.mjs`). Without it, source can sit on `main` for weeks with nothing saying it will ever be
released, while npm serves an older build under the version number the repo shows. On 2026-08-18 two packages
went out that way.

```sh
npm run release:guard         # check origin/main..HEAD by hand
```

- Tests, a README, and the CHANGELOG itself don't count as source. A manifest whose **dependencies** change under an
  unchanged version does: it changes what installs under a version npm already has.
- A change that ships nothing a user would notice (a comment, a refactor) says so in a commit message, on a line
  of its own: `No release notes: <why>`.
- The release commit itself passes: the version moved.
- So does anything pushed between `bump:tools` and the `tools-v` tag: a release is under way, the entries are
  dated, and the JS runtime's release lands there when the two go out together.
- `@patterkit/runtime` isn't one of the tools. A change to it gets a note from the guard, not a refusal, and
  releases with the runtime set.

`npm run check:published` compares, for every public package whose version is already on npm, the dependency
fields npm has with the repo's (`scripts/check-published-manifests.mjs`, shared with Storylets from
`expr/tooling`). A difference means a dependency changed with no release since. It exists because of
2026-09-27, when one package's range on `@wildwinter/scoperegistry` moved and published and another's didn't,
and every install got two copies of the registry. It's a report now, not a gate: a tag-driven release always
publishes a new version, and between releases a difference is normal.

## Where the release scripts live

The scripts that bump, tag, publish, and guard a release are shared with Storylets. They have one home,
`expr/tooling/release`, and are copied into `scripts/` here by expr's `scripts/vendor-ports.mjs`; each copy says so
on its first line. To change one, edit it in expr, run `node scripts/vendor-ports.mjs` there, and commit both
repos. The Ports workflow fails on a copy edited in place.

What's particular to this repo is in `release.config.json` at the root: the npm scope, which packages are the
tools, the order they publish in, the four runtimes and where each keeps its version, Patterpad's folder and
workflow, and the Markdown files the release zips carry. A new tools package, or a file added to a zip, is an edit
there, not to a script.

## Tag scheme

CI keys each pipeline off a tag prefix:

| Prefix | Deliverable | Pipeline | Driven by |
| --- | --- | --- | --- |
| `tools-v*` | the Patter tools on npm (`model`, `core`, `ops`, `cli`) | `.github/workflows/release.yml` | `npm run release:tools` |
| `bundle-schema-v*` | the conformance corpus (`corpus.json`) | `.github/workflows/corpus.yml` | manual tag per SCHEMA version; the asset is refreshed by re-running the workflow |
| `v*` (bare; Patterpad's alone) | the Patterpad desktop app | `.github/workflows/patterpad.yml` | `npm run release:app` |
| `cli-v*` | standalone `patter` CLI binaries | `.github/workflows/cli.yml` | `npm run release:cli`, or `release:tools -- <bump> --cli` |
| `play-js-v*` / `play-unity-v*` / `play-unreal-v*` / `play-godot-v*` | the Patterplay **runtime set** (JS drop-in + web demo / the three engine plugins): one shared MAJOR.MINOR, a PATCH each. `play-js-v*` also publishes `@patterkit/runtime` to npm | `.github/workflows/play-js.yml` (and `release.yml`) / `play-unity.yml` / `play-unreal.yml` / `play-godot.yml` | `npm run release:play` (or `bump:play`, then manual tags) |
| `tour-v*` | the Interactive Tour as `tour.patterpack`, for the download page | `.github/workflows/example-tour.yml` | manual tag |
| `night-ferry-v*` | The Night Ferry as `night-ferry.patterpack`, for the download page | `.github/workflows/example-night-ferry.yml` | manual tag |

Older tags of the form `@patterkit/<pkg>@<ver>` are from the Changesets days, up to December 2026.

## The npm packages

Published: `@patterkit/model`, `@patterkit/core`, `@patterkit/ops`, `@patterkit/cli` (the tools), and
`@patterkit/runtime` (the JS runtime). Until December 2026 there were three more: `dialect` is now part of
`model`, `compiler` part of `core`, and `play-helpers` part of `runtime`, at `@patterkit/runtime/helpers`.
`conformance`, `patterpad`, and `patterpad-surface` are `private` and never published.

No Patter package carries a font. ops depends on the upstream font packages (Fontsource, and IBM's own
Plex pinned at exactly 1.0.0, the last release without install-time telemetry), and the npm
`@patterkit/cli` is a thin build whose dependencies install from npm beside it. The family's rule is
`design/fonts.md` in patterkit.

Every public package keeps a copy of the root `LICENSE` in its own folder, because npm only packs a
package's own LICENSE and the MIT licence asks for its text to travel with each copy.
`scripts/package-licences.test.ts` keeps the copies identical to the root's; a new public package needs
one.

**How the packages depend on each other:**

- **The tools pin each other exactly**, and `bump:tools` moves the pins with the version.
- **The runtime takes `@patterkit/model` by a wide range** (`>=1.4.0 <2.0.0`), so a tools release doesn't
  force a runtime one. `bump:play` writes both ends: the floor is the model version in the workspace, and the top
  is the floor's next major. The floor moves on every runtime release because npm keeps any older copy a
  consumer's lockfile holds while it satisfies the range: runtime 0.26.0 still said `>=0.4.0`, and a lockfile
  holding model 0.6.0 broke it on imports that arrived in model 0.14.0.
- **ops takes `@patterkit/runtime` by a wide range** too, so a runtime patch doesn't force a tools release.
  `bump:tools` writes its floor. The single-file HTML export carries the runtime ops was built with
  (`packages/ops/src/playable-runtime.ts`, generated and not committed: it's written on install, before a
  build, and before the tests), so the export picks up a runtime fix at the next tools release.
- **`@wildwinter/scoperegistry` is a peer dependency everywhere.** A game shares ONE registry between engines,
  so an install must hold exactly one copy. Every public package that uses it takes it as a peer with a wide
  range (`>=1.0.0 <2.0.0`, moved by hand in every package in one train), and as a dev dependency with the same
  range for building here. A peer is installed once for everything that names it, and a conflict stops the
  install instead of quietly adding a second copy. Runtime 0.14.0 shipped it as a caret dependency beside
  another package on a newer caret, and every install got two copies, so a game's `ScopeRegistry` was not the
  type the runtime used. Never move it back to `dependencies`, and never give it a caret.
- The runtime also builds a second library, `dist-zip/`, with every dependency inlined, and the patterplay-js
  zip carries that, since nothing in the zip has npm behind it (the Storylet Engine's zip is built the same way).
  `@patterkit/runtime` builds and carries the `patterplay.min.js` drop-in (the engine and its helpers under one
  global) for unpkg/jsDelivr and the play-js release.

## Conformance corpus

Refresh the published asset whenever the corpus changes:

```sh
gh workflow run corpus.yml -f tag=bundle-schema-v1
```

A NEW schema version is a new tag, and only then:

```sh
git tag bundle-schema-v2 && git push origin bundle-schema-v2
```

The **Corpus release** workflow verifies the corpus regenerates byte-identical and
passes, then attaches `corpus.json` to the GitHub Release - the stable asset an
outside runtime pulls (our own port pipelines replay the in-repo copy, so nothing in
CI re-checks the published file: it is only as fresh as the last refresh).

**The tag does not move, and the asset does.** The tag names the bundle SCHEMA version,
which does not advance with the corpus content, so the same tag has to carry newer
corpora over time. Two things were learned the hard way here on 2026-09-06. This section
first said to tag with no `-f`, which fails on a tag that already exists, and the asset
silently went two months and 87KB stale while the corpus gained the save shape, the
registry cases and the host-authority cases. Then `git tag -f` was refused too: the
**"protect tags" ruleset forbids update and deletion on every tag in this repo**, which is
worth knowing before planning any release around moving one. Re-uploading the asset onto
the release the tag already points at does the job and is better, since the download URL
an outside runtime pulls never changes.

## Patterpad desktop app

```sh
# 1. write the changelog: fill packages/patterpad/CHANGELOG.md's "## [Unreleased]" section
# 2. one command does the rest (bump + commit + tag v1.0.0 + push):
npm run release:app -- 1.0.0
```

(`npm run bump:app -- 1.0.0` remains for a look-before-you-leap bump, followed by the
manual commit/tag/push. `scripts/release.mjs` guards: on main, clean tree, up to date,
tag free; it pushes tags one per push - GitHub drops all push events when more than
three tags arrive at once.)

The workflow refuses a tag whose version does not match `packages/patterpad/package.json`
and a dated CHANGELOG section, so `bump:app` is the one route to a release (the same
contract as `bump:play` for the runtimes and `bump:tools` for the npm tools). Like every other deliverable it publishes
straight from CI: the release is staged as a draft while the OS matrix uploads, and a
final job flips it live once all three builds succeeded (a half-built release is never
visible).

- **`notes`** creates the draft, with the changelog section as its body, and hands the
  draft's id to the other jobs.
- **`build`** checks the tag against the manifest, builds and signs with electron-builder's
  `--publish never`, and uploads the installers, their blockmaps and the updater feeds
  (`latest-mac.yml`, `latest.yml`, `latest-linux.yml`) to the draft **by its id**.
- **`publish`** checks the draft holds all ten files, the three feeds among them, flips it
  live and marks it Latest.

**Why by id.** electron-builder used to publish, finding the draft by listing the releases.
On 0.39.0 (2026-10-22) that list didn't show the notes draft: each OS build made a draft of
its own, the files split across four, and publish made the notes draft live with only the
Windows files, so Mac and Linux updates found no feed. Storyletter hit the same on its 0.26.0
and moved to this shape first; the two workflows match. If a build fails, fix it and re-run
the failed jobs: they reuse the first run's draft id, and an upload replaces a file of the
same name already there.

**Rehearsing the pipeline.** A tag with a hyphen, such as `v0.39.1-rehearsal.1`, runs every
job but `publish`: the ten files land on a draft marked pre-release, which never goes live
or takes "Latest". Make it on a commit off main that sets Patterpad's version to match and
dates a changelog section for it, push only the tag, check the draft, then delete the draft.
The tag stays: this repo's tag ruleset forbids deleting one.

The **Patterpad release** workflow builds + signs Patterpad on mac/win/linux and
publishes the installers (dmg/zip, nsis, AppImage) plus the electron-updater feeds to
the GitHub Release; the app self-updates from there. macOS signing/notarization needs
these secrets (see `packages/patterpad/RELEASE.md`): `CSC_LINK`, `CSC_KEY_PASSWORD`,
`APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`. Windows is intentionally
unsigned; Linux/Windows builds need no signing secrets.

## Standalone CLI + JS drop-in

The standalone executables are built from the `cli` package, so their version is the tools' version, and
they release from the commit that version was released at. Usually that's one command, with the tools:

```sh
npm run release:tools -- patch --cli   # the npm tools and the executables: tags tools-v<ver> and cli-v<ver>
```

Or by themselves, when the tools are already released and only the executables are wanted:

```sh
npm run release:cli            # tags cli-v<ver> from @patterkit/cli's package.json
npm run release:cli -- 1.0.0   # or an explicit version
```

The **CLI release** workflow builds one self-contained `patter` executable per
platform (no Node needed) with Bun `--compile`, and attaches them to the GitHub
Release - the assets the website's Download page lists live. (The JS runtime -
`patterplay-js-<ver>.zip` + the loose `patterplay.min.js` - ships on `play-js-v*` tags;
see below.) Two jobs: macOS builds + Developer-ID-signs `patter-macos-arm64` and
`patter-macos-x64` (Bun cross-compiles both, `codesign` on the runner); Linux
cross-compiles `patter-linux-x64`, `patter-linux-arm64`, and `patter-windows-x64.exe`
(Windows ships unsigned by policy → SmartScreen) and builds the drop-in. macOS signing
reuses `CSC_LINK` + `CSC_KEY_PASSWORD` (imported into a runner keychain); absent those,
the binaries are still produced, ad-hoc signed. We codesign but **don't notarize** the
CLI. Each binary embeds the PDF fonts, and the build runs the host's own binary once to export a PDF,
so a font that failed to embed stops it. Build locally with `npm run -w @patterkit/cli build:standalone` (host target) or
`…:mac` / `…:others`.

## Patterplay runtimes (JS + Unity + Unreal + Godot)

**Before a Godot release, run the export check.** `ports/godot/test/export_check.sh` exports a
project and runs the resulting pack. Everything else in `ports/godot/test` runs inside the editor,
where a bundle is on disk whatever the addon does to it, so an editor-only gate cannot see a build
that ships the wrong thing. That is how #45 reached users. It needs Godot plus export templates
installed, and skips cleanly without them.

**Before an Unreal release, build the plugin against a real engine.** The tag pipeline gates on the
clang TestHost, which compiles the std-only core and nothing UE-facing: not `PatterBundleLoader.cpp`,
not the UObject wrappers, not the editor module. Since the port ships source-only, code that does not
compile can reach a release (it did, on 2026-08-19). One command, with UE installed:

```sh
<UE>/Engine/Build/BatchFiles/Mac/Build.sh PatterplayDemoEditor Mac Development \
  -project="$PWD/ports/unreal/PatterplayDemo/PatterplayDemo.uproject"
```

Then run `Patterplay.Smoke` from the editor's Session Frontend (Tools > Session Frontend >
Automation), which drives the JSON loader, the UObject wrappers and the bundle description.


The four runtimes are **one deliverable set that shares MAJOR.MINOR, with a PATCH each**. The minor names the
contract they all keep (the public API, the bundle and save formats, the expression kernel, and the conformance
corpus); the patch is that runtime's own fixes. A minor or a major moves all four together, each to X.Y.0. A patch
moves only the runtimes it names, each to its own next number, so a fix in one engine releases that engine alone.
Each ships its own `CHANGELOG.md`, and a runtime with nothing new writes nothing and keeps its number. One script is
the release route:

```sh
# 1. write user-facing notes under "## [Unreleased]" in each released runtime's CHANGELOG.md, then one of:
npm run release:play -- minor               # all four to X.(Y+1).0 (major: (X+1).0.0)
npm run release:play -- patch unreal        # Unreal alone, to its next patch
npm run release:play -- patch unity godot   # each to its own next patch
# (bump + commit + a play-<engine>-v tag for each runtime released, pushed ONE per push - never
#  `git push --tags` here: GitHub drops all push events when more than three tags arrive in a single push.
#  `npm run bump:play` takes the same arguments, for a bump you want to review before committing. A version
#  can also be typed out: `1.2.0-rc.1` for all four, or `1.1.4 unity` on the shared minor.)
```

What goes in a patch: fixes, and an engine's own convenience (an Inspector component, an editor menu) when nothing
it adds is shared. A new name in `scripts/check-runtime-api-parity.mjs`, a corpus change that alters what plays, or
a format change is shared, so it's a minor on all four.

**A fix meant for all four mustn't go out in one.** A runtime fix still lands in every runtime it reaches, with its
corpus cases, in one change. `bump:play` backs that up: a patch refuses to leave out a runtime whose own source and
the conformance corpus have both changed since that runtime's last tag, because that runtime probably carries the
other half of the fix. CI holds every runtime to the corpus at every commit, so a runtime whose source hasn't moved
still passes the new corpus as released. Markdown doesn't count as a change here, so a CHANGELOG or README edit
never holds up a patch. To leave one out on purpose, add `--hold <runtime>`.

`scripts/bump-play-version.mjs` writes each released runtime's version into its manifest (JS
`packages/runtime/package.json` + the in-repo pins on it, Unity `package.json`, the
Unreal `.uplugin`, Godot `plugin.cfg`) and its version constant, and stamps its changelog section with today's
date, all-or-nothing. Each pipeline **refuses a tag whose version does not match its
manifest / changelog**, so a release cannot ship out of sync. `npm run release:status` shows each runtime's
version, whether it's tagged, and whether its source has moved since.

**npm only moves when the JS runtime does.** A `play-js-v*` tag also starts the Release workflow, which publishes
`@patterkit/runtime` to npm. No other package needs a new version for it: ops takes the runtime by a range, and
Patterpad, which pins it exactly, is private (`bump:play` moves its pin). A Unity, Unreal, or Godot release touches
npm not at all. When the tools are going out at the same time, see *A tools release beside a JS runtime release*
above.

Two CI checks hold the set together on every PR, long before a tag exists:
`scripts/check-runtime-lockstep.mjs` (the four share one MAJOR.MINOR, and each runtime's manifest and constant agree) and
`scripts/check-runtime-api-parity.mjs` (all four expose the same public API, plus the
Unreal Blueprint wrapper as a fifth surface). The conformance corpus proves the runtimes
**agree** about what they do; the parity check proves they all **have** it, which the
corpus cannot - it only pins the calls a case actually makes. Add every new public runtime
member to that manifest in the same commit that adds it.

The **`play-js-v*`** pipeline gates on the full JS test suite (which replays the
conformance corpus through the reference runtime), then attaches
**`patterplay-js-<ver>.zip`** to the GitHub Release - the JS runtime as a plain download,
symmetric with the three plugin zips (`patterplay.min.js` + the module builds + README +
CHANGELOG + two bundled demos; no npm needed) - plus a loose `patterplay.min.js` for a
one-file grab. npm is a parallel channel, not the primary one: `@patterkit/runtime`
carries the same version, and the Release workflow publishes it from the same tag.

Each engine-plugin pipeline also **gates on the conformance corpus before packaging**: it
runs that port's TestHost (Unity = the dotnet console replaying `Runtime/*.cs`; Unreal = the clang
build of the std-only engine; Godot = a headless Godot running the SceneTree
`test_corpus.gd`), and only on `ALL PASS` zips the package and attaches it to the GitHub
Release - `patterplay-<engine>-<ver>.zip`. Users install Unity/Godot by dropping the
folder into `Packages/` / `addons/` (or by git-URL); the Unreal zip is two sibling folders,
the runtime plugin plus a ready-to-open **PatterplayDemo sample project** (its `.uproject`
finds the plugin beside it via `AdditionalPluginDirectories`). The zips carry only what
users need (plugin + demos + README + CHANGELOG); TestHosts and corpus material never ship. No engine
install is needed for the Unity/Unreal gates (both run on a plain ubuntu runner); the
Godot job downloads Godot `4.7-stable` headless (the addon's floor is 4.4; the gate is the
current stable, and `ports/godot/test/parse_check.sh` parses every addon script on it). No secrets beyond the default
`GITHUB_TOKEN`.

## CI note

`tsconfig.json` and `vitest.config.ts` alias `@wildwinter/expr` to a sibling `../expr`
checkout (dev tests against its source). The workflows reproduce this by checking out
`wildwinter/expr` alongside `patter`; if that repo is private, add a token to those
checkout steps.
