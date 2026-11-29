// The project session (project.ts) headless: create a brand-new project (runInit), open it, read a
// scene's source, save it back through the lock-aware write path, and play it. This is the M0
// create / read / save / play spine minus Electron.

import { describe, it, expect } from "vitest";
import { mkdtempSync, existsSync, readFileSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadProject, extractLoc } from "@patterkit/ops";
import { walkNodes } from "@patterkit/model";
import { parseSource, canonicalStringify } from "@patterkit/core";
import * as project from "../src/main/project.js";
import { createProjectSession } from "@wildwinter/app-shell/session";
import type { OpenedProject } from "../src/shared/api.js";

// The PINNED tavern fixture (frozen), not the live examples/tavern editable scratch.
const TAVERN = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test-fixtures/tavern-example.patter");

describe("project session: create -> open -> read -> save -> play", () => {
  it("scaffolds a new project and round-trips a scene through it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-proj-"));
    const opened = await project.createProject(dir, "Test Project");
    expect(opened.name).toBe("Test Project");
    expect(opened.scenes.length).toBeGreaterThanOrEqual(1);

    const sceneId = opened.scenes[0]!.id;
    const src = project.readScene(sceneId);
    expect(src.flowSource.length).toBeGreaterThan(0);

    // Save the source straight back: the lock-aware write path lands bytes (a plain write outside VCS).
    const res = await project.saveScene(sceneId, src.flowSource, src.locSource);
    expect(res.ok).toBe(true);
    expect(project.readScene(sceneId).flowSource).toBe(src.flowSource);

    project.startPlay(sceneId);
    expect(["choice", "end"]).toContain(project.playToStop().stop); // a fresh scene plays (no error)
  });

  it("gates Audio Folders on the project's Voiced flag, keeping the stored config (#206)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-voiced-"));
    await project.createProject(dir, "Voiced Project");

    // Voiced + audio-status tracking + folder mode -> audio is active. (trackAudioStatus is opt-in, default
    // off, even for a voiced project - #206.)
    const s = project.readSettings()!;
    expect((await project.saveSettings({ ...s, voiced: true, trackAudioStatus: true, audioFolders: true })).ok).toBe(true);
    expect(project.audioFoldersEnabled()).toBe(true);

    // Untick Track Audio Status (Voiced still on): folder mode is forced off, but the config is preserved.
    const sT = project.readSettings()!;
    expect((await project.saveSettings({ ...sT, trackAudioStatus: false })).ok).toBe(true);
    expect(project.audioFoldersEnabled()).toBe(false);
    expect(project.readSettings()?.audioFolders).toBe(true);

    // Turn Voiced off: folder mode is forced off (an un-voiced story tracks no recording status)...
    const s2 = project.readSettings()!;
    expect((await project.saveSettings({ ...s2, voiced: false, trackAudioStatus: true })).ok).toBe(true);
    expect(project.audioFoldersEnabled()).toBe(false);
    // ...but the stored audioFolders flag is preserved so flipping Voiced back on restores the setup.
    expect(project.readSettings()?.audioFolders).toBe(true);
  });

  it("persists the Estimating config, and drops it back to undefined when returned to the default (#estimating)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-est-"));
    await project.createProject(dir, "Estimating Project");

    // A fresh project reads a disabled default and stores nothing for it.
    const s = project.readSettings()!;
    expect(s.estimating).toEqual({ enabled: false, defaultLines: 20 });

    // Turn it on with a threshold, a non-default number, and a tag override (blank tags pruned).
    expect((await project.saveSettings({
      ...s, estimating: { enabled: true, thresholdStatus: "draft 1", defaultLines: 35, tagEstimates: [{ tag: "cutscene", lines: 40 }, { tag: "", lines: 5 }] },
    })).ok).toBe(true);
    expect(project.readSettings()!.estimating).toEqual({ enabled: true, thresholdStatus: "draft 1", defaultLines: 35, tagEstimates: [{ tag: "cutscene", lines: 40 }] });

    // Back to the untouched default -> the field is dropped from the file (a clean project stays clean).
    expect((await project.saveSettings({ ...s, estimating: { enabled: false, defaultLines: 20 } })).ok).toBe(true);
    expect(project.readSettings()!.estimating).toEqual({ enabled: false, defaultLines: 20 });
  });

  it("Save As (duplicateTo) copies the authoring source but skips audio + build output", async () => {
    const root = mkdtempSync(join(tmpdir(), "pp-saveas-"));
    await project.createProject(root, "SaveAs Source");
    // Point the config at an audio root folder + a build bundle pinned INSIDE the project.
    const s = project.readSettings()!;
    expect((await project.saveSettings({
      ...s, voiced: true, audioFolders: true, audioRoot: "audio",
      buildBundle: "dist/game.patterc",
    })).ok).toBe(true);
    // Drop derived files where that config says they live (audio takes + the compiled bundle).
    mkdirSync(join(root, "audio"), { recursive: true }); writeFileSync(join(root, "audio", "L1.wav"), "wav");
    mkdirSync(join(root, "dist"), { recursive: true }); writeFileSync(join(root, "dist", "game.patterc"), "bundle");

    const dest = join(dirname(root), "SaveAs Copy.patter");
    await project.duplicateTo(dest);

    // Derived output is skipped...
    expect(existsSync(join(dest, "audio"))).toBe(false);
    expect(existsSync(join(dest, "dist"))).toBe(false);
    // ...but the authoring source travels: the copy is a valid, openable project.
    const copy = project.openProject(dest);
    expect(copy.scenes.length).toBeGreaterThan(0);
  });

  it("persists the spell-check ignore list + dictionary toggle/language, distinctly from the word list (#177)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-spell-"));
    await project.createProject(dir, "Spell Project");

    // "Add to dictionary" and "Ignore" land in SEPARATE lists.
    expect((await project.addDictionaryWord("Eldoria")).words).toEqual(["Eldoria"]);
    const ig = await project.addIgnoreWord("teh");
    expect(ig.ignore).toEqual(["teh"]);
    expect((await project.addIgnoreWord("teh")).ignore).toEqual(["teh"]); // idempotent

    // Review ▸ Spelling: flip off + switch language; both persist.
    const set = await project.setDictionary({ enabled: false, language: "en-GB" });
    expect(set.dictionary).toMatchObject({ enabled: false, language: "en-GB", words: ["Eldoria"], ignore: ["teh"] });

    // Reopen from disk: the settings DTO carries the word list, the ignore list, and the off/language state.
    project.openProject(dir);
    const s = project.readSettings()!;
    expect(s.dictionaryWords).toEqual(["Eldoria"]);
    expect(s.dictionaryIgnore).toEqual(["teh"]);
    expect(s.dictionaryEnabled).toBe(false);
    expect(s.dictionaryLanguage).toBe("en-GB");

    // A settings save preserves the ignore list (it round-trips through the DTO, not dropped).
    expect((await project.saveSettings(s)).ok).toBe(true);
    project.openProject(dir);
    expect(project.readSettings()?.dictionaryIgnore).toEqual(["teh"]);
  });

  it("Build Bundle compiles to the sibling patter-dist/ default; Build settings can repoint it (#178/#179)", async () => {
    const base = mkdtempSync(join(tmpdir(), "pp-build-"));
    const dir = join(base, "Build Me.patter"); // a .patter PACKAGE; the build must land OUTSIDE it
    await project.createProject(dir, "Build Me");

    // The Build tab shows where the bundle lands - the sibling patter-dist/ default until repointed.
    expect(project.readSettings()?.buildBundle).toBe("../patter-dist/build_me.patterc");

    // Build Bundle writes the compiled .patterc to a SIBLING folder (not inside the package).
    const res = await project.buildBundle();
    expect(res.ok).toBe(true);
    expect(res.path).toBe(join(base, "patter-dist", "build_me.patterc"));
    expect(existsSync(res.path!)).toBe(true);
    expect(readFileSync(res.path!, "utf8")).toContain("patter/bundle"); // a real compiled bundle

    // Repoint the output via Project Settings -> Build, then rebuild there.
    const s = project.readSettings()!;
    expect((await project.saveSettings({ ...s, buildBundle: "out/game.patterc" })).ok).toBe(true);
    expect(project.readSettings()?.buildBundle).toBe("out/game.patterc");
    const res2 = await project.buildBundle();
    expect(res2.path).toBe(join(dir, "out", "game.patterc"));
    expect(existsSync(join(dir, "out", "game.patterc"))).toBe(true);

    // Switch to IDs-only localisation: the bundle ships NO strings (the game localises beat IDs) and the
    // single .patterc is self-contained - no sibling JSON files (#183/#194).
    const s2 = project.readSettings()!;
    expect((await project.saveSettings({ ...s2, buildLocalisation: "ids" })).ok).toBe(true);
    expect(project.readSettings()?.buildLocalisation).toBe("ids");
    const res3 = await project.buildBundle();
    const built = JSON.parse(readFileSync(res3.path!, "utf8")) as { localisation?: { mode: string }; strings: object };
    expect(built.localisation?.mode).toBe("ids");
    expect(built.strings).toEqual({});                               // no strings in the .patterc
    expect(existsSync(join(dir, "out", "game.en.json"))).toBe(false); // no sibling locale files
  });

  it("a scene's first save creates its authoring shard, and validate does not call that 'not in project'", async () => {
    // Open a project that has no authoring folder yet (one generated by another tool, say), edit a line,
    // save. The edit trail creates authoring/<scene>.patterx through the save itself. The in-memory model
    // must learn of that file (it used to know only the authoring-field writes), and the not-in-project
    // check must judge by folder, not by what the model happens to hold (the Hamlet demo, 2026-09-03).
    const dir = mkdtempSync(join(tmpdir(), "pp-first-save-"));
    const opened = await project.createProject(dir, "First Save");
    project.openProject(dir);
    const sceneId = opened.scenes[0]!.id;
    expect(existsSync(join(dir, "authoring"))).toBe(false);
    expect(project.validate().problems.filter((p) => p.category === "not-in-project")).toEqual([]);
    const src = project.readScene(sceneId);
    const loc = src.locSource.replace(/"([^"\n]{3,})"/, '"$1 (edited)"'); // change one source string
    expect(loc).not.toBe(src.locSource);
    expect((await project.saveScene(sceneId, src.flowSource, loc, "Ian Thomas")).ok).toBe(true);
    expect(existsSync(join(dir, "authoring", "start.patterx"))).toBe(true);
    expect(project.validate().problems.filter((p) => p.category === "not-in-project")).toEqual([]);
  });

  it("Open Recent over an open project leaves the NEW project loaded (the shell closes the old one after)", async () => {
    // The shell's session opens the replacement first and only then hands the app's close hook the
    // OUTGOING session, so a failed open leaves the current project alone. A hook that tore down module
    // state on every call wiped the project that had just opened: hydrate() answered null and the nav
    // kept the one landing scene (2026-09-03). The hook below is the one index.ts has.
    const dir = mkdtempSync(join(tmpdir(), "pp-openover-"));
    await project.createProject(dir, "Second");
    const session = createProjectSession<OpenedProject, { root: string }>({
      store: { get: () => ({ recents: [] }), touchProject: () => {}, forgetProject: () => {}, clearLastProject: () => {} },
      close: (ending) => { if (project.isCurrent(ending)) project.closeProject(); },
      open: (path) => { const p = project.openProject(path); return { session: p, root: p.root, name: p.name, reply: { root: p.root } }; },
    });
    session.openAt(TAVERN);
    expect(project.hydrate()?.sceneIds.length ?? 0).toBeGreaterThan(1);
    session.openAt(dir);                                   // Open Recent while the tavern is open
    expect(project.hydrate()?.name).toBe("Second");
    session.openAt(dir);                                   // the SAME project over itself: identity, not root
    expect(project.hydrate()?.name).toBe("Second");
    session.closeCurrent();                                // File > Close still lets go for real
    expect(project.hydrate()).toBeNull();
    expect(project.currentRoot()).toBeNull();
  });

  it("a problem says which scene its node is in, so Go to issue can switch scenes first", async () => {
    // An empty snippet in a scene OTHER than the open one: the bar showed "This snippet is empty" and
    // "Go to issue" did nothing, because the surface reveals only within the open scene (the Hamlet
    // demo, 2026-09-03). The problem now carries its scene.
    const dir = mkdtempSync(join(tmpdir(), "pp-problem-scene-"));
    const opened = await project.createProject(dir, "Where");
    project.openProject(dir);
    const made = await project.createScene("Elsewhere");
    expect(made.ok).toBe(true);
    const far = made.sceneId!;
    const flow = `{ schema: "patter/flow@0", scene: { id: "${far}", type: "scene", name: "Elsewhere", blocks: [
      { id: "blk_far", type: "block", name: "Far", children: [ { id: "sn_hollow", type: "snippet", beats: [] } ] } ] } }`;
    const loc = `{ schema: "patter/strings@0", scene: "${far}", locale: "en", default: true, strings: {} }`;
    expect((await project.saveScene(far, flow, loc)).ok).toBe(true);
    // (A bare empty snippet is pruned on save, so the block itself reads as empty; either way the
    // problem is in the far scene and must say so.)
    const there = project.validate().problems.filter((p) => p.nodeId === "sn_hollow" || p.nodeId === "blk_far");
    expect(there.length).toBeGreaterThan(0);
    for (const p of there) expect(p.sceneId).toBe(far);
    expect(far).not.toBe(opened.scenes[0]!.id);
  });

  it("validates the tavern example (problems panel feed)", () => {
    project.openProject(TAVERN);
    const dto = project.validate();
    expect(dto.ok).toBe(true);          // the curated example is clean
    expect(Array.isArray(dto.problems)).toBe(true);
  });

  it("records the chosen VCS at create, and switching it in settings re-emits the config", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-vcs-"));
    await project.createProject(dir, "VCS Project", "perforce");
    expect(project.readSettings()?.vcs).toBe("perforce");
    expect(existsSync(join(dir, ".gitattributes"))).toBe(false); // perforce gets no .gitattributes

    const s = project.readSettings()!;
    const res = await project.saveSettings({ ...s, vcs: "git" });
    expect(res.ok).toBe(true);
    expect(project.readSettings()?.vcs).toBe("git");
    expect(existsSync(join(dir, ".gitattributes"))).toBe(true); // switching to git re-emits its config
  });

  it("switching VCS removes the previous system's now-orphaned config files (#153)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-vcs-orphan-"));
    await project.createProject(dir, "Orphans", "git");
    expect(existsSync(join(dir, ".gitattributes"))).toBe(true);
    expect(existsSync(join(dir, ".gitignore"))).toBe(true);

    const s = project.readSettings()!;
    expect((await project.saveSettings({ ...s, vcs: "perforce" })).ok).toBe(true);
    expect(existsSync(join(dir, ".gitattributes"))).toBe(false); // git-only hygiene cleaned up on switch
    expect(existsSync(join(dir, ".gitignore"))).toBe(false);
    expect(existsSync(join(dir, ".p4ignore"))).toBe(true);       // the new system's ignore is emitted
    expect(existsSync(join(dir, "vcs-setup.md"))).toBe(true);    // the shared doc is kept, not orphaned

    // And switching to "none" clears the remaining VCS-specific files too.
    const s2 = project.readSettings()!;
    expect((await project.saveSettings({ ...s2, vcs: "none" })).ok).toBe(true);
    expect(existsSync(join(dir, ".p4ignore"))).toBe(false);
    expect(existsSync(join(dir, "vcs-setup.md"))).toBe(true);    // doc still kept
  });

  it("computes the production report (spec §13) for the Production Information view", () => {
    project.openProject(TAVERN);
    const data = project.report();
    expect(data).not.toBeNull();
    expect(data!.project.name).toBe("The Tavern");
    expect(data!.scenes.length).toBeGreaterThanOrEqual(1);
    // The ladders default when the project declares none, so a view always has rungs to render.
    expect(data!.writingLadder.length).toBeGreaterThan(0);
    expect(typeof data!.totals.projectedWritten).toBe("number");
  });

  it("content search spans EVERY scene's dialogue, not just the landing one", () => {
    project.openProject(TAVERN);
    // "stranger" is dialogue in scn_tavern (L_greet = "What'll it be, stranger?"). The index used to read
    // only the FIRST loc shard, so a non-landing scene's text never matched - this guards that.
    const hits = project.searchProject("stranger");
    expect(hits.some((e) => e.kind === "beat" && e.id === "L_greet" && (e.text ?? "").includes("stranger"))).toBe(true);
    // and the other scene still matches (the merge didn't drop the first shard)
    expect(project.searchProject("thuds").some((e) => e.id === "T_street")).toBe(true);
  });

  it("resolves a `--at` launch location: beat id, block Game ID, or scene name", () => {
    project.openProject(TAVERN); // lazy: only the landing scene is parsed until a whole-project op hydrates

    // A beat id (the kind pasted out of a locale table / audio filename / runtime log) names its scene.
    expect(project.resolveLaunchLocation("L_greet")).toMatchObject({ id: "L_greet", kind: "beat", sceneId: "scn_tavern" });
    // ...and a beat in the OTHER scene resolves too - the location must survive the landing-only open.
    expect(project.resolveLaunchLocation("T_street")).toMatchObject({ id: "T_street", kind: "beat", sceneId: "scn_street" });

    // A block by its Game ID (derived from the name "Outside" when none is declared).
    expect(project.resolveLaunchLocation("outside")).toMatchObject({ id: "out", kind: "block", sceneId: "scn_street" });

    // A scene by name (case-insensitive) and by its derived Game ID. `kind: "scene"` is what tells the
    // launcher to open the scene with the caret at the top rather than revealing a node.
    expect(project.resolveLaunchLocation("the street")).toMatchObject({ id: "scn_street", kind: "scene" });
    expect(project.resolveLaunchLocation("the-street")).toMatchObject({ id: "scn_street", kind: "scene" });

    // Nothing matches -> null, so the launcher opens the project where it normally would.
    expect(project.resolveLaunchLocation("no-such-node")).toBeNull();
    expect(project.resolveLaunchLocation("   ")).toBeNull();
  });

  it("search floats the caret's scene above other scenes (focus)", () => {
    project.openProject(TAVERN);
    const here = project.searchProject("stranger").find((e) => e.id === "L_greet")?.sceneId; // L_greet's scene
    expect(here).toBeTruthy();
    // "tavern" matches in both scenes; with focus on L_greet's scene, its hits must all precede the other's.
    const hits = project.searchProject("tavern", { sceneId: here! });
    const firstOther = hits.findIndex((e) => e.sceneId !== here);
    const lastHere = hits.map((e) => e.sceneId).lastIndexOf(here!);
    expect(hits.some((e) => e.sceneId !== here)).toBe(true); // other scenes still appear
    expect(lastHere).toBeLessThan(firstOther);               // ...after every current-scene hit
  });

  it("creates a new scene: fresh shards, de-collided filename, immediately editable and playable", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-newscene-"));
    await project.createProject(dir, "Grows");

    const res = await project.createScene("The Docks");
    expect(res.ok).toBe(true);
    expect(res.project!.scenes.some((s) => s.id === res.sceneId && s.name === "The Docks")).toBe(true);
    expect(project.readScene(res.sceneId!).flowSource.length).toBeGreaterThan(0); // shards readable at once
    project.startPlay(res.sceneId!);
    expect(["choice", "end"]).toContain(project.playToStop().stop); // the scaffold plays

    // A name that slugs onto an existing file must NOT overwrite it: the stem de-collides.
    const dup = await project.createScene("Start"); // the scaffold scene is scenes/start.patterflow
    expect(dup.ok).toBe(true);
    expect(existsSync(join(dir, "scenes", "start-2.patterflow"))).toBe(true);
    expect(readFileSync(join(dir, "scenes", "start.patterflow"), "utf8")).not.toContain(dup.sceneId!);

    // A blank name is refused.
    expect((await project.createScene("   ")).ok).toBe(false);
  });

  it("publish-for-web keeps the writer's harness across republishes, refreshing only the story", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-webpub-"));
    await project.createProject(dir, "Webby");
    const site = join(dir, "site");

    const first = await project.publishWebTo(site);
    expect(first.ok).toBe(true);
    expect(first.kept).toEqual([]); // fresh folder: everything written
    for (const f of ["index.html", "style.css", "patterplay.js", "story.js"]) expect(existsSync(join(site, f))).toBe(true);

    // The writer customises the harness; a republish must leave it alone but refresh the story.
    writeFileSync(join(site, "index.html"), "<!-- mine now -->");
    writeFileSync(join(site, "story.js"), "stale");
    const again = await project.publishWebTo(site);
    expect(again.ok).toBe(true);
    expect(again.kept).toEqual(["index.html", "style.css"]);
    expect(readFileSync(join(site, "index.html"), "utf8")).toBe("<!-- mine now -->");
    expect(readFileSync(join(site, "story.js"), "utf8").startsWith("window.PATTER_BUNDLE=")).toBe(true);
  });

  it("deletes a scene: every shard gone, start/sceneOrder cleaned, the last scene refused", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-delscene-"));
    await project.createProject(dir, "Shrinks");
    const created = await project.createScene("Doomed");
    const id = created.sceneId!;

    // A hand-added second-locale shard must go with the scene (delete covers EVERY locale).
    mkdirSync(join(dir, "loc", "fr"), { recursive: true });
    writeFileSync(join(dir, "loc", "fr", "doomed.patterloc"), canonicalStringify({ schema: "patter/strings@0", scene: id, locale: "fr", strings: {} }));
    // Point start + the authored order at it, so the cleanup paths are exercised.
    await project.setStart({ scene: id });
    await project.reorderScenes([id, ...loadProject(dir).scenes.map((s) => s.id).filter((x) => x !== id)]);
    project.openProject(dir); project.hydrate(); // re-open so the hand-added shard is in the model

    const res = await project.deleteScene(id);
    expect(res.ok).toBe(true);
    expect(res.project!.scenes.some((s) => s.id === id)).toBe(false);
    expect(existsSync(join(dir, "scenes", "doomed.patterflow"))).toBe(false);
    expect(existsSync(join(dir, "loc", "en", "doomed.patterloc"))).toBe(false);
    expect(existsSync(join(dir, "loc", "fr", "doomed.patterloc"))).toBe(false);
    const proj = loadProject(dir).project;
    expect(proj.start).toBeUndefined();                       // pointed at the deleted scene -> cleared
    expect(proj.sceneOrder ?? []).not.toContain(id);          // dropped from the authored order

    // One scene left now: deletion is refused.
    const last = loadProject(dir).scenes[0]!.id;
    expect((await project.deleteScene(last)).ok).toBe(false);
  });

  it("sceneDeleteInfo names the scenes that refer to the doomed one", () => {
    project.openProject(TAVERN); project.hydrate();
    const street = loadProject(TAVERN).scenes.find((s) => s.id === "scn_street")!;
    const info = project.sceneDeleteInfo(street.id)!;
    expect(info.lastScene).toBe(false);
    // The tavern jumps into the street (fixture fact), so it must be listed by name.
    const tavern = info.referrers.find((r) => r.sceneId === "scn_tavern");
    expect(tavern).toBeTruthy();
    expect(tavern!.jumps).toBeGreaterThanOrEqual(1);
    // The street is literally scaffold-shaped (one text beat), so it reads as untouched - the
    // renderer still confirms because it IS referenced. The tavern, with real content, does not.
    expect(info.untouched).toBe(true);
    expect(project.sceneDeleteInfo("scn_tavern")!.untouched).toBe(false);
  });

  it("persists the nav's scene order and re-applies it on reopen", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "pp-order-")), "tavern.patter");
    cpSync(TAVERN, dir, { recursive: true });
    project.openProject(dir); project.hydrate();
    const all = loadProject(dir).scenes.map((s) => s.id);
    expect(all.length).toBeGreaterThan(1);

    // A stale list (wrong ids) is refused rather than silently dropping scenes.
    const bad = await project.reorderScenes(["not-a-scene", ...all.slice(1)]);
    expect(bad.ok).toBe(false);

    // A real permutation persists to the .patterproj and reorders the summary immediately...
    const flipped = [...all].reverse();
    const res = await project.reorderScenes(flipped);
    expect(res.ok).toBe(true);
    expect(res.project!.sceneIds).toEqual(flipped);
    // ...and a cold load applies it again (unlisted-scene fallback covered by the ops unit tests).
    expect(loadProject(dir).scenes.map((s) => s.id)).toEqual(flipped);
  });

  it("status browse lists line/text beats at a status; unset reads as the lowest rung (#205)", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "pp-statusbrowse-")), "tavern.patter");
    cpSync(TAVERN, dir, { recursive: true });
    project.openProject(dir); project.hydrate();
    const greet = project.searchProject("stranger").find((e) => e.id === "L_greet"); // a dialogue line
    expect(greet).toBeTruthy();
    const lowest = project.report()!.writingLadder[0]!;
    const target = project.report()!.writingLadder.find((n) => n !== lowest)!;

    // unset -> reads as the lowest rung. A choice prompt (C_*) is a real line/text beat (the choice text),
    // so its status is tracked and browsable like any other line; only game events are never listed.
    expect(project.linesByStatus(lowest, "writing").some((e) => e.id === "L_greet")).toBe(true);
    expect(project.linesByStatus(lowest, "writing").some((e) => e.id === "C_secret")).toBe(true); // a choice prompt
    // set a non-lowest rung -> it leaves the lowest browse for that one (model stays current after save)
    expect((await project.saveSceneWriting(greet!.sceneId, { L_greet: target })).ok).toBe(true);
    expect(project.linesByStatus(lowest, "writing").some((e) => e.id === "L_greet")).toBe(false);
    expect(project.linesByStatus(target, "writing").some((e) => e.id === "L_greet")).toBe(true);
  });

  it("the production report reflects a writing-status edit without a reopen (in-memory model stays current)", async () => {
    // A WRITABLE copy of the frozen fixture (this test saves into it).
    const dir = join(mkdtempSync(join(tmpdir(), "pp-wstat-")), "tavern.patter");
    cpSync(TAVERN, dir, { recursive: true });
    const opened = project.openProject(dir);
    project.hydrate(); // fully hydrate, so report()'s ensureHydrated is a no-op (the path the bug hid in)

    // A real line / text beat id (the unit the report tallies by) + the scene it lives in.
    const lp = loadProject(dir);
    let beatId: string | undefined;
    let sceneId: string | undefined;
    for (const sc of lp.scenes) for (const blk of sc.blocks)
      walkNodes(blk.children, (n) => {
        const node = n as { type: string; beats?: { id: string; kind: string }[] };
        if (!beatId && node.type === "snippet")
          for (const b of node.beats ?? []) if (!beatId && (b.kind === "line" || b.kind === "text")) { beatId = b.id; sceneId = sc.id; }
      });
    expect(beatId).toBeTruthy();
    expect(sceneId).toBeTruthy();

    const before = project.report()!;
    const stub = before.writingLadder[0]!;
    const target = before.writingLadder.find((n) => n !== stub)!; // any non-lowest rung
    const beforeTarget = before.totals.written.byWriting[target] ?? 0;

    expect((await project.saveSceneWriting(sceneId!, { [beatId!]: target })).ok).toBe(true);

    // Pre-fix this read a stale cached model and still showed the OLD (stub) count.
    const after = project.report()!;
    expect(after.totals.written.byWriting[target] ?? 0).toBe(beforeTarget + 1);
  });

  it("renders the production report to an xlsx buffer with a suggested filename", async () => {
    project.openProject(TAVERN);
    const out = await project.reportXlsx();
    expect(out).not.toBeNull();
    expect(out!.defaultName).toBe("The Tavern - production.xlsx");
    expect(out!.buffer.length).toBeGreaterThan(0);            // real xlsx bytes
    expect(out!.buffer.subarray(0, 2).toString("latin1")).toBe("PK"); // zip (xlsx) magic
  });

  it("interactive play: Step one beat, then advance-to-stop past a choice", () => {
    const opened = project.openProject(TAVERN);
    const sceneId = opened.scenes.find((s) => s.name === "The Tavern")?.id ?? opened.scenes[0]!.id;
    project.startPlay(sceneId);

    const first = project.playStep();                  // one beat
    expect(first.stop).not.toBe("error");
    expect(first.steps.length).toBeLessThanOrEqual(1);

    const batch = project.playToStop();                // collect the rest to the next stop
    expect(batch.stop).not.toBe("error");
    expect(batch.steps.every((s) => typeof s.id === "string")).toBe(true); // ids feed the step marker
    if (batch.stop === "choice") {
      const opt = batch.options?.find((o) => o.eligible);
      expect(opt).toBeTruthy();
      project.playChoose(opt!.id);                      // choose, then play the chosen branch
      expect(project.playToStop().stop).not.toBe("error");
    }
  });

  it("live bundle refresh: a text edit swaps strings in place, a structural edit hot-swaps, garbage goes stale", () => {
    const opened = project.openProject(TAVERN);
    const sceneId = opened.scenes.find((s) => s.name === "The Tavern")?.id ?? opened.scenes[0]!.id;
    project.startPlay(sceneId);
    expect(project.playStep().stop).not.toBe("error"); // the run is mid-flight

    const src = project.readScene(sceneId);

    // The unchanged source compiles to the identical bundle: nothing to refresh.
    project.setPlaySource({ sceneId, flow: src.flowSource, loc: src.locSource });
    expect(project.refreshPlay().kind).toBe("none");

    // A text-only edit (reword one line) swaps the string tables in place: tier 1.
    const loc = parseSource(src.locSource) as { strings: Record<string, string> };
    const key = Object.keys(loc.strings)[0]!;
    loc.strings[key] = "Reworded, live.";
    project.setPlaySource({ sceneId, flow: src.flowSource, loc: canonicalStringify(loc) });
    expect(project.refreshPlay().kind).toBe("text");

    // A structural edit (a new snippet) hot-swaps the run: tier 2, and stepping keeps working.
    const flowDoc = parseSource(src.flowSource) as { scene: { blocks: Array<{ children: unknown[] }> } };
    flowDoc.scene.blocks[0]!.children.push({ id: "sn_live", type: "snippet", beats: [{ id: "L_live", kind: "text" }] });
    project.setPlaySource({ sceneId, flow: canonicalStringify(flowDoc), loc: canonicalStringify(loc) });
    const structural = project.refreshPlay();
    expect(structural.kind).toBe("structure");
    expect(structural.options).toEqual([]); // not at a choice: the tray has nothing to re-sync
    expect(project.playToStop().stop).not.toBe("error");

    // A malformed in-flight edit can't compile: the caller falls back to the freeze-until-restart path.
    project.setPlaySource({ sceneId, flow: "{ not valid", loc: canonicalStringify(loc) });
    expect(project.refreshPlay().kind).toBe("stale");
  });

  it("play locale (#195): exposes the declared locales, and a stray locale falls back to source", () => {
    const opened = project.openProject(TAVERN);
    const sceneId = opened.scenes.find((s) => s.name === "The Tavern")?.id ?? opened.scenes[0]!.id;

    const info = project.playLocaleInfo();
    expect(info.locales).toContain(info.defaultLocale); // the source language is always offered
    expect(info.locale).toBe(info.defaultLocale);       // a freshly opened project plays in its source language

    // A locale that isn't declared is ignored: the run still plays (falls back to source), never errors,
    // and the stray code never becomes the "active" one the switcher would show.
    project.setPlayLocale("zz-not-a-locale");
    project.startPlay(sceneId);
    expect(project.playToStop().stop).not.toBe("error");
    expect(project.playLocaleInfo().locale).toBe(info.defaultLocale);
  });

  it("lazy open (#171): paints the landing scene first, then hydrate() streams in the rest", () => {
    // No preferred landing -> the first scene file (scn_street) is the only one parsed in phase 1...
    const opened = project.openProject(TAVERN);
    expect(opened.scenes.map((s) => s.id)).toEqual(["scn_street"]);
    expect(project.readScene("scn_street").flowSource.length).toBeGreaterThan(0); // the landing reads without hydrating

    // ...and hydrate() finishes the parse, returning the FULL scene list (both scenes, in file order).
    const full = project.hydrate();
    expect(full?.scenes.map((s) => s.id).sort()).toEqual(["scn_street", "scn_tavern"]);
  });

  it("lazy open honours the remembered landing scene (parses it, not the first file)", () => {
    const opened = project.openProject(TAVERN, "scn_tavern");
    expect(opened.scenes.map((s) => s.id)).toEqual(["scn_tavern"]); // the remembered scene is the one painted
    expect(project.readScene("scn_tavern").flowSource.length).toBeGreaterThan(0);
  });

  it("reading a scene other than the landing one forces hydration transparently", () => {
    project.openProject(TAVERN); // lands on scn_street only
    // scn_tavern isn't in the landing shard set; readScene must hydrate the rest before serving it.
    expect(project.readScene("scn_tavern").sceneName).toBe("The Tavern");
  });

  it("sceneForPath resolves a shard to its scene id without depending on hydration state (#171)", () => {
    const loaded = loadProject(TAVERN);
    project.openProject(TAVERN); // landing-only (scn_street); scn_tavern not yet in the shard map
    // Still resolves the un-hydrated scene's flow + loc shards straight from disk.
    expect(project.sceneForPath(loaded.sceneFiles["scn_tavern"]!)).toBe("scn_tavern");
    const tavernLoc = loaded.localeFiles[loaded.locales.findIndex((l) => l.scene === "scn_tavern")];
    if (tavernLoc) expect(project.sceneForPath(tavernLoc)).toBe("scn_tavern");
    expect(project.sceneForPath(TAVERN)).toBeUndefined(); // the package root resolves to no specific scene
  });

  it("stamps the author into the .patterx edit-trail on save", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-trail-"));
    const opened = await project.createProject(dir, "Trail");
    const id = opened.scenes[0]!.id;
    const src = project.readScene(id);
    await project.saveScene(id, src.flowSource + "\n// edited\n", src.locSource, "Ian Writer"); // a real change
    // Re-load: the new authoring shard is discovered and its edit record merges in.
    const reloaded = loadProject(dir);
    const rec = reloaded.authoring.map((a) => a.edits?.[id]).find(Boolean);
    expect(rec?.by).toBe("Ian Writer");
    expect(typeof rec?.modifiedAt).toBe("string");
  });

  it("bumps a source string's modifiedAt on save, so a translated line goes stale (#loc)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-stale-"));
    for (const d of ["scenes", "loc/en", "loc/ko", "authoring"]) mkdirSync(join(dir, d), { recursive: true });
    const w = (p: string, o: unknown) => writeFileSync(join(dir, p), JSON.stringify(o));
    w("g.patterproj", { schema: "patter/project@0", project: { id: "g", name: "G" }, locales: { default: "en", all: ["en", "ko"] } });
    w("scenes/one.patterflow", { schema: "patter/flow@0", scene: { id: "s1", type: "scene", name: "S", blocks: [{ id: "b1", type: "block", name: "M", children: [
      { id: "n1", type: "snippet", beats: [{ id: "L1", kind: "line", character: "A" }], jump: { to: "END" } }] }] } });
    w("loc/en/one.patterloc", { schema: "patter/strings@0", scene: "s1", locale: "en", default: true, strings: { L1: "Hello" } });
    w("loc/ko/one.patterloc", { schema: "patter/strings@0", scene: "s1", locale: "ko", strings: { L1: "annyeong" } });
    // A Korean translation was imported back in 2020 (localisedAt on the STRING id).
    w("authoring/one.patterx", { schema: "patter/authoring@0", edits: { L1: { localisedAt: { ko: "2020-01-01T00:00:00Z" } } } });

    project.openProject(dir);
    const src = project.readScene("s1");
    // Baseline: source unchanged since the import, so the Korean line is NOT stale.
    expect(extractLoc(loadProject(dir), { locale: "ko" }).entries.find((e) => e.id === "L1")!.stale).toBe(false);

    // Edit the SOURCE text of L1 and save.
    const newLoc = src.locSource.replace("Hello", "Hello, world");
    expect(newLoc).not.toBe(src.locSource);
    expect((await project.saveScene("s1", src.flowSource, newLoc, "Ian")).ok).toBe(true);

    const reloaded = loadProject(dir);
    // The per-STRING modifiedAt is stamped (not just the scene-level trail)...
    expect(typeof reloaded.authoring.map((a) => a.edits?.["L1"]?.modifiedAt).find(Boolean)).toBe("string");
    // ...so the Korean line now reads STALE (source changed after the 2020 import).
    expect(extractLoc(reloaded, { locale: "ko" }).entries.find((e) => e.id === "L1")!.stale).toBe(true);
  });

  it("an unchanged saveScene is a no-op - shards and the .patterx edit-trail are left untouched", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-nosave-"));
    const opened = await project.createProject(dir, "NoSave");
    const id = opened.scenes[0]!.id;
    const src = project.readScene(id);

    // A first CHANGED save lays down the edit-trail stamp.
    const edited = src.flowSource + "\n// edited\n";
    expect((await project.saveScene(id, edited, src.locSource, "Ian")).ok).toBe(true);
    const stamp1 = loadProject(dir).authoring.map((a) => a.edits?.[id]).find(Boolean)!.modifiedAt;

    // Saving the SAME content again (now matching disk) must be a no-op: still ok, but no second stamp.
    expect((await project.saveScene(id, edited, src.locSource, "Ian")).ok).toBe(true);
    const stamp2 = loadProject(dir).authoring.map((a) => a.edits?.[id]).find(Boolean)!.modifiedAt;
    expect(stamp2).toBe(stamp1); // modifiedAt NOT bumped by the unchanged save

    // And a save that DOES change the content stamps a fresh trail again.
    expect((await project.saveScene(id, edited + "// more\n", src.locSource, "Ian")).ok).toBe(true);
    expect(project.readScene(id).flowSource).toContain("// more");
  });

  it("round-trips threaded comments through the authoring shard, prunes empties, keeps docs (#148)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-cmt-"));
    const opened = await project.createProject(dir, "Comments");
    const id = opened.scenes[0]!.id;

    // A documentation note first, so we can prove comments MERGE over (don't clobber) the rest.
    await project.saveSceneDocs(id, { beat1: [{ type: "writing", text: "tighten" }] });

    const save = await project.saveSceneComments(id, [
      { id: "c1", anchor: "beat1", range: { from: 4, to: 9, quote: "warm" }, messages: [{ author: "Ian", ts: "2026-06-16T09:00:00.000Z", body: "Warmer here?" }] },
      { id: "c2", anchor: "beat2", resolved: true, messages: [{ author: "Bo", ts: "2026-06-16T10:00:00.000Z", body: "done" }] },
    ]);
    expect(save.ok).toBe(true);

    const back = project.readSceneComments(id);
    expect(back.length).toBe(2);
    expect(back.find((c) => c.id === "c2")?.resolved).toBe(true);
    expect(back.find((c) => c.id === "c1")?.messages[0]?.author).toBe("Ian");
    expect(back.find((c) => c.id === "c1")?.range).toEqual({ from: 4, to: 9, quote: "warm" }); // sub-text range survives
    expect(project.readSceneDocs(id)["beat1"]?.length).toBe(1); // docs survived the comment write

    // A thread whose only message is blank is pruned, so a cancelled "add comment" leaves no trace.
    await project.saveSceneComments(id, [{ id: "c3", anchor: "b", messages: [{ author: "Ian", ts: "t", body: "   " }] }]);
    expect(project.readSceneComments(id).length).toBe(0);
  });

  it("keeps a TOMBSTONE through a save, and drops the thread when only tombstones are left", async () => {
    // A withdrawn message keeps its author and timestamp and loses its words, so the
    // plain "no body, prune it" rule would have erased every deletion on the way to
    // disk: correct in the window, gone on the next open. Silent data loss, and the
    // reason the delete verb could not be wired until this existed.
    const dir = mkdtempSync(join(tmpdir(), "pp-tomb-"));
    const opened = await project.createProject(dir, "Tombstones");
    const id = opened.scenes[0]!.id;

    await project.saveSceneComments(id, [{
      id: "t1", anchor: "beat1", messages: [
        { author: "Ian", ts: "2026-08-16T09:00:00.000Z", body: "", deleted: true },
        { author: "Bo", ts: "2026-08-16T09:05:00.000Z", body: "Still stands though." },
      ],
    }]);

    const back = project.readSceneComments(id);
    expect(back.length).toBe(1);
    expect(back[0]?.messages.length).toBe(2);           // the turn in the conversation survives
    expect(back[0]?.messages[0]?.deleted).toBe(true);
    expect(back[0]?.messages[0]?.body).toBe("");        // and "deleted" means gone from the file
    expect(back[0]?.messages[1]?.body).toBe("Still stands though.");

    // Withdraw the reply too: nothing readable is left, so the whole thread goes
    // rather than leaving tombstones nobody can clear.
    await project.saveSceneComments(id, [{
      id: "t1", anchor: "beat1", messages: [
        { author: "Ian", ts: "2026-08-16T09:00:00.000Z", body: "", deleted: true },
        { author: "Bo", ts: "2026-08-16T09:05:00.000Z", body: "", deleted: true },
      ],
    }]);
    expect(project.readSceneComments(id).length).toBe(0);

    // An ordinary empty message is still pruned: the exception is for tombstones,
    // not for anything blank.
    await project.saveSceneComments(id, [{
      id: "t2", anchor: "beat1", messages: [
        { author: "Ian", ts: "t", body: "  " },
        { author: "Bo", ts: "t", body: "real" },
      ],
    }]);
    expect(project.readSceneComments(id)[0]?.messages.length).toBe(1);
  });

  it("round-trips rewrite suggestions through the authoring shard, prunes empties, keeps comments", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-sg-"));
    const opened = await project.createProject(dir, "Suggestions");
    const id = opened.scenes[0]!.id;

    // A comment first, so we can prove suggestions MERGE over (don't clobber) the rest of the shard.
    await project.saveSceneComments(id, [{ id: "c1", anchor: "beat1", messages: [{ author: "Ian", ts: "t", body: "hi" }] }]);

    const save = await project.saveSceneSuggestions(id, [
      { id: "s1", anchor: "beat1", baseline: "Old line", proposed: "New line", author: "Bo", ts: "2026-06-17T09:00:00.000Z" },
      { id: "s2", anchor: "beat2", baseline: "x", proposed: "y", author: "Ian", ts: "2026-06-17T10:00:00.000Z", resolved: true, outcome: "accepted" },
    ]);
    expect(save.ok).toBe(true);

    const back = project.readSceneSuggestions(id);
    expect(back.length).toBe(2);
    expect(back.find((s) => s.id === "s1")?.proposed).toBe("New line");
    expect(back.find((s) => s.id === "s1")?.baseline).toBe("Old line");
    expect(back.find((s) => s.id === "s2")?.outcome).toBe("accepted");
    expect(project.readSceneComments(id).length).toBe(1); // comments survived the suggestion write

    // A proposal with no proposed text is pruned, so a cancelled "Suggest rewrite" leaves no trace.
    await project.saveSceneSuggestions(id, [{ id: "s3", anchor: "b", baseline: "a", proposed: "  ", author: "Ian", ts: "t" }]);
    expect(project.readSceneSuggestions(id).length).toBe(0);
  });

  it("round-trips per-beat writing status through the authoring shard, merges, drops when empty (#196)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-ws-"));
    const opened = await project.createProject(dir, "WritingStatus");
    const id = opened.scenes[0]!.id;

    // A comment first, so we can prove the writing map MERGES over (doesn't clobber) the rest of the shard.
    await project.saveSceneComments(id, [{ id: "c1", anchor: "beat1", messages: [{ author: "Ian", ts: "t", body: "hi" }] }]);

    const save = await project.saveSceneWriting(id, { beat1: "draft 1", beat2: "final" });
    expect(save.ok).toBe(true);

    const back = project.readSceneWriting(id);
    expect(back).toEqual({ beat1: "draft 1", beat2: "final" });
    expect(project.readSceneComments(id).length).toBe(1); // comments survived the writing write

    // Clearing every beat (an empty / blank map) drops the field, leaving no trace.
    await project.saveSceneWriting(id, { beat1: "" });
    expect(project.readSceneWriting(id)).toEqual({});
  });

  it("reviewFeedback gathers ACTIVE comments + suggestions across the script, excluding resolved", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-rev-"));
    const opened = await project.createProject(dir, "Review");
    const id = opened.scenes[0]!.id;

    await project.saveSceneComments(id, [
      { id: "c-active", anchor: "beat1", messages: [{ author: "Ian", ts: "t", body: "Active comment" }] },
      { id: "c-done", anchor: "beat2", resolved: true, messages: [{ author: "Bo", ts: "t", body: "Resolved comment" }] },
    ]);
    await project.saveSceneSuggestions(id, [
      { id: "s-active", anchor: "beat3", baseline: "x", proposed: "Active rewrite", author: "Bo", ts: "t" },
      { id: "s-done", anchor: "beat4", baseline: "y", proposed: "Done rewrite", author: "Ian", ts: "t", resolved: true, outcome: "accepted" },
    ]);

    const items = project.reviewFeedback();
    // Both kinds present; resolved of EACH kind excluded.
    expect(items.map((i) => i.refId).sort()).toEqual(["c-active", "s-active"]);
    expect(items.find((i) => i.kind === "comment")?.refId).toBe("c-active");
    expect(items.find((i) => i.kind === "suggestion")?.refId).toBe("s-active");
    // The comment write and the suggestion write coexist in the one shard (neither clobbers the other).
    expect(project.readSceneComments(id).length).toBe(2);
    expect(project.readSceneSuggestions(id).length).toBe(2);

    // The "Show Resolved" scope pulls each kind's archived items into the walk, marked resolved, INDEPENDENTLY.
    const withComments = project.reviewFeedback({ resolvedComments: true });
    expect(withComments.map((i) => i.refId).sort()).toEqual(["c-active", "c-done", "s-active"]);
    expect(withComments.find((i) => i.refId === "c-done")?.resolved).toBe(true);
    expect(withComments.find((i) => i.refId === "s-done")).toBeUndefined(); // suggestions NOT pulled in

    const withSuggestions = project.reviewFeedback({ resolvedSuggestions: true });
    expect(withSuggestions.map((i) => i.refId).sort()).toEqual(["c-active", "s-active", "s-done"]);
    expect(withSuggestions.find((i) => i.refId === "s-done")?.resolved).toBe(true);

    const withBoth = project.reviewFeedback({ resolvedComments: true, resolvedSuggestions: true });
    expect(withBoth.map((i) => i.refId).sort()).toEqual(["c-active", "c-done", "s-active", "s-done"]);
  });

  it("sceneForPath resolves a scene shard to its scene id (file-association launch), else undefined", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-launch-"));
    const opened = await project.createProject(dir, "Launch");
    const id = opened.scenes[0]!.id;
    const loaded = loadProject(dir);

    // The scene's own shards (flow / loc) each resolve back to that scene - argv may carry any of them.
    expect(project.sceneForPath(loaded.sceneFiles[id]!)).toBe(id);
    if (loaded.localeFiles[0]) expect(project.sceneForPath(loaded.localeFiles[0])).toBe(id);
    expect(project.sceneForPath(join(dir, "scenes", "start.patterflow"))).toBe(id); // un-normalised path too

    // The project root / the .patterproj itself / an unrelated path -> no specific scene (land on last).
    expect(project.sceneForPath(dir)).toBeUndefined();
    expect(project.sceneForPath(loaded.projectFile)).toBeUndefined();
    expect(project.sceneForPath(join(dir, "nope.patterflow"))).toBeUndefined();
  });

  // The condition quick-fixes parse the @wildwinter/expr validator's human messages by regex, so a reword
  // (e.g. an expr-lib bump) would silently disable them. This pins both message formats end-to-end: if the
  // wording drifts, the `fix` stops attaching and this fails - turning a silent break into a red test.
  it("derives condition quick-fixes from the expr-validator messages (pins the format - audit #5)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-cfix-"));
    const opened = await project.createProject(dir, "CondFix");
    const id = opened.scenes[0]!.id;
    const flowWith = (cond: string): string => JSON.stringify({
      schema: "patter/flow@0",
      scene: { id, type: "scene", name: "S", blocks: [
        { id: "blk", type: "block", name: "Main", children: [
          { id: "sn", type: "snippet", condition: cond, beats: [{ id: "b", kind: "text" }], jump: { to: "END" } },
        ] },
      ] },
    });

    // Declare an enum property first - this closes the property namespace, so an undeclared @ref is then a
    // hard "unresolved property reference" (and gives us an enum to mis-compare against).
    const s = project.readSettings()!;
    expect((await project.saveSettings({ ...s, properties: [{ name: "mood", type: "enum", values: ["calm", "angry"] }] })).ok).toBe(true);

    // (a) An undeclared @property -> "declare-property" fix, its name pulled from the message.
    const undeclared = project.validate({ sceneId: id, flow: flowWith("@nope > 0"), loc: "" });
    expect(undeclared.problems.find((p) => p.fix?.kind === "declare-property")?.fix)
      .toMatchObject({ kind: "declare-property", name: "nope" });

    // (b) An enum compared to a value outside its set -> "pick-enum-value" fix (bad value + options parsed).
    const pick = project.validate({ sceneId: id, flow: flowWith('@mood == "furious"'), loc: "" }).problems.find((p) => p.fix?.kind === "pick-enum-value")?.fix;
    expect(pick).toMatchObject({ kind: "pick-enum-value", bad: "furious" });
    expect((pick as { options: string[] }).options).toEqual(expect.arrayContaining(["calm", "angry"]));
  });
});

