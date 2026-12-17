// Selectors: how a sequence, a shuffle, and a Best-match group pick one child, and the cursor each keeps.
// Free functions over explicit state (the eligible children, the cursor, the PRNG). Mirrors the JS runtime's
// selectors.ts.
#pragma once

#include <cmath>
#include <map>
#include <memory>
#include <set>
#include <string>
#include <vector>
#include "Bundle.h"
#include "SaveState.h"
#include "Checkpoint.h"

namespace patter
{
    // A draw of one of `n` items with the PRNG, never `avoid` (the last pick's index, or -1) when another is
    // left: the draw skips over it, so it consumes one number either way.
    template <typename Rng>
    int drawAvoiding(int n, int avoid, Rng rng)
    {
        int span = avoid >= 0 ? n - 1 : n;
        int i = static_cast<int>(std::floor(rng() * span));
        if (avoid >= 0 && i >= avoid) ++i;
        return i;
    }

    // A group's cursor in `map` (the shared ones, or a flow's own), made on first use. Inside a checkpoint the
    // first sight of it records how to put it back (shared ones once for every flow); `owner` keeps the map's
    // owner alive until the undo runs.
    inline SelectorState& cursorFor(std::map<std::string, SelectorState>& map, const std::string& groupId, Journal* journal,
                                    const Flow* flow, bool shared, std::shared_ptr<const void> owner)
    {
        if (journal && copiedSelectors(*journal, flow, shared).insert(groupId).second)
            recordMapEntry(journal, map, groupId, std::move(owner));
        return map[groupId];
    }

    // A sequence: the next eligible child in order. At the end, `repeat` starts again, `stick` stays on the last,
    // and `once` gives nothing.
    inline const Node* pickSequential(std::vector<const Node*>& elig, const std::string& exhaust, SelectorState& st)
    {
        int len = static_cast<int>(elig.size());
        int n = st.seq;
        st.seq = n + 1;
        if (exhaust == "repeat") return elig[n % len];
        if (n < len) return elig[n];
        if (exhaust == "stick") return elig[len - 1];
        return nullptr;
    }

    // A shuffle: draw without replacement from a bag filled from the eligible children, never repeating the
    // last pick when another is drawable.
    template <typename Rng>
    const Node* pickShuffle(std::vector<const Node*>& elig, const std::string& exhaust, SelectorState& st, Rng rng)
    {
        int len = static_cast<int>(elig.size());
        bool stick = exhaust == "stick";
        auto fill = [&]() {
            std::vector<std::string> ids;
            int upto = stick ? len - 1 : len;
            for (int i = 0; i < upto; ++i) ids.push_back(elig[i]->id);
            return ids;
        };
        auto isEligible = [&](const std::string& id) {
            for (const Node* c : elig) if (c->id == id) return true;
            return false;
        };
        if (!st.bagInit) { st.bag = fill(); st.bagInit = true; }
        // The bag was filled from the children eligible THEN. Draw only from those still eligible now, so
        // a child whose condition has since gone false is never drawn. If none of the bag is drawable, the
        // pass is over, exactly as when the bag is empty.
        bool anyDrawable = false;
        for (const std::string& id : st.bag) if (isEligible(id)) { anyDrawable = true; break; }
        if (!anyDrawable)
        {
            if (exhaust == "once") return nullptr;
            if (stick) { const Node* last = elig[len - 1]; st.hasLast = true; st.last = last->id; return last; }
            st.bag = fill();                       // repeat: reshuffle
            if (st.bag.empty()) return nullptr;
        }
        // Draw without replacement, never repeating the immediately-previous pick when another is
        // drawable. The pool keeps the bag's order, so when every member is still eligible the draw
        // consumes the PRNG exactly as it always did.
        std::vector<std::string> pool;
        pool.reserve(st.bag.size());
        for (const std::string& id : st.bag) if (isEligible(id)) pool.push_back(id);
        int p = -1;
        if (st.hasLast && pool.size() > 1)
            for (size_t k = 0; k < pool.size(); ++k) if (pool[k] == st.last) { p = static_cast<int>(k); break; }
        int i = drawAvoiding(static_cast<int>(pool.size()), p, rng);
        std::string pick = pool[static_cast<size_t>(i)];
        for (size_t k = 0; k < st.bag.size(); ++k) if (st.bag[k] == pick) { st.bag.erase(st.bag.begin() + k); break; }
        st.hasLast = true; st.last = pick;
        for (const Node* c : elig) if (c->id == pick) return c;
        return nullptr;
    }

    // order == "specificity" (Best match): keep the top matched-specificity tier, tie-break by the
    // seeded PRNG (no immediate repeat); a no-condition child scores 0 (the filler). Composes with
    // exhaust exactly like shuffle: repeat re-scores every draw; once/stick draw without replacement.
    template <typename Score, typename Rng>
    const Node* pickSpecificity(std::vector<const Node*>& elig, const std::string& exhaust, SelectorState& st, Score specScore, Rng rng)
    {
        bool repeat = exhaust == "repeat";
        std::vector<const Node*> pool;
        if (repeat) { pool = elig; }
        else
        {
            if (!st.bagInit) { for (const Node* c : elig) st.bag.push_back(c->id); st.bagInit = true; }
            for (const Node* c : elig)
            {
                bool inBag = false;
                for (const std::string& id : st.bag) if (id == c->id) { inBag = true; break; }
                if (inBag) pool.push_back(c);
            }
            if (pool.empty())
            {
                if (exhaust == "stick" && st.hasLast) for (const Node* c : elig) if (c->id == st.last) return c;
                return nullptr;
            }
        }
        // Top specificity tier among the drawable pool.
        int best = -1;
        std::vector<int> scores; scores.reserve(pool.size());
        for (const Node* c : pool) { int s = specScore(c); scores.push_back(s); if (s > best) best = s; }
        std::vector<const Node*> tier;
        for (size_t k = 0; k < pool.size(); ++k) if (scores[k] == best) tier.push_back(pool[k]);
        // A lone top-tier child is returned WITHOUT drawing, so a clear winner consumes no randomness.
        const Node* pick = nullptr;
        if (tier.size() == 1) { pick = tier[0]; }
        else
        {
            int p = -1;
            if (st.hasLast) for (size_t k = 0; k < tier.size(); ++k) if (tier[k]->id == st.last) { p = static_cast<int>(k); break; }
            int i = drawAvoiding(static_cast<int>(tier.size()), p, rng);
            pick = tier[static_cast<size_t>(i)];
        }
        if (!repeat)
            for (size_t k = 0; k < st.bag.size(); ++k) if (st.bag[k] == pick->id) { st.bag.erase(st.bag.begin() + k); break; }
        st.hasLast = true; st.last = pick->id;
        return pick;
    }
}
