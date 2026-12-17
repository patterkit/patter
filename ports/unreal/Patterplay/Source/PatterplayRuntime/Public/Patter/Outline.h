// The outline: a read-only view of the authored tree (scenes, blocks, groups and snippets, beats) for tooling,
// the beat sequence, the cast, and the tags, gameData, and extensions a scene, block, or snippet carries, read
// by address. Free functions over the FlowHost; Engine's methods call them. Mirrors the JS runtime's outline.ts.
#pragma once

#include <set>
#include <string>
#include <vector>
#include "FlowHost.h"
#include "Addresses.h"
#include "BundleIndex.h"
#include "Steps.h"

namespace patter
{
    // A beat as the outline shows it: its source-locale text and names, its pause, its data, and its tags.
    inline BeatInfo beatInfo(const FlowHost& host, const Beat& beat)
    {
        BeatInfo info;
        info.id = beat.id;
        info.kind = beat.kind;
        if (beat.kind == "line")
        {
            if (!beat.character.empty())
            {
                info.character = beat.character;
                if (const std::string* name = characterName(host, beat.character, true)) info.characterName = *name;
            }
            info.direction = beat.direction;
            if (beat.hasQualifier)
            {
                info.qualifier = beat.qualifier;
                if (const std::string* name = qualifierName(host, beat.qualifier, true)) info.qualifierName = *name;
            }
            speakerLabelOf(host, beat.hasCharacter, beat.character, beat.hasQualifier, beat.qualifier, info.speakerLabel, true);
        }
        if (beat.kind == "line" || beat.kind == "text")
        {
            auto pad = host.padIndex.find(beat.id);
            info.padAfter = pad != host.padIndex.end() ? pad->second.resolved : DEFAULT_PAD_AFTER;
            if (pad != host.padIndex.end() && pad->second.hasOwn) { info.hasOwnPadAfter = true; info.ownPadAfter = pad->second.own; }
            auto t = host.defaultStrings->find(beat.id);
            if (t != host.defaultStrings->end()) info.text = t->second;   // source, un-interpolated
        }
        if (beat.gameData) for (const auto& kv : *beat.gameData) info.gameData.emplace_back(kv.first, kv.second);
        info.extensions = beat.extensions;
        info.tags = tagsOf(host, beat.id);
        return info;
    }

    // Every beat under a run of nodes, in document order, flattened through groups.
    inline void collectBeats(const FlowHost& host, const std::vector<NodePtr>& nodes, const std::string& sceneId, const std::string& blockId,
                             std::vector<FlatBeat>& into)
    {
        for (const NodePtr& n : nodes)
        {
            if (n->isGroup()) { collectBeats(host, n->children, sceneId, blockId, into); continue; }
            for (const Beat& b : n->beats)
                into.push_back(FlatBeat{ sceneId, blockId, n->id, beatInfo(host, b) });
        }
    }

    // One node of the authored tree, with its subtree.
    inline OutlineNode outlineNode(const FlowHost& host, const Node& n)
    {
        OutlineNode on;
        on.type = n.type;
        on.id = n.id;
        on.tags = tagsOf(host, n.id);
        if (n.isGroup())
        {
            on.selector = n.selector;
            if (n.prompt) { on.hasPrompt = true; on.prompt = beatInfo(host, *n.prompt); }
            for (const NodePtr& c : n.children) on.children.push_back(outlineNode(host, *c));
        }
        else
        {
            for (const Beat& b : n.beats) on.beats.push_back(beatInfo(host, b));
            if (n.jump) { on.jumpTo = n.jump->to; on.jumpMode = n.jump->mode; }
        }
        return on;
    }

