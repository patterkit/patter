// GENERATED - vendored from expr/tooling/release/lib/runtimes.mjs by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// A family's runtimes (one per engine), and how a release of some or all of them is worked out.
//
// The versioning rule (patterkit design/proposals/per-runtime-patch-versions.md, Ian 2026-11-29): the runtimes share
// MAJOR.MINOR, and each has its own PATCH. A minor or a major moves them all together, each to X.Y.0; a patch moves
// only the runtimes it names, each to its own next number. So Unity 1.1.3 and Godot 1.1.0 are both the same 1.1: the
// same features, API, bundle and save formats, and corpus, with three Unity fixes Godot didn't need.
//
// Which runtimes there are, and where each keeps its version, comes from `play.runtimes` in release.config.json.
// Each entry: its `key` (as typed on the command line and in its tag), its `name`, its `manifest` and the `kind` of
// file that is, its `changelog`, the `source` folders whose change means it has something unreleased, and its
// version `constant`: the one game code reads at runtime, so a game or an extension can check the runtime it's
// running on. The manifests can't do that on every engine (Unreal's .uplugin and Godot's plugin.cfg declare no
// version ranges), so the version lives in code too, and the lockstep check holds the two equal.
//
// Shared by `bump:play`, `release:play`, the lockstep check, and `release:status`.

import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { root, config, PLAY_LABEL } from "./release-config.mjs";

export { root };
const read = (rel) => readFileSync(resolve(root, rel), "utf8");
const json = (rel) => JSON.parse(read(rel));

/** How each kind of manifest holds its version: read it from the file's text, and write a new one into it. */
const KINDS = {
  // package.json of an npm workspace. Line-targeted, to keep the file's formatting.
  npm: {
    read: (s) => JSON.parse(s).version,
    write: (s, v, rel) => {
      if (!/^  "version": "[^"]+",$/m.test(s)) throw new Error(`${rel}: no version line found`);
      return s.replace(/^  "version": "[^"]+",$/m, `  "version": "${v}",`);
    },
  },
  // package.json of a Unity (UPM) package.
  upm: {
    read: (s) => JSON.parse(s).version,
    write: (s, v) => { const pkg = JSON.parse(s); pkg.version = v; return JSON.stringify(pkg, null, 2) + "\n"; },
  },
  // An Unreal .uplugin: VersionName, and UE's integer Version, which goes up once per release.
  uplugin: {
    read: (s) => JSON.parse(s).VersionName,
    write: (s, v) => {
      const up = JSON.parse(s);
      if (up.VersionName !== v) up.Version = (up.Version ?? 0) + 1;
      up.VersionName = v;
      return JSON.stringify(up, null, "\t") + "\n";
    },
  },
  // A Godot plugin.cfg.
  godot: {
    read: (s) => (s.match(/^version="([^"]+)"/m) ?? [])[1],
    write: (s, v, rel) => {
      if (!/^version="[^"]*"$/m.test(s)) throw new Error(`${rel}: no version= line found`);
      return s.replace(/^version="[^"]*"$/m, `version="${v}"`);
    },
  },
};

export const RUNTIMES = config.play.runtimes.map((r) => {
  const kind = KINDS[r.kind];
  if (!kind) throw new Error(`release.config.json: runtime ${r.key} has an unknown kind "${r.kind}"`);
  return {
    ...r,
    readManifest: () => kind.read(read(r.manifest)),
    /** The manifest's text with the version set. */
    writeManifest: (text, version) => kind.write(text, version, r.manifest),
    constant: r.constant ? { ...r.constant, pattern: new RegExp(r.constant.pattern, "m") } : undefined,
  };
});
export const KEYS = RUNTIMES.map((r) => r.key);
export const byKey = (key) => RUNTIMES.find((r) => r.key === key);
export const tagOf = (key, version) => `play-${key}-v${version}`;

/** The conformance corpora: a change to one since a runtime's last tag is what makes leaving that runtime out risky. */
export const CORPUS = config.play.corpus;

/** The version a runtime's constant says in `source`, or undefined when the pattern isn't found. */
export function readVersionConstant(source, { pattern }) {
  return pattern.exec(source)?.[1];
}

/** `source` with the constant set to `version`. Throws when the pattern isn't found. */
export function writeVersionConstant(source, { rel, pattern }, version) {
  const m = pattern.exec(source);
  if (!m) throw new Error(`${rel}: no ${PLAY_LABEL} version constant found`);
  const line = m[0].replace(`"${m[1]}"`, `"${version}"`);
  return source.slice(0, m.index) + line + source.slice(m.index + m[0].length);
}

/** A runtime's version as its manifest says, and as its constant says (the lockstep check holds them equal). */
export function versionsOf(key) {
  const r = byKey(key);
  return { manifest: r.readManifest(), constant: r.constant ? readVersionConstant(read(r.constant.rel), r.constant) : undefined };
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;
export const parse = (v) => {
  const m = SEMVER.exec(v ?? "");
  return m ? { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] ?? "" } : null;
};
const minorOf = (v) => { const p = parse(v); return p ? `${p.major}.${p.minor}` : undefined; };

/**
 * The release asked for, as { [key]: newVersion }. Throws with a message for the person when it can't be made.
 *
 *   ["minor"]                    all four to X.(Y+1).0
 *   ["major"]                    all four to (X+1).0.0
 *   ["patch", "unreal", ...]     the runtimes named, each to its own next patch
 *   ["1.2.0"]                    all four to that version (a prerelease, or a minor typed out)
 *   ["1.1.4", "unity", ...]      the runtimes named to that version, which must keep the shared minor
 *
 * `current` maps each key to its version today (the manifests, by default).
 */
