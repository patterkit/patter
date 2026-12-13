// GENERATED - vendored from expr/tooling/release/check-runtime-lockstep.mjs by scripts/vendor-ports.mjs.
// Do not edit here; edit the shared source and re-run the script.
// Verify the family's runtimes share ONE minor, and each says one version of itself.
//
// The runtimes share MAJOR.MINOR and each has its own PATCH (patterkit design/proposals/per-runtime-patch-versions.md,
// Ian 2026-11-29): Unity 1.1.3 beside Godot 1.1.0 is right, Unity 1.2.0 beside Godot 1.1.0 is not. A minor moves them
// all together through `bump:play`, so a split minor means something moved one runtime by hand. Run in CI's build
// job, and by `npm test` (scripts/runtime-lockstep.test.ts).
//
// It also holds each runtime's version constant to that runtime's manifest: a game or an extension reads the
// constant to check the runtime it's running on, so it must never say another version.

import { RUNTIMES, versionsOf, lockstepReport } from "./lib/runtimes.mjs";
import { PLAY_LABEL } from "./lib/release-config.mjs";

const { problems, rows, minor } = lockstepReport();
if (problems.length) {
  console.error(`The ${PLAY_LABEL} runtimes are OUT OF LOCKSTEP:\n`);
  console.error(rows.join("\n"));
  console.error("");
  for (const p of problems) console.error(`  - ${p}`);
  console.error("\nThe runtimes share MAJOR.MINOR, and each runtime's manifest and constant carry its one version. Realign them with");
  console.error("`npm run bump:play`.");
  process.exit(1);
}
console.log(`${PLAY_LABEL} runtimes in lockstep on ${minor}: ${RUNTIMES.map((r) => `${r.name} ${versionsOf(r.key).manifest}`).join(", ")}`);
