// Verify the four Patterplay runtimes expose the SAME public API surface.
//
// Why this exists, and why the corpus is not enough:
//
//   The conformance corpus pins BEHAVIOUR - but only of the calls a corpus case actually makes. Its
//   scripts drive `advance` one beat at a time, so `advanceToStop` (JS-only for months) was never
//   called by any case and nothing noticed the three native ports lacked it. An API that no case
//   exercises can live on one runtime alone, indefinitely, with every gate green. The same shape bit
//   the Unreal BLUEPRINT wrapper, which lagged its own C++ core.
//
//   So: the corpus proves the runtimes AGREE about what they both do; this proves they both HAVE it.
//   Together they are the contract a shared minor promises. (check-runtime-lockstep.mjs covers the third axis:
//   that they share one MAJOR.MINOR. A name listed here is shared API, so adding one is a minor on all four.)
//
// This is a presence check, not a signature check - it catches "the port never got this method",
// which is the failure that actually happens. Add every new public runtime API here IN THE SAME
// COMMIT that adds it; a member missing anywhere fails CI.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => (existsSync(resolve(root, rel)) ? readFileSync(resolve(root, rel), "utf8") : null);

/** The surfaces we hold to parity. `bp` (the Unreal Blueprint wrapper) is the API Unreal USERS see. */
const SURFACES = {
  js: { label: "JS (packages/runtime, with its helpers)", files: ["packages/runtime/src/index.ts", "packages/runtime/src/engine.ts", "packages/runtime/src/flow.ts", "packages/runtime/src/types.ts", "packages/runtime/src/checkpoint.ts", "packages/runtime/src/describe.ts", "packages/runtime/src/gamedata.ts", "packages/runtime/src/helpers/bundle-inspector.ts", "packages/runtime/src/helpers/logger.ts", "packages/runtime/src/helpers/save.ts", "packages/runtime/src/helpers/runner.ts", "packages/runtime/src/helpers/refresh.ts"] },
  unity: { label: "Unity (C#)", files: ["ports/unity/Patterplay/Runtime/Engine.cs", "ports/unity/Patterplay/Runtime/Engine.Save.cs", "ports/unity/Patterplay/Runtime/Flow.cs", "ports/unity/Patterplay/Runtime/Flow.Save.cs", "ports/unity/Patterplay/Runtime/Types.cs", "ports/unity/Patterplay/Runtime/EngineOptions.cs", "ports/unity/Patterplay/Runtime/Checkpoint.cs", "ports/unity/Patterplay/Runtime/SaveState.cs", "ports/unity/Patterplay/Runtime/Bundle.cs", "ports/unity/Patterplay/Runtime/GameDataHelpers.cs", "ports/unity/Patterplay/Runtime/BundleDescription.cs", "ports/unity/Patterplay/Editor/PatterBundleAssetEditor.cs", "ports/unity/Patterplay/Runtime/StateLogger.cs", "ports/unity/Patterplay/Runtime/Json/PatterSave.cs", "ports/unity/Patterplay/Runtime/PatterRunner.cs", "ports/unity/Patterplay/Runtime/PatterplayVersion.cs", "ports/unity/Patterplay/Runtime/Json/PatterLiveBundle.cs"] },
  godot: { label: "Godot (GDScript)", files: ["ports/godot/addons/patterplay/runtime/engine.gd", "ports/godot/addons/patterplay/runtime/flow.gd", "ports/godot/addons/patterplay/runtime/bundle.gd", "ports/godot/addons/patterplay/runtime/describe.gd", "ports/godot/addons/patterplay/editor/patter_bundle_inspector_plugin.gd", "ports/godot/addons/patterplay/runtime/logger.gd",
      // The vendored shared core the logger extends: diff_state and friends are declared
      // there and inherited, and the addon ships both files.
      "ports/godot/addons/patterplay/runtime/expr/state_logger.gd",
      "ports/godot/addons/patterplay/runtime/save.gd", "ports/godot/addons/patterplay/runtime/runner.gd", "ports/godot/addons/patterplay/runtime/patterplay_version.gd"] },
  unreal: { label: "Unreal (std C++ core)", files: ["ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Engine.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Flow.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Types.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Locale.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Keys.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Addresses.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Scopes.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Properties.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Checkpoint.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/SaveState.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Describe.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Bundle.h", "ports/unreal/Patterplay/Source/PatterplayEditor/Private/PatterBundleDetails.cpp", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/StateLogger.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Save.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Runner.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/Version.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/Patter/LiveBundle.h"] },
  bp: { label: "Unreal (Blueprint wrapper)", files: ["ports/unreal/Patterplay/Source/PatterplayRuntime/Public/PatterEngine.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/PatterFlow.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/PatterSave.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/PatterGameData.h", "ports/unreal/Patterplay/Source/PatterplayRuntime/Public/PatterRunnerComponent.h"] },
};

/** How a declaration of `name` looks in each language. */
const DECL = {
  js: (n) => new RegExp(
    // a class method / getter / exported function ...
    `(^|\\n)\\s*(export\\s+function\\s+|get\\s+)?${n}\\s*[(<]`
    // ... or a RE-EXPORT: `export { diffState }` is how this package exposes a member whose
    // implementation moved into the shared kernel, and it is no less part of the surface for
    // being declared elsewhere.
    + `|export\\s*(type\\s*)?\\{[^}]*\\b${n}\\b[^}]*\\}`),
  unity: (n) => new RegExp(`\\b(public|internal)\\b[^;\\n]*\\b${n}\\s*[({=]`), // method or expression-bodied property
  godot: (n) => new RegExp(`\\n(static\\s+)?func\\s+${n}\\s*\\(`),
  unreal: (n) => new RegExp(`\\b${n}\\s*\\(`),
  // A UFUNCTION, or a BlueprintAssignable event (`FPatterTraceEvent OnTrace;`).
  bp: (n) => new RegExp(`\\b${n}\\s*[(;]`),
};

// The public runtime API. One row per member; the value is that runtime's spelling, or `null` where
// the member genuinely does not belong on that surface (with a reason - never use null to paper over
// a gap). C++ uses `gotoAddress` because `goto` is a reserved word.
const API = [
  // --- the thin runner (hands-on review ruling 1, Q5 2026-10-28): the flow API turned from pull to push.
  // Its events are each runtime's idiom (JS `on`, Unity UnityEvents and C# events, Godot signals, Unreal
  // multicast delegates), so only the calls are held here.
  { on: "Runner", js: "begin", unity: "Begin", godot: "begin", unreal: "begin", bp: "Begin" },
  { on: "Runner", js: "next", unity: "Next", godot: "next", unreal: "next", bp: "Next" },
  { on: "Runner", js: "choose", unity: "Choose", godot: "choose", unreal: "choose", bp: "Choose" },
  { on: "Runner", js: "stop", unity: "Stop", godot: "stop", unreal: "stop", bp: "Stop" },
  { on: "Runner", js: "rebind", unity: "Rebind", godot: "rebind", unreal: "rebind", bp: "Rebind" },

  // --- playing a flow -------------------------------------------------------
  { on: "Flow", js: "advance", unity: "Advance", godot: "advance", unreal: "advance", bp: "Advance" },
  { on: "Flow", js: "advanceToStop", unity: "AdvanceToStop", godot: "advance_to_stop", unreal: "advanceToStop", bp: "AdvanceToStop" },
  { on: "Flow", js: "getChoices", unity: "GetChoices", godot: "get_choices", unreal: "getChoices", bp: "GetChoices" },
  { on: "Flow", js: "choose", unity: "Choose", godot: "choose", unreal: "choose", bp: "Choose" },
  { on: "Flow", js: "isEnded", unity: "IsEnded", godot: "is_ended", unreal: "isEnded", bp: "IsEnded" },
  { on: "Flow", js: "currentScene", unity: "CurrentScene", godot: "current_scene", unreal: "currentScene", bp: "CurrentScene" },

  // --- host navigation ------------------------------------------------------
  { on: "Flow", js: "goto", unity: "Goto", godot: "goto", unreal: "gotoAddress", bp: "Goto" },
  { on: "Flow", js: "close", unity: "Close", godot: "close", unreal: "close", bp: "Close" },
  { on: "Flow", js: "snapshot", unity: "Snapshot", godot: "snapshot", unreal: "snapshot", bp: null,
    why: "Blueprint saves the whole engine (SaveGame); a single flow's snapshot is for C++ hosts" },
  { on: "Flow", js: "restore", unity: "Restore", godot: "restore", unreal: "restore", bp: null,
    why: "Blueprint saves the whole engine (SaveGame); a single flow's snapshot is for C++ hosts" },
  { on: "Flow", js: "isClosed", unity: "IsClosed", godot: "is_closed", unreal: "isClosed", bp: "IsClosed" },
  { on: "Flow", js: "reset", unity: "Reset", godot: "reset", unreal: "reset", bp: "Reset" },
  { on: "Flow", js: "interpolate", unity: "Interpolate", godot: "interpolate", unreal: "interpolate", bp: "Interpolate" },
  { on: "Flow", js: "stripCaptions", unity: "StripCaptions", godot: "strip_captions", unreal: "stripCaptions", bp: "StripCaptions" },
  { on: "Engine", js: "runFlow", unity: "RunFlow", godot: "run_flow", unreal: "runFlow", bp: "RunFlow" },
  { on: "Engine", js: "runText", unity: "RunText", godot: "run_text", unreal: "runText", bp: "RunText" },

  // --- flow lifecycle -------------------------------------------------------
  { on: "Engine", js: "openFlow", unity: "OpenFlow", godot: "open_flow", unreal: "openFlow", bp: "OpenFlow" },
  { on: "Engine", js: "flows", unity: "Flows", godot: "flows", unreal: "flows", bp: "Flows" },
  { on: "Engine", js: "getFlow", unity: "GetFlow", godot: "get_flow", unreal: "getFlow", bp: "GetFlow" },
  { on: "Engine", js: "closeFlow", unity: "CloseFlow", godot: "close_flow", unreal: "closeFlow", bp: "CloseFlow" },
  { on: "Engine", js: "reset", unity: "Reset", godot: "reset", unreal: "reset", bp: "Reset" },
  // Checkpoints: try something, then undo everything the story changed (or keep it). The Blueprint
  // wrapper holds the one open checkpoint itself, so its calls take no handle.
  { on: "Engine", js: "checkpoint", unity: "Checkpoint", godot: "checkpoint", unreal: "checkpoint", bp: "Checkpoint" },
  { on: "Engine", js: "rollback", unity: "Rollback", godot: "rollback", unreal: "rollback", bp: "Rollback" },
  { on: "Engine", js: "commit", unity: "Commit", godot: "commit", unreal: "commit", bp: "Commit" },
  { on: "Engine", js: "inCheckpoint", unity: "InCheckpoint", godot: "in_checkpoint", unreal: "inCheckpoint", bp: "InCheckpoint" },

  // --- state ----------------------------------------------------------------
  // On the engine and on a flow (whose reach includes @scene); one row covers both spellings here.
  { on: "Engine", js: "getProperty", unity: "GetProperty", godot: "get_property", unreal: "getProperty", bp: "GetProperty" },
  { on: "Engine", js: "setProperty", unity: "SetProperty", godot: "set_property", unreal: "setProperty", bp: "SetProperty" },
  { on: "Engine", js: "listBags", unity: "ListBags", godot: "list_bags", unreal: "listBags", bp: null,
    why: "it hands back the kernel's live property bags, which have no Blueprint type; ListProperties is Blueprint's read of the same state" },
  // On the engine (the shared counts) and on a flow (its own); one row covers both spellings here.
  { on: "Engine", js: "getVisitCounts", unity: "GetVisitCounts", godot: "get_visit_counts", unreal: "getVisitCounts", bp: "GetVisitCounts" },
  { on: "Engine", js: "listProperties", unity: "ListProperties", godot: "list_properties", unreal: "listProperties", bp: "ListProperties" },
  // A quality's ladder for game code, by the quality's ref: on the engine and on a flow (which reaches
  // @scene); one row covers both spellings here.
  { on: "Engine", js: "stageIndex", unity: "StageIndex", godot: "stage_index", unreal: "stageIndex", bp: "StageIndex" },
  { on: "Engine", js: "compareStages", unity: "CompareStages", godot: "compare_stages", unreal: "compareStages", bp: "CompareStages" },
  { on: "Engine", js: "nextStage", unity: "NextStage", godot: "next_stage", unreal: "nextStage", bp: "NextStage" },
  { on: "Engine", js: "saveGame", unity: "SaveGame", godot: "save_game", unreal: "saveGame", bp: null,
    why: "Blueprint saves via the PatterSave helper" },
  { on: "Engine", js: "loadGame", unity: "LoadGame", godot: "load_game", unreal: "loadGame", bp: null,
    why: "Blueprint loads via the PatterSave helper" },

  // --- addressing + introspection ------------------------------------------
  { on: "Engine", js: "sceneAddress", unity: "SceneAddress", godot: "scene_address", unreal: "sceneAddress", bp: "SceneAddress" },
  { on: "Engine", js: "blockAddress", unity: "BlockAddress", godot: "block_address", unreal: "blockAddress", bp: "BlockAddress" },
  { on: "Engine", js: "getOutline", unity: "GetOutline", godot: "get_outline", unreal: "getOutline", bp: "GetOutline" },
  { on: "Engine", js: "getBeatSequence", unity: "GetBeatSequence", godot: "get_beat_sequence", unreal: "getBeatSequence", bp: "GetBeatSequence" },
  { on: "Engine", js: "tagsForBeat", unity: "TagsForBeat", godot: "tags_for_beat", unreal: "tagsForBeat", bp: "TagsForBeat" },
  { on: "Engine", js: "tagsForScene", unity: "TagsForScene", godot: "tags_for_scene", unreal: "tagsForScene", bp: "TagsForScene" },
  { on: "Engine", js: "tagsForBlock", unity: "TagsForBlock", godot: "tags_for_block", unreal: "tagsForBlock", bp: "TagsForBlock" },
  // Scene / block gameData: the node's own raw overrides by address, corpus-gated by the
  // `expectGameData` script op.
  { on: "Engine", js: "gameDataForScene", unity: "GameDataForScene", godot: "game_data_for_scene", unreal: "gameDataForScene", bp: "GameDataForScene" },
  { on: "Engine", js: "gameDataForBlock", unity: "GameDataForBlock", godot: "game_data_for_block", unreal: "gameDataForBlock", bp: "GameDataForBlock" },
  // Scene / block Patter extension values: the node's own, raw, by address, corpus-gated by the
  // `expectExtensions` script op (corpus 3).
  { on: "Engine", js: "extensionsForScene", unity: "ExtensionsForScene", godot: "extensions_for_scene", unreal: "extensionsForScene", bp: "ExtensionsForScene" },
  { on: "Engine", js: "extensionsForBlock", unity: "ExtensionsForBlock", godot: "extensions_for_block", unreal: "extensionsForBlock", bp: "ExtensionsForBlock" },
  { on: "Engine", js: "extensionsForSnippet", unity: "ExtensionsForSnippet", godot: "extensions_for_snippet", unreal: "extensionsForSnippet", bp: "ExtensionsForSnippet" },
  // The extension helpers, read off a bundle beside the gameData helpers, corpus-gated by the
  // `expectNodeExtensions` script op: an extension's declarations for a node kind, and any node's values.
  { on: "Bundle", js: "extensionDecls", unity: "ExtensionDecls", godot: "extension_decls", unreal: "extensionDecls", bp: "ExtensionDecls" },
  { on: "Bundle", js: "extensionsOf", unity: "ExtensionsOf", godot: "extensions_of", unreal: "extensionsOf", bp: "ExtensionsOf" },
  // How long a line with no recording lasts, in seconds: the one rule every Patter tool and runtime times a line
  // by, corpus-gated by the `durations` section. A free function where the language has them (JS re-exports
  // @patterkit/model's; the Unreal core's is in namespace patter), a static on the bundle's holder where it does
  // not (Unity's Bundle, Godot's PatterBundle), and Blueprint's on its function library (UPatterGameData).
  { on: "Bundle", js: "estimateLineDuration", unity: "EstimateLineDuration", godot: "estimate_line_duration", unreal: "estimateLineDuration", bp: "EstimateLineDuration" },

  // Cast: who is declared, and who speaks in a scope. Static structure queries, corpus-gated by the
  // `expectCast` script op (declaration order for the project, first-appearance order for a scope).
  { on: "Engine", js: "getCast", unity: "GetCast", godot: "get_cast", unreal: "getCast", bp: "GetCast" },
  { on: "Engine", js: "castForScene", unity: "CastForScene", godot: "cast_for_scene", unreal: "castForScene", bp: "CastForScene" },
  { on: "Engine", js: "castForBlock", unity: "CastForBlock", godot: "cast_for_block", unreal: "castForBlock", bp: "CastForBlock" },

  // --- the bundle inspector (from-storylets/patterplay-bundle-inspector) ----
  //
  // A BUNDLE-level function on every surface, deliberately not an Engine method: it answers what a
  // game may call on an imported asset, with nothing running. Spelled as a free function where the
  // language has them and as a static on a holder where it does not.
  { on: "Bundle", js: "describeBundle", unity: "DescribeBundle", godot: "describe_bundle", unreal: "describeBundle", bp: null,
    why: "the Unreal view is an IDetailCustomization in C++; no Blueprint node consumes a description" },
  //
  // And the VIEW that draws it, one idiom probe per engine. These are not one member under four
  // names: each is the hook its engine actually offers, which is the point - the summary is shared,
  // the way you reach it is the engine's own. A missing row here means an engine got the data and
  // no way to look at it, which is exactly how this work could rot.
  { on: "BundleView", js: "createBundleInspector", unity: "OnInspectorGUI", godot: "_can_handle", unreal: "CustomizeDetails", bp: null,
    why: "the details customisation IS the Unreal view; a Blueprint node would be a second surface for the same read" },

  // --- the decision log --------------------------------------------------------
  // On the engine and on a flow; one row covers both spellings here.
  { on: "Engine", js: "log", unity: "Log", godot: "log", unreal: "log", bp: "Log" },
  { on: "Engine", js: "clearLog", unity: "ClearLog", godot: "clear_log", unreal: "clearLog", bp: "ClearLog" },
  { on: "Engine", js: "onTrace", unity: "OnTrace", godot: "on_trace", unreal: "onTrace", bp: "OnTrace" },

  // --- save envelope + state logger (dev tools; parity brief B1/B2) ---------
  { on: "Save", js: "serializeState", unity: "SerializeState", godot: "serialize_state", unreal: "serializeState", bp: "SerializeState" },
  { on: "Save", js: "deserializeState", unity: "DeserializeState", godot: "deserialize_state", unreal: "deserializeState", bp: "DeserializeState" },
  { on: "Logger", js: "snapshotState", unity: "SnapshotState", godot: "snapshot_state", unreal: "snapshotState", bp: null,
    why: "dev tool; Blueprint users watch state in the editor panel" },
  { on: "Logger", js: "diffState", unity: "DiffState", godot: "diff_state", unreal: "diffState", bp: null,
    why: "dev tool; Blueprint users watch state in the editor panel" },
  { on: "Logger", js: "createStateLogger", unity: "CreateStateLogger", godot: null, unreal: null, bp: null,
    godotWhy: true, why: "Godot: PatterStateLogger.new() IS the constructor; Unreal: patter::StateLogger(engine, sink, label) likewise; Blueprint as above" },

  // --- live refresh + presentation -----------------------------------------
  { on: "Engine", js: "locale", unity: "Locale", godot: "locale", unreal: "locale", bp: "Locale" },
  { on: "Engine", js: "locales", unity: "Locales", godot: "locales", unreal: "locales", bp: "Locales" },
  { on: "Engine", js: "setLocale", unity: "SetLocale", godot: "set_locale", unreal: "setLocale", bp: "SetLocale" },
  { on: "Engine", js: "isSourceDebug", unity: "IsSourceDebug", godot: "is_source_debug", unreal: "isSourceDebug", bp: "IsSourceDebug" },
  { on: "Engine", js: "closedCaptions", unity: "ClosedCaptions", godot: "closed_captions", unreal: "closedCaptions", bp: "ClosedCaptions" },
  { on: "Engine", js: "setClosedCaptions", unity: "SetClosedCaptions", godot: "set_closed_captions", unreal: "setClosedCaptions", bp: "SetClosedCaptions" },
  { on: "Engine", js: "hotSwap", unity: "HotSwap", godot: "hot_swap", unreal: "hotSwap", bp: "HotSwap" },
  { on: "Engine", js: "replaceStrings", unity: "ReplaceStrings", godot: "replace_strings", unreal: "replaceStrings", bp: "ReplaceStrings" },
  // The game-side apply step for a pushed bundle, which picks replaceStrings or hotSwap: the JS helpers' function, Unity's
  // PatterLiveBundle, Godot's engine method, the core's free function (Patter/LiveBundle.h), and the Blueprint wrapper.
  { on: "LiveBundle", js: "applyLiveBundle", unity: "ApplyLiveBundle", godot: "apply_live_bundle", unreal: "applyLiveBundle", bp: "ApplyLiveBundle" },
  // --- tooling ---------------------------------------------------------------
  // --- the version ----------------------------------------------------------
  // The check an extension makes against the Patterplay it finds, corpus-gated by the `versions` section. A free
  // function where the language has them, a static on PatterplayVersion where it doesn't, and Blueprint's on its
  // function library (UPatterGameData), beside GetPatterplayVersion. The version constant itself is held to the
  // manifests by check-runtime-lockstep.mjs.
  { on: "Version", js: "versionInRange", unity: "InRange", godot: "in_range", unreal: "versionInRange", bp: "PatterplayVersionInRange" },
  { on: "Engine", js: "setSteer", unity: "SetSteer", godot: "set_steer", unreal: "setSteer", bp: null,
    why: "steering is for a bake or a test, which is editor C++, and a multicast delegate can't return an answer" },
];

const sources = Object.fromEntries(
  Object.entries(SURFACES).map(([key, s]) => [key, s.files.map(read).filter((t) => t !== null).join("\n")]),
);

for (const [key, s] of Object.entries(SURFACES)) {
  if (!sources[key]) {
    console.error(`check-runtime-api-parity: cannot read any source for ${s.label} - paths moved?`);
    process.exit(2);
  }
}

const missing = [];
for (const row of API) {
  for (const key of Object.keys(SURFACES)) {
    const name = row[key];
    if (name == null) continue; // deliberately absent here (see `why`)
    if (!DECL[key](name).test(sources[key])) {
      missing.push(`  ${row.on}.${row.js}  ->  MISSING from ${SURFACES[key].label} (expected \`${name}\`)`);
    }
  }
}

if (missing.length) {
  console.error("Patterplay runtime API parity FAILED - the four runtimes must expose the same surface:\n");
  console.error(missing.join("\n"));
  console.error(`
Fix by implementing the member on the runtime(s) above, in this commit. If it genuinely does not
belong there, set that column to null in scripts/check-runtime-api-parity.mjs with a \`why\`.`);
  process.exit(1);
}

console.log(`Patterplay runtime API parity OK - ${API.length} members across ${Object.keys(SURFACES).length} surfaces.`);
