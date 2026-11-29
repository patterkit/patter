// Edit ▸ Select All, when the focus is NOT in the script.
//
// Inside the script, Select All means the field the caret is in (patterpad-surface/src/selectall.ts).
// Anywhere else it should mean what it always did: the text of the field you are in. For inputs and
// text areas that was already true. For an editable element that is neither - the scene's title, which
// is contenteditable - the fallback was `document.execCommand("selectAll")`, and that is not confined
// to the element: renaming a scene and pressing Cmd-A selected the whole window, the Scenes list, the
// entire script and the inspector with it (found while reproducing #73).

import { isEditableTarget } from "@wildwinter/app-shell";

/** An editable host: contenteditable in any form but "false" (the scene title uses "plaintext-only").
 *  The shell's `isEditableTarget` is the one answer to "is the focus in a field"; a select is a field
 *  there but has no contents to select, so it is left to the native fallback as it always was. */
const isEditableHost = (el: Element): el is HTMLElement =>
  el instanceof HTMLElement && !(el instanceof HTMLSelectElement) && isEditableTarget(el);

/**
 * Select the whole of the focused field when that field is outside the script editor. Returns false
 * when it is not ours to handle - the focus is inside the editor (whose own rule applies), or nothing
 * editable has it - so the caller keeps its fallback for those.
 */
export function selectAllOutsideEditor(active: Element | null, editorDom: Element | null): boolean {
  if (!active) return false;
  if (editorDom && editorDom.contains(active)) return false;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) { active.select(); return true; }
  if (!isEditableHost(active)) return false;
  const range = document.createRange();
  range.selectNodeContents(active);
  const selection = window.getSelection();
  if (!selection) return false;
  selection.removeAllRanges();
  selection.addRange(range);
  return true;
}

/** Where Edit ▸ Undo and Redo go in the main window (patterkit design/patterpad-undo.md, "Where Cmd+Z goes"):
 *  - `"field"`: the focused field's own text undo. A field outside the script and the inspector holds text no
 *    history saw yet (Project Settings before its Save, the Find field, a dialog, a Properties page field),
 *    and any open dialog owns the keyboard whatever has the focus.
 *  - `"journal"`: the newest entry of the journal (undo-journal.ts), whichever history it lives in: the open
 *    scene's, or the project's. The script, its title and the inspector edit the scene, so their edits are
 *    the journal's. From the overview a scene entry shows its scene first, so an undo is always something
 *    you can see.
 *  - `"project"`: only a project step. The Properties page saves as a project step, so with no field in
 *    focus Cmd+Z there takes back the page's newest save; the scene behind the page is remounted on return,
 *    so its edits are not there to undo.
 *  - `"none"`: no project, nothing to undo. */
export type UndoRoute = "field" | "journal" | "project" | "none";

export interface UndoPlace {
  /** The focused element (`document.activeElement`). */
  active: Element | null;
  /** The elements whose edits are the scene's: the editor column (script and title) and the inspector. */
  sceneAreas: ReadonlyArray<Element | null>;
  /** A modal dialog is open. */
  dialogOpen: boolean;
  /** What the window shows: the open scene, the overview (the scene stays mounted behind it), the
   *  Properties page, or nothing (no project). */
  view: "scene" | "overview" | "properties" | "none";
}

export function undoRoute(p: UndoPlace): UndoRoute {
  if (p.dialogOpen) return "field";
  const inScene = !!p.active && p.sceneAreas.some((area) => !!area && area.contains(p.active));
  if (!inScene && p.active && isEditableTarget(p.active)) return "field";
  if (p.view === "scene" || p.view === "overview") return "journal";
  if (p.view === "properties") return "project";
  return "none";
}

/** The keys Undo and Redo answer outside a Mac: Ctrl+Z, Ctrl+Shift+Z, and Ctrl+Y on Windows, by the letter on the
 *  key (so a German keyboard's Z is Z), or by its position when the letter isn't A to Z (a Russian keyboard). The
 *  window takes these itself because on Windows Chromium hands Ctrl+Z to a text area's own undo before Electron
 *  can match it to Edit > Undo (electron/electron#3682, Chromium 566343), so the menu never ran. */
export function undoKeyOf(
  e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey"> & { isComposing?: boolean },
  windows: boolean,
): "undo" | "redo" | null {
  if (!e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return null;
  const letter = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : /^Key[A-Z]$/.test(e.code) ? e.code.slice(3).toLowerCase() : "";
  if (letter === "z") return e.shiftKey ? "redo" : "undo";
  if (letter === "y" && windows && !e.shiftKey) return "redo";
  return null;
}
