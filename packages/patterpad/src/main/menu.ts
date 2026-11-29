// The native application menu - where top-level commands live, so Patterpad "works the way people
// expect" (New/Open/Save in File, the standard Edit menu, Play in Run). Menu items don't act
// directly: they relay a command string to the renderer (webContents.send -> preload onMenu), which
// runs the same handlers as the welcome buttons. The menu is rebuilt whenever recents change so
// File > Open Recent stays current.

import { app, shell, Menu, BrowserWindow, type MenuItemConstructorOptions } from "electron";
import { DEFAULT_DOCUMENTATION_CLASSES } from "@patterkit/model";
// The suite's menu spine. Every LABEL and ACCELERATOR the family shares comes from the shell so both
// apps spell them the same; the click handlers stay Patterpad's, because the mechanism behind each is
// per app (the editor's journal over ProseMirror and the project history here, file-byte replay in Storyletter). What is hand-typed
// below is only what is this app's alone (Patterpack, scenes, spelling, notes, fonts).
import { EDIT_MENU, GO_MENU, HELP_MENU, APP_MENU, FILE_MENU, PLAY_MENU, PANE_MENU, REVIEW_MENU, PUBLISH_MENU, VIEW_MENU, namedMenuItems, recentsSubmenu, resolveClashesMenuItem } from "@wildwinter/app-shell/menu";
import type { NamedMenuItem } from "@wildwinter/app-shell/menu";
import { EXAMPLES } from "../shared/examples.js";

// The family-standard named items (About / Documentation), so this app spells them the way
// every app in the suite does. The URLs are Patterpad's; the labels are not.
const NAMED = namedMenuItems({
  appName: "Patterpad",
  docsUrl: "https://patterkit.dev/patterpad/overview/",
  suiteName: "Patterkit", // the shell's default is "Patter", the language; the site home is the suite's
  suiteDocsUrl: "https://patterkit.dev/",
});
import { manualCheckForUpdates } from "@wildwinter/app-shell/updater";
import { THEME_CHOICES } from "@wildwinter/app-shell/theme";
import type { PaneState, RecentProject, ThemePrefs } from "../shared/api.js";
import { viewMenuLabel } from "@wildwinter/app-shell/view-host";
import type { ViewOffer } from "./views.js";

const isMac = process.platform === "darwin";

const FONTS: Array<[ThemePrefs["font"], string]> = [["newsreader", "Newsreader"], ["literata", "Literata"], ["source", "Source Serif"], ["script", "Courier (script)"]];
const DOC_CLASS_LABEL: Record<string, string> = { everyone: "Everyone", vo: "Voice (VO)", loc: "Localisers", editor: "Editors" };

/** A named documentation item, rendered disabled rather than dead when the app supplied no URL: the
 *  shell's `ready` flag carries that, so no non-null assertion on `url` is needed here. */
const linkItem = (item: NamedMenuItem): MenuItemConstructorOptions => ({
  label: item.label, enabled: item.ready,
  click: () => { if (item.url) void shell.openExternal(item.url); },
});

/** Spelling submenu data: on/off, the active dictionary, and every installed dictionary (Review ▸ Spelling
 *  mirrors the Dictionary settings tab). */
export interface SpellingMenu { hasProject: boolean; enabled: boolean; language: string; dictionaries: Array<{ id: string; label: string }> }

/** What Edit ▸ Undo and Redo would take back, from the newest entry of the editor's journal ("Replace"),
 *  or nothing for a scene edit, which reads plain "Undo". */
let undoLabels: { undo?: string; redo?: string } = {};
/** Set the Undo and Redo labels; true when they changed, so the caller rebuilds the menu. */
export function setUndoLabels(labels: { undo?: string; redo?: string }): boolean {
  const next = { ...(labels.undo ? { undo: labels.undo } : {}), ...(labels.redo ? { redo: labels.redo } : {}) };
  if (next.undo === undoLabels.undo && next.redo === undoLabels.redo) return false;
  undoLabels = next;
  return true;
}

