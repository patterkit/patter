// The Patter tools: the npm packages that share ONE version and release together.
//
// `model`, `core`, `ops`, and `cli` pin each other exactly, so a change to one has always re-released the rest. They
// now say so: one version for the four, moved by `npm run bump:tools` and released by `npm run release:tools`
// (patterkit design/proposals/release-tooling.md, R1). The JS runtime isn't one of them: it's the JS member of the
// runtime set, on the plugins' shared minor, moved by `bump:play`.
//
// Listed in dependency order, which is also the order they publish in.

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export const TOOLS = [
  { dir: "packages/model", name: "@patterkit/model" },
  { dir: "packages/core", name: "@patterkit/core" },
  { dir: "packages/ops", name: "@patterkit/ops" },
  { dir: "packages/cli", name: "@patterkit/cli" },
];
export const TOOL_NAMES = TOOLS.map((t) => t.name);

/** The JS runtime: on npm, but versioned with the runtime set. It publishes between `core` and `ops`. */
export const RUNTIME = { dir: "packages/runtime", name: "@patterkit/runtime" };

/** Every package that reaches npm, in the order to publish them: a package after the ones it depends on. */
export const PUBLISHED = [TOOLS[0], TOOLS[1], RUNTIME, TOOLS[2], TOOLS[3]];

/** Private workspaces that pin the tools exactly, so their pins move with the tools' version. */
export const PIN_FOLLOWERS = ["packages/patterpad", "packages/patterpad-surface"];

export const manifestOf = (dir) => JSON.parse(readFileSync(resolve(root, dir, "package.json"), "utf8"));
export const tagOfTools = (version) => `tools-v${version}`;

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
 *  version must be above every tool's own, so no package ever goes backwards. A step word needs the four to agree
 *  already, since "the next patch" of four different versions isn't one number. */
export function nextToolsVersion(arg) {
  const { shared, highest, each } = toolsVersions();
  if (parse(arg)) {
    if (highest && compare(arg, highest) <= 0) {
      throw new Error(`${arg} isn't above ${highest}, the highest version a tools package has (${each.map((t) => `${t.name.replace("@patterkit/", "")} ${t.version}`).join(", ")})`);
    }
    return arg;
  }
  if (!["patch", "minor", "major"].includes(arg ?? "")) {
    throw new Error("usage: npm run bump:tools -- <patch|minor|major|X.Y.Z>");
  }
  if (!shared) {
    throw new Error(`the tools aren't on one version yet (${each.map((t) => `${t.name.replace("@patterkit/", "")} ${t.version}`).join(", ")}): give the version, e.g. npm run bump:tools -- ${(() => { const p = parse(highest); return `${p.major}.${p.minor + 1}.0`; })()}`);
  }
  const p = parse(shared);
  if (arg === "major") return `${p.major + 1}.0.0`;
  if (arg === "minor") return `${p.major}.${p.minor + 1}.0`;
  return `${p.major}.${p.minor}.${p.patch + 1}`;
}
