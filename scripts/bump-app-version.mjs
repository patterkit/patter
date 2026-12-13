// GENERATED - vendored from expr/tooling/release/bump-app-version.mjs by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// Bump the family's desktop app to a new version.
//
//   npm run bump:app -- 0.2.0
//
// The app (`app` in release.config.json) has its own tag-driven release pipeline, on bare `v*` tags: bare v* is the
// app's alone, because electron-builder and electron-updater can only target plain semver tags. It's separate from
// the tools' `bump:tools` and from the runtimes' `bump:play`. This script:
//   1. writes the version into the app's package.json and package-lock.json (electron-builder takes the installer
//      file names, the app's About version, and the updater feed version from it)
//   2. stamps today's date into the app's CHANGELOG.md: an existing
//        "## [<version>] - Unreleased" heading is dated in place; otherwise the
//        "## [Unreleased]" section (which must have content) becomes "## [<version>] - <date>"
//        and a fresh empty "## [Unreleased]" is inserted above it
//   3. prints the tag command that triggers the release pipeline
//
// The release workflow refuses a tag whose version does not match the manifest + changelog, so
// this script is the one route to a release. (The app is a private workspace, never published
// to npm.)

import { readFileSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { changelogProblems } from "@wildwinter/app-shell/changelog";
import { APP } from "./lib/release-config.mjs";
import { SHIPPED_MARKDOWN, unwrapMarkdown } from "./unwrap-markdown.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const version = process.argv[2];
if (!version || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error("usage: npm run bump:app -- <semver>   e.g. npm run bump:app -- 0.2.0");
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

// --- 1. the manifest ---------------------------------------------------------

// Line-targeted replace (not a JSON rewrite) to keep the file's formatting.
edit(`${APP.dir}/package.json`, (s, rel) => {
  if (!/^  "version": "[^"]+",$/m.test(s)) throw new Error(`${rel}: no version line found`);
  return s.replace(/^  "version": "[^"]+",$/m, `  "version": "${version}",`);
});

// --- 1b. the lockfile ------------------------------------------------------------

// package-lock.json carries its own copy of every workspace package's version. npm only
// rewrites it on install, so a bump that stops at package.json leaves the lock one release
// behind until the next unrelated `npm install` drags the correction into somebody else's
// commit. npm writes the lock as two-space JSON with a trailing newline, so a parse and
// stringify round-trip changes nothing but the field we set.
edit("package-lock.json", (s, rel) => {
  const lock = JSON.parse(s);
  const entry = lock.packages?.[APP.dir];
  if (!entry) throw new Error(`${rel}: no workspace entry for ${APP.dir}`);
  entry.version = version;
  return JSON.stringify(lock, null, 2) + "\n";
});

// --- 2. the changelog ----------------------------------------------------------

edit(`${APP.dir}/CHANGELOG.md`, (s, rel) => {
  // What's New shows each entry's bold lede and the start of its first paragraph (app-shell changelog.ts), so
  // every entry being released has to read as written for the person using the app: a short lede and a sentence
  // saying what it means (patterkit design/changelog-writing.md).
  const releasing = s.includes(`## [${version}] - Unreleased`) ? version : "Unreleased";
  const problems = changelogProblems(s, releasing);
  if (problems.length) {
    throw new Error(`${rel}: What's New can't show ${problems.length === 1 ? "an entry" : `${problems.length} entries`} as written:\n${problems.map((p) => `  - ${p.entry.text.slice(0, 80)}\n      ${p.problem}`).join("\n")}`);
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

// A family whose app carries Markdown that's read as plain text (bundled example projects, say) sets
// `app.shipsMarkdown`: each paragraph of those files has to be on one line (scripts/unwrap-markdown.mjs).
if (APP.shipsMarkdown) {
  const wrapped = SHIPPED_MARKDOWN.filter((rel) => unwrapMarkdown(readFileSync(resolve(root, rel), "utf8")).joined.length);
  if (wrapped.length) {
    console.error(`hard-wrapped Markdown in what ships:\n${wrapped.map((r) => `  - ${r}`).join("\n")}\n  Fix: node scripts/unwrap-markdown.mjs`);
    process.exit(1);
  }
}

// --- 3. write + report (all-or-nothing: nothing was written before this point) ---

console.log(`${APP.label} -> ${version}\n`);
for (const { path, rel, after } of pending) {
  writeFileSync(path, after);
  console.log(`  updated ${rel}`);
}
console.log(`
Next steps (review the diffs first):
  git add ${APP.dir}/package.json ${APP.dir}/CHANGELOG.md package-lock.json
  git commit -m "${APP.label} ${version}"
  git push
  git tag v${version} && git push origin v${version}
                                       # push the tag BY NAME, never "git push --tags",
                                       # which also pushes every other local tag GitHub
                                       # has not seen; the tag triggers the pipeline
                                       # (builds + signs mac/win/linux, publishes installers
                                       # + the electron-updater feeds to the GitHub Release)
`);
