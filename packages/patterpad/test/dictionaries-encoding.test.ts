// A Hunspell dictionary is read as its .aff's SET line says. German and French dictionaries are mostly ISO8859-1, and
// read as UTF-8 every ä or é became "�": the umlauted words were marked wrong and suggested back broken.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import nspell from "nspell";
import { decodeHunspellPair, lostLetters, HunspellEncodingError } from "../src/main/hunspell-encoding.js";

const state = vi.hoisted(() => ({ userData: "" }));
vi.mock("electron", () => ({
  app: { getPath: () => state.userData, isPackaged: false, getAppPath: () => "/nowhere" },
}));
const { importDictionary, readDictionary } = await import("../src/main/dictionaries.js");

const AFF = "SET ISO8859-1\nTRY esianrtolcdugmphbyfvkwzäöüß\n\nSFX N Y 1\nSFX N 0 en .\n";
const DIC = "4\nTür\nfür\nspät/N\nhinter\n";
const latin1 = (s: string): Buffer => Buffer.from(s, "latin1");

describe("decoding a Hunspell pair", () => {
  it("reads an ISO8859-1 pair by its SET line, and says UTF-8 from then on", () => {
    const { aff, dic } = decodeHunspellPair(latin1(AFF), latin1(DIC));
    expect(dic).toContain("Tür");
    expect(aff.startsWith("SET UTF-8\n")).toBe(true);
    const spell = nspell(aff, dic);
    expect(spell.correct("Tür")).toBe(true);
    expect(spell.correct("späten")).toBe(true);
    expect(spell.suggest("Tur")).toContain("Tür");
  });

  it("reads a UTF-8 pair unchanged", () => {
    const aff = AFF.replace("ISO8859-1", "UTF-8");
    expect(decodeHunspellPair(Buffer.from(aff), Buffer.from(DIC))).toEqual({ aff, dic: DIC });
  });

  it("with no SET line, takes UTF-8 when the bytes are UTF-8, and ISO8859-1 when they aren't", () => {
    const noSet = AFF.replace("SET ISO8859-1\n", "");
    expect(decodeHunspellPair(Buffer.from(noSet), Buffer.from(DIC)).dic).toContain("Tür");
    expect(decodeHunspellPair(latin1(noSet), latin1(DIC)).dic).toContain("Tür");
  });

  it("reads the other encodings Hunspell names, such as KOI8-R and microsoft-cp1251", () => {
    const koi = new Uint8Array([0xd4, 0xc5, 0xd3, 0xd4]); // "тест" in KOI8-R
    expect(decodeHunspellPair(Buffer.from("SET KOI8-R\n"), koi).dic).toBe("тест");
    const cp = new Uint8Array([0xf2, 0xe5, 0xf1, 0xf2]); // "тест" in windows-1251
    expect(decodeHunspellPair(Buffer.from("SET microsoft-cp1251\n"), cp).dic).toBe("тест");
  });

  it("refuses an encoding it can't read, and a pair that says UTF-8 and isn't", () => {
    expect(() => decodeHunspellPair(Buffer.from("SET ISCII-DEVANAGARI\n"), Buffer.from("1\nx\n"))).toThrow(HunspellEncodingError);
    expect(() => decodeHunspellPair(Buffer.from("SET UTF-8\n"), latin1(DIC))).toThrow("says it's UTF-8");
  });

  it("knows a pair that lost its letters", () => {
    expect(lostLetters({ aff: "SET ISO8859-1\n", dic: "1\nT�r\n" })).toBe(true);
    expect(lostLetters({ aff: "SET UTF-8\n", dic: "1\nTür\n" })).toBe(false);
  });
});

describe("importing and reading a dictionary", () => {
  let src: string;
  beforeEach(() => {
    state.userData = mkdtempSync(join(tmpdir(), "pp-dict-user-"));
    src = mkdtempSync(join(tmpdir(), "pp-dict-src-"));
  });

  it("imports an ISO8859-1 pair with its letters, stored as UTF-8", () => {
    writeFileSync(join(src, "de_DE.aff"), latin1(AFF));
    writeFileSync(join(src, "de_DE.dic"), latin1(DIC));
    const res = importDictionary(join(src, "de_DE.aff"), join(src, "de_DE.dic"), "de_DE", "de_DE");
    expect(res.ok).toBe(true);
    expect(readFileSync(join(state.userData, "dictionaries", "de_DE", "index.dic"), "utf8")).toContain("Tür");
    const read = readDictionary("de_DE")!;
    expect(read.lostLetters).toBeUndefined();
    expect(nspell(read.aff, read.dic).correct("Tür")).toBe(true);
  });

  it("says an earlier import lost its letters, and importing it again fixes that", () => {
    // What an import before the fix stored: the ISO8859-1 bytes read as UTF-8, then written out.
    const dir = join(state.userData, "dictionaries", "de_DE");
    writeFileSync(join(src, "de_DE.aff"), latin1(AFF));
    writeFileSync(join(src, "de_DE.dic"), latin1(DIC));
    importDictionary(join(src, "de_DE.aff"), join(src, "de_DE.dic"), "de_DE", "de_DE");
    writeFileSync(join(dir, "index.aff"), readFileSync(join(src, "de_DE.aff"), "utf8"), "utf8");
    writeFileSync(join(dir, "index.dic"), readFileSync(join(src, "de_DE.dic"), "utf8"), "utf8");
    expect(readDictionary("de_DE")!.lostLetters).toBe(true);

    expect(importDictionary(join(src, "de_DE.aff"), join(src, "de_DE.dic"), "de_DE", "de_DE").ok).toBe(true);
    expect(readDictionary("de_DE")!.lostLetters).toBeUndefined();
  });

  it("refuses a pair it can't read, with the reason", () => {
    writeFileSync(join(src, "hi.aff"), "SET ISCII-DEVANAGARI\n");
    writeFileSync(join(src, "hi.dic"), "1\nx\n");
    const res = importDictionary(join(src, "hi.aff"), join(src, "hi.dic"), "hi", "hi");
    expect(res).toEqual({ ok: false, error: "This dictionary uses the ISCII-DEVANAGARI encoding, which Patterpad can't read." });
  });
});
