// GENERATED - vendored from expr/tooling/release/release.mjs by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// One-command releases: bump + commit + tag + push, for the tag-driven deliverables.
//
//   npm run release:app  -- 0.2.0           the desktop app  (bump:app, commit, tag v0.2.0)
//   npm run release:tools -- patch          the npm tools    (bump:tools, commit, tag tools-v<ver>; the tag
//                                                             publishes them to npm)
//   npm run release:tools -- patch --cli    ...and the standalone CLI too (tag cli-v<ver> as well)
//   npm run release:tools                   no bump: tag the version `bump:tools` already wrote and committed
//                                           (for a tools release that goes out beside a JS runtime one)
//   npm run release:play -- minor           all the runtimes (bump:play, commit, a play-*-v tag each)
//   npm run release:play -- patch unreal    those runtimes   (each to its own next patch; any bump:play form works)
//   npm run release:cli  [-- 0.2.0]         standalone CLI   (no bump; tag cli-v<ver>, defaulting to the cli
//                                                             package's version)
//
// Each pushed tag triggers its release pipeline (.github/workflows/*), which re-gates the
// tag against the manifests + a dated changelog, runs the tests / conformance corpus, and
// publishes the release straight from CI. This script only automates the local choreography;
// nothing ships that the pipelines would not have shipped.
//
// Guard rails:
//   - must be on main, with a CLEAN tree (the app's VC layer can leave files staged after
//     a scratch-recording session - a dirty tree would silently ride along in the commit)
//   - refuses a tag that already exists locally or on origin
//   - pushes tags ONE PER PUSH: GitHub creates no push events at all when more than three
//     tags arrive in a single push, which is how the first release run shipped nothing
//
//   - `--dry-run` (tools only) runs the bump, shows what it changed and the tags it would push, then puts
//     every file back
//
// The plain `bump:app` / `bump:play` / `bump:tools` scripts remain for a look-before-you-leap bump.
// Which packages, runtimes, and app these are comes from release.config.json (scripts/lib/release-config.mjs).

import { execSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { planRelease, describePlan, tagOf } from "./lib/runtimes.mjs";
import { nextToolsVersion, toolsVersions, tagOfTools, TOOLS_LABEL, CLI, APP, REPO, manifestOf } from "./lib/release-config.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const run = (cmd) => execSync(cmd, { cwd: root, stdio: "inherit" });
const out = (cmd) => execSync(cmd, { cwd: root, encoding: "utf8" }).trim();
const die = (msg) => { console.error(`release.mjs: ${msg}`); process.exit(1); };

const target = process.argv[2];
const playArgs = process.argv.slice(3);
const flags = new Set(process.argv.slice(3).filter((a) => a.startsWith("--")));
const dryRun = flags.has("--dry-run");
const withCli = flags.has("--cli");
let version = target === "play" ? undefined : process.argv.slice(3).find((a) => !a.startsWith("--"));
if (!["app", "play", "cli", "tools"].includes(target ?? "")) {
  die("usage: node scripts/release.mjs <app|cli> [version] | tools <patch|minor|major|version> [--cli] [--dry-run] | play <minor|major|patch <runtimes>|version [runtimes]>  (via npm run release:<target> -- ...)");
}
if (dryRun && target !== "tools") die("--dry-run is for release:tools; the others have their own look-first route (bump:app, bump:play)");

// ---- preflight -------------------------------------------------------------
if (out("git rev-parse --abbrev-ref HEAD") !== "main") die("not on main");
if (out("git status --porcelain")) {
  die("working tree not clean - commit or stash first (check for files the app's VC layer left staged)");
}
run("git fetch -q origin main");
const behind = out("git rev-list --count HEAD..origin/main");
if (behind !== "0") die(`main is ${behind} commit(s) behind origin - pull first`);

const semver = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
if (target === "cli" && !version) {
  version = manifestOf(CLI.dir).version;
  console.log(`release.mjs: no version given - using ${CLI.name}'s ${version}`);
}
// play: the runtimes and versions, worked out before the bump moves the manifests it reads.
let plan;
let alreadyBumped = false;
if (target === "play") {
  const args = playArgs.filter((a, i) => a !== "--hold" && playArgs[i - 1] !== "--hold");
  try { plan = planRelease(args); } catch (err) { die(err.message); }
} else if (target === "tools") {
  // The bump word or version becomes the number here, before the bump moves the manifests it's read from.
  if (version) {
    try { version = nextToolsVersion(version); } catch (err) { die(err.message); }
  } else {
    // No version given: release the one the manifests already carry, bumped and committed by `bump:tools`.
    version = toolsVersions().shared;
    if (!version) die("the tools aren't on one version; give one, e.g. npm run release:tools -- 1.4.0");
    alreadyBumped = true;
    console.log(`release.mjs: no version given - tagging the tools' ${version}, already in the manifests`);
  }
} else if (!version || !semver.test(version)) die("version must be plain semver, e.g. 0.2.0");

const tags = {
  app: [`v${version}`],
  play: plan ? Object.entries(plan).map(([key, v]) => tagOf(key, v)) : [],
  cli: [`cli-v${version}`],
  // The standalone CLI is built from the cli package, so its version is the tools' version.
  tools: [tagOfTools(version), ...(withCli ? [`cli-v${version}`] : [])],
}[target];

for (const t of tags) {
  if (out(`git tag -l "${t}"`)) die(`tag ${t} already exists locally`);
  if (out(`git ls-remote --tags origin "refs/tags/${t}"`)) die(`tag ${t} already exists on origin`);
}

// ---- bump + commit (app / play / tools) -------------------------------------
if (target === "app") {
  run(`node scripts/bump-app-version.mjs ${version}`); // gates the changelog; exits non-zero on refusal
  run(`git add ${APP.dir}/package.json ${APP.dir}/CHANGELOG.md package-lock.json`);
  run(`git commit -m "${APP.label} ${version}"`);
} else if (target === "play") {
  // Writes each released runtime's manifest, constant, and changelog, all-or-nothing; refuses as bump:play does.
  run(`node scripts/bump-play-version.mjs ${playArgs.join(" ")}`);
  run("git add -u"); // tree was clean, so -u stages exactly the bump
  run(`git commit -m "${describePlan(plan)}"`);
} else if (target === "tools" && alreadyBumped) {
  if (dryRun) {
    console.log(`\nrelease.mjs: [dry-run] would push main and ${tags.join(", ")}. No bump: the manifests already say ${version}.`);
    process.exit(0);
  }
} else if (target === "tools") {
  // Writes the tools' manifests, the pins on them, the lockfile, and the changelogs, all-or-nothing.
  run(`node scripts/bump-tools-version.mjs ${version}`);
  if (dryRun) {
    console.log("\nrelease.mjs: [dry-run] the bump changed:");
    run("git --no-pager diff --stat");
    run("git checkout -- ."); // the tree was clean, so this puts back exactly the bump
    console.log(`\nrelease.mjs: [dry-run] would commit "${TOOLS_LABEL} ${version}", push main, and push ${tags.join(", ")}. Nothing was kept.`);
    process.exit(0);
  }
  run("git add -u"); // tree was clean, so -u stages exactly the bump
  run(`git commit -m "${TOOLS_LABEL} ${version}"`);
}
// cli: no bump - the standalone binaries are built from HEAD at the tag; the version rides the tag name.

// ---- tag + push ------------------------------------------------------------
for (const t of tags) run(`git tag ${t}`);
run("git push origin main");
for (const t of tags) run(`git push origin refs/tags/${t}`); // one per push (see header)

console.log(`\nrelease.mjs: done - pushed ${tags.join(", ")}.`);
if (target === "tools" || (target === "play" && "js" in plan)) {
  // The tag runs the Release workflow, which publishes every package whose version npm lacks. A green run is
  // not proof: confirm with `npm run release:status`, or `npm view <package> version`.
  console.log("npm: the Release workflow publishes from this tag. Check it landed: npm run release:status");
}
console.log(`Watch the pipeline(s): https://github.com/${REPO}/actions`);
