// Publish to npm every package whose version npm doesn't have yet. Run by the Release workflow on a `tools-v*` or
// `play-js-v*` tag (.github/workflows/release.yml), after the typecheck, the build, and the tests.
//
//   node scripts/publish-npm.mjs              publish what's new
//   node scripts/publish-npm.mjs --dry-run    say what would publish, and `npm publish --dry-run` each
//
// "Everything npm lacks" rather than "what the tag names", on purpose. The tools and the JS runtime depend on each
// other across the two release routes: the runtime takes a range on model, ops a range on the runtime. Whichever tag
// arrives first, the packages go out in dependency order (lib/patter-tools.mjs), so nothing is ever published
// against a version of its neighbour that isn't there. A run with nothing new to publish says so and passes.
//
// The tag has to match what it names: `tools-v1.4.0` with the four tools at 1.4.0, `play-js-v1.1.2` with the
// runtime at 1.1.2. A tag pushed by hand against the wrong commit is refused before anything is published.
//
// Auth is npm trusted publishing (OIDC), set up per package against this workflow's file name: no token.

import { execSync } from "node:child_process";
import { resolve } from "node:path";
import { root, PUBLISHED, RUNTIME, manifestOf, toolsVersions, tagOfTools } from "./lib/patter-tools.mjs";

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
  execSync(`npm publish --access public${dryRun ? " --dry-run" : " --provenance"}`, { cwd: resolve(root, p.dir), stdio: "inherit" });
}
console.log(`\npublish-npm: ${dryRun ? "would publish" : "published"} ${todo.map((p) => `${p.name}@${p.version}`).join(", ")}.`);
