// Addresses: a scene or block address to its internal id, and a property ref to its scope and name.
// Mirrors the JS runtime's addresses.ts.
#pragma once

#include <algorithm>
#include <functional>
#include <string>
#include <utility>
#include <vector>
#include "FlowHost.h"

namespace patter
{
    // Split a ref into scope + name. `isScope` says which heads are scopes: the registry's tokens
    // (@world, another engine's @story) plus @scene. Without them "@world.gold" splits to a @patter
    // property literally named "world.gold", which reads as absent and takes the falsy branch in
    // silence. A head that is not a scope, and a bare `@name`, are @patter.
    inline std::pair<std::string, std::string> splitRef(const std::string& ref,
                                                       const std::function<bool(const std::string&)>& isScope)
    {
        std::string body = (!ref.empty() && ref[0] == '@') ? ref.substr(1) : ref;
        size_t dot = body.find('.');
        if (dot != std::string::npos && body.find('.', dot + 1) == std::string::npos)
        {
            std::string head = body.substr(0, dot), tail = body.substr(dot + 1);
            if (head == "scene" || head == "patter" || (isScope && isScope(head))) return { head, toLower(tail) };
        }
        return { "patter", toLower(body) };
    }

    // The one rule for resolving a scene address, used by openFlow, goto, and every engine lookup: its gameId
    // (the host-facing address, spec 6) first, then its internal id. Empty when it doesn't resolve.
    inline std::string resolveScene(const FlowHost& host, const std::string& ref)
    {
        auto it = host.sceneGameIdToId.find(ref);
        if (it != host.sceneGameIdToId.end()) return it->second;
        return host.bundle->scenes.count(ref) ? ref : std::string();
    }

    // The one rule for a block address, always WITHIN a scene: its gameId there first, then the internal
    // id of a block in that scene. A real block of another scene does not resolve. Empty when it does not.
    inline std::string resolveBlock(const FlowHost& host, const std::string& sceneId, const std::string& ref)
    {
        auto m = host.blockGameIdToId.find(sceneId);
        if (m != host.blockGameIdToId.end())
        {
            auto it = m->second.find(ref);
            if (it != m->second.end()) return it->second;
        }
        auto owner = host.blockToScene.find(ref);
        return owner != host.blockToScene.end() && owner->second == sceneId ? ref : std::string();
    }

    // Split a ref against the registry's current tokens (@scene is always Patter's). Memoised per ref;
    // the memo is dropped when the registry's set of scopes moves.
    inline std::pair<std::string, std::string> splitHostRef(const FlowHost& host, const std::string& ref)
    {
        const ScopeRegistry& reg = *host.registry;
        if (host.refSplitRevision != reg.revision())
        {
            host.refSplitCache.clear();
            host.refSplitRevision = reg.revision();
        }
        auto hit = host.refSplitCache.find(ref);
        if (hit != host.refSplitCache.end()) return hit->second;
        // Another engine's scope the content names (`@story.act`) is a scope even before that engine
        // registers it: a write then fails naming it, where it would otherwise land in @patter as
        // `story.act`.
        const std::vector<std::string>& external = host.bundle->externalScopes;
        auto split = splitRef(ref, std::function<bool(const std::string&)>(
            [&reg, &external](const std::string& t)
            {
                return reg.has(t) || std::find(external.begin(), external.end(), t) != external.end();
            }));
        host.refSplitCache.emplace(ref, split);
        return split;
    }

    // A scene reference to its internal id by the one address rule (resolveScene); an unknown one passes
    // through, for the caller to find nothing.
    inline std::string lookupScene(const FlowHost& host, const std::string& r)
    {
        if (r.empty()) return "";
        const std::string id = resolveScene(host, r);
        return id.empty() ? r : id;
    }
    // A block reference to its internal id by the one address rule (resolveBlock): with a scene, only a
    // block IN that scene resolves, so a block of another scene is empty here and the caller finds nothing.
    // With no scene, only an internal id resolves, since a block's gameId is only unique within its scene.
    inline std::string lookupBlock(const FlowHost& host, const std::string& sceneId, const std::string& r)
    {
        if (r.empty()) return "";
        if (sceneId.empty()) return r;
        return resolveBlock(host, sceneId, r);
    }

    // A scene's host-facing address (gameId) by internal id; empty if unknown.
    inline std::string sceneAddress(const FlowHost& host, const std::string& sceneId)
    {
        auto it = host.bundle->scenes.find(sceneId);
        return it != host.bundle->scenes.end() ? effectiveGameId(it->second.gameId, it->second.name) : std::string();
    }

    // A block's host-facing address (gameId) by internal id; empty if unknown.
    inline std::string blockAddress(const FlowHost& host, const std::string& blockId)
    {
        auto it = host.blockById.find(blockId);
        return it != host.blockById.end() ? effectiveGameId(it->second->gameId, it->second->name) : std::string();
    }
}