// Merge Returned Patterpack: the app-layer half of the round trip. The id-keyed merge itself is
// `@patterkit/ops`' business and tested there; what matters here is the split the editor depends on -
// planning writes NOTHING (a confirmation sits between plan and commit, and cancelling must leave the
// project exactly as it was), and committing re-reads the project so the window is not left rendering
// a model that disagrees with the disk.
describe("merge returned patterpack", () => {
  /** Pack the open project to a temp file, the way Export as Patterpack does. */
  const packTo = async (file: string): Promise<string> => {
    writeFileSync(file, await project.packBytes());
    return file;
  };

  it("plans without writing, then commits and re-reads the project", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-merge-"));
    const opened = await project.createProject(dir, "Round Trip");
    const sceneId = opened.scenes[0]!.id;
    const root = project.currentRoot()!;

    // The pack we "sent", and the one that comes "back" with a line rewritten. Building theirs by
    // editing the project, packing, and putting it back keeps every id identical, which is what makes
    // this a merge rather than two unrelated projects colliding.
    const sent = await packTo(join(dir, "sent.patterpack"));
    const original = project.readScene(sceneId);
    const theirLoc = parseSource(original.locSource) as { strings: Record<string, string> };
    const key = Object.keys(theirLoc.strings)[0];
    expect(key).toBeDefined(); // a scaffold with no lines would make the whole test vacuous
    theirLoc.strings[key!] = "their rewrite";
    await project.saveScene(sceneId, original.flowSource, canonicalStringify(theirLoc));
    const returned = await packTo(join(dir, "returned.patterpack"));
    // Put our copy back to how it was before they touched it.
    await project.saveScene(sceneId, original.flowSource, original.locSource);

    const plan = await project.planPackMerge(returned, sent);
    expect("error" in plan).toBe(false);
    if ("error" in plan) return;
    expect(plan.summary.conflicts).toBe(0);
    expect(plan.writes.length).toBeGreaterThan(0);
    // One line changed: the summary says one file changed, not every file it looked at (the toast's count).
    expect(plan.summary.shards.filter((sh) => sh.changed).map((sh) => sh.path)).toEqual([expect.stringMatching(/\.patterloc$/)]);
    expect(plan.summary.shards.length).toBeGreaterThan(1);
    // The plan is the whole point of the split: nothing has changed on disk yet.
    expect(project.readScene(sceneId).locSource).toBe(original.locSource);

    const res = await project.commitPackMerge(plan);
    expect(res.ok).toBe(true);
    expect(res.project).toBeDefined();
    // Committed, AND the in-memory model was re-read rather than left stale.
    expect((parseSource(project.readScene(sceneId).locSource) as { strings: Record<string, string> }).strings[key!]).toBe("their rewrite");
    expect(project.currentRoot()).toBe(root); // a merge edits in place; it never moves the project
  });

  it("reports a conflict, keeps OUR line, and leaves a sidecar", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-merge-c-"));
    const opened = await project.createProject(dir, "Clash");
    const sceneId = opened.scenes[0]!.id;

    const sent = await packTo(join(dir, "sent.patterpack"));
    const original = project.readScene(sceneId);
    const base = parseSource(original.locSource) as { strings: Record<string, string> };
    const key = Object.keys(base.strings)[0]!;

    const theirs = parseSource(original.locSource) as { strings: Record<string, string> };
    theirs.strings[key] = "theirs";
    await project.saveScene(sceneId, original.flowSource, canonicalStringify(theirs));
    const returned = await packTo(join(dir, "returned.patterpack"));

    const ours = parseSource(original.locSource) as { strings: Record<string, string> };
    ours.strings[key] = "ours";
    await project.saveScene(sceneId, original.flowSource, canonicalStringify(ours));

    const plan = await project.planPackMerge(returned, sent);
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.summary.conflicts).toBe(1);
    expect(plan.sidecars).toHaveLength(1);
    // Every summary row is project-relative, because the editor reads them out to the author.
    for (const row of plan.summary.shards) expect(row.path.startsWith(dir)).toBe(false);

    expect(await project.commitPackMerge(plan)).toMatchObject({ ok: true });
    expect((parseSource(project.readScene(sceneId).locSource) as { strings: Record<string, string> }).strings[key]).toBe("ours");
    expect(plan.sidecars[0]!.path.endsWith(".patterconflict")).toBe(true);
    expect(existsSync(plan.sidecars[0]!.path)).toBe(true); // the sidecar is a real file, written like any other
  });

  it("flags a base pack from a different project, without refusing it", async () => {
    // The editor turns this into the headline of the confirmation and flips the default to Cancel, so
    // the summary has to carry it. Warning, not refusal: the writes are still planned.
    const dir = mkdtempSync(join(tmpdir(), "pp-merge-x-"));
    const opened = await project.createProject(dir, "Ours");
    const sceneId = opened.scenes[0]!.id;
    const ourRoot = project.currentRoot()!; // createProject roots the project AT dir, not in a child
    const sent = await packTo(join(dir, "sent.patterpack"));

    // A pack from an entirely different project, built the same way so only the id differs.
    const other = mkdtempSync(join(tmpdir(), "pp-merge-y-"));
    await project.createProject(other, "Theirs");
    const strangerPack = await packTo(join(other, "stranger.patterpack"));

    // Back to ours, so the merge targets the project we started with.
    project.openProject(ourRoot);
    // Without this the test could be "merging into the stranger", where a mismatch would be expected
    // for entirely the wrong reason.
    expect(project.currentRoot()).toBe(ourRoot);
    expect(project.readScene(sceneId).flowSource.length).toBeGreaterThan(0);

    const plan = await project.planPackMerge(strangerPack, sent);
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.summary.provenance.ok).toBe(false);
    // The ids must reach the dialog, not just the verdict: naming which file is the odd one out is the
    // only part the author can act on.
    expect(plan.summary.provenance.base).toBe(plan.summary.provenance.target); // ours is the ancestor
    expect(plan.summary.provenance.returned).not.toBe(plan.summary.provenance.target);
    expect(plan.writes.length).toBeGreaterThan(0); // planned anyway; the author decides
  });

  it("reports a pack it cannot read as an error rather than throwing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pp-merge-bad-"));
    await project.createProject(dir, "Bad Pack");
    const sent = await packTo(join(dir, "sent.patterpack"));
    const junk = join(dir, "junk.patterpack");
    writeFileSync(junk, "this is not a zip");
    const plan = await project.planPackMerge(junk, sent);
    expect("error" in plan).toBe(true);
  });
});

