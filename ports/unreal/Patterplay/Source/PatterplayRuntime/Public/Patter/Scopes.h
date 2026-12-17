// Scopes in the registry: the bundle's declarations in the registry's terms, and the resolvers a bound host
// scope registers. Mirrors the JS runtime's scopes.ts.
#pragma once

#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <vector>
#include "Kernel.h"
#include "Bundle.h"
#include "Types.h"
#include "FlowHost.h"

namespace patter
{
    // A bound HostScope as the registry's resolver: the one adapter between the shape a game binds
    // (and UPatterWorld hands over) and the shared registry's foreign scope.
    class HostScopeResolver : public IScopeResolver
    {
    public:
        explicit HostScopeResolver(HostScope scope) : scope_(std::move(scope)) {}
        std::optional<PatterValue> get(const std::string& name) const override
        {
            if (!scope_.get) return std::nullopt;
            const PatterValue* v = scope_.get(name);
            return v ? std::optional<PatterValue>(*v) : std::nullopt;
        }
        bool canSet() const override { return static_cast<bool>(scope_.set); }
        void set(const std::string& name, const PatterValue& value) override { scope_.set(name, value); }
    private:
        HostScope scope_;
    };

    // A bound host scope's resolver, reading a declared name the game hasn't set as its declared default:
    // the value the story would read with nothing bound (the declaration's `default`, else its type's,
    // the kernel's defaultFor), so binding a World never turns a default into unset. Writes, and every
    // name the game has set, go straight through; the game's own store is never written. Names reach the
    // resolver lower-cased and match declarations case-insensitively. The same rule on every runtime.
    class DeclaredDefaultsResolver : public IScopeResolver
    {
    public:
        DeclaredDefaultsResolver(std::shared_ptr<IScopeResolver> inner, const std::vector<ScopeDeclaration>& decls)
            : inner_(std::move(inner))
        {
            for (const auto& d : decls) defaults_.emplace(toLower(d.name), d.defaultOrTypeDefault());
        }
        std::optional<PatterValue> get(const std::string& name) const override
        {
            std::optional<PatterValue> v = inner_->get(name);
            if (v) return v;
            auto it = defaults_.find(toLower(name));
            return it != defaults_.end() ? std::optional<PatterValue>(it->second) : v;
        }
        bool canSet() const override { return inner_->canSet(); }
        void set(const std::string& name, const PatterValue& value) override { inner_->set(name, value); }
    private:
        std::shared_ptr<IScopeResolver> inner_;
        std::map<std::string, PatterValue> defaults_;
    };

    // The resolver a bound host scope registers: the game's, with its declarations' defaults behind it
    // (DeclaredDefaultsResolver). No declarations: the resolver as given.
    inline std::shared_ptr<IScopeResolver> withDeclaredDefaults(
        std::shared_ptr<IScopeResolver> resolver, const std::vector<ScopeDeclaration>& decls)
    {
        if (decls.empty()) return resolver;
        return std::make_shared<DeclaredDefaultsResolver>(std::move(resolver), decls);
    }

    // A bundle's host-scope declaration in the registry's vocabulary.
    inline ScopeDeclaration toForeignDecl(const HostScopeDecl& d)
    {
        ScopeDeclaration sd;
        sd.name = d.name;
        sd.type = d.type;
        if (!d.values.empty()) sd.values = d.values;
        if (!d.stages.empty()) sd.stages = d.stages;
        if (d.hasDefault) sd.defaultValue = d.def;
        if (d.hasWritable) sd.writable = d.writable;
        return sd;
    }

    // A self-backed host scope's declaration (the standalone @world): the scope's own `writable`
    // default folded in, since an owned bag reads writability per declaration. Names fold to lower
    // case in the bag, as the compiler emits every reference ("isNight" is read as "isnight").
    inline ScopeDeclaration selfBackedDecl(const HostScopeDecl& d, const HostScopeSpec& spec)
    {
        ScopeDeclaration sd = toForeignDecl(d);
        if (!d.hasWritable && spec.hasWritable) sd.writable = spec.writable;
        return sd;
    }

    /** A bundle PropertyDecl as the shared kernel's ScopeDeclaration: the same property in
     *  the two vocabularies. `temporary` and `shared` are the engine's business, not the bag's. */
    inline ScopeDeclaration toScopeDecl(const PropertyDecl& d)
    {
        ScopeDeclaration sd;
        sd.name = d.name;
        sd.type = d.type;
        if (!d.values.empty()) sd.values = d.values;
        if (!d.stages.empty()) sd.stages = d.stages;
        if (d.hasDefault) sd.defaultValue = d.def;
        return sd;
    }

    /** The seed value for a property declaration (its default, else the type default): the kernel's
     *  defaultFor, one rule with the bags'. */
    inline PatterValue propDefault(const PropertyDecl& d) { return toScopeDecl(d).defaultOrTypeDefault(); }

    /** One half of a scene's props: the shared ones (the shared @scene bag) or the rest (the flow's own). */
    inline std::vector<ScopeDeclaration> declsFor(
        const std::vector<PropertyDecl>& props, const std::set<std::string>* shared, bool wantShared)
    {
        std::vector<ScopeDeclaration> out;
        for (const auto& d : props)
        {
            bool isShared = shared && shared->count(toLower(d.name)) > 0;
            if (isShared == wantShared) out.push_back(toScopeDecl(d));
        }
        return out;
    }

    /** The @patter globals bag: prefixed "@patter.", which is both the address a row reports
     *  and the log path. */
    inline std::shared_ptr<PropertyBag> makeSharedPatter(const std::vector<PropertyDecl>& props)
    {
        std::vector<ScopeDeclaration> decls;
        for (const auto& d : props) decls.push_back(toScopeDecl(d));
        return std::make_shared<PropertyBag>(&decls, nullptr, "@patter.");
    }

    /** Whether a property is shared across flows: its own `shared` flag, else its scope's default (a @patter
     *  global is shared, a scene's @scene prop is per-flow). */
    inline bool isSharedDecl(const PropertyDecl& d, bool scopeDefault) { return d.hasShared ? d.shared : scopeDefault; }

    /** The @patter globals split by their `shared` flag: the shared ones live in the engine's bag, the rest
     *  seed each flow's own. */
    inline void splitPatterProperties(FlowHost& host, const Bundle& bundle)
    {
        for (const auto& p : bundle.properties)
        {
            if (isSharedDecl(p, true)) { host.patterSharedDecls.push_back(p); host.patterSharedNames.insert(toLower(p.name)); }
            else host.patterLocalDecls.push_back(p);
        }
    }

    /** Per scene, the names of its shared @scene props. */
    inline void sharedSceneNames(FlowHost& host, const Bundle& bundle)
    {
        for (const auto& kv : bundle.scenes)
        {
            std::set<std::string> names;
            for (const auto& p : kv.second.sceneProps) if (isSharedDecl(p, false)) names.insert(toLower(p.name));
            host.sceneSharedNames[kv.first] = names;
        }
    }
}
