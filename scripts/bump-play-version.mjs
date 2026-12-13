// GENERATED - vendored from expr/tooling/release/bump-play-version.mjs by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// Bump some or all of the family's runtimes (JS / Unity / Unreal / Godot).
//
//   npm run bump:play -- minor                 all four to X.(Y+1).0
//   npm run bump:play -- major                 all four to (X+1).0.0
//   npm run bump:play -- patch unreal [godot]  only those, each to its own next patch
//   npm run bump:play -- 1.2.0-rc.1            all four to that version (a prerelease, or a minor typed out)
//   npm run bump:play -- 1.1.4 unity           the runtimes named to that version, on the shared minor
//   ... --hold <runtime>                       leave a runtime out that the corpus guard would refuse to (below)
//
// The four share MAJOR.MINOR and each has its own PATCH (patterkit design/proposals/per-runtime-patch-versions.md,
// Ian 2026-11-29; the plan is worked out in scripts/lib/runtimes.mjs, and the runtimes are listed in
// release.config.json). For each runtime released this script:
//   1. writes the version into its manifest (a package.json, a .uplugin's VersionName with its integer Version
//      bumped, or a plugin.cfg) and into its version constant, the one game code reads.
//      For the JS runtime it also: raises the floor of its wide range on each tools package it depends on
//      (`play.js.floors`) to the version in this workspace; moves the exact pins private workspaces hold on it
//      (`play.js.pinnedBy`); and updates package-lock.json
//   2. stamps today's date into its CHANGELOG.md: an existing
//        "## [<version>] - Unreleased" heading is dated in place; otherwise the
//        "## [Unreleased]" section (which must have content) becomes "## [<version>] - <date>"
//        and a fresh empty "## [Unreleased]" is inserted above it
//   3. prints the tag commands that trigger the release pipelines. A JS release's tag also publishes the JS
//      runtime to npm (.github/workflows/release.yml); a Unity, Unreal, or Godot patch touches npm not at all.
//      No tools package needs a new version for it: one that embeds the runtime takes it by a range
//
// The corpus guard: a patch refuses to leave out a runtime whose own source AND a conformance corpus have both
// changed since its last tag, since that runtime probably carries the other half of a shared fix. `--hold <runtime>`
// leaves it out anyway, on purpose.
//
// The release workflows refuse a tag whose version does not match the manifests, so this
// script is the one route to a release.
//
// The JS runtime note: it isn't one of the tools, which share a version of their own through `bump:tools`. This
// script is its version authority, and its dependency on the tools is a wide range so a tools release doesn't
// move it. See RELEASING.md.

import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { changelogProblems } from "@wildwinter/app-shell/changelog";
import { SHIPPED_MARKDOWN, unwrapMarkdown } from "./unwrap-markdown.mjs";
import { RUNTIMES, KEYS, planRelease, describePlan, tagOf, leftBehind, unreleasedElsewhere, writeVersionConstant } from "./lib/runtimes.mjs";
import { RUNTIME, RUNTIME_FLOORS, RUNTIME_RANGED_BY, RUNTIME_PINNED_BY, manifestOf, tagOfTools } from "./lib/release-config.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const held = [];
for (let i = argv.indexOf("--hold"); i !== -1; i = argv.indexOf("--hold")) {
  held.push(argv[i + 1]);
  argv.splice(i, 2);
}
let plan;
try {
  plan = planRelease(argv);
  if (held.some((k) => !KEYS.includes(k) || k in plan)) throw new Error(`--hold names a runtime that isn't being left out: ${held.join(", ")}`);
} catch (err) {
  console.error(`bump:play: ${err.message}`);
  console.error("usage: npm run bump:play -- minor | major | patch <js|unity|unreal|godot ...> | <version> [runtimes...]");
  process.exit(1);
}
const released = RUNTIMES.filter((r) => r.key in plan);
const has = (key) => key in plan;

// The corpus guard (see the header): only a release that leaves a runtime out can leave half a fix behind.
const behind = leftBehind(plan, held);
if (behind.length) {
  console.error(`bump:play: the conformance corpus has changed since ${behind.map((b) => b.tag).join(", ")}, and so has ${behind.length === 1 ? "that runtime's" : "those runtimes'"} own source.`);
  console.error(`  A change the corpus pins probably reaches ${behind.map((b) => b.key).join(" and ")} too: release ${behind.length === 1 ? "it" : "them"} in the same patch,`);
  console.error(`  or leave ${behind.length === 1 ? "it" : "them"} out on purpose with ${behind.map((b) => `--hold ${b.key}`).join(" ")}.`);
  process.exit(1);
}
const elsewhere = unreleasedElsewhere(plan).filter((k) => !held.includes(k));

