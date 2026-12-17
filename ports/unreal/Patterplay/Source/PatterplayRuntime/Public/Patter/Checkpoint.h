// Checkpoints: the journal an open checkpoint keeps, and the opaque handle a game holds. Mirrors the JS
// runtime's checkpoint.ts.
#pragma once

#include <functional>
#include <map>
#include <optional>
#include <memory>
#include <set>
#include <string>
#include <utility>
#include <vector>
#include "Kernel.h"

namespace patter
{
    class Engine;
    class Flow;

    // What an open checkpoint records: how to undo each change, newest last. Each piece of state records
    // itself when it changes (a value, a count, a cursor), never a copy of everything, so a checkpoint
    // costs what the steps inside it do, however much history the game has built up. An undo that names
    // a flow or a bag holds it by shared_ptr, so it outlives whatever a rollback replaces.
    struct Journal
    {
        std::vector<std::function<void()>> undo;
        /** Flows whose cursor is already recorded (or opened inside the checkpoint, so closed on rollback). */
        std::set<const Flow*> flows;
        /** Flows opened inside the checkpoint. */
        std::set<const Flow*> opened;
        /** Selector cursors already copied: shared ones by group id, a flow's own in `flowSelectors`. */
        std::set<std::string> selectors;
        std::map<const Flow*, std::set<std::string>> flowSelectors;
    };

    // An open checkpoint, from Engine::checkpoint(). Opaque: hand it back to rollback() or commit(). A
    // default-constructed one is empty, and is never the open one.
    class Checkpoint
    {
    public:
        Checkpoint() = default;
    private:
        friend class Engine;
        explicit Checkpoint(std::shared_ptr<Journal> journal) : journal_(std::move(journal)) {}
        std::shared_ptr<Journal> journal_;
    };

    /** Before a write to `bag`, record how to put back its value of `name` (nothing when it has none). The
     *  undo holds the bag, so it outlives whatever a rollback replaces. No checkpoint open: nothing. */
    inline void recordBagValue(Journal* journal, const std::shared_ptr<PropertyBag>& bag, const std::string& name)
    {
        if (!journal) return;
        std::optional<PatterValue> prev = bag->get(name);
        if (prev) journal->undo.push_back([bag, name, was = *prev] { bag->set(name, was); });
    }

    /** Write a registry value as `host` (the game) or the story, recording how to put the old one back. Recorded
     *  after the write: one a read-only scope refused never happened, so has nothing to undo. */
    inline void setRecorded(Journal* journal, const std::shared_ptr<ScopeRegistry>& registry, const std::string& scope,
                            const std::string& name, const PatterValue& value, bool host)
    {
        std::optional<PatterValue> prev = journal ? registry->get(scope, name) : std::nullopt;
        registry->set(scope, name, value, host);
        if (journal && prev)
        {
            std::shared_ptr<ScopeRegistry> reg = registry;
            journal->undo.push_back([reg, scope, name, was = *prev] { reg->set(scope, name, was, /*host=*/true); });
        }
    }

    /** The selector cursors the checkpoint has already copied: the shared ones, or `flow`'s own. */
    inline std::set<std::string>& copiedSelectors(Journal& journal, const Flow* flow, bool shared)
    {
        return shared ? journal.selectors : journal.flowSelectors[flow];
    }

    /** Before a change to `map`, record how to put back its entry for `key` as it is now (or remove it, if it has
     *  none). `owner` keeps whatever holds the map alive until the undo has run. */
    template <typename Map>
    void recordMapEntry(Journal* journal, Map& map, const typename Map::key_type& key, std::shared_ptr<const void> owner = nullptr)
    {
        if (!journal) return;
        auto was = map.find(key);
        const bool had = was != map.end();
        typename Map::mapped_type copy = had ? was->second : typename Map::mapped_type{};
        Map* m = &map;
        journal->undo.push_back([m, owner = std::move(owner), key, had, copy]
        {
            if (had) (*m)[key] = copy; else m->erase(key);
        });
    }
}
