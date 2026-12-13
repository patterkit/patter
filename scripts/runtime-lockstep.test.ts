// GENERATED - vendored from expr/tooling/release/runtime-lockstep.test.ts by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// The lockstep check under `npm test`, so a runtime manifest or version constant that's drifted fails locally, not
// only in CI.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("the runtimes", () => {
  it("share one minor, and each runtime's manifest and version constant agree", () => {
    const script = fileURLToPath(new URL("./check-runtime-lockstep.mjs", import.meta.url));
    expect(() => execFileSync(process.execPath, [script], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
  });
});