/** How many clashes a merge left in the open project: Resolve Clashes… is enabled only while there are some.
 *  Main learns it whenever the resolver's list is asked for (on open, after a merge, an undo, a decision). */
let clashCount = 0;
/** Set the clash count; true when it changed, so the caller rebuilds the menu. */
export function setClashCount(n: number): boolean {
  if (n === clashCount) return false;
  clashCount = n;
  return true;
}

/** Whether Edit ▸ Move Up and Move Down can do anything now: the renderer works it out from what has focus
 *  (a scene row moves its scene, the script moves its selection) and sends it as it changes. */
let moveEnabled = { up: false, down: false };
/** Set what Move Up / Move Down can do; true when it changed, so the caller rebuilds the menu. */
export function setMoveEnabled(next: { up: boolean; down: boolean }): boolean {
  if (next.up === moveEnabled.up && next.down === moveEnabled.down) return false;
  moveEnabled = { up: next.up, down: next.down };
  return true;
}
/** The move keys as an Electron accelerator: Ctrl+Cmd+Up on a Mac, Ctrl+Alt+Up elsewhere (the surface's
 *  `moveCombo`, with its portable "Mod" spelled out). */
export const moveAccelerator = (dir: -1 | 1, mac = isMac): string => `${mac ? "Ctrl+Cmd" : "Ctrl+Alt"}+${dir < 0 ? "Up" : "Down"}`;

/** The Window menu's view extensions: the views the open project offers, and what the items do. */
export interface ViewMenu {
  offers: readonly ViewOffer[];
  open(extension: string, view: string): void;
  /** The Extensions window, on an extension the project takes whose view isn't installed here. */
  add(extension: string): void;
  /** A view window, whose Edit ▸ Undo is the editor's. */
  isView(w: BrowserWindow | null): boolean;
}

/** The Window menu's items for the views on offer: each view by name, opening its window, or, when it isn't
 *  installed here, "<name> (not installed)…" with why, opening the Extensions window on it. Empty when there
 *  are none. */
export function viewMenuItems(views: ViewMenu | undefined): MenuItemConstructorOptions[] {
  const offers = views?.offers ?? [];
  if (!views || offers.length === 0) return [];
  return offers.map((o) => ({
    label: viewMenuLabel(o.name, o.installed),
    // Why it doesn't open: under the label where the platform shows one, and as the item's tooltip on macOS.
    ...(o.why ? { sublabel: o.why, toolTip: o.why } : {}),
    click: () => (o.installed ? views.open(o.extension, o.view) : views.add(o.extension)),
  }));
}

