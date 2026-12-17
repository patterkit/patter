// The indexes built once per bundle (addresses, nodes and beats, author tags, line padding) and walking its
// tree. Mirrors the JS runtime's bundle-index.ts, with its tags.ts and pads.ts.
#pragma once

#include <cstddef>
#include <functional>
#include <map>
#include <set>
#include <string>
#include <vector>
#include "Bundle.h"
#include "FlowHost.h"

namespace patter
{
    inline void walkNodes(const std::vector<NodePtr>& nodes, const std::function<void(const Node*)>& visit)
    {
        for (const auto& n : nodes)
        {
            visit(n.get());
            if (n->isGroup()) walkNodes(n->children, visit);
        }
    }

    // Author tags: combine inherited + own, deduped, preserving first-seen order.
    inline std::vector<std::string> dedupeTags(const std::vector<std::string>& own, const std::vector<std::string>& inherited)
    {
        std::set<std::string> seen;
        std::vector<std::string> out;
        for (const auto& t : inherited) if (seen.insert(t).second) out.push_back(t);
        for (const auto& t : own) if (seen.insert(t).second) out.push_back(t);
        return out;
    }
    // Walk groups/snippets carrying the parent's accumulated tags; record each node's and each beat's,
    // an option's prompt beat included.
    inline void indexTags(FlowHost& host, const std::vector<NodePtr>& nodes, const std::vector<std::string>& inherited)
    {
        for (const auto& n : nodes)
        {
            std::vector<std::string> acc = dedupeTags(n->tags, inherited);
            host.tagIndex[n->id] = acc;
            // An option's prompt beat is a beat like any other: its own tags plus the option's.
            if (n->isGroup() && n->prompt) host.tagIndex[n->prompt->id] = dedupeTags(n->prompt->tags, acc);
            if (n->isGroup()) indexTags(host, n->children, acc);
            else for (const auto& beat : n->beats) host.tagIndex[beat.id] = dedupeTags(beat.tags, acc);
        }
    }
    // Line padding (design/proposals/line-padding.md): record each line and text beat's pause, its own
    // `padAfter` else the nearest `padAfterDefault` above it (snippet, then each group innermost first; the
    // caller passes the block's, scene's, or project's). A snippet's last line or text beat is clamped to
    // zero or more: what follows the seam isn't certain, so nothing can cut in on it. A negative pause before
    // a game event stands (the event starts as the line ends), and a game event doesn't count as a snippet's
    // last line. An option's prompt is the head of its option's run: it resolves through the option and is
    // never clamped.
    inline void setPad(FlowHost& host, const Beat& beat, double inherited, bool clamp)
    {
        BeatPad pad;
        if (beat.hasPadAfter) { pad.hasOwn = true; pad.own = beat.padAfter; }
        pad.resolved = beat.hasPadAfter ? beat.padAfter : inherited;
        if (clamp && pad.resolved < 0) pad.resolved = 0;
        host.padIndex[beat.id] = pad;
    }
    inline void indexPads(FlowHost& host, const std::vector<NodePtr>& nodes, double inherited)
    {
        auto spoken = [](const Beat& b) { return b.kind == "line" || b.kind == "text"; };
        for (const auto& n : nodes)
        {
            const double def = n->hasPadAfterDefault ? n->padAfterDefault : inherited;
            if (n->isGroup())
            {
                if (n->prompt) setPad(host, *n->prompt, def, false);
                indexPads(host, n->children, def);
                continue;
            }
            // Only the snippet's last line or text beat (game events don't count) is clamped.
            std::size_t last = n->beats.size();
            for (std::size_t i = 0; i < n->beats.size(); ++i) if (spoken(n->beats[i])) last = i;
            for (std::size_t i = 0; i < n->beats.size(); ++i)
                if (spoken(n->beats[i])) setPad(host, n->beats[i], def, i == last);
        }
    }

    // A node's or beat's accumulated author tags; empty for an unknown id.
    inline std::vector<std::string> tagsOf(const FlowHost& host, const std::string& id)
    {
        auto it = host.tagIndex.find(id);
        return it != host.tagIndex.end() ? it->second : std::vector<std::string>{};
    }

    // The indexes built once per bundle: addresses, nodes and beats, each option's choice, author tags
    // (scene, then block, then node, each with its ancestors', deduped, outermost first), and line padding
    // (the nearest default above each beat, block over scene over project).
    inline void buildSceneIndexes(FlowHost& host, const Bundle& bundle)
    {
        for (const auto& kv : bundle.scenes)
        {
            const std::string& sceneId = kv.first; const Scene& scene = kv.second;
            host.sceneGameIdToId[effectiveGameId(scene.gameId, scene.name)] = sceneId;
            std::map<std::string, std::string> blockAddrs;
            std::vector<std::string> sceneTags = dedupeTags(scene.tags, {});
            host.tagIndex[sceneId] = sceneTags;
            for (const auto& block : scene.blocks)
            {
                host.blockToScene[block.id] = sceneId;
                host.blockById[block.id] = &block;
                blockAddrs[effectiveGameId(block.gameId, block.name)] = block.id;
                std::vector<std::string> blockTags = dedupeTags(block.tags, sceneTags);
                host.tagIndex[block.id] = blockTags;
                walkNodes(block.children, [&](const Node* n)
                {
                    host.nodeIndex[n->id] = n;
                    if (n->isGroup())
                    {
                        if (n->prompt) host.beatIndex[n->prompt->id] = n->prompt.get();
                        if (n->selector == "choice") for (const auto& option : n->children) host.optionChoice[option->id] = n->id;
                    }
                    else for (const auto& beat : n->beats) host.beatIndex[beat.id] = &beat;
                });
                indexTags(host, block.children, blockTags);
                const double projectPad = bundle.hasPadAfterDefault ? bundle.padAfterDefault : DEFAULT_PAD_AFTER;
                const double scenePad = scene.hasPadAfterDefault ? scene.padAfterDefault : projectPad;
                indexPads(host, block.children, block.hasPadAfterDefault ? block.padAfterDefault : scenePad);
            }
            host.blockGameIdToId[sceneId] = blockAddrs;
        }
    }
}
