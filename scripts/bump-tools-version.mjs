// GENERATED - vendored from expr/tooling/release/bump-tools-version.mjs by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// Move the family's tools (the npm packages that share one version) to their next version.
//
//   npm run bump:tools -- patch          each to the next patch of the version they share
//   npm run bump:tools -- minor | major
//   npm run bump:tools -- 1.4.0          an explicit version, above every tool's own
//
// The tools pin each other exactly, so they have always released together; they share a version so that's plain
// (patterkit design/proposals/release-tooling.md, R1). Which packages they are is `tools.packages` in
// release.config.json. This script is the one route to a tools release, as `bump:play` is for the runtimes and
// `bump:app` for the app. It:
//   1. writes the version into the tools' manifests, and moves every exact pin on a tools package: the tools' pins
//      on each other, and those of the private workspaces that follow them (`tools.pinFollowers`)
//   2. where a tools package takes the JS runtime by a wide range (`play.js.rangedBy`), moves that range's floor up
//      to the runtime in this workspace, the one it was built and tested against (the top stays the floor's next
//      major). A range, not a pin, so a runtime patch doesn't force a tools release
//   3. writes the same into package-lock.json
//   4. dates each package's CHANGELOG: its "## [Unreleased]" section becomes "## [<version>] - <date>", with a
//      fresh empty one above. A package with nothing of its own to say gets one line saying so. At least one of
//      them must have an entry: a release with nothing to tell anybody is refused.
//
// All-or-nothing: every file is worked out first, and nothing is written unless all of them came out clean.
// `npm run release:tools` runs this, commits, tags `tools-v<version>`, and pushes; the tag publishes to npm.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { changelogProblems } from "@wildwinter/app-shell/changelog";
import { root, TOOLS, TOOL_NAMES, TOOLS_LABEL, TOOLS_COUNT, RUNTIME, RUNTIME_RANGED_BY, PIN_FOLLOWERS, manifestOf, nextToolsVersion, tagOfTools } from "./lib/release-config.mjs";

let version;
try {
  version = nextToolsVersion(process.argv[2]);
} catch (err) {
  console.error(`bump:tools: ${err.message}`);
  process.exit(1);
}
const today = new Date().toISOString().slice(0, 10);
const pending = []; // computed first, written only when EVERY file transformed cleanly

function edit(rel, fn) {
  const path = resolve(root, rel);
  const before = readFileSync(path, "utf8");
  const after = fn(before, rel);
  if (after !== before) pending.push({ path, rel, after });
}

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** Move every exact pin on a tools package in a manifest's text. Line-targeted, to keep the file's formatting. */
const movePins = (s) => {
  for (const name of TOOL_NAMES) {
    s = s.replace(new RegExp(`("${escaped(name)}": ")\\d+\\.\\d+\\.\\d+(")`, "g"), `$1${version}$2`);
  }
  return s;
};

const runtimeVersion = manifestOf(RUNTIME.dir).version;
const runtimeRange = `>=${runtimeVersion} <${Number(runtimeVersion.split(".")[0]) + 1}.0.0`;