export function applyMenu(win: BrowserWindow, recents: RecentProject[], panes: PaneState, theme: ThemePrefs, lineStatuses: string[] = [], spelling?: SpellingMenu, voiced = false, debugActive = false, audioTracked = false, autoRebuild = false,
  /** A Storyletter project nearby is paired with this one, so Show Card in Storyletter has somewhere to go. */
  storyletter = false,
  /** Audio Folders is on (and an audio root set), the one case Update Audio Manifest can do anything in. */
  audioFolders = false,
  /** The view extensions the open project offers (the Window menu). */
  views?: ViewMenu,
  /** A game is connected on the Live Link, so Play Block in Game has somewhere to go. */
  gameConnected = false,
  /** Placeholder Speech: on for this project, and whether this machine is set not to make any. */
  speech: { on: boolean; optedOut: boolean; setOptOut(off: boolean): void } = { on: false, optedOut: false, setOptOut: () => {} }): void {
  const send = (cmd: string): void => win.webContents.send("menu", cmd);
  const shownStatuses = panes.lineStatusShown ?? [];
  // One rule, the family's (Storyletter's review, 2026-10): every item that acts on a project is disabled
  // without one. Preferences that are remembered across projects (panes, themes, what shows) stay live.
  const hasProject = spelling?.hasProject ?? false;

  // The Open Recent submenu is the shell's: it shows WHERE each recent lives (a dimmed second line on
  // macOS, folded into the label elsewhere), says "No Recent Projects" when empty, and offers Clear
  // Recents after a separator. The renderer forgets them through the store and refreshes its welcome.
  const recentItems: MenuItemConstructorOptions[] = recentsSubmenu(recents, {
    onOpen: (path) => send(`open-recent:${path}`),
    onClear: () => send("clear-recents"),
    home: app.getPath("home"),
  });

  // On macOS, replace the stock `role: "appMenu"` with an explicit one so "About Patterpad" opens our
  // THEMED about surface instead of the grey OS panel (design-language "coherent to the edges"); the rest
  // mirrors the standard app menu. The first menu always shows the bundle name regardless of label.
  const macAppMenu: MenuItemConstructorOptions = {
    label: "Patterpad",
    submenu: [
      { ...NAMED.about, click: () => send(`about:${app.getVersion()}`) },
      { type: "separator" },
      { ...APP_MENU.userInfo, click: () => send("user-info") }, // name + optional email (signs edits/comments)
      { type: "separator" },
      { role: "services" },
      { type: "separator" },
      { role: "hide" }, { role: "hideOthers" }, { role: "unhide" },
      { type: "separator" },
      { role: "quit" },
    ],
  };

  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [macAppMenu] : []),
    {
      label: "File",
      submenu: [
        { ...FILE_MENU.newProject, click: () => send("new") },
        { ...FILE_MENU.openProject, click: () => send("open") },
        // A `.patterpack` is a single FILE (not a `.patter` folder), so it needs its own file picker: on
        // Windows / Linux the Open Project dialog is a directory selector that would grey the file out.
        { label: "Open Patterpack…", click: () => send("open-patterpack") },
        { ...FILE_MENU.openRecent, submenu: recentItems },
        // The way back to the welcome screen: without it, opening a project is a one-way door and the
        // recents list is unreachable. No accelerator - it is not a key you tap. Close PROJECT, not
        // Close Window: the window stays, showing the welcome.
        { ...FILE_MENU.closeProject, enabled: hasProject, click: () => send("close-project") },
        { type: "separator" },
        { ...FILE_MENU.save, enabled: hasProject, click: () => send("save") },
        { ...FILE_MENU.saveAs, enabled: hasProject, click: () => send("save-as") }, // duplicate the project folder
        { label: "Export as Patterpack…", enabled: hasProject, click: () => send("export-patterpack") }, // bundle the project into one sendable file
        // The return leg of the line above, and a THIRD act rather than a mode of Open: export writes a
        // file, Open Patterpack replaces the project with a new one, this edits the open project in place.
        { label: "Merge Returned Patterpack…", enabled: hasProject, click: () => send("merge-patterpack") },
        // The family's clash resolver (ruling Q21): settle what a merge couldn't, one clash at a time. In File
        // beside the merge, since Patterpad's project-level commands live here (it has no Project menu).
        { ...resolveClashesMenuItem(hasProject ? clashCount : 0), click: () => send("resolve-clashes") },
        { type: "separator" },
        // Scene-level actions: within the OPEN project (project-level New/Open live above).
        // New Scene makes an "Untitled scene" at once, its title selected to be typed over (Q20); the kits'
        // gallery is the item after it.
        { label: "New Scene", accelerator: "Shift+CmdOrCtrl+N", enabled: hasProject, click: () => send("new-scene") },
        { label: "New Scene from Kit…", enabled: hasProject, click: () => send("new-scene-kit") },
        { label: "New Folder", enabled: hasProject, click: () => send("new-folder") },
        { label: "Delete Scene", enabled: hasProject, click: () => send("delete-scene") },
        { type: "separator" },
        { ...FILE_MENU.projectSettings, enabled: hasProject, click: () => send("project-settings") },
        // What the project takes and this machine has installed: Add, Remove from Project, and Uninstall per
        // version (patterkit design/extensions-window.md). Open with no project too: it then lists what's
        // installed and offers only Uninstall.
        { label: "Extensions…", click: () => send("extensions") },
        // Make the game's shared scopes folder, so the game's other editing tools and this project check
        // each other's names (patterkit/design/shared-scopes.md). Needs an open project.
        { label: "Share Scopes with Other Tools…", enabled: hasProject, click: () => send("share-scopes") },
        // User identity (name + optional email) lives in the macOS app menu; on other platforms it sits here.
        ...(isMac ? [] : [{ ...APP_MENU.userInfo, click: () => send("user-info") }]),
        // macOS: no File ▸ Close Window - the App menu's Quit (and the window's close button) already cover
        // it. Other platforms have no app menu, so the quit item lives here at the foot of File: labelled
        // "Exit" on Windows (its convention) and "Quit" on Linux.
        ...(isMac ? [] : [
          { type: "separator" } as const,
          { role: "quit" as const, label: process.platform === "win32" ? "Exit" : "Quit" },
        ]),
      ],
    },
    {
      label: "Edit",
      submenu: [
        // Undo / redo route to the main window, which decides between the scene's ProseMirror history and
        // a field's own text undo (not the native role, which would run a DOM undo the editor doesn't
        // track). Any other window (the detached search / coverage / play tools) has no scene of its own,
        // so it gets the native text undo, as Select All does: sent on, it undid the main window's scene.
        {
          ...EDIT_MENU.undo,
          ...(undoLabels.undo ? { label: `${EDIT_MENU.undo.label} ${undoLabels.undo}` } : {}),
          click: () => {
            // A view extension's window has no undo of its own: its edits are the editor's.
            const focused = BrowserWindow.getFocusedWindow();
            if (focused && focused !== win && !views?.isView(focused)) { focused.webContents.undo(); return; }
            send("undo");
          },
        },
        {
          ...EDIT_MENU.redo,
          ...(undoLabels.redo ? { label: `${EDIT_MENU.redo.label} ${undoLabels.redo}` } : {}),
          click: () => {
            const focused = BrowserWindow.getFocusedWindow();
            if (focused && focused !== win && !views?.isView(focused)) { focused.webContents.redo(); return; }
            send("redo");
          },
        },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        // NOT the native role: it selects the whole DOM, which in the editor is the whole scene
        // (and scrolls to the end of it). The main window scopes it to the field the caret is in;
        // any other window (the detached search / coverage tools) gets exactly the native behaviour,
        // since `send` only reaches the main window.
        {
          label: "Select All",
          accelerator: "CmdOrCtrl+A",
          click: () => {
            const focused = BrowserWindow.getFocusedWindow();
            if (focused && focused !== win) { focused.webContents.selectAll(); return; }
            send("select-all");
          },
        },
        { type: "separator" },
        // Duplicate the selected block / group / snippet (or the one holding the caret) with everything
        // inside it - the copy takes fresh ids throughout, so it never aliases the original.
        { ...EDIT_MENU.duplicate, enabled: hasProject, click: () => send("duplicate") },
        // Move what's selected a place up or down in its parent (the hands-on fixes review, Q14): a snippet,
        // group, or block in the script, or the focused scene in the Scenes list.
        { label: "Move Up", accelerator: moveAccelerator(-1), enabled: hasProject && moveEnabled.up, click: () => send("move-up") },
        { label: "Move Down", accelerator: moveAccelerator(1), enabled: hasProject && moveEnabled.down, click: () => send("move-down") },
        // The speaker qualifier's keyboard route: the caret's dialogue line steps through the project's
        // qualifiers, then none (TAM, TAM (V.O.), TAM (O.S.), ...). E for a screenplay's character Extension;
        // nothing else in the family takes Shift+Cmd/Ctrl+E.
        { label: "Cycle Speaker Qualifier", accelerator: "Shift+CmdOrCtrl+E", enabled: hasProject, click: () => send("cycle-qualifier") },
        // Storyletter's Edit Scene in Patterpad, the other way: the storylet card this scene plays. Only
        // while a Storyletter project nearby names this one as its Patter project.
        ...(storyletter ? [{ label: "Show Card in Storyletter", click: () => send("show-in-storyletter") }] : []),
        { type: "separator" },
        // Open the detached search window (#205) in the right mode. The accelerators ARE the shortcuts:
        // Find = Cmd/Ctrl+F; Replace = Cmd+Alt+F on macOS, Ctrl+H elsewhere (the platform conventions).
        { ...EDIT_MENU.find, enabled: hasProject, click: () => send("find") },
        { label: EDIT_MENU.replace.label, accelerator: isMac ? EDIT_MENU.replace.acceleratorMac : EDIT_MENU.replace.acceleratorOther, enabled: hasProject, click: () => send("replace") },
      ],
    },
    {
      label: "Play",
      submenu: [
        { label: "Play Scene", ...PLAY_MENU.play, enabled: hasProject, click: () => send("play") }, // Cmd+P, the family's play key (ruling O)
        { label: "Play from Start", accelerator: "CmdOrCtrl+Shift+P", enabled: hasProject, click: () => send("play-from-start") },
        { type: "separator" },
        // Checked while the link is active (listening / connected); toggles it (the bottom-right connect icon
        // mirrors the same state). Follows a running game's cursor (#181).
        // "Live Link" = live bundle refresh INTO the game + the debugger-style cursor follow OUT of it.
        // Needs a project to link, but stays live while the link is on, so it can always be turned off.
        { ...PLAY_MENU.liveLink, type: "checkbox", checked: debugActive, enabled: hasProject || debugActive, click: () => send("debug-link") },
        // Play in game: the running game on the Live Link starts the block at the caret now. Taking Over
        // first stops what its speakers are doing, rather than be turned down as busy.
        { label: "Play Block in Game", enabled: hasProject && gameConnected, click: () => send("play-in-game") },
        { label: "Play Block in Game, Taking Over", enabled: hasProject && gameConnected, click: () => send("play-in-game-take-over") },
      ],
    },
    {
      // Collaboration review: the feedback-walk mode (a bottom bar stepping through every active comment +
      // suggestion across the script, looping) plus the resolved-visibility toggles.
      label: "Review",
      submenu: [
        { ...REVIEW_MENU.reviewFeedback, type: "checkbox", checked: panes.reviewFeedback ?? false, enabled: hasProject, click: () => send("toggle-review-feedback") },
        { ...REVIEW_MENU.nextFeedback, enabled: hasProject, click: () => send("review-next") },
        { ...REVIEW_MENU.previousFeedback, enabled: hasProject, click: () => send("review-prev") },
        { type: "separator" },
        // Narrative coverage (#159): random playthroughs find never-reached / needs-input content.
        { ...REVIEW_MENU.coverageTest, enabled: hasProject, click: () => send("coverage-test") },
        { type: "separator" },
        // The editable script handoff: send the script to an editor outside Patter, bring their edits
        // back as suggestions, then work through every open suggestion (the search palette's Suggestions
        // tab, with Accept / Reject per line and Accept all clean).
        { label: "Export Editable Script…", enabled: hasProject, click: () => send("export-editable") },
        { label: "Reimport Editable Script…", enabled: hasProject, click: () => send("import-editable") },
        { label: "Review Suggestions…", enabled: hasProject, click: () => send("review-suggestions") },
        { type: "separator" },
        // Browse every line at a writing status (#205) - the search palette in status mode.
        { label: "Find Lines by Writing Status…", accelerator: "CmdOrCtrl+Shift+L", enabled: hasProject, click: () => send("find-by-status") },
        // Browse every dialogue line at a recording status (#206) - the search palette in recording mode.
        // Audio status tracking is voiced-only + opt-outable, so this is disabled when it's off (matches the inspector).
        { label: "Find Lines by Recording Status…", enabled: audioTracked, click: () => send("find-by-recording") },
        // Find where a property is used in conditions / effects / text - the search palette in property mode.
        { ...REVIEW_MENU.findPropertyUsage, enabled: hasProject, click: () => send("find-property") },
        // Browse every node carrying an author tag (#215) - the search palette in tag mode.
        { label: "Find by Tag…", enabled: hasProject, click: () => send("find-by-tag") },
        // Browse every node by a gameData field's value (mood = tense) - the search palette in field mode.
        { label: "Find by Field…", enabled: hasProject, click: () => send("find-by-field") },
        // Browse every dialogue line carrying a speaker qualifier (V.O., O.S., ...) - the search palette in qualifier mode.
        { label: "Find Lines by Qualifier…", enabled: hasProject, click: () => send("find-by-qualifier") },
        {
          // Which writing-status rungs show their per-beat gutter pill. Per-rung check/uncheck, plus
          // Show All / Show None; remembered in panes.lineStatusShown (default none). Empty when no
          // project / no ladder is open - just the All / None actions.
          label: "Writing Status",
          submenu: [
            { label: "Show All", enabled: lineStatuses.length > 0, click: () => send("line-status:all") },
            { label: "Show None", enabled: hasProject, click: () => send("line-status:none") },
            ...(lineStatuses.length ? [{ type: "separator" as const }] : []),
            ...lineStatuses.map((name) => ({
              label: name, type: "checkbox" as const, checked: shownStatuses.includes(name),
              click: () => send(`line-status:toggle:${name}`),
            })),
          ],
        },
        { type: "separator" },
        {
          // Spell-check (#177): another home for the Dictionary setting that lives in Project Settings -
          // an on/off toggle plus the installed dictionaries (the active one ticked). Disabled with no project.
          label: "Spelling",
          submenu: [
            { label: "Check Spelling", type: "checkbox", checked: spelling?.enabled ?? true, enabled: hasProject, click: () => send("spelling:toggle") },
            ...((spelling?.dictionaries.length)
              ? [{ type: "separator" as const }, ...spelling.dictionaries.map((d) => ({
                  label: d.label, type: "radio" as const, checked: spelling.language === d.id,
                  enabled: spelling.hasProject, click: () => send(`spelling:dict:${d.id}`),
                }))]
              : []),
          ],
        },
        { type: "separator" },
        // Reveal archived (resolved) comment threads in the editor (#148); remembered in panes.commentsResolved.
        { ...REVIEW_MENU.showResolvedComments, type: "checkbox", checked: panes.commentsResolved ?? false, click: () => send("toggle-comments-resolved") },
        // Reveal archived (accepted/rejected) rewrite proposals; remembered in panes.suggestionsResolved.
        { label: "Show Resolved Suggestions", type: "checkbox", checked: panes.suggestionsResolved ?? false, click: () => send("toggle-suggestions-resolved") },
      ],
    },
    {
      // Production: the producer-facing readouts + exports (moved out of File). Read-only views + file
      // exports of the project's content - distinct from Build, which compiles the runtime bundle.
      label: "Production",
      submenu: [
        { label: "Production Information…", enabled: hasProject, click: () => send("production-report") },
        { type: "separator" },
        { label: "Export Production Info…", enabled: hasProject, click: () => send("export-production-info") },
        { label: "Export Voice Script…", enabled: voiced, click: () => send("voice-script") }, // VO script only for a voiced project (#206)
        { label: "Update Audio Manifest…", enabled: audioFolders, click: () => send("audio-manifest") }, // #206: rewrite patteraudio.json from the audio folders
        { type: "separator" },
        // Placeholder Speech: stand-in speech from each spoken line, in a submenu of its own so a project not
        // using it sees one greyed line (Ian, 2026-11-10). Made for edited lines on its own; these make a scene's
        // or the whole project's at once. The checkbox is this machine's, not the project's.
        { label: "Placeholder Speech", enabled: speech.on, submenu: [
          { label: "Make for This Scene", enabled: speech.on && !speech.optedOut, click: () => send("speech-scene") },
          { label: "Make for the Project…", enabled: speech.on && !speech.optedOut, click: () => send("speech-project") },
          { type: "separator" },
          { label: "Make on This Computer", type: "checkbox", checked: !speech.optedOut, enabled: speech.on, click: (item) => speech.setOptOut(!item.checked) },
        ] },
        { label: "Remove Voice Clips for Deleted Lines…", enabled: audioFolders, click: () => send("remove-deleted-takes") },
        { label: "Export / Import Localisation…", enabled: hasProject, click: () => send("localisation") },
      ],
    },
    {
      // Build: compile the project to its runtime `.patterc` bundle, written to the output path set in
      // Project Settings ▸ Build (export.bundle). Shift+Cmd/Ctrl+B - plain Cmd-B is the editor's bold.
      // Everything that turns the project into something you hand to others - "Publish", not
      // "Export"/"Build", friendlier to the writers most of these exist for. Writer outputs first
      // (a page for players, a folder you can customise + host, a script for readers), then the
      // game-facing compiled bundle.
      label: "Publish",
      submenu: [
        { ...PUBLISH_MENU.playableHtml, enabled: hasProject, click: () => send("playable-html") },
        { label: "Publish for Web…", enabled: hasProject, click: () => send("publish-web") },
        { label: "Publish Readable Script…", enabled: hasProject, click: () => send("export-script") },
        { type: "separator" },
        { ...PUBLISH_MENU.bundle, enabled: hasProject, click: () => send("build-bundle") },
        { type: "separator" }, // a setting, not an act, set apart as Storyletter's is
        // Auto Rebuild: recompile the bundle after edits (debounced + deduped). The author's own setting,
        // kept in app state, so it can be set with no project open, as in Storyletter.
        { ...PUBLISH_MENU.autoRebuild, type: "checkbox", checked: autoRebuild, click: () => send("toggle-auto-rebuild") },
      ],
    },
    {
      // A custom View menu: the side-pane (slide/pin) toggles up top - checkbox items reflecting the
      // remembered state - then the standard view roles. Replaces role:viewMenu so both live in one place.
      label: "View",
      submenu: [
        // Every command by name, and quick open for scenes and blocks (app-shell's command palette).
        { ...VIEW_MENU.commandPalette, click: () => send("command-palette") },
        { type: "separator" },
        { ...VIEW_MENU.projectOverview, enabled: hasProject, click: () => send("project-overview") }, // the #3a landing (scene index + stats)
        // Up a Level: the family's hierarchy step (Cmd+[), which here is a scene (or the Properties page)
        // up to the project overview. History (Back / Forward) is the other axis, below.
        { ...VIEW_MENU.upALevel, enabled: hasProject, click: () => send("up-a-level") },
        { type: "separator" },
        // Navigation HISTORY, the other axis from the navigator's hierarchy (from-storylets/nav-history).
        // Always enabled: the arrows in the topbar carry the greyed state, and a step with nowhere to go
        // is a quiet no-op. The accelerators split by platform - the browsers' Cmd+[ is Up a Level in
        // this family, so the Mac takes Xcode's pair instead.
        { label: GO_MENU.back.label, accelerator: process.platform === "darwin" ? GO_MENU.back.acceleratorMac : GO_MENU.back.acceleratorOther, click: () => send("nav-back") },
        { label: GO_MENU.forward.label, accelerator: process.platform === "darwin" ? GO_MENU.forward.acceleratorMac : GO_MENU.forward.acceleratorOther, click: () => send("nav-forward") },
        { type: "separator" },
        // The spine's pane items, with the shell's own labels ("Show Navigator" in both apps, Q20).
        { ...PANE_MENU.showNav, type: "checkbox", checked: panes.nav, click: () => send("toggle-nav") },
        { ...PANE_MENU.showInspector, type: "checkbox", checked: panes.inspector, click: () => send("toggle-inspector") },
        { ...PANE_MENU.resetView, click: () => send("reset-view") }, // reset side-pane widths + visibility to defaults
        // Full-bleed: hide ALL chrome (panes, bars, topbar, review gutters/tints). A REAL accelerator
        // (handled natively, before the web content) so it toggles reliably even with the ProseMirror
        // editor focused - unlike a renderer keydown, which the editor can swallow. Shift+Cmd/Ctrl+M
        // to steer clear of the macOS Cmd-M (Minimize) default. Ephemeral - no checkbox state to sync.
        { label: "Writing View", accelerator: "Shift+CmdOrCtrl+M", enabled: hasProject, click: () => send("toggle-writing-view") },
        { type: "separator" },
        // (Line Status moved to the Review menu - a per-rung show/hide submenu.)
        {
          // Which documentation-note classes the editor surfaces (spec §18). "everyone" is always shown
          // (disabled); the rest default on and can be hidden. The set is remembered (panes.docHidden).
          label: "Notes",
          submenu: DEFAULT_DOCUMENTATION_CLASSES.map((c) => ({
            label: DOC_CLASS_LABEL[c.name] ?? c.name,
            type: "checkbox" as const,
            checked: c.name === "everyone" || !(panes.docHidden ?? []).includes(c.name),
            enabled: c.name !== "everyone",
            click: () => send(`toggle-doc:${c.name}`),
          })),
        },
        { type: "separator" },
        {
          ...VIEW_MENU.colourTheme,
          submenu: THEME_CHOICES.map(([v, label]) => ({
            label, type: "radio" as const, checked: theme.colour === v, click: () => send(`theme:colour:${v}`),
          })),
        },
        {
          label: "Font Theme",
          submenu: FONTS.map(([v, label]) => ({
            label, type: "radio" as const, checked: theme.font === v, click: () => send(`theme:font:${v}`),
          })),
        },
        { type: "separator" },
        { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" },
        // Electron's Zoom In listens for Ctrl with Shift and =, the "+" of a US keyboard, so a keyboard with its
        // own + key (German, Swedish, Nordic layouts) never reached it (patterkit/patter#162). Hidden items take
        // that key and the keypad's + and -; Windows and Linux keep a hidden item's shortcut working. macOS
        // matches the typed character, so it needs none.
        ...(isMac ? [] : [
          { role: "zoomIn" as const, accelerator: "CommandOrControl+=", visible: false },
          { role: "zoomIn" as const, accelerator: "CommandOrControl+numadd", visible: false },
          { role: "zoomOut" as const, accelerator: "CommandOrControl+numsub", visible: false },
        ]),
        { type: "separator" },
        // macOS appends its OWN "Enter Full Screen" item to the View menu of every full-screen-capable
        // window, so declaring the role here too listed it TWICE. Let the system own it there (it carries
        // the standard Ctrl-Cmd-F); Windows / Linux get no such item, so they still need ours.
        ...(isMac ? [] : [{ role: "togglefullscreen" } as const]),
        // Reload and the developer tools in development builds only, as Storyletter's are.
        ...(app.isPackaged ? [] : [{ type: "separator" } as const, { role: "reload" } as const, { role: "toggleDevTools" } as const]),
      ],
    },
    // The stock Window menu, with the views the open project offers beneath it (each opens its floating
    // window), when it offers any.
    (() => {
      const viewItems = viewMenuItems(views);
      if (viewItems.length === 0) return { role: "windowMenu" } as MenuItemConstructorOptions;
      return {
        label: "Window", role: "window",
        submenu: [
          { role: "minimize" }, ...(isMac ? [{ role: "zoom" } as const] : [{ role: "close" } as const]),
          { type: "separator" }, ...viewItems,
          ...(isMac ? [{ type: "separator" } as const, { role: "front" } as const] : []),
        ],
      } as MenuItemConstructorOptions;
    })(),
    {
      role: "help",
      submenu: [
        // "How do I get to the demos?", answered where a lost writer looks, and from inside a project:
        // the shipped examples (shared/examples.ts), first in Help, as Storyletter's Open an Example is.
        // Each asks for a folder, so each carries the ellipsis.
        {
          label: "Open an Example",
          submenu: EXAMPLES.map((x) => ({ label: `${x.name}\u2026`, click: () => send(`open-example:${x.file}`) })),
        },
        { type: "separator" },
        // The documentation site: the writers' guide first (the audience in this app), then the site home.
        linkItem(NAMED.docs),
        linkItem(NAMED.suiteDocs),
        { type: "separator" },
        { ...HELP_MENU.whatsNew, click: () => send("whats-new") },
        { ...HELP_MENU.checkForUpdates, click: () => void manualCheckForUpdates(win) },
        // macOS keeps About in the app menu (above); Windows/Linux get it here, the conventional home.
        ...(isMac ? [] : [{ type: "separator" } as MenuItemConstructorOptions, { ...NAMED.about, click: () => send(`about:${app.getVersion()}`) } as MenuItemConstructorOptions]),
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
