// GENERATED - vendored from expr/tooling/release/release-guard.mjs by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// Refuse a push that moves a tools package's source with nothing written for its next release.
//
//   npm run release:guard                 # origin/main..HEAD
//   npm run release:guard -- <base> <head>
//   npm run release:guard -- --warn       # report, exit 0
//
// THE FAILURE THIS EXISTS FOR, from 2026-08-18: two published packages both gained a feature, went to main, and
// nothing was ever released for them. The registry kept serving one build while the repo at that version number
// held different source, and nothing anywhere went red.
//
// The family's tools (`tools.packages` in release.config.json) share one version, moved by `npm run bump:tools`,
// and each has a CHANGELOG whose "## [Unreleased]" section holds what the next release will say. `bump:tools`
// refuses a release with nothing there. This guard is the other half: source that moves with NO entry waiting, in
// any of them, is a change nobody has said will be released. So a push is refused when
//
//   - it changes a tools package's source (tests, the README, the manifest's version, and the CHANGELOG don't
//     count; a manifest whose DEPENDENCIES change under an unchanged version does, since that changes what
//     installs under a version npm already has), and
//   - after it, none of the tools' CHANGELOGs has anything under "## [Unreleased]", and
//   - it isn't itself the release (the tools' version didn't move in it), and
//   - no tools release is under way (the version at the tip already has its `tools-v` tag). Between `bump:tools`
//     and the tag the entries are dated and Unreleased is empty, and `release:play` for the JS runtime lands
//     there on purpose, moving the floor of the tools' range on the runtime.
//
// A change that ships nothing a user would notice (a comment, a refactor) says so in a commit message, on a line
// of its own:   No release notes: <why>
//
// The JS runtime is on npm too but isn't one of the tools: it releases with the runtime set through `bump:play`,
// and a change to it gets a note here, not a refusal.

import { execSync } from "node:child_process";
import { root, TOOLS, TOOLS_COUNT, RUNTIME, tagOfTools } from "./lib/release-config.mjs";

const out = (cmd) => execSync(cmd, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const args = process.argv.slice(2);
const warnOnly = args.includes("--warn");
const positional = args.filter((a) => !a.startsWith("--"));
const base = positional[0] ?? "origin/main";
/** The tip to inspect. Overridable so the guard can be pointed at a past range and shown to fire. */
const head = positional[1] ?? "HEAD";

let range;
try {
  // `^{commit}` matters: --verify accepts any well-formed 40-character SHA whether or not the object is present,
  // so without it a base that has left the repo sails past here.
  out(`git rev-parse --verify --quiet "${base}^{commit}"`);
  range = `${base}..${head}`;
} catch {
  console.error(`release-guard: no such ref '${base}' - skipping (nothing to compare against)`);
  process.exit(0);
}
// Two dots, not three: what these commits actually touch, not what the branch has diverged by.
const changedFiles = out(`git diff --name-only ${range}`).split("\n").filter(Boolean);
if (changedFiles.length === 0) process.exit(0);

const fileAt = (ref, path) => { try { return out(`git show ${ref}:${path}`); } catch { return null; } };
const manifestAt = (ref, dir) => { const text = fileAt(ref, `${dir}/package.json`); return text ? JSON.parse(text) : null; };

const DEP_FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"];
/** Whether the range changes what `pkg` ships: its source, or its dependencies under an unchanged version. */
function shipsDifferently(pkg) {
  const before = manifestAt(base, pkg.dir);
  const after = manifestAt(head, pkg.dir);
  for (const f of changedFiles) {
    if (!f.startsWith(`${pkg.dir}/`)) continue;
    const rest = f.slice(pkg.dir.length + 1);
    if (rest === "CHANGELOG.md" || rest === "README.md") continue;
    if (rest.startsWith("test/") || rest.includes(".test.")) continue;
    if (rest === "package.json") {
      if (!before || !after || before.version !== after.version) continue; // a release commit moves versions
      if (DEP_FIELDS.some((k) => JSON.stringify(before[k] ?? {}) !== JSON.stringify(after[k] ?? {}))) return true;
      continue;
    }
    return true;
  }
  return false;
}

const touchedTools = TOOLS.filter(shipsDifferently);
if (shipsDifferently(RUNTIME)) {
  // Not a failure: the runtime set's release is a separate, deliberate act.
  console.error(`release-guard: note - ${RUNTIME.name} changed; it ships with the runtime set, by 'npm run bump:play' and its own release tag.`);
}
if (touchedTools.length === 0) process.exit(0);

// The release itself: the tools' version moved in this range, which dates the entries and empties Unreleased.
const released = TOOLS.some((t) => {
  const before = manifestAt(base, t.dir), after = manifestAt(head, t.dir);
  return before && after && before.version !== after.version;
});
if (released) process.exit(0);

// A release under way: the tools agree on a version at the tip and it has no tag yet, so `bump:tools` has dated
// the entries and the tag is still to come. Only when the clone has tools tags at all: one fetched without tags
// can't tell a release under way from one long finished, and gets no pass from this.
const tipVersions = [...new Set(TOOLS.map((t) => manifestAt(head, t.dir)?.version))];
const hasTag = (tag) => { try { out(`git rev-parse --verify --quiet "refs/tags/${tag}"`); return true; } catch { return false; } };
const anyToolsTag = out(`git tag --list "${tagOfTools("*")}"`) !== "";
if (tipVersions.length === 1 && tipVersions[0] && anyToolsTag && !hasTag(tagOfTools(tipVersions[0]))) process.exit(0);

/** What a CHANGELOG has under "## [Unreleased]", trimmed. */
const unreleasedOf = (text) => /^## \[Unreleased\][ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text ?? "")?.[1].trim() ?? "";
const waiting = TOOLS.filter((t) => unreleasedOf(fileAt(head, `${t.dir}/CHANGELOG.md`)));
if (waiting.length) process.exit(0);

const waived = /^No release notes: \S/m.test(out(`git log --format=%B ${range}`));
if (waived) process.exit(0);

const label = warnOnly ? "warning" : "error";
console.error(`\nrelease-guard (${label}), comparing ${range}:\n`);
console.error(`  changed with nothing written for the next release: ${touchedTools.map((t) => t.name).join(", ")}`);
console.error(`  These publish to npm. None of the ${TOOLS_COUNT} tools' CHANGELOGs has an entry under "## [Unreleased]",`);
console.error("  so nothing says this change will ever be released, and `npm run bump:tools` would refuse to.");
console.error("  Fix:  write the entry in the CHANGELOG of the package it changes, under \"## [Unreleased]\".");
console.error("  If it ships nothing a user would notice (a comment, a refactor), say so in a commit message,");
console.error("  on a line of its own:   No release notes: <why>");
console.error("");
process.exit(warnOnly ? 0 : 1);