try {
  // --- 1 and 2. the manifests ---------------------------------------------------
  for (const t of TOOLS) {
    edit(`${t.dir}/package.json`, (s, rel) => {
      if (!/^  "version": "[^"]+",$/m.test(s)) throw new Error(`${rel}: no version line found`);
      s = movePins(s.replace(/^  "version": "[^"]+",$/m, `  "version": "${version}",`));
      if (t.name === RUNTIME_RANGED_BY?.name) {
        const range = new RegExp(`"${escaped(RUNTIME.name)}": "[^"]+"`);
        if (!range.test(s)) throw new Error(`${rel}: no dependency on ${RUNTIME.name} to set the range of`);
        s = s.replace(range, `"${RUNTIME.name}": "${runtimeRange}"`);
      }
      return s;
    });
  }
  for (const dir of PIN_FOLLOWERS) edit(`${dir}/package.json`, movePins);

  // --- 3. the lockfile --------------------------------------------------------------
  // package-lock.json carries its own copy of each workspace's version and dependencies. npm only rewrites it on
  // install, so a bump that stops at the manifests leaves the lock a release behind. npm writes it as two-space
  // JSON with a trailing newline, so a parse and stringify round-trip changes nothing but the fields set here.
  edit("package-lock.json", (s, rel) => {
    const lock = JSON.parse(s);
    for (const t of TOOLS) {
      const entry = lock.packages?.[t.dir];
      if (!entry) throw new Error(`${rel}: no workspace entry for ${t.dir}`);
      entry.version = version;
    }
    for (const dir of [...TOOLS.map((t) => t.dir), ...PIN_FOLLOWERS]) {
      const deps = lock.packages?.[dir]?.dependencies ?? {};
      for (const name of TOOL_NAMES) if (name in deps) deps[name] = version;
      if (dir === RUNTIME_RANGED_BY?.dir && RUNTIME.name in deps) deps[RUNTIME.name] = runtimeRange;
    }
    return JSON.stringify(lock, null, 2) + "\n";
  });

  // --- 4. the changelogs ------------------------------------------------------------
  const UNRELEASED = /^## \[Unreleased\][ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m;
  const withEntries = [];
  for (const t of TOOLS) {
    edit(`${t.dir}/CHANGELOG.md`, (s, rel) => {
      if (new RegExp(`^## \\[?${escaped(version)}\\]?( |$)`, "m").test(s)) throw new Error(`${rel}: ${version} is already released`);
      const m = UNRELEASED.exec(s);
      if (!m) throw new Error(`${rel}: no "## [Unreleased]" section`);
      let body = m[1].trim();
      if (body) {
        // Each entry has to read as written for the person using the package: a short bold lede and a sentence
        // saying what it means (patterkit design/changelog-writing.md).
        // Only the section being released is checked: the entries below it, from before the tools shared a
        // version, are in another format the check doesn't read.
        const problems = changelogProblems(`## [Unreleased]\n\n${body}\n`, "Unreleased");
        if (problems.length) {
          throw new Error(`${rel}: ${problems.length === 1 ? "an entry isn't" : `${problems.length} entries aren't`} written to be read:\n${problems.map((p) => `  - ${p.entry.text.slice(0, 80)}\n      ${p.problem}`).join("\n")}`);
        }
        withEntries.push(t.name);
      } else {
        body = `### Changed\n\n- **No changes in this package.** The ${TOOLS_LABEL} share a version and release together; this release has\n  changes in the others.`;
      }
      return s.replace(UNRELEASED, `## [Unreleased]\n\n## [${version}] - ${today}\n\n${body}\n\n`);
    });
  }
  if (withEntries.length === 0) {
    throw new Error(`none of the ${TOOLS_COUNT} CHANGELOGs has anything under "## [Unreleased]": write what this release changes first`);
  }
} catch (err) {
  console.error(`bump:tools: ${err.message}`);
  process.exit(1);
}

// --- write + report (nothing was written before this point) ---------------------------
console.log(`${TOOLS_LABEL} -> ${version}${RUNTIME_RANGED_BY ? `  (${RUNTIME_RANGED_BY.short} takes ${RUNTIME.name} ${runtimeRange})` : ""}\n`);
for (const { path, rel, after } of pending) {
  writeFileSync(path, after);
  console.log(`  updated ${rel}`);
}
console.log(`
Next steps (review the diffs first), or let \`npm run release:tools\` do all of it:
  git add -u && git commit -m "${TOOLS_LABEL} ${version}"
  git push origin main
  git tag ${tagOfTools(version)} && git push origin refs/tags/${tagOfTools(version)}
                                       # the tag publishes the ${TOOLS_COUNT} to npm (.github/workflows/release.yml)
`);
