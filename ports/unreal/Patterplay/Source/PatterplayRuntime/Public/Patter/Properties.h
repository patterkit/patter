// Properties: checking a host write against what the content declared, and the quality ladders a stage
// comparison reads. Mirrors the JS runtime's properties.ts.
#pragma once

#include <optional>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>
#include "FlowHost.h"

namespace patter
{
    // A quality's ladder outside an expression, over a bare list of stages (Engine and Flow take a quality's
    // ref instead): the kernel's, named here as the rest of the kernel is.
    using wildwinter::expr::StageIndex;
    using wildwinter::expr::CompareStages;
    using wildwinter::expr::NextStage;

    // What a declared property takes, in words, for a refused host write: the same words on every runtime.
    inline std::string takesWords(const std::string& type, const std::vector<std::string>& values, const std::vector<std::string>& stages)
    {
        const auto quoted = [](const std::vector<std::string>& xs)
        {
            std::string out;
            for (size_t i = 0; i < xs.size(); ++i) { if (i) out += ", "; out += PatterValue::JsonQuote(xs[i]); }
            return out;
        };
        if (type == "number") return "a number";
        if (type == "boolean") return "true or false";
        if (type == "enum") return "one of " + quoted(values);
        if (type == "flags") return !values.empty() ? "a list of flags from " + quoted(values) : "a list of flags";
        if (type == "quality") return "one of its stages " + quoted(stages);
        return "text";
    }

    // Refuse a host write that doesn't fit what the content declared: a string
    // for a number, a value an enum or a quality doesn't list, a flag a flags property doesn't, or a name the
    // content doesn't declare. The rule is the kernel's ValueFits, the one a load walks saved values with, so
    // a value the game may set is exactly one a save may carry; an enum whose own default is "" (none chosen)
    // takes "" back. A scope the bundle doesn't declare (another engine's, or one the game keeps) is its
    // owner's to check, and an opaque one (no declarations) takes anything. Throws EvalError, changing nothing.
    // `name` is lowercased, as splitRef gives it; `sceneId` is the scene an @scene write lands in.
    inline void checkHostWrite(const FlowHost& host, const std::string& scope, const std::string& name,
                               const PatterValue& value, const std::string& sceneId)
    {
        bool found = false, noneChosen = false;
        std::string type;
        const std::vector<std::string>* values = nullptr;
        const std::vector<std::string>* stages = nullptr;
        const auto take = [&](const auto& d)
        {
            found = true; type = d.type; values = &d.values; stages = &d.stages;
            noneChosen = d.type == "enum" && d.hasDefault && d.def.isString() && d.def.asString().empty();
        };
        if (scope == "patter" || scope == "scene")
        {
            const std::vector<PropertyDecl>* decls = nullptr;
            if (scope == "patter") decls = &host.bundle->properties;
            else
            {
                auto it = host.bundle->scenes.find(sceneId);
                if (it != host.bundle->scenes.end()) decls = &it->second.sceneProps;
            }
            if (decls) for (const auto& d : *decls) if (toLower(d.name) == name) { take(d); break; }
        }
        else
        {
            const HostScopeSpec* spec = nullptr;
            for (const auto& sp : host.bundle->scopeRegistry.scopes) if (sp.token == scope) { spec = &sp; break; }
            if (!spec || !spec->hasDeclarations) return;   // not this bundle's to check, or opaque: the game's
            for (const auto& d : spec->declarations) if (toLower(d.name) == name) { take(d); break; }
        }
        const std::string path = "@" + scope + "." + name;
        if (!found) throw EvalError("no property at \"" + path + "\": the content declares no " + path);
        const auto listed = [](const std::vector<std::string>* xs)
        {
            return xs && !xs->empty() ? std::optional<std::vector<std::string>>(*xs) : std::nullopt;
        };
        if (!wildwinter::expr::ValueFits(type, listed(values), listed(stages), value, noneChosen))
            throw EvalError("\"" + path + "\" takes " + takesWords(type, *values, *stages) + "; " + value.toJsonString() + " doesn't fit");
    }

    // The stage ladder of each declared quality in one set of declarations, by lowercased name (the first
    // declaration of a name wins). Built once per set and kept on the host: a comparison asks for a ladder
    // every time it runs, and scanning the declarations each time cost a pass and a lowercasing per
    // declaration per comparison. `each` calls the function it is given with every declaration in the set.
    template <typename Each>
    const std::vector<std::string>* qualityLadder(FlowHost& host, const std::string& cacheKey, Each each, const std::string& key)
    {
        auto found = host.qualityLadders.find(cacheKey);
        if (found == host.qualityLadders.end())
        {
            std::unordered_map<std::string, const std::vector<std::string>*> built;
            each([&built](const auto& d) { if (d.type == "quality") built.emplace(toLower(d.name), &d.stages); });
            found = host.qualityLadders.emplace(cacheKey, std::move(built)).first;
        }
        auto hit = found->second.find(key);
        return hit == found->second.end() ? nullptr : hit->second;
    }
}
