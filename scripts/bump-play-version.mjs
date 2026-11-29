// Bump some or all of the Patterplay runtimes (JS / Unity / Unreal / Godot).
//
//   npm run bump:play -- minor                 all four to X.(Y+1).0
//   npm run bump:play -- major                 all four to (X+1).0.0
//   npm run bump:play -- patch unreal [godot]  only those, each to its own next patch
//   npm run bump:play -- 1.2.0-rc.1            all four to that version (a prerelease, or a minor typed out)
//   npm run bump:play -- 1.1.4 unity           the runtimes named to that version, on the shared minor
//   ... --hold <runtime>                       leave a runtime out that the corpus guard would refuse to (below)
//
// The four share MAJOR.MINOR and each has its own PATCH (patterkit design/proposals/per-runtime-patch-versions.md,
// Ian 2026-11-29; the plan is worked out in scripts/lib/patterplay-runtimes.mjs). For each runtime released this
// script:
//   1. writes the version into its manifest
//        packages/runtime/package.json                  "version" (the JS runtime; also
//                                                        refreshes in-repo pins on it)
//        ports/unity/Patterplay/package.json            "version"
//        ports/unreal/Patterplay/Patterplay.uplugin     "VersionName" (+ bumps "Version")
//        ports/godot/addons/patterplay/plugin.cfg       version=
//      and into its version constant, the one game code reads (scripts/lib/patterplay-version-constants.mjs)
//      (ports/unreal/PatterplayDemo is a versionless sample .uproject riding the same zip)
//      and, for JS, raises the floors of its ranges on @patterkit/model and @patterkit/dialect to the versions in
//      this workspace
//   2. stamps today's date into its CHANGELOG.md: an existing
//        "## [<version>] - Unreleased" heading is dated in place; otherwise the
//        "## [Unreleased]" section (which must have content) becomes "## [<version>] - <date>"
//        and a fresh empty "## [Unreleased]" is inserted above it
//   3. for JS only, writes a changeset for the published packages whose runtime pin it moved (play-helpers, ops), so
//      they get a new version too. A Unity, Unreal, or Godot patch touches npm not at all
//   4. prints the tag commands that trigger the release pipelines
//
// The corpus guard: a patch refuses to leave out a runtime whose own source AND the conformance corpus have both
// changed since its last tag, since that runtime probably carries the other half of a shared fix. `--hold <runtime>`
// leaves it out anyway, on purpose.
//
// The release workflows refuse a tag whose version does not match the manifests, so this
// script is the one route to a release.
//
// The JS runtime note: @patterkit/runtime is deliberately NOT versioned by Changesets - this
// script is its version authority (its internal deps are wide ranges so dependency bumps
// don't cascade into it). `changeset publish` still publishes it to npm, because it publishes
// any public package whose local version is ahead of the registry. Never add a changeset that
// names @patterkit/runtime (this script warns if one exists). See RELEASING.md.

