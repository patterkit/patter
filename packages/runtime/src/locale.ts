// Choosing a locale: the one rule the constructor, setLocale, replaceStrings, and hotSwap all use.

import type { Bundle } from "@patterkit/model";

/** How a requested locale resolved: the locale in use, the string table it reads (none: every string falls
 *  back to the default locale, marked untranslated), and what to report when it isn't an exact match. */
export interface LocaleChoice { locale: string; table?: string; problem?: string }

/** Case and `_` / `-` don't matter: an exact match, then the language alone (`fr` for `fr-FR`), then the
 *  bundle's default. Anything but an exact match carries a problem to report. The default reads no table of
 *  its own here, so its text keeps the `<Untranslated: id>` marker and the gap shows. `fr` never looks for
 *  `fr-FR`. An IDs-only bundle takes the locale as given: the game localises it. */
export function resolveLocale(bundle: Bundle, requested: string | undefined): LocaleChoice {
  const def = bundle.locales.default;
  if (requested === undefined) return { locale: def, table: def };
  if (bundle.localisation?.mode === "ids") return { locale: requested, table: requested };
  const have = [...new Set([def, ...bundle.locales.included, ...Object.keys(bundle.strings)])];
  if (have.includes(requested)) return { locale: requested, table: requested };
  const norm = (l: string): string => l.toLowerCase().replace(/_/g, "-");
  const exact = have.find((l) => norm(l) === norm(requested));
  if (exact !== undefined) {
    return { locale: exact, table: exact, problem: `the locale "${requested}" is spelled "${exact}" in this bundle, so it's using "${exact}"` };
  }
  const language = norm(requested).split("-")[0]!;
  const near = have.find((l) => norm(l) === language);
  if (near !== undefined) {
    return { locale: near, table: near, problem: `this bundle has no locale "${requested}", so it's using its language, "${near}"` };
  }
  return { locale: def, problem: `this bundle has no locale "${requested}", so it's using the default, "${def}", with every string marked untranslated` };
}

/** The string table a resolved locale reads: empty when it fell back to the default. */
export function tableOf(all: Record<string, Record<string, string>>, choice: LocaleChoice): Record<string, string> {
  return choice.table !== undefined ? all[choice.table] ?? {} : {};
}

/** The tables an engine starts with, and whether it emits beat IDs instead of text: an IDs-only build that
 *  isn't a source-debug one leaves localisation to the game. */
export function localeTables(bundle: Bundle, choice: LocaleChoice) {
  const loc = bundle.localisation;
  return {
    strings: tableOf(bundle.strings, choice),
    defaultStrings: bundle.strings[bundle.locales.default] ?? {},
    emitIds: loc?.mode === "ids" && !loc.sourceDebug,
  };
}
