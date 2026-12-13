import { defineConfig } from "tsup";

// Two entries, the engine (`.`) and its helpers (`./helpers`), in three builds:
//   1. The npm library (dist/) - ESM + CJS + types, deps left external (Node + bundlers).
//      `@wildwinter/scoperegistry` above all: it is a peer dependency, a game holds ONE registry
//      that every engine in it shares, and a runtime carrying its own copy would not be on it.
//   2. The zip library (dist-zip/) - every dependency INLINED, for the patterplay-js zip, whose
//      module builds are copied into a project and imported by path with no npm behind them. Until
//      2026-09-27 the zip carried the npm build, which imports five packages the zip never had. The
//      zip build carries its own registry as a result, which play/javascript.md says.
//   3. Patterplay (drop-in browser): `patterplay.min.js`, a single self-contained minified IIFE
//      with EVERYTHING inlined (the engine, the helpers, every @wildwinter/* dependency), exposing
//      `window.Patterplay` (src/helpers/browser.ts). The release zip and the loose GitHub asset
//      ship it; unpkg / jsDelivr serve it from this package.
//
// The helpers import the engine as `@patterkit/runtime`, this package's own name, and builds 1 and 2
// leave that import EXTERNAL: the helpers wrap a LIVE engine, and a private copy of it inside
// helpers.js would give the host two runtimes. (They were the separate @patterkit/play-helpers until
// Patterplay JS 1.1.2, which pinned the runtime for the same reason. The Storylet Engine is built the
// same way.) The helpers' one editor-shell import (app-shell's value-control, for the inspector) is
// inlined in every build, so the package takes no dependency on the shell.
const entry = { index: "src/index.ts", helpers: "src/helpers/index.ts" };
const self = ["@patterkit/runtime"];

export default defineConfig([
  {
    entry,
    format: ["esm", "cjs"],
    dts: true,
    clean: true,
    sourcemap: true,
    external: self,
    noExternal: [/^@wildwinter\/app-shell/],
  },
  {
    entry,
    outDir: "dist-zip",
    format: ["esm", "cjs"],
    dts: true,
    clean: true,
    sourcemap: true,
    external: self,
    noExternal: [/^@patterkit\/(?!runtime$)/, /^@wildwinter\//],
  },
  {
    entry: { patterplay: "src/helpers/browser.ts" },
    format: ["iife"],
    globalName: "Patterplay",
    platform: "browser",
    minify: true,
    sourcemap: true,
    noExternal: [/.*/], // inline EVERYTHING (workspace + @wildwinter/*) so the script needs no loader
    // The engine from source, not from this package's own (possibly unbuilt) dist.
    esbuildOptions(options) { options.alias = { ...options.alias, "@patterkit/runtime": "./src/index.ts" }; },
    outExtension: () => ({ js: ".min.js" }),
  },
]);