import { readFileSync, writeFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { VERSION_CONSTANTS, writeVersionConstant } from "./lib/patterplay-version-constants.mjs";
import { changelogProblems } from "@wildwinter/app-shell/changelog";
import { SHIPPED_MARKDOWN, unwrapMarkdown } from "./unwrap-markdown.mjs";
import { RUNTIMES, KEYS, planRelease, describePlan, tagOf, leftBehind, unreleasedElsewhere } from "./lib/patterplay-runtimes.mjs";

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

// --- 0. guard: the JS runtime must not also be driven by a changeset --------

for (const f of readdirSync(resolve(root, ".changeset"))) {
  if (!f.endsWith(".md") || f === "README.md") continue;
  const body = readFileSync(resolve(root, ".changeset", f), "utf8");
  if (body.includes("@patterkit/runtime")) {
    console.warn(
      `WARNING: .changeset/${f} names @patterkit/runtime - the runtime is versioned by THIS\n` +
      `script, not Changesets. Remove it from that changeset or lockstep will break.\n`,
    );
  }
}

// --- 1. manifests ------------------------------------------------------------

const jsVersion = plan.js;
if (has("js")) {
  // The floors of the runtime's wide ranges on model and dialect move up to the versions in this
  // workspace, the ones it was built and tested against. The top is the floor's next major (`<1.0.0`
  // on a 0.x floor, `<2.0.0` on a 1.x one): what keeps a model or dialect minor from cascade-bumping
  // the runtime (see RELEASING.md), and what lets a 1.0.0 floor install at all, since a fixed `<1.0.0`
  // top would have written a range that matches nothing (found in the 1.0 readiness survey). A stale
  // floor fails nothing here; it breaks a consumer whose lockfile still holds an older model, which
  // npm keeps because it satisfies the range (2026-10-17: Storylets kept model 0.6.0 under runtime
  // 0.26.0's `>=0.4.0`, and the runtime broke on imports that arrived in model 0.14.0). Dialect pins
  // model exactly, so an old dialect would bring an old model with it.
  const floors = {};
  for (const name of ["model", "dialect"]) {
    floors[`@patterkit/${name}`] = JSON.parse(
      readFileSync(resolve(root, `packages/${name}/package.json`), "utf8"),
    ).version;
  }
  // The top of a wide range: the next major above the floor.
  const top = (floor) => `<${Number(floor.split(".")[0]) + 1}.0.0`;

  // The JS runtime. Line-targeted replaces (not a JSON rewrite) to keep the file's formatting.
  edit("packages/runtime/package.json", (s, rel) => {
    if (!/^  "version": "[^"]+",$/m.test(s)) throw new Error(`${rel}: no version line found`);
    s = s.replace(/^  "version": "[^"]+",$/m, `  "version": "${jsVersion}",`);
    for (const [dep, floor] of Object.entries(floors)) {
      const range = new RegExp(`"${dep}": ">=[^ "]+ <\\d+\\.0\\.0"`);
      if (!range.test(s)) throw new Error(`${rel}: no ">=x <N.0.0" range on ${dep}`);
      s = s.replace(range, `"${dep}": ">=${floor} ${top(floor)}"`);
    }
    return s;
  });

  // In-repo dependents pin @patterkit/runtime exactly; keep the pins on the JS runtime's version.
  for (const rel of [
    "packages/play-helpers/package.json",
    "packages/ops/package.json",
    "packages/patterpad/package.json",
  ]) {
    edit(rel, (s) => s.replace(/"@patterkit\/runtime": "[^"]+"/, `"@patterkit/runtime": "${jsVersion}"`));
  }

  // Moving a published package's pin changes what installs under a version npm already has, so each
  // one needs a new version of its own: without it, npm goes on serving the old pin beside the new
  // runtime (2026-09-27: play-helpers 0.7.1 and ops 0.10.1 kept runtime 0.14.0, and with it a second
  // copy of the registry, after 0.14.1 shipped). The changeset gives them one; `npm run ship:npm`
  // then publishes them with the runtime. Patterpad is private and versioned by its own route.
  const repinned = [];
  for (const [rel, name] of [
    ["packages/play-helpers/package.json", "@patterkit/play-helpers"],
    ["packages/ops/package.json", "@patterkit/ops"],
  ]) {
    if (pending.some((p) => p.rel === rel)) repinned.push(name);
  }
  if (repinned.length) {
    const rel = `.changeset/patterplay-js-${jsVersion.replace(/\./g, "-")}.md`;
    pending.push({
      path: resolve(root, rel),
      rel,
      after: `---\n${repinned.map((n) => `"${n}": patch`).join("\n")}\n---\n\n` +
        `Uses \`@patterkit/runtime\` ${jsVersion}, the Patterplay JS ${jsVersion} release.\n`,
    });
  }

  // package-lock.json carries its own copy of the runtime's version and of the exact pins
  // the in-repo dependents hold on it. npm only rewrites it on install, so a bump that stops
  // at the manifests leaves the lock one release behind until the next unrelated
  // `npm install` drags the correction into somebody else's commit. npm writes the lock as
  // two-space JSON with a trailing newline, so a parse and stringify round-trip changes
  // nothing but the fields we set.
  edit("package-lock.json", (s, rel) => {
    const lock = JSON.parse(s);
    const runtime = lock.packages?.["packages/runtime"];
    if (!runtime) throw new Error(`${rel}: no workspace entry for packages/runtime`);
    runtime.version = jsVersion;
    for (const [dep, floor] of Object.entries(floors)) {
      if (runtime.dependencies?.[dep]) runtime.dependencies[dep] = `>=${floor} ${top(floor)}`;
    }
    for (const dir of ["packages/play-helpers", "packages/ops", "packages/patterpad"]) {
      const deps = lock.packages?.[dir]?.dependencies;
      if (deps && "@patterkit/runtime" in deps) deps["@patterkit/runtime"] = jsVersion;
    }
    return JSON.stringify(lock, null, 2) + "\n";
  });
}

if (has("unity")) {
  edit("ports/unity/Patterplay/package.json", (s) => {
    const pkg = JSON.parse(s);
    pkg.version = plan.unity;
    return JSON.stringify(pkg, null, 2) + "\n";
  });
}

if (has("unreal")) {
  edit("ports/unreal/Patterplay/Patterplay.uplugin", (s) => {
    const up = JSON.parse(s);
    if (up.VersionName !== plan.unreal) up.Version = (up.Version ?? 0) + 1; // UE's int rev, once per release
    up.VersionName = plan.unreal;
    return JSON.stringify(up, null, "\t") + "\n";
  });
}

if (has("godot")) {
  edit("ports/godot/addons/patterplay/plugin.cfg", (s, rel) => {
    if (!/^version="[^"]*"$/m.test(s)) throw new Error(`${rel}: no version= line found`);
    return s.replace(/^version="[^"]*"$/m, `version="${plan.godot}"`);
  });
}

// Each released runtime's version constant, the one game code reads (PATTERPLAY_VERSION, PatterplayVersion.Current,
// patter::PatterplayVersion, PatterplayVersion.CURRENT). The lockstep check fails when one differs from its manifest.
for (const c of VERSION_CONSTANTS) {
  if (has(c.runtime)) edit(c.rel, (s) => writeVersionConstant(s, c, plan[c.runtime]));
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
  git add <the files above>            # commit the bump${has("js") ? ", the changeset included" : ""}
  git commit -m "${describePlan(plan)}"
  git push

${tags.map((t) => `  git tag ${t} && git push origin refs/tags/${t}`).join("\n")}

  # ONE AT A TIME, and never "git push --tags". GitHub creates NO workflow run at
  # all for tags pushed together beyond the first few: on 2026-09-01 all four went
  # up in one push, fired nothing, and the tag ruleset then forbade the delete that
  # would have let them be pushed again. Four correct tags, no release, and the
  # recovery needed a workflow_dispatch added to every pipeline.${has("js") ? `
  # npm publishes @patterkit/runtime, with the packages whose pin moved, when
  # \`npm run ship:npm\` merges the Version Packages PR this changeset opens.` : `
  # No JS runtime in this release, so nothing goes to npm.`}
`);
