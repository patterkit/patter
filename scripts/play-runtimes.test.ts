// GENERATED - vendored from expr/tooling/release/play-runtimes.test.ts by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// How `bump:play` and `release:play` work out a release: the four runtimes share MAJOR.MINOR, a minor or
// major moves all four, and a patch moves only the runtimes it names, each to its own next number.
import { describe, expect, it } from "vitest";
import { planRelease, describePlan } from "./lib/runtimes.mjs";
import { PLAY_LABEL } from "./lib/release-config.mjs";

const split = { js: "1.1.0", unity: "1.1.3", unreal: "1.1.1", godot: "1.1.0" };

describe("planRelease", () => {
  it("moves all four to the next minor, every patch back to 0", () => {
    expect(planRelease(["minor"], split)).toEqual({ js: "1.2.0", unity: "1.2.0", unreal: "1.2.0", godot: "1.2.0" });
  });
  it("moves all four to the next major", () => {
    expect(planRelease(["major"], split)).toEqual({ js: "2.0.0", unity: "2.0.0", unreal: "2.0.0", godot: "2.0.0" });
  });
  it("patches only the runtimes named, each from its own number", () => {
    expect(planRelease(["patch", "unity", "godot"], split)).toEqual({ unity: "1.1.4", godot: "1.1.1" });
  });
  it("takes an explicit version for all four, or for some on the shared minor", () => {
    expect(planRelease(["1.2.0-rc.1"], split).godot).toBe("1.2.0-rc.1");
    expect(planRelease(["1.1.5", "unreal"], split)).toEqual({ unreal: "1.1.5" });
  });
  it("refuses a new minor for only some runtimes", () => {
    expect(() => planRelease(["1.2.0", "unity"], split)).toThrow(/moves all four/);
  });
  it("refuses a patch that names no runtime, an unknown one, or one twice", () => {
    expect(() => planRelease(["patch"], split)).toThrow(/name the runtimes/);
    expect(() => planRelease(["patch", "flash"], split)).toThrow(/not a .+ runtime: flash/);
    expect(() => planRelease(["patch", "js", "js"], split)).toThrow(/twice/);
  });
  it("refuses to plan from runtimes that don't share a minor", () => {
    expect(() => planRelease(["patch", "js"], { ...split, godot: "1.2.0" })).toThrow(/share one minor/);
  });
});

describe("describePlan", () => {
  it("names one version when all four move together, and each runtime otherwise", () => {
    expect(describePlan({ js: "1.2.0", unity: "1.2.0", unreal: "1.2.0", godot: "1.2.0" })).toBe(`${PLAY_LABEL} 1.2.0`);
    expect(describePlan({ unreal: "1.1.2", godot: "1.1.1" })).toBe(`${PLAY_LABEL} Unreal 1.1.2, Godot 1.1.1`);
  });
});