// Another engine's scope in a Patter line. The play window runs Patter on its own, so a line naming
// @story that the project never declared is refused as the flow opens, with a way out: declare it
// under World properties, and Patter backs it with the declared defaults. Declared, it also joins
// the editors' properties, and its token the editors' parser.
describe("a line that names another engine's scope", () => {
  it("is refused in the play window until the project declares it, then plays", async () => {
    const opened = await project.createProject(mkdtempSync(join(tmpdir(), "pp-story-")), "Story");
    const sceneId = opened.scenes[0]!.id;
    const src = project.readScene(sceneId);
    const flow = parseSource(src.flowSource) as { scene: { blocks: { children: Record<string, unknown>[] }[] } };
    flow.scene.blocks[0]!.children[0]!["condition"] = "@story.act >= 2";
    expect((await project.saveScene(sceneId, canonicalStringify(flow), src.locSource)).ok).toBe(true);

    project.startPlay(sceneId);
    const refused = project.playToStop();
    expect(refused.stop).toBe("error");
    expect(refused.error).toMatch(/^This project names @story, which the Storylet Engine provides\. To play it here, share scopes with the Storylet Engine \(File > Share Scopes with Other Tools\), or declare @story in Project Settings > Game scopes/);
    expect(refused.error).toContain("this content names @story, which no engine on this registry registered");

    const s = project.readSettings()!;
    expect((await project.saveSettings({ ...s, scopeRegistry: { version: 1, scopes: [
      { token: "story", declarations: [{ name: "act", type: "number", default: 2 }] },
    ] } })).ok).toBe(true);
    const read = project.readScene(sceneId);
    expect(read.hostScopes).toEqual(["story"]);
    expect(read.properties).toContainEqual({ scope: "story", name: "act", type: "number" });

    project.startPlay(sceneId);
    expect(["choice", "end"]).toContain(project.playToStop().stop);
  });

  it("leaves any other failure in the engine's own words", () => {
    expect(project.playRefusal("unknown scene \"x\"")).toBe("unknown scene \"x\"");
  });
});

