// Only Patterpad's release may be GitHub's "Latest".
//
// Patterpad's updater (electron-updater) reads the repository's /releases/latest and looks there for its feed
// files (latest-mac.yml, latest.yml, latest-linux.yml). Any other release holding the Latest badge has no such
// files, so Check for Updates answers 404 for everybody until Patterpad releases again. That has happened, when
// the npm packages' releases took the badge. So: every workflow that makes a GitHub Release says
// `make_latest: false`, except patterpad.yml, which claims the badge; and release.yml, which publishes the npm
// packages, makes no GitHub Release at all and has no permission to.
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../.github/workflows");
const workflows = readdirSync(dir).filter((f) => f.endsWith(".yml")).map((f) => ({ name: f, text: readFileSync(join(dir, f), "utf8") }));
const uncommented = (text: string): string => text.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");

describe("GitHub's Latest release stays Patterpad's", () => {
  it("patterpad.yml claims the badge", () => {
    const pad = workflows.find((w) => w.name === "patterpad.yml");
    expect(pad?.text).toMatch(/make_latest=true/);
  });

  for (const w of workflows.filter((x) => x.name !== "patterpad.yml")) {
    it(`${w.name} never claims it`, () => {
      const text = uncommented(w.text);
      const makes = (text.match(/softprops\/action-gh-release/g) ?? []).length;
      const declines = (text.match(/make_latest: false/g) ?? []).length;
      expect(declines).toBe(makes);
      // No other way of making or editing a release: the action above is the one route, so the count holds.
      expect(text).not.toMatch(/gh release (create|edit)|make_latest[:=] ?true|releases\/\$|createGithubReleases: true/);
    });
  }

  it("release.yml (npm) makes no GitHub Release and couldn't", () => {
    const text = uncommented(workflows.find((w) => w.name === "release.yml")!.text);
    expect(text).not.toMatch(/action-gh-release|gh release|gh api/);
    expect(text).toMatch(/contents: read/);
    expect(text).not.toMatch(/contents: write/);
  });
});
