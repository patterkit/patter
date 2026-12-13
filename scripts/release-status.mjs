// GENERATED - vendored from expr/tooling/release/release-status.mjs by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// Where every release train stands, in one command.
//
//   npm run release:status
//
// Replaces the handful of things you otherwise type one at a time while shepherding a release:
// `npm view` per package, `git log @{u}..`, each CHANGELOG's Unreleased section, `gh pr list`, `gh run list`.
// Nothing here changes anything; it is safe to run at any moment.
//
// Registry reads use `--prefer-online`. npm caches package metadata, and within a few minutes of a
// publish a plain `npm view` will happily report the version you just replaced - which on 2026-08-18
// made a successful publish look like a failed one twice over (once on npm, once on NuGet in the
// sibling repo). A status tool that can tell you the opposite of the truth is worse than no tool.

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { RUNTIMES, lastTag, tagOf, changedSince } from "./lib/runtimes.mjs";
import { TOOLS, TOOLS_LABEL, TOOLS_LIST, PUBLISHED, SCOPE, APP, CLI, PLAY_LABEL, manifestOf, toolsVersions, tagOfTools } from "./lib/release-config.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = (cmd) => execSync(cmd, { cwd: root, encoding: "utf8" }).trim();
/** Run something whose failure is not our problem (no gh, no network, not logged in). */
const soft = (cmd) => { try { return execSync(cmd, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); } catch { return null; } };

const GREEN = "\x1b[32m", YELLOW = "\x1b[33m", DIM = "\x1b[2m", RESET = "\x1b[0m";
const paint = (s, c) => (process.stdout.isTTY ? `${c}${s}${RESET}` : s);

// --- published packages: repo vs registry -----------------------------------
const pkgs = PUBLISHED.map((p) => ({ name: p.name, version: manifestOf(p.dir).version }));

console.log("\npublished packages");
let drift = 0;
for (const p of pkgs.sort((a, b) => a.name.localeCompare(b.name))) {
  // A package npm has never had (a new name) answers E404: that's "not published", not "unreachable".
  const npmVer = soft(`npm view ${p.name} version --prefer-online`) ?? (soft("npm ping") === null ? "?" : "none");
  const same = npmVer === p.version;
  if (!same) drift++;
  const state = npmVer === "?" ? paint("unreachable", DIM)
    : same ? paint("ok", GREEN)
    : paint("UNPUBLISHED", YELLOW);
  console.log(`  ${p.name.padEnd(30)} repo ${p.version.padEnd(9)} npm ${npmVer.padEnd(9)} ${state}`);
}

// --- the app, which is not on npm at all ------------------------------------
// The CLI is on npm too, but its standalone binaries ride a `cli-v` tag of their own (`release:cli`).
const tagged = (dir, tag) => {
  const v = manifestOf(dir).version;
  return { v, state: soft(`git tag -l "${tag(v)}"`) ? "tagged" : paint("UNTAGGED", YELLOW) };
};
const app = tagged(APP.dir, (v) => `v${v}`);
const cli = tagged(CLI.dir, (v) => `cli-v${v}`);
console.log(`\n${APP.label.toLowerCase().padEnd(32)} ${app.v.padEnd(9)} ${app.state} ${paint("(GitHub Releases, never npm)", DIM)}`);
console.log(`${"cli binaries".padEnd(32)} ${cli.v.padEnd(9)} ${cli.state} ${paint("(cli-v tag: npm run release:cli)", DIM)}`);

// --- the runtimes: shared minor, own patches ---------------------------------
console.log(`\n${PLAY_LABEL} runtimes`);
for (const r of RUNTIMES) {
  const version = r.readManifest();
  const tag = lastTag(r.key);
  const tagged = tag === tagOf(r.key, version) ? "tagged" : paint(`UNTAGGED (last ${tag ?? "none"})`, YELLOW);
  const moved = changedSince(tag, r.source) ? paint("  changes since its tag", YELLOW) : "";
  console.log(`  ${r.name.padEnd(30)} ${version.padEnd(9)} ${tagged}${moved}`);
}

// --- local state ------------------------------------------------------------
const branch = out("git rev-parse --abbrev-ref HEAD");
const dirty = out("git status --porcelain");
soft("git fetch -q origin main");
const ahead = soft("git rev-list --count origin/main..HEAD") ?? "?";
const behind = soft("git rev-list --count HEAD..origin/main") ?? "?";
console.log("\nlocal");
console.log(`  branch     ${branch}${branch === "main" ? "" : paint("  (release scripts require main)", YELLOW)}`);
console.log(`  tree       ${dirty ? paint(`${dirty.split("\n").length} file(s) uncommitted`, YELLOW) : "clean"}`);
console.log(`  vs origin  ${ahead} ahead, ${behind} behind${ahead !== "0" ? paint("  (unpushed)", YELLOW) : ""}`);

// --- the tools: one version, and what's written for the next release ---------------
const tools = toolsVersions();
const unreleasedOf = (text) => /^## \[Unreleased\][ \t]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1].trim() ?? "";
console.log(`\n${TOOLS_LABEL} (${TOOLS_LIST})`);
if (!tools.shared) {
  console.log(`  ${paint("not on one version yet", YELLOW)}: ${tools.each.map((t) => `${t.name.replace(`${SCOPE}/`, "")} ${t.version}`).join(", ")}  (npm run bump:tools -- <version>)`);
} else {
  const tag = tagOfTools(tools.shared);
  console.log(`  version    ${tools.shared}  ${soft(`git tag -l "${tag}"`) ? "tagged" : paint(`UNTAGGED (${tag})`, YELLOW)}`);
}
for (const t of TOOLS) {
  const entries = unreleasedOf(readFileSync(join(root, t.dir, "CHANGELOG.md"), "utf8")).split("\n").filter((l) => /^- /.test(l)).length;
  console.log(`  ${t.name.padEnd(30)} ${entries ? `${entries} ${entries === 1 ? "entry" : "entries"} waiting under Unreleased` : paint("nothing under Unreleased", DIM)}`);
}

// --- anything in flight -----------------------------------------------------
/** Indent HERE rather than in the jq template: `out()` trims the whole string, which would strip the
 *  leading spaces off the first row only and leave the block visibly ragged. */
const indent = (text) => text.split("\n").map((l) => `  ${l}`).join("\n");

const prs = soft('gh pr list --state open --json number,title,headRefName --jq \'.[] | "#\\(.number)  \\(.title)  (\\(.headRefName))"\'');
console.log("\nopen PRs");
console.log(prs && prs.length ? indent(prs) : "  none");

const runs = soft('gh run list --limit 6 --json status,conclusion,name,headBranch --jq \'.[] | "\\(.conclusion // .status)\\t\\(.name)\\t\\(.headBranch)"\'');
console.log("\nrecent pipeline runs");
console.log(runs && runs.length ? indent(runs) : `  ${paint("gh unavailable", DIM)}`);
console.log("");
