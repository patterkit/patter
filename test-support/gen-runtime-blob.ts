// Before the tests: write ops's generated copy of the runtime (packages/ops/src/playable-runtime.ts), which
// the single-file HTML export inlines. It's bundled from source and not committed, so a test run always has
// the runtime of the code under test.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export default function setup(): void {
  execFileSync(process.execPath, [fileURLToPath(new URL("../packages/ops/scripts/gen-runtime-blob.mjs", import.meta.url)), "--quiet"], { stdio: "inherit" });
}
