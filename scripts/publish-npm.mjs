// GENERATED - vendored from expr/tooling/release/publish-npm.mjs by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// Publish to npm every package whose version npm doesn't have yet. Run by the Release workflow on a `tools-v*` or
// `play-js-v*` tag (.github/workflows/release.yml), after the typecheck, the build, and the tests.
//
//   node scripts/publish-npm.mjs              publish what's new
//   node scripts/publish-npm.mjs --dry-run    say what would publish, and `npm publish --dry-run` each
//
// "Everything npm lacks" rather than "what the tag names", on purpose. The tools and the JS runtime depend on each
// other across the two release routes: the runtime takes a range on a tools package, and a tools package may take
// a range on the runtime. Whichever tag arrives first, the packages go out in dependency order (`publishOrder` in
// release.config.json), so nothing is ever published against a version of its neighbour that isn't there. A run
// with nothing new to publish says so and passes.
//
// The tag has to match what it names: `tools-v1.4.0` with the tools at 1.4.0, `play-js-v1.1.2` with the runtime
// at 1.1.2. A tag pushed by hand against the wrong commit is refused before anything is published.
//
// Auth is npm trusted publishing (OIDC), set up per package against this workflow's file name: no token.

import { execSync } from "node:child_process";
import { resolve } from "node:path";
import { root, PUBLISHED, RUNTIME, manifestOf, toolsVersions, tagOfTools } from "./lib/release-config.mjs";

const dryRun = process.argv.includes("--dry-run");
const die = (msg) => { console.error(`publish-npm: ${msg}`); process.exit(1); };

// --- the tag, when there is one, matches the manifests ---------------------------
const tag = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME : null;
if (tag) {
  const { shared, each } = toolsVersions();
  if (!shared) die(`the tools aren't on one version (${each.map((t) => `${t.name} ${t.version}`).join(", ")})`);
  if (tag.startsWith("tools-v") && tag !== tagOfTools(shared)) die(`tag ${tag} doesn't match the tools' version, ${shared}`);
  const runtime = manifestOf(RUNTIME.dir).version;
  if (tag.startsWith("play-js-v") && tag !== `play-js-v${runtime}`) die(`tag ${tag} doesn't match the runtime's version, ${runtime}`);
}

/** Whether npm already has name@version. A package or version npm has never seen answers E404 or nothing; any
 *  other failure (network, auth) must not read as "not published", or a retry would try to publish it twice. */
function onNpm(name, version) {
  try {
    return execSync(`npm view "${name}@${version}" version --prefer-online`, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim() === version;
  } catch (err) {
    if (String(err.stderr ?? "").includes("E404")) return false;
    die(`npm view ${name}@${version} failed:\n${err.stderr ?? err.message}`);
  }
}

const todo = [];
for (const p of PUBLISHED) {
  const pkg = manifestOf(p.dir);
  if (pkg.private) die(`${p.name} is marked private`);
  const there = onNpm(p.name, pkg.version);
  console.log(`  ${p.name.padEnd(22)} ${pkg.version.padEnd(9)} ${there ? "on npm" : "to publish"}`);
  if (!there) todo.push({ ...p, version: pkg.version });
}
if (todo.length === 0) {
  console.log("\npublish-npm: nothing to publish; npm has every version.");
  process.exit(0);
}

for (const p of todo) {
  console.log(`\npublish-npm: ${dryRun ? "[dry-run] " : ""}${p.name}@${p.version}`);
  try {
    const out = execSync(`npm publish --access public${dryRun ? " --dry-run" : " --provenance"} 2>&1`, { cwd: resolve(root, p.dir), encoding: "utf8" });
    process.stdout.write(out);
  } catch (err) {
    const out = String(err.stdout ?? "") + String(err.stderr ?? "");
    process.stdout.write(out);
    // npm takes a minute or two to show a version it has accepted. A second release tag pushed inside that gap
    // (tools-v* straight after play-js-v*) finds the version "not on npm", tries again, and is refused with a 409:
    // the earlier run already published it. That is not a failure.
    if (/previously (staged|published) version|cannot publish over/i.test(out)) {
      console.log(`publish-npm: ${p.name}@${p.version} was already published by an earlier run; npm hasn't shown it yet.`);
      p.already = true;
      continue;
    }
    die(`npm publish failed for ${p.name}@${p.version}`);
  }
}
const sent = todo.filter((p) => !p.already);
console.log(`\npublish-npm: ${dryRun ? "would publish" : "published"} ${sent.map((p) => `${p.name}@${p.version}`).join(", ") || "nothing new"}.`);