export function planRelease(args, current = Object.fromEntries(KEYS.map((k) => [k, byKey(k).readManifest()]))) {
  const [level, ...rest] = args;
  const unknown = rest.filter((k) => !KEYS.includes(k));
  if (unknown.length) throw new Error(`not a ${PLAY_LABEL} runtime: ${unknown.join(", ")} (they are ${KEYS.join(", ")})`);
  if (new Set(rest).size !== rest.length) throw new Error("a runtime is named twice");
  const minors = new Set(Object.values(current).map(minorOf));
  if (minors.size !== 1 || minors.has(undefined)) {
    throw new Error(`the runtimes don't share one minor today (${KEYS.map((k) => `${k} ${current[k]}`).join(", ")}): fix that first`);
  }
  const [shared] = minors;
  const [major, minor] = shared.split(".").map(Number);
  const all = (v) => Object.fromEntries(KEYS.map((k) => [k, v]));

  if (level === "minor" || level === "major") {
    if (rest.length) throw new Error(`a ${level} moves all four runtimes; don't name any`);
    return all(level === "minor" ? `${major}.${minor + 1}.0` : `${major + 1}.0.0`);
  }
  if (level === "patch") {
    if (!rest.length) throw new Error(`name the runtimes the patch is for: patch ${KEYS.join(" | ")} ...`);
    return Object.fromEntries(rest.map((k) => {
      const p = parse(current[k]);
      if (p.pre) throw new Error(`${k} is on a prerelease (${current[k]}): give its version explicitly`);
      return [k, `${p.major}.${p.minor}.${p.patch + 1}`];
    }));
  }
  const v = parse(level);
  if (!v) throw new Error(`expected minor, major, patch <runtimes>, or a version, not "${level ?? ""}"`);
  const keys = rest.length ? rest : KEYS;
  if (keys.length < KEYS.length && `${v.major}.${v.minor}` !== shared) {
    throw new Error(`${level} isn't on the shared minor ${shared}: a new minor or major moves all four runtimes`);
  }
  for (const k of keys) {
    if (current[k] === level) throw new Error(`${k} is already ${level}`);
  }
  return Object.fromEntries(keys.map((k) => [k, level]));
}

/** How a plan reads in a commit message: "Patterplay 1.2.0", or "Patterplay Unreal 1.1.2, Godot 1.1.1" (for Patter). */
export function describePlan(plan) {
  const keys = Object.keys(plan);
  const versions = new Set(Object.values(plan));
  if (keys.length === KEYS.length && versions.size === 1) return `${PLAY_LABEL} ${[...versions][0]}`;
  return `${PLAY_LABEL} ${keys.map((k) => `${byKey(k).name} ${plan[k]}`).join(", ")}`;
}

const git = (cmd) => execSync(`git ${cmd}`, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** A runtime's newest release tag, or undefined if it has none. */
export function lastTag(key) {
  try {
    return git(`tag -l "play-${key}-v*" --sort=-v:refname`).split("\n").filter(Boolean)[0];
  } catch {
    return undefined;
  }
}

/** Whether any of these paths changed between a tag and HEAD (undefined when the tag can't be read). Markdown
 *  doesn't count: a CHANGELOG or README edit isn't a runtime change waiting to ship, and counting one would make the
 *  corpus guard refuse a patch over a wording change. */
export function changedSince(tag, paths) {
  if (!tag) return undefined;
  try {
    return git(`diff --name-only ${tag} HEAD -- ${paths.join(" ")} ":(exclude,glob)**/*.md"`).length > 0;
  } catch {
    return undefined;
  }
}

/**
 * The runtimes a patch leaves out that it shouldn't: each one whose own source AND a corpus have both moved since
 * its last tag. CI holds every runtime to the corpus at HEAD, so a runtime whose source hasn't moved still passes the
 * new corpus as released; one whose source has moved alongside the corpus probably carries the other half of a shared
 * fix (the risk this guards: a fix meant for all four going out in one). `held` names runtimes left out on purpose.
 */
export function leftBehind(plan, held = []) {
  const out = [];
  for (const r of RUNTIMES) {
    if (r.key in plan || held.includes(r.key)) continue;
    const tag = lastTag(r.key);
    if (changedSince(tag, r.source) && changedSince(tag, CORPUS)) out.push({ key: r.key, tag });
  }
  return out;
}

/** The runtimes a release leaves out whose source has moved since their last tag (worth a mention, not a refusal). */
export function unreleasedElsewhere(plan) {
  return RUNTIMES.filter((r) => !(r.key in plan) && changedSince(lastTag(r.key), r.source)).map((r) => r.key);
}

/**
 * The lockstep invariant under the shared-minor rule: every runtime's manifest holds a version, its constant says
 * the same, and they all share one MAJOR.MINOR. Returns the problems (empty when all is well), a line per runtime,
 * and the shared minor, for the check and its test.
 */
export function lockstepReport() {
  const problems = [];
  const rows = [];
  const minors = new Set();
  for (const r of RUNTIMES) {
    const { manifest, constant } = versionsOf(r.key);
    rows.push(`  ${String(manifest ?? "(unreadable)").padEnd(12)} ${r.name.padEnd(7)} ${r.manifest}; constant ${constant ?? "(unreadable)"}`);
    const p = parse(manifest);
    minors.add(p ? `${p.major}.${p.minor}` : "?");
    if (!p) problems.push(`${r.name}: the manifest's version (${manifest ?? "none"}) isn't one`);
    else if (constant !== manifest) problems.push(`${r.name}: the constant says ${constant ?? "nothing"}, the manifest ${manifest}`);
  }
  if (minors.size !== 1) problems.push(`the runtimes are on ${minors.size} minors (${[...minors].join(", ")}); they must share one`);
  return { problems, rows, minor: [...minors][0] };
}
