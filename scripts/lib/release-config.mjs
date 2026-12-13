// GENERATED - vendored from expr/tooling/release/lib/release-config.mjs by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// What a family's release scripts need to know about its repository, read from `release.config.json` at the root.
//
// These scripts are shared by the product families (Patter, Storylets): one copy, in expr/tooling/release, vendored
// into each repo's `scripts/` by expr's scripts/vendor-ports.mjs. Everything that differs between two families is
// in that repo's config, never in a script: the npm scope, which packages are "the tools", the runtime set and
// where each runtime keeps its version, the app, and the names people know them by.
//
// The shape both families share:
//   - the TOOLS: npm packages that pin each other exactly, so they share ONE version and release together
//     (`bump:tools`, tag `tools-vX.Y.Z`)
//   - the RUNTIME SET: one runtime per engine on a shared MAJOR.MINOR, each with its own PATCH (`bump:play`, a
//     `play-<engine>-v` tag each). Its JS member is on npm too, versioned with the set, not with the tools
//   - the APP: a desktop app on a bare `vX.Y.Z` tag, the only release that may be GitHub's "Latest" (`bump:app`)
//
// The tools are listed in dependency order; `publishOrder` is the order every npm package goes out in, a package
// after the ones it depends on.

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const config = JSON.parse(readFileSync(resolve(root, "release.config.json"), "utf8"));

const pkg = (short) => ({ dir: `packages/${short}`, name: `${config.scope}/${short}`, short });

export const SCOPE = config.scope;
/** owner/name on GitHub, for the links the scripts print. */
export const REPO = config.repo;

export const TOOLS = config.tools.packages.map(pkg);
export const TOOL_NAMES = TOOLS.map((t) => t.name);
/** "Patter tools": how the set reads in a commit message and a heading. */
export const TOOLS_LABEL = config.tools.label;
/** "model, core, ops, and cli" */
export const TOOLS_LIST = (() => {
  const s = TOOLS.map((t) => t.short);
  return s.length > 1 ? `${s.slice(0, -1).join(", ")}, and ${s.at(-1)}` : s[0];
})();
/** "four": how many tools there are, as a word, for messages. */
export const TOOLS_COUNT = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight"][TOOLS.length] ?? String(TOOLS.length);
/** The tools package the standalone CLI is built from, so its `cli-v` tag carries the tools' version. */
export const CLI = pkg(config.tools.cli);
/** Private workspaces that pin the tools exactly, so their pins move with the tools' version. */
export const PIN_FOLLOWERS = config.tools.pinFollowers ?? [];

/** The JS runtime: on npm, but versioned with the runtime set. */
export const RUNTIME = pkg(config.play.js.package);
/** The tools packages whose version in this workspace is the floor of the JS runtime's wide range on them. */
export const RUNTIME_FLOORS = (config.play.js.floors ?? []).map(pkg);
/** The tools package that takes the JS runtime by a wide range (it embeds a copy), or undefined. */
export const RUNTIME_RANGED_BY = config.play.js.rangedBy ? pkg(config.play.js.rangedBy) : undefined;
/** Private workspaces that pin the JS runtime exactly. */
export const RUNTIME_PINNED_BY = config.play.js.pinnedBy ?? [];
/** "Patterplay": the runtime set's name. */
export const PLAY_LABEL = config.play.label;

/** Every package that reaches npm, in the order to publish them. */
export const PUBLISHED = config.publishOrder.map(pkg);

/** The desktop app: { label, dir }. */
export const APP = config.app;

export const manifestOf = (dir) => JSON.parse(readFileSync(resolve(root, dir, "package.json"), "utf8"));
export const tagOfTools = (version) => `tools-v${version}`;
const bare = (name) => name.replace(`${SCOPE}/`, "");

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
export const parse = (v) => {
  const m = SEMVER.exec(v ?? "");
  return m ? { major: +m[1], minor: +m[2], patch: +m[3] } : null;
};
export const compare = (a, b) => {
  const x = parse(a), y = parse(b);
  return x.major - y.major || x.minor - y.minor || x.patch - y.patch;
};

/** The tools' versions as the manifests have them, and the one they share (null while they differ). */
export function toolsVersions() {
  const each = TOOLS.map((t) => ({ ...t, version: manifestOf(t.dir).version }));
  const distinct = [...new Set(each.map((t) => t.version))];
  const highest = distinct.filter((v) => parse(v)).sort(compare).at(-1) ?? null;
  return { each, shared: distinct.length === 1 ? distinct[0] : null, highest };
}

/** The version a `bump:tools` argument asks for: `patch`, `minor`, `major`, or an explicit X.Y.Z. An explicit
 *  version must be above every tool's own, so no package ever goes backwards. A step word needs the tools to agree
 *  already, since "the next patch" of several different versions isn't one number. */
export function nextToolsVersion(arg) {
  const { shared, highest, each } = toolsVersions();
  const listed = each.map((t) => `${bare(t.name)} ${t.version}`).join(", ");
  if (parse(arg)) {
    if (highest && compare(arg, highest) <= 0) {
      throw new Error(`${arg} isn't above ${highest}, the highest version a tools package has (${listed})`);
    }
    return arg;
  }
  if (!["patch", "minor", "major"].includes(arg ?? "")) {
    throw new Error("usage: npm run bump:tools -- <patch|minor|major|X.Y.Z>");
  }
  if (!shared) {
    const p = parse(highest);
    throw new Error(`the tools aren't on one version yet (${listed}): give the version, e.g. npm run bump:tools -- ${p.major}.${p.minor + 1}.0`);
  }
  const p = parse(shared);
  if (arg === "major") return `${p.major + 1}.0.0`;
  if (arg === "minor") return `${p.major}.${p.minor + 1}.0`;
  return `${p.major}.${p.minor}.${p.patch + 1}`;
}
