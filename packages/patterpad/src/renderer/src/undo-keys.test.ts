// The keys Undo and Redo answer outside a Mac (edit-commands.ts undoKeyOf).

import { describe, expect, it } from "vitest";
import { undoKeyOf } from "./edit-commands.js";

const key = (k: string, code: string, mods: { shift?: boolean; meta?: boolean; alt?: boolean; ctrl?: boolean; composing?: boolean } = {}) => ({
  key: k, code, ctrlKey: mods.ctrl ?? true, metaKey: !!mods.meta, altKey: !!mods.alt, shiftKey: !!mods.shift, isComposing: !!mods.composing,
});

describe("the undo keys outside a Mac (Ctrl+Z on Windows never reached Edit > Undo)", () => {
  it("Ctrl+Z undoes, Ctrl+Shift+Z redoes, and Ctrl+Y redoes on Windows only", () => {
    expect(undoKeyOf(key("z", "KeyZ"), true)).toBe("undo");
    expect(undoKeyOf(key("Z", "KeyZ", { shift: true }), true)).toBe("redo");
    expect(undoKeyOf(key("y", "KeyY"), true)).toBe("redo");
    expect(undoKeyOf(key("y", "KeyY"), false)).toBeNull();
  });

  it("goes by the letter on the key: a German keyboard's Z sits where a US Y does", () => {
    expect(undoKeyOf(key("z", "KeyY"), true)).toBe("undo");
    expect(undoKeyOf(key("y", "KeyZ"), true)).toBe("redo");
  });

  it("goes by the key's place when its letter isn't A to Z, as on a Russian keyboard", () => {
    expect(undoKeyOf(key("я", "KeyZ"), true)).toBe("undo");
  });

  it("leaves everything else alone", () => {
    expect(undoKeyOf(key("z", "KeyZ", { ctrl: false }), true)).toBeNull();
    expect(undoKeyOf(key("z", "KeyZ", { alt: true }), true)).toBeNull();
    expect(undoKeyOf(key("z", "KeyZ", { meta: true }), true)).toBeNull();
    expect(undoKeyOf(key("z", "KeyZ", { composing: true }), true)).toBeNull();
    expect(undoKeyOf(key("x", "KeyX"), true)).toBeNull();
  });
});
