// The registry keys the engine keeps its bags under. They're in every save, so every runtime writes the
// same ones. Mirrors the JS runtime's keys.ts.
#pragma once

#include <map>
#include <string>
#include "Kernel.h"
#include "SaveState.h"

namespace patter
{
    // The owner label on everything this engine registers: named in a clash error and carried on the
    // registry's examiner rows, so one inspector can group a combined game by engine.
    inline const char* const PATTER_OWNER = "Patter";

    // The registry keys this engine stores its instance bags under. An id is escaped (`%` then `/`) so
    // a flow named "npc/bob" cannot collide with another flow's scene. Every runtime writes the same
    // keys: they are in the save.
    namespace registrykeys
    {
        inline std::string esc(const std::string& id)
        {
            std::string out;
            out.reserve(id.size());
            for (char c : id)
            {
                if (c == '%') out += "%25";
                else if (c == '/') out += "%2F";
                else out += c;
            }
            return out;
        }
        /** The inverse of esc, for a key read back out of a registry save. */
        inline std::string unesc(const std::string& key)
        {
            std::string out;
            out.reserve(key.size());
            for (size_t i = 0; i < key.size(); ++i)
            {
                if (key.compare(i, 3, "%2F") == 0) { out += '/'; i += 2; }
                else if (key.compare(i, 3, "%25") == 0) { out += '%'; i += 2; }
                else out += key[i];
            }
            return out;
        }
        /** A scene's SHARED @scene props (one bag per scene, every flow's). */
        inline std::string sharedScene(const std::string& sceneId) { return "patter/scene/" + esc(sceneId); }
        /** Everything one flow registers starts with this. */
        inline std::string flow(const std::string& flowId) { return "patter/flow/" + esc(flowId) + "/"; }
        /** A flow's NOT-shared @patter globals. */
        inline std::string flowGlobals(const std::string& flowId) { return flow(flowId) + "patter"; }
        /** A flow's NOT-shared @scene props for one scene. */
        inline std::string flowScene(const std::string& flowId, const std::string& sceneId) { return flow(flowId) + "scene/" + esc(sceneId); }
    }

    /** A flat name/value map as the ordered map a bag loads. */
    inline OrderedMap<std::string, PatterValue> orderedOf(const std::map<std::string, PatterValue>& flat)
    {
        OrderedMap<std::string, PatterValue> values;
        for (const auto& e : flat) values.set(e.first, e.second);
        return values;
    }

    // One flow's own values (a FlowState's) as registry sections under flow `id`'s keys.
    inline ScopeRegistry::SaveBlob flowSections(const std::string& id, const FlowState& f)
    {
        ScopeRegistry::SaveBlob out;
        out.set(registrykeys::flowGlobals(id), orderedOf(f.scopes));
        for (const auto& kv : f.sceneBags) out.set(registrykeys::flowScene(id, kv.first), orderedOf(kv.second));
        return out;
    }

    // The inverse of flowSections: flow `id`'s sections in a registry save, without the id, into
    // `out`'s scopes and sceneBags. Values still waiting in the registry for a scene the flow hasn't
    // re-entered are in the save, so they come too.
    inline void flowValuesFrom(const std::string& id, const ScopeRegistry::SaveBlob& saved, FlowState& out)
    {
        const std::string prefix = registrykeys::flow(id);
        const std::string scenePrefix = "scene/";
        for (const auto& section : saved)
        {
            if (section.first.compare(0, prefix.size(), prefix) != 0) continue;
            const std::string rest = section.first.substr(prefix.size());
            std::map<std::string, PatterValue> values;
            for (const auto& kv : section.second) values[kv.first] = kv.second;
            if (rest == "patter") out.scopes = std::move(values);
            else if (rest.compare(0, scenePrefix.size(), scenePrefix) == 0)
                out.sceneBags[registrykeys::unesc(rest.substr(scenePrefix.size()))] = std::move(values);
        }
    }
}