    // The authored tree: scenes, blocks, their children (groups kept), and each snippet's beats, in authored
    // order, per-beat data at the source locale.
    inline std::vector<OutlineScene> outlineOf(const FlowHost& host)
    {
        std::vector<OutlineScene> out;
        for (const Scene* sp : host.bundle->scenesInOrder())
        {
            const Scene& scene = *sp;
            OutlineScene os;
            os.id = scene.id;
            os.gameId = effectiveGameId(scene.gameId, scene.name);
            os.name = scene.name;
            if (scene.gameData) os.gameData.assign(scene.gameData->begin(), scene.gameData->end());
            os.extensions = scene.extensions;
            os.tags = tagsOf(host, scene.id);
            for (const Block& block : scene.blocks)
            {
                OutlineBlock ob;
                ob.id = block.id;
                ob.gameId = effectiveGameId(block.gameId, block.name);
                ob.name = block.name;
                if (block.gameData) ob.gameData.assign(block.gameData->begin(), block.gameData->end());
                ob.extensions = block.extensions;
                ob.tags = tagsOf(host, block.id);
                for (const NodePtr& n : block.children) ob.children.push_back(outlineNode(host, *n));
                os.blocks.push_back(std::move(ob));
            }
            out.push_back(std::move(os));
        }
        return out;
    }

    // Every beat in document order, flattened through groups, with its scene, block, and snippet.
    inline std::vector<FlatBeat> beatSequenceOf(const FlowHost& host)
    {
        std::vector<FlatBeat> seq;
        for (const Scene* scene : host.bundle->scenesInOrder())
            for (const Block& block : scene->blocks) collectBeats(host, block.children, scene->id, block.id, seq);
        return seq;
    }

    // ----- The cast -----

    // Every cast member the project declares, in authored order. A nameless member (a hand-edited bundle) is
    // left out.
    inline std::vector<std::string> projectCast(const FlowHost& host)
    {
        std::vector<std::string> names;
        names.reserve(host.bundle->cast.size());
        for (const auto& c : host.bundle->cast) if (!c.name.empty()) names.push_back(c.name);
        return names;
    }

    // Collect the speakers under a run of nodes in document order. A group gives its option prompt's speaker
    // (a prompt is a line or text beat) before its children's.
    inline void collectCast(const std::vector<NodePtr>& nodes, std::set<std::string>& seen, std::vector<std::string>& into)
    {
        for (const auto& n : nodes)
        {
            if (n->type == "group")
            {
                if (n->prompt && n->prompt->kind == "line" && !n->prompt->character.empty()
                    && seen.insert(n->prompt->character).second)
                    into.push_back(n->prompt->character);
                collectCast(n->children, seen, into);
                continue;
            }
            for (const auto& beat : n->beats)
                if (beat.kind == "line" && !beat.character.empty() && seen.insert(beat.character).second)
                    into.push_back(beat.character);
        }
    }

    // ----- By address -----

    inline std::vector<std::string> tagsForScene(const FlowHost& host, const std::string& sceneRef)
    {
        return tagsOf(host, lookupScene(host, sceneRef));
    }

    inline std::vector<std::string> tagsForBlock(const FlowHost& host, const std::string& sceneRef, const std::string& blockRef)
    {
        return tagsOf(host, lookupBlock(host, lookupScene(host, sceneRef), blockRef));
    }

    inline GameData gameDataForScene(const FlowHost& host, const std::string& sceneRef)
    {
        auto it = host.bundle->scenes.find(lookupScene(host, sceneRef));
        return it != host.bundle->scenes.end() && it->second.gameData ? *it->second.gameData : GameData{};
    }

    inline GameData gameDataForBlock(const FlowHost& host, const std::string& sceneRef, const std::string& blockRef)
    {
        auto it = host.blockById.find(lookupBlock(host, lookupScene(host, sceneRef), blockRef));
        return it != host.blockById.end() && it->second->gameData ? *it->second->gameData : GameData{};
    }

    inline NodeExtensions extensionsForScene(const FlowHost& host, const std::string& sceneRef)
    {
        auto it = host.bundle->scenes.find(lookupScene(host, sceneRef));
        return it != host.bundle->scenes.end() ? it->second.extensions : NodeExtensions{};
    }

    inline NodeExtensions extensionsForBlock(const FlowHost& host, const std::string& sceneRef, const std::string& blockRef)
    {
        auto it = host.blockById.find(lookupBlock(host, lookupScene(host, sceneRef), blockRef));
        return it != host.blockById.end() ? it->second->extensions : NodeExtensions{};
    }

    inline NodeExtensions extensionsForSnippet(const FlowHost& host, const std::string& snippetId)
    {
        auto it = host.nodeIndex.find(snippetId);
        return it != host.nodeIndex.end() && it->second->isSnippet() ? it->second->extensions : NodeExtensions{};
    }
}