// The same line in a game that shares its scopes (patterkit/design/shared-scopes.md). A `game-scopes/`
// folder above the project holds the Storylet Engine's file and the game's own. The editors take the
// folder's properties (who declares each in the tip, the shared file winning over the project's copy),
// the play window stands @story in from its defaults and keeps doing so across a live refresh, World
// properties write the game's file first and keep a copy in the project, and saving the properties
// keeps Patter's own file there current.
describe("a game that shares its scopes", () => {
  const storylets = {
    version: 1, owner: "Storylet Engine",
    scopes: [{ token: "story", declarations: [{ name: "act", type: "number", default: 2, purpose: "Which act the story is in" }] }],
  };
  const game = {
    version: 1, owner: "Game",
    scopes: [
      { token: "world", declarations: [{ name: "threat", type: "number", default: 3 }] },
      { token: "player", declarations: [{ name: "name", type: "string", default: "Ash" }] },
    ],
  };
  const setUp = async (files: Record<string, unknown> = { "storylets.scopes.json": storylets, "game.scopes.json": game }) => {
    const gameDir = mkdtempSync(join(tmpdir(), "pp-game-"));
    const scopes = join(gameDir, "game-scopes");
    mkdirSync(scopes);
    for (const [name, body] of Object.entries(files)) writeFileSync(join(scopes, name), JSON.stringify(body, null, 2));
    const opened = await project.createProject(join(gameDir, "story.patter"), "Story");
    const sceneId = opened.scenes[0]!.id;
    const src = project.readScene(sceneId);
    const flow = parseSource(src.flowSource) as { scene: { blocks: { children: Record<string, unknown>[] }[] } };
    flow.scene.blocks[0]!.children[0]!["condition"] = "@story.act >= 2";
    expect((await project.saveScene(sceneId, canonicalStringify(flow), src.locSource)).ok).toBe(true);
    return { gameDir, scopes, sceneId };
  };

  it("gives the editors the folder's properties, with whose they are in the tip, and every token", async () => {
    const { sceneId } = await setUp();
    const read = project.readScene(sceneId);
    expect(read.properties).toContainEqual({ scope: "story", name: "act", type: "number", purpose: "Storylet Engine: Which act the story is in" });
    expect(read.properties).toContainEqual({ scope: "player", name: "name", type: "string", purpose: "Game" });
    expect(read.hostScopes).toEqual(expect.arrayContaining(["world", "player", "story"]));
  });

  it("lets the shared file win over a host scope of the same token in the editors", async () => {
    const { sceneId } = await setUp();
    const s = project.readSettings()!;
    // Write the project's copy behind the tools' backs, as a hand edit would.
    const loadedFile = join(project.currentRoot()!, "story.patterproj");
    const raw = parseSource(readFileSync(loadedFile, "utf8")) as Record<string, unknown>;
    raw["scopeRegistry"] = { version: 1, scopes: [{ token: "world", declarations: [{ name: "threat", type: "string" }] }] };
    writeFileSync(loadedFile, canonicalStringify(raw));
    project.openProject(project.currentRoot()!);
    expect(project.readScene(sceneId).properties.filter((p) => p.scope === "world")).toEqual([{ scope: "world", name: "threat", type: "number", purpose: "Game" }]);
    expect(s.worldFile).toMatch(/game-scopes[/\\]game\.scopes\.json$/);
  });

  it("plays @story in the play window, standing it in, and keeps it across a live refresh", async () => {
    const { sceneId } = await setUp();
    project.startPlay(sceneId);
    const first = project.playStep();
    expect(first.stop).not.toBe("error");

    const src = project.readScene(sceneId);
    const loc = parseSource(src.locSource) as { strings: Record<string, string> };
    loc.strings[Object.keys(loc.strings)[0]!] = "Reworded, live.";
    project.setPlaySource({ sceneId, flow: src.flowSource, loc: canonicalStringify(loc) });
    expect(project.refreshPlay().kind).toBe("text");

    const flowDoc = parseSource(src.flowSource) as { scene: { blocks: Array<{ children: unknown[] }> } };
    flowDoc.scene.blocks[0]!.children.push({ id: "sn_live", type: "snippet", condition: "@player.name == \"Ash\"", beats: [{ id: "L_live", kind: "text" }] });
    project.setPlaySource({ sceneId, flow: canonicalStringify(flowDoc), loc: canonicalStringify(loc) });
    expect(project.refreshPlay().kind).toBe("structure"); // hot-swapped on the same stand-in registry
    expect(project.playToStop().stop).not.toBe("error");
    project.setPlaySource(null);
  });

  it("names the missing file when the folder has no Storylets file", async () => {
    const { sceneId } = await setUp({ "game.scopes.json": game });
    project.startPlay(sceneId);
    const refused = project.playToStop();
    expect(refused.stop).toBe("error");
    expect(refused.error).toContain("no storylets.scopes.json: open the Storylets project in Storyletter and save");
    expect(refused.error).toContain("this content names @story, which no engine on this registry registered");
  });

  it("saves World properties to game.scopes.json first, keeps the project's copy, and keeps Patter's own file current", async () => {
    const { scopes } = await setUp();
    const s = project.readSettings()!;
    expect(s.scopeRegistry?.scopes.map((x) => x.token)).toEqual(["world"]); // the shared @world, shown for editing
    const world = { version: 1, scopes: [{ token: "world", declarations: [{ name: "threat", type: "number" as const, default: 9 }] }] };
    const res = await project.saveSettings({ ...s, scopeRegistry: world, properties: [{ name: "gold", type: "number", default: 1 }] });
    expect(res.ok).toBe(true);
    const shared = JSON.parse(readFileSync(join(scopes, "game.scopes.json"), "utf8"));
    expect(shared.scopes.map((x: { token: string }) => x.token)).toEqual(["world", "player"]);
    expect(shared.scopes[0].declarations[0].default).toBe(9);
    const projectFile = parseSource(readFileSync(join(project.currentRoot()!, "story.patterproj"), "utf8")) as { scopeRegistry?: unknown };
    expect(projectFile.scopeRegistry).toEqual(world); // the synced copy
    const patter = JSON.parse(readFileSync(join(scopes, "patter.scopes.json"), "utf8"));
    expect(patter).toEqual({ version: 1, owner: "Patter", scopes: [{ token: "patter", declarations: [{ name: "gold", type: "number", default: 1 }] }] });
    expect(project.validate().problems.filter((p) => p.category === "game-scopes")).toEqual([]);
  });

  it("packs the game's scopes, unpacks them into the new project, and a merge takes the recipient's World edit home", async () => {
    const { gameDir, scopes } = await setUp();
    const sender = project.currentRoot()!;
    const world = (n: number) => ({ version: 1, scopes: [{ token: "world", declarations: [{ name: "threat", type: "number" as const, default: n }] }] });
    expect((await project.saveSettings({ ...project.readSettings()!, scopeRegistry: world(3) })).ok).toBe(true); // the synced copy
    const sent = join(gameDir, "sent.patterpack");
    writeFileSync(sent, await project.packBytes());

    // The recipient unpacks it somewhere with no folder of its own: the snapshot comes with it.
    const dest = join(mkdtempSync(join(tmpdir(), "pp-recv-")), "story.patter");
    expect((await project.unpackTo(sent, dest)).ok).toBe(true);
    expect(readFileSync(join(dest, "game-scopes", "storylets.scopes.json"), "utf8")).toBe(JSON.stringify(storylets, null, 2));
    project.openProject(dest);
    expect(project.readSettings()!.worldFile).toBe(join(dest, "game-scopes", "game.scopes.json"));
    expect((await project.saveSettings({ ...project.readSettings()!, scopeRegistry: world(9) })).ok).toBe(true);
    const returned = join(gameDir, "returned.patterpack");
    writeFileSync(returned, await project.packBytes());

    project.openProject(sender);
    const plan = await project.planPackMerge(returned, sent);
    if ("error" in plan) throw new Error(plan.error);
    expect(plan.summary.gameScopes).toEqual({ path: join("..", "game-scopes", "game.scopes.json") }); // project-relative, for the dialog
    expect(JSON.parse(readFileSync(join(scopes, "game.scopes.json"), "utf8")).scopes[0].declarations[0].default).toBe(3); // planned, not written
    expect((await project.commitPackMerge(plan)).ok).toBe(true);
    expect(JSON.parse(readFileSync(join(scopes, "game.scopes.json"), "utf8")).scopes[0].declarations[0].default).toBe(9);
    expect(project.readSettings()!.scopeRegistry).toEqual(world(9)); // the shared file and the copy agree
    expect(existsSync(join(sender, "game-scopes"))).toBe(false); // their snapshot went nowhere
  });

  it("shares a project's scopes: creates the folder with Patter's file and the game's, and the editors pick them up", async () => {
    const gameDir = mkdtempSync(join(tmpdir(), "pp-share-"));
    mkdirSync(join(gameDir, ".git"));
    const opened = await project.createProject(join(gameDir, "story.patter"), "Story");
    const s = project.readSettings()!;
    const world = { version: 1, scopes: [{ token: "world", declarations: [{ name: "threat", type: "number" as const }] }] };
    expect((await project.saveSettings({ ...s, scopeRegistry: world })).ok).toBe(true);
    const info = project.shareScopesInfo()!;
    expect(info).toEqual({ suggested: join(gameDir, "game-scopes") });
    expect((await project.shareScopes(info.suggested)).ok).toBe(true);
    expect(JSON.parse(readFileSync(join(gameDir, "game-scopes", "game.scopes.json"), "utf8")).scopes).toEqual(world.scopes);
    expect(existsSync(join(gameDir, "game-scopes", "patter.scopes.json"))).toBe(true);
    expect(project.readSettings()!.scopeRegistry).toEqual(world); // the project keeps its copy
    expect(project.shareScopesInfo()!.shared).toBe(join(gameDir, "game-scopes"));
    expect((await project.shareScopes(info.suggested)).ok).toBe(false); // once is enough
    expect(project.readScene(opened.scenes[0]!.id).properties).toContainEqual({ scope: "world", name: "threat", type: "number", purpose: "Game" });
  });
});
