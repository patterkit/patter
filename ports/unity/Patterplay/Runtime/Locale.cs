// Choosing a locale: the one rule the constructor, SetLocale, ReplaceStrings, and HotSwap all use.

using System.Collections.Generic;

namespace Patterkit.Patterplay
{
    /// <summary>How a requested locale resolved: the locale in use, the string table it reads (null: every string
    /// falls back to the default locale, marked untranslated), and what to report when it isn't an exact match.</summary>
    internal struct LocaleChoice
    {
        public string Locale;
        public string Table;
        public string Problem;

        /// <summary>Case and `_` / `-` don't matter: an exact match, then the language alone (`fr` for `fr-FR`),
        /// then the bundle's default. Anything but an exact match carries a problem to report. The default reads no
        /// table of its own here, so its text keeps the `&lt;Untranslated: id&gt;` marker and the gap shows. `fr`
        /// never looks for `fr-FR`. An IDs-only bundle takes the locale as given: the game localises it.</summary>
        public static LocaleChoice Resolve(Bundle bundle, string requested)
        {
            string def = bundle.Locales.Default;
            if (requested == null) return new LocaleChoice { Locale = def, Table = def };
            if (bundle.Localisation != null && bundle.Localisation.Mode == "ids") return new LocaleChoice { Locale = requested, Table = requested };
            var have = new List<string>();
            void Add(string l) { if (l != null && !have.Contains(l)) have.Add(l); }
            Add(def);
            foreach (var l in bundle.Locales.Included ?? new List<string>()) Add(l);
            if (bundle.Strings != null) foreach (var l in bundle.Strings.Keys) Add(l);
            if (have.Contains(requested)) return new LocaleChoice { Locale = requested, Table = requested };
            string Norm(string l) => l.ToLowerInvariant().Replace('_', '-');
            var exact = have.Find(l => Norm(l) == Norm(requested));
            if (exact != null)
                return new LocaleChoice { Locale = exact, Table = exact, Problem = $"the locale \"{requested}\" is spelled \"{exact}\" in this bundle, so it's using \"{exact}\"" };
            string language = Norm(requested).Split('-')[0];
            var near = have.Find(l => Norm(l) == language);
            if (near != null)
                return new LocaleChoice { Locale = near, Table = near, Problem = $"this bundle has no locale \"{requested}\", so it's using its language, \"{near}\"" };
            return new LocaleChoice { Locale = def, Problem = $"this bundle has no locale \"{requested}\", so it's using the default, \"{def}\", with every string marked untranslated" };
        }

        /// <summary>The string table this choice reads: empty when it fell back to the default.</summary>
        public Dictionary<string, string> TableOf(Dictionary<string, Dictionary<string, string>> all)
            => Table != null && all != null && all.TryGetValue(Table, out var t) ? t : new Dictionary<string, string>();

        /// <summary>The bundle's default locale's table, the fallback for a key the active locale is missing.</summary>
        public static Dictionary<string, string> DefaultTable(Dictionary<string, Dictionary<string, string>> all, Bundle bundle)
            => all != null && all.TryGetValue(bundle.Locales.Default, out var d) ? d : new Dictionary<string, string>();
    }
}
