// Bundle the browser player into a single self-contained IIFE script
// (dist/player.js) so index.html runs by just opening it - no dev server, no
// module loader. Workspace packages resolve to their TS source via aliases (no
// pre-build needed); @wildwinter/* and json5 resolve from node_modules.

import * as esbuild from "esbuild";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

await esbuild.build({
  entryPoints: [here("./player.ts")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  outfile: here("./dist/player.js"),
  sourcemap: true,
  logLevel: "info",
  alias: {
    "@patterkit/runtime": here("../../packages/runtime/src/index.ts"),
    "@patterkit/model": here("../../packages/model/src/index.ts"),
    "@patterkit/core": here("../../packages/core/src/index.ts"),
    // Match tsconfig: bundle the SAME sibling-source expr the typecheck sees,
    // so an unpublished dialect change cannot pass the suite yet break the player.
    // The subpath before the package: an alias matches as a prefix.
    "@wildwinter/expr/specificity": here("../../../expr/packages/expr/src/specificity.ts"),
    "@wildwinter/expr": here("../../../expr/packages/expr/src/index.ts"),
    // The subpath first: the bare-package alias below would otherwise swallow it.
    "@wildwinter/scoperegistry/scopes": here("../../../expr/packages/scoperegistry/src/scopes.ts"),
    "@wildwinter/scoperegistry": here("../../../expr/packages/scoperegistry/src/index.ts"),
  },
});

console.log("built examples/player/dist/player.js");
