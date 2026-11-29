// Verify the four Patterplay runtimes share ONE minor, and each says one version of itself.
//
// The four share MAJOR.MINOR and each has its own PATCH (patterkit design/proposals/per-runtime-patch-versions.md,
// Ian 2026-11-29): Unity 1.1.3 beside Godot 1.1.0 is right, Unity 1.2.0 beside Godot 1.1.0 is not. A minor moves all
// four together through `bump:play`, so a split minor means something moved one runtime by hand, or a Changesets
// cascade bumped @patterkit/runtime on its own: it's in the Changesets graph, and when @patterkit/model takes a minor
// that crosses the runtime's range, Changesets will bump and publish the JS runtime alone. (It can't simply be
// `ignore`d: that would stop Changesets publishing it at all.) Run in CI's build job, and by `npm test`
// (scripts/runtime-lockstep.test.ts).
//
// It also holds each runtime's version constant (PATTERPLAY_VERSION and its ports' spellings) to that runtime's
// manifest: an extension reads the constant to check the Patterplay it's running on, so it must never say another
// version.

import { RUNTIMES, versionsOf, parse } from "./lib/patterplay-runtimes.mjs";

const problems = [];
const rows = [];
for (const r of RUNTIMES) {
  const { manifest, constant } = versionsOf(r.key);
  rows.push(`  ${String(manifest ?? "(unreadable)").padEnd(12)} ${r.name.padEnd(7)} ${r.manifest}; constant ${constant ?? "(unreadable)"}`);
  if (!parse(manifest)) problems.push(`${r.name}: the manifest's version (${manifest ?? "none"}) isn't one`);
  else if (constant !== manifest) problems.push(`${r.name}: the constant says ${constant ?? "nothing"}, the manifest ${manifest}`);
}
const minors = new Set(RUNTIMES.map((r) => {
  const p = parse(versionsOf(r.key).manifest);
  return p ? `${p.major}.${p.minor}` : "?";
}));
if (minors.size !== 1) problems.push(`the runtimes are on ${minors.size} minors (${[...minors].join(", ")}); they must share one`);

if (problems.length) {
  console.error("The four Patterplay runtimes are OUT OF LOCKSTEP:\n");
  console.error(rows.join("\n"));
  console.error("");
  for (const p of problems) console.error(`  - ${p}`);
  console.error("\nThe four share MAJOR.MINOR, and each runtime's manifest and constant carry its one version. Realign them with");
  console.error("`npm run bump:play` (a Changesets cascade may have bumped @patterkit/runtime on its own).");
  process.exit(1);
}
console.log(`Patterplay runtimes in lockstep on ${[...minors][0]}: ${RUNTIMES.map((r) => `${r.name} ${versionsOf(r.key).manifest}`).join(", ")}`);
