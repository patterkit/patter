// GENERATED - vendored from expr/tooling/release/release-guard.test.ts by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// The release-notes guard, run against a throwaway repo: what it refuses, and what it lets through.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
let repo: string;

const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], { cwd: repo, encoding: "utf8" });
const write = (rel: string, text: string) => {
  mkdirSync(dirname(join(repo, rel)), { recursive: true });
  writeFileSync(join(repo, rel), text);
};
const manifest = (name: string, version: string, dependencies: Record<string, string> = {}) =>
  JSON.stringify({ name: `@fam/${name}`, version, dependencies }, null, 2);
const changelog = (unreleased: string, dated = "1.0.0") => `# Changelog\n\n## [Unreleased]\n${unreleased}\n## [${dated}] - 2026-01-01\n\n- **First.** It exists.\n`;
const commit = (message: string) => { git("add", "."); git("commit", "-q", "-m", message); };
/** Runs the guard over base..HEAD; true when it lets the push through. */
const passes = (base: string) => spawnSync("node", ["scripts/release-guard.mjs", base, "HEAD"], { cwd: repo, encoding: "utf8" }).status === 0;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "release-guard-"));
  mkdirSync(join(repo, "scripts", "lib"), { recursive: true });
  cpSync(join(here, "release-guard.mjs"), join(repo, "scripts", "release-guard.mjs"));
  cpSync(join(here, "lib", "release-config.mjs"), join(repo, "scripts", "lib", "release-config.mjs"));
  write("release.config.json", JSON.stringify({
    repo: "fam/fam", scope: "@fam",
    tools: { label: "Fam tools", packages: ["model", "ops"], cli: "ops" },
    publishOrder: ["model", "runtime", "ops"],
    app: { label: "App", dir: "packages/app", workflow: "app.yml" },
    play: { label: "Famplay", js: { package: "runtime" }, corpus: [], runtimes: [] },
  }));
  write("packages/model/package.json", manifest("model", "1.0.0"));
  write("packages/model/src/index.ts", "export const a = 1;\n");
  write("packages/model/CHANGELOG.md", changelog(""));
  write("packages/ops/package.json", manifest("ops", "1.0.0", { "@fam/runtime": ">=1.0.0 <2.0.0" }));
  write("packages/ops/src/index.ts", "export const b = 1;\n");
  write("packages/ops/CHANGELOG.md", changelog(""));
  write("packages/runtime/package.json", manifest("runtime", "1.0.0"));
  git("init", "-q", "-b", "main");
  commit("start");
  git("tag", "tools-v1.0.0");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("release-guard", () => {
  it("refuses tools source that moves with nothing under Unreleased", () => {
    write("packages/model/src/index.ts", "export const a = 2;\n");
    commit("change");
    expect(passes("HEAD~1")).toBe(false);
  });

  it("passes when an entry is waiting, or a commit says there are no notes", () => {
    write("packages/model/src/index.ts", "export const a = 2;\n");
    write("packages/model/CHANGELOG.md", changelog("\n- **A is two.** It was one.\n"));
    commit("change, with notes");
    expect(passes("HEAD~1")).toBe(true);

    write("packages/ops/CHANGELOG.md", changelog(""));
    write("packages/model/CHANGELOG.md", changelog(""));
    write("packages/ops/src/index.ts", "export const b = 1; // tidy\n");
    commit("tidy\n\nNo release notes: a comment only");
    expect(passes("HEAD~1")).toBe(true);
  });

  it("refuses a dependency that changes under a version npm already has", () => {
    write("packages/ops/package.json", manifest("ops", "1.0.0", { "@fam/runtime": ">=1.0.1 <2.0.0" }));
    commit("move the floor");
    expect(passes("HEAD~1")).toBe(false);
  });

  it("passes the JS runtime's release between the tools' bump and their tag", () => {
    // bump:tools: versions move, entries dated, Unreleased left empty. No tag yet.
    write("packages/model/package.json", manifest("model", "1.1.0"));
    write("packages/ops/package.json", manifest("ops", "1.1.0", { "@fam/runtime": ">=1.0.0 <2.0.0" }));
    write("packages/model/CHANGELOG.md", changelog("", "1.1.0"));
    write("packages/ops/CHANGELOG.md", changelog("", "1.1.0"));
    commit("Fam tools 1.1.0");
    expect(passes("HEAD~1")).toBe(true);

    // release:play for the JS runtime: ops's floor on the runtime moves, under the bumped version.
    write("packages/runtime/package.json", manifest("runtime", "1.0.1"));
    write("packages/ops/package.json", manifest("ops", "1.1.0", { "@fam/runtime": ">=1.0.1 <2.0.0" }));
    commit("Famplay JS 1.0.1");
    expect(passes("HEAD~1")).toBe(true);

    // Once the tools are tagged, the same kind of change is refused again.
    git("tag", "tools-v1.1.0");
    write("packages/ops/package.json", manifest("ops", "1.1.0", { "@fam/runtime": ">=1.0.2 <2.0.0" }));
    commit("move the floor again");
    expect(passes("HEAD~1")).toBe(false);
  });

  it("gives no such pass in a clone with no tools tags", () => {
    git("tag", "-d", "tools-v1.0.0");
    write("packages/ops/package.json", manifest("ops", "1.0.0", { "@fam/runtime": ">=1.0.1 <2.0.0" }));
    commit("move the floor");
    expect(passes("HEAD~1")).toBe(false);
  });
});