const today = new Date().toISOString().slice(0, 10);
const pending = []; // computed first, written only when EVERY file transformed cleanly

function edit(rel, fn) {
  const path = resolve(root, rel);
  const before = readFileSync(path, "utf8");
  const after = fn(before, rel);
  if (after !== before) pending.push({ path, rel, after });
}

// --- 1. manifests ------------------------------------------------------------

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const jsVersion = plan.js;
const js = RUNTIMES.find((r) => r.key === "js");
if (has("js")) {
  // The floor of the runtime's wide range on each tools package it depends on moves up to the version in this
  // workspace, the one it was built and tested against. The top is the floor's next major (`<1.0.0`
  // on a 0.x floor, `<2.0.0` on a 1.x one): what keeps a tools minor from cascade-bumping
  // the runtime (see RELEASING.md), and what lets a 1.0.0 floor install at all, since a fixed `<1.0.0`
  // top would have written a range that matches nothing (found in the 1.0 readiness survey). A stale
  // floor fails nothing here; it breaks a consumer whose lockfile still holds an older package, which
  // npm keeps because it satisfies the range (2026-10-17: Storylets kept Patter's model 0.6.0 under runtime
  // 0.26.0's `>=0.4.0`, and the runtime broke on imports that arrived in model 0.14.0).
  const floors = Object.fromEntries(RUNTIME_FLOORS.map((p) => [p.name, manifestOf(p.dir).version]));
  // The top of a wide range: the next major above the floor.
  const top = (floor) => `<${Number(floor.split(".")[0]) + 1}.0.0`;

  edit(js.manifest, (s, rel) => {
    s = js.writeManifest(s, jsVersion);
    for (const [dep, floor] of Object.entries(floors)) {
      const range = new RegExp(`"${escaped(dep)}": ">=[^ "]+ <\\d+\\.0\\.0"`);
      if (!range.test(s)) throw new Error(`${rel}: no ">=x <N.0.0" range on ${dep}`);
      s = s.replace(range, `"${dep}": ">=${floor} ${top(floor)}"`);
    }
    return s;
  });

  // Private workspaces that pin the JS runtime exactly (the app): keep each pin on the runtime's version.
  const pinOnRuntime = new RegExp(`"${escaped(RUNTIME.name)}": "[^"]+"`);
  for (const dir of RUNTIME_PINNED_BY) {
    edit(`${dir}/package.json`, (s) => s.replace(pinOnRuntime, `"${RUNTIME.name}": "${jsVersion}"`));
  }

  // A tools package that embeds the runtime takes it by a range whose floor `bump:tools` sets, so a runtime
  // release leaves a RELEASED one alone: its manifest is on npm and can't change under that version. But when the
  // tools have been bumped and not yet released (no `tools-v<version>` tag, and npm doesn't have it), that package
  // hasn't gone out, and it's about to go out beside this runtime: it takes this runtime as its floor, the one
  // it's being built and tested against.
  const ranged = RUNTIME_RANGED_BY;
  let refloor = false;
  const rangedRange = `>=${jsVersion} ${top(jsVersion)}`;
  if (ranged) {
    const rangedVersion = manifestOf(ranged.dir).version;
    const toolsReleased = execSync(`git tag -l "${tagOfTools(rangedVersion)}"`, { cwd: root, encoding: "utf8" }).trim() !== "";
    const onNpm = (() => {
      try { return execSync(`npm view "${ranged.name}@${rangedVersion}" version --prefer-online`, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() === rangedVersion; } catch { return false; }
    })();
    refloor = !toolsReleased && !onNpm;
    if (refloor) edit(`${ranged.dir}/package.json`, (s) => s.replace(pinOnRuntime, `"${RUNTIME.name}": "${rangedRange}"`));
  }

  // package-lock.json carries its own copy of the runtime's version and of the exact pins
  // the in-repo dependents hold on it. npm only rewrites it on install, so a bump that stops
  // at the manifests leaves the lock one release behind until the next unrelated
  // `npm install` drags the correction into somebody else's commit. npm writes the lock as
  // two-space JSON with a trailing newline, so a parse and stringify round-trip changes
  // nothing but the fields we set.
  edit("package-lock.json", (s, rel) => {
    const lock = JSON.parse(s);
    const runtime = lock.packages?.[RUNTIME.dir];
    if (!runtime) throw new Error(`${rel}: no workspace entry for ${RUNTIME.dir}`);
    runtime.version = jsVersion;
    for (const [dep, floor] of Object.entries(floors)) {
      if (runtime.dependencies?.[dep]) runtime.dependencies[dep] = `>=${floor} ${top(floor)}`;
    }
    for (const dir of RUNTIME_PINNED_BY) {
      const deps = lock.packages?.[dir]?.dependencies;
      if (deps && RUNTIME.name in deps) deps[RUNTIME.name] = jsVersion;
    }
    const rangedDeps = ranged && lock.packages?.[ranged.dir]?.dependencies;
    if (refloor && rangedDeps && RUNTIME.name in rangedDeps) rangedDeps[RUNTIME.name] = rangedRange;
    return JSON.stringify(lock, null, 2) + "\n";
  });
}

// The engine runtimes: each manifest in its own format (scripts/lib/runtimes.mjs knows them).
for (const r of released) {
  if (r.key !== "js") edit(r.manifest, (s) => r.writeManifest(s, plan[r.key]));
}

// Each released runtime's version constant, the one game code reads. The lockstep check fails when one differs
// from its manifest.
for (const r of released) {
  if (r.constant) edit(r.constant.rel, (s) => writeVersionConstant(s, r.constant, plan[r.key]));
}

// --- 2. changelogs ------------------------------------------------------------

// Only the runtimes released get a section: a runtime with nothing new keeps its number and writes nothing (the
// "No changes in this runtime." entries of 1.0.3, 1.0.4, and 1.1.1 were the lockstep's cost, and stay as history).
for (const { changelog: rel, key } of released) {
  const version = plan[key];
  edit(rel, (s) => {
    // The site's What's new page shows each entry's lede and the start of its paragraph, so the section being
    // released has to read as written for a game developer (patterkit design/changelog-writing.md).
    const releasing = s.includes(`## [${version}] - Unreleased`) ? version : "Unreleased";
    const problems = changelogProblems(s, releasing);
    if (problems.length) {
      throw new Error(`${rel}: What's new can't show ${problems.length === 1 ? "an entry" : `${problems.length} entries`} as written:\n${problems.map((p) => `  - ${p.entry.text.slice(0, 80)}\n      ${p.problem}`).join("\n")}`);
    }
    if (s.includes(`## [${version}] - Unreleased`)) {
      // The pending section already carries this version: just date it.
      return s.replace(`## [${version}] - Unreleased`, `## [${version}] - ${today}`);
    }
    if (new RegExp(`^## \\[${version.replace(/\./g, "\\.")}\\] - \\d{4}`, "m").test(s)) {
      throw new Error(`${rel}: ${version} is already released`);
    }
    const m = s.match(/^## \[Unreleased\]\s*\n([\s\S]*?)(?=^## \[|\s*$(?![\s\S]))/m);
    if (!m) throw new Error(`${rel}: no "## [Unreleased]" section to promote`);
    if (!m[1].trim()) {
      throw new Error(`${rel}: the Unreleased section is empty - write the changelog first`);
    }
    return s.replace(/^## \[Unreleased\]/m, `## [Unreleased]\n\n## [${version}] - ${today}`);
  });
}

// The zips carry these files, which are read as plain text as often as rendered: each paragraph on one line.
const wrapped = SHIPPED_MARKDOWN.filter((rel) => unwrapMarkdown(readFileSync(resolve(root, rel), "utf8")).joined.length);
if (wrapped.length) {
  throw new Error(`hard-wrapped Markdown in the release zips:\n${wrapped.map((r) => `  - ${r}`).join("\n")}\n  Fix: node scripts/unwrap-markdown.mjs`);
}

// --- 3. write + report (all-or-nothing: nothing was written before this point) ---

console.log(`${describePlan(plan)}\n`);
for (const { path, rel, after } of pending) {
  writeFileSync(path, after);
  console.log(`  updated ${rel}`);
}
if (elsewhere.length) {
  console.log(`\n  Not in this release, with changes since their last tag: ${elsewhere.join(", ")}. Fine if they're not ready.`);
}
const tags = released.map((r) => tagOf(r.key, plan[r.key]));
console.log(`
Next steps (review the diffs first; \`npm run release:play\` does all of this):
  git add <the files above>            # commit the bump
  git commit -m "${describePlan(plan)}"
  git push

${tags.map((t) => `  git tag ${t} && git push origin refs/tags/${t}`).join("\n")}

  # ONE AT A TIME, and never "git push --tags". GitHub creates NO workflow run at
  # all for tags pushed together beyond the first few: on 2026-09-01 all four went
  # up in one push, fired nothing, and the tag ruleset then forbade the delete that
  # would have let them be pushed again. Four correct tags, no release, and the
  # recovery needed a workflow_dispatch added to every pipeline.${has("js") ? `
  # The play-js tag also publishes ${RUNTIME.name} to npm (release.yml).` : `
  # No JS runtime in this release, so nothing goes to npm.`}
`);
