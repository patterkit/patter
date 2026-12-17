// Choosing a locale: the one rule the constructor, setLocale, replaceStrings, and hotSwap all use. Mirrors
// the JS runtime's locale.ts.
#pragma once

#include <algorithm>
#include <string>
#include <vector>
#include "Bundle.h"

namespace patter
{
    // How a requested locale resolved (see resolveLocale): the locale in use, the string table it reads (none:
    // every string falls back to the default locale, marked untranslated), and what to report when it isn't an
    // exact match (empty when it is).
    struct LocaleChoice
    {
        std::string locale;
        bool hasTable = false; std::string table;
        std::string problem;
    };

    // The one rule for a locale, used wherever one is set (the constructor, setLocale, replaceStrings, and
    // hotSwap through the constructor). Case and `_` / `-` don't matter: an exact match, then the language
    // alone (`fr` for `fr-FR`), then the bundle's default. Anything but an exact match carries a problem to
    // report. The default reads no table of its own here, so its text keeps the `<Untranslated: id>` marker
    // and the gap shows. `fr` never looks for `fr-FR`. An IDs-only bundle takes the locale as given: the game
    // localises it. Null `requested` = none asked for: the default, unreported. The same rule, and the same
    // messages, on every runtime.
    inline LocaleChoice resolveLocale(const Bundle& bundle, const std::string* requested)
    {
        const std::string& def = bundle.locales.defaultLocale;
        if (!requested) return { def, true, def, "" };
        if (bundle.localisation.mode == "ids") return { *requested, true, *requested, "" };
        std::vector<std::string> have;
        const auto add = [&have](const std::string& l) { if (std::find(have.begin(), have.end(), l) == have.end()) have.push_back(l); };
        add(def);
        for (const auto& l : bundle.locales.included) add(l);
        for (const auto& kv : bundle.strings) add(kv.first);
        if (std::find(have.begin(), have.end(), *requested) != have.end()) return { *requested, true, *requested, "" };
        const auto norm = [](const std::string& l)
        {
            std::string out = toLower(l);
            std::replace(out.begin(), out.end(), '_', '-');
            return out;
        };
        const std::string want = norm(*requested);
        for (const auto& l : have)
            if (norm(l) == want)
                return { l, true, l, "the locale \"" + *requested + "\" is spelled \"" + l + "\" in this bundle, so it's using \"" + l + "\"" };
        const std::string language = want.substr(0, want.find('-'));
        for (const auto& l : have)
            if (norm(l) == language)
                return { l, true, l, "this bundle has no locale \"" + *requested + "\", so it's using its language, \"" + l + "\"" };
        return { def, false, "", "this bundle has no locale \"" + *requested + "\", so it's using the default, \"" + def + "\", with every string marked untranslated" };
    }
}
