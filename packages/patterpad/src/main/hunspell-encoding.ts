// A Hunspell pair's text, decoded as its .aff says. The .aff names the encoding of both files on its `SET` line, and
// many dictionaries aren't UTF-8: German, French, and most of the LibreOffice set say `SET ISO8859-1`. Read as UTF-8,
// every ä, é, or ß in them became "�", so words with one were marked wrong and suggested back broken. Pure: no
// Electron and no files, so it can be tested on bytes.

/** The pair as text, ready for nspell and for storing as UTF-8 (the `.aff`'s `SET` line says UTF-8 to match). */
export interface DecodedPair { aff: string; dic: string }

/** Why a pair couldn't be decoded, in the words the Import dialog shows. */
export class HunspellEncodingError extends Error {}

/** Hunspell's names for an encoding, as the WHATWG labels TextDecoder takes. ISO8859-1 maps to windows-1252 there,
 *  a superset, which reads every ISO8859-1 file the same. */
function decoderLabel(set: string): string {
  const s = set.trim().toLowerCase();
  const iso = /^iso-?8859-?(\d{1,2})$/.exec(s);
  if (iso) return `iso-8859-${iso[1]}`;
  if (s === "microsoft-cp1251" || s === "cp1251") return "windows-1251";
  if (s === "tis620-2533") return "tis-620";
  return s;
}

/** The `SET` line's value, read from the raw bytes: the line itself is plain ASCII whatever the encoding. */
function setOf(affBytes: Uint8Array): string | undefined {
  const head = Buffer.from(affBytes).toString("latin1");
  return /^[ \t]*SET[ \t]+(\S+)/m.exec(head)?.[1];
}

function decode(bytes: Uint8Array, label: string, fatal: boolean): string {
  return new TextDecoder(label, { fatal }).decode(bytes);
}

/**
 * Decode a Hunspell pair by its `.aff`'s `SET` line. With no `SET` line, UTF-8 if the bytes are valid UTF-8, and
 * ISO8859-1 (Hunspell's own default) if not. A pair that says UTF-8 and isn't, or names an encoding this can't read,
 * is refused rather than stored with its letters lost.
 */
export function decodeHunspellPair(affBytes: Uint8Array, dicBytes: Uint8Array): DecodedPair {
  const set = setOf(affBytes);
  let label: string;
  if (set === undefined) {
    try { decode(affBytes, "utf-8", true); decode(dicBytes, "utf-8", true); label = "utf-8"; } catch { label = "iso-8859-1"; }
  } else {
    label = decoderLabel(set);
    try { new TextDecoder(label); } catch {
      throw new HunspellEncodingError(`This dictionary uses the ${set} encoding, which Patterpad can't read.`);
    }
  }
  let aff: string, dic: string;
  try {
    aff = decode(affBytes, label, label === "utf-8");
    dic = decode(dicBytes, label, label === "utf-8");
  } catch {
    throw new HunspellEncodingError("This dictionary says it's UTF-8, but its files aren't.");
  }
  // Stored as UTF-8 from here on, so the .aff says so.
  if (set !== undefined) aff = aff.replace(/^([ \t]*SET[ \t]+)\S+/m, "$1UTF-8");
  return { aff, dic };
}

/** Whether a stored pair lost letters on the way in: an import made before the pair was decoded by its `SET` line
 *  saved "�" in place of every letter its encoding didn't share with UTF-8. Only importing it again recovers them. */
export function lostLetters(pair: DecodedPair): boolean {
  return pair.aff.includes("�") || pair.dic.includes("�");
}
