// Reading a compiled bundle (a .patterc's JSON) into patter::Bundle: the ONE reader, for every JSON
// library a host parses with.
//
// The plugin's loader (over Unreal's FJsonValue) and the TestHost (over its own JsonValue) both call
// parseBundle, so the corpus checks the reader games use. What stays per host is how to read its JSON type:
// the BundleJson specialisation below, as AstJson is for the expression AST.
//
// Throws std::runtime_error ("bundle: missing/invalid field '<key>'") when a required field is absent or
// the wrong shape, and the AST deserialiser's ExprError for a malformed expression. The plugin's loader
// catches either and reports it through its Error string; the TestHost lets it throw.
#pragma once

#include <cmath>
#include <cstddef>
#include <stdexcept>
#include <string>
#include <vector>
#include "Patter/Bundle.h"

namespace patter
{
    /** How to read the OBJECT side of one JSON library, for parseBundle. Arrays, strings, numbers, and
     *  booleans are read through AstJson<J> (Patter/Expr/Ast.h), which every host already specialises
     *  for the expression AST, so they are said once per library rather than twice. A host supplies:
     *
     *    static bool isObject(const J& v);
     *    static bool isNull(const J& v);
     *    static bool isNumber(const J& v);
     *    static bool isBool(const J& v);
     *    static const J* find(const J& object, const char* key);    // nullptr when absent, or v is no object
     *    template <typename Fn>
     *    static void forEachField(const J& object, Fn&& fn);        // fn(const std::string& key, const J& value)
     *
     *  forEachField MUST visit fields in document order: the scenes object's key order is the authored
     *  scene order (sceneOrder), which a sorted map loses.
     *
     *  There is no default, unlike AstJson's: a missing specialisation is a compile error, not a guess at
     *  the library's shape. */
    template <typename J>
    struct BundleJson;

    template <typename J>
    class BundleReader
    {
        using T = BundleJson<J>;
        using A = AstJson<J>;

    public:
        static Bundle read(const J& root)
        {
            Bundle out;
            readHeader(root, out);
            readSpeakers(root, out);
            readProperties(root, out);
            readStrings(root, out);
            readGameDataFields(root, out);
            readExtensions(root, out);
            readScenes(root, out);
            return out;
        }

    private:
        // The schema, the content hashes, localisation, captions, locales, and where play starts.
        static void readHeader(const J& root, Bundle& out)
        {
            if (const J* p = field(root, "schema")) out.schema = text(*p);
            if (const J* p = field(root, "voiced")) out.voiced = flag(*p);
            if (const J* ct = field(root, "content"))
            {
                if (const J* p = field(*ct, "hash")) out.contentHash = text(*p);
                if (const J* p = field(*ct, "structureHash")) out.structureHash = text(*p);
                if (const J* p = field(*ct, "project")) out.contentProject = text(*p);
                if (const J* p = field(*ct, "version")) out.contentVersion = text(*p);
            }
            if (const J* lz = field(root, "localisation"))
            {
                if (const J* p = field(*lz, "mode")) out.localisation.mode = text(*p);
                if (const J* p = field(*lz, "sourceDebug")) out.localisation.sourceDebug = flag(*p);
            }
            // The project's own caption delimiters and caption character. Absent means the default
            // [ ] and SFX; present, both delimiters are required.
            if (const J* cc = field(root, "closedCaptions"))
            {
                out.closedCaptions.present = true;
                out.closedCaptions.open = reqString(*cc, "open");
                out.closedCaptions.close = reqString(*cc, "close");
                if (const J* p = field(*cc, "character")) out.closedCaptions.character = text(*p);
            }

            const J& loc = reqObject(root, "locales");
            out.locales.defaultLocale = reqString(loc, "default");
            if (const J* p = field(loc, "included")) out.locales.included = strList(*p);

            // The project's start: a flow opened or reset with no scene starts here. Absent (or with no scene)
            // means the first scene in authored order.
            if (const J* st = field(root, "start"))
                if (const J* sc = field(*st, "scene"))
                {
                    out.start.present = true;
                    out.start.scene = text(*sc);
                    if (const J* bl = field(*st, "block")) out.start.block = text(*bl);
                }
        }

        // The cast, the speaker qualifiers, and the speaker pattern.
        static void readSpeakers(const J& root, Bundle& out)
        {
            if (const J* p = field(root, "cast"))
                eachElement(*p, [&](const J& c)
                {
                    Cast cast;
                    cast.name = reqString(c, "name");
                    if (const J* q = field(c, "displayName")) cast.displayName = text(*q);
                    // The pairs this character overrides, qualifier gameId to source label; a value that isn't
                    // text labels nothing.
                    if (const J* q = field(c, "qualifierLabels"))
                        eachField(*q, [&](const std::string& gameId, const J& label)
                        {
                            if (A::isString(label)) cast.qualifierLabels[gameId] = A::str(label);
                        });
                    out.cast.push_back(cast);
                });
            if (const J* p = field(root, "qualifiers"))
                eachElement(*p, [&](const J& q)
                {
                    // One without a gameId names nothing a line could store: skipped, as the reference does.
                    Qualifier qualifier;
                    if (const J* g = field(q, "gameId")) qualifier.gameId = text(*g);
                    if (qualifier.gameId.empty()) return;
                    if (const J* n = field(q, "name")) if (A::isString(*n)) { qualifier.hasName = true; qualifier.name = A::str(*n); }
                    out.qualifiers.push_back(qualifier);
                });

            if (const J* p = field(root, "speakerPattern"))
                if (A::isString(*p)) { out.hasSpeakerPattern = true; out.speakerPattern = A::str(*p); }
        }

        // The project's pauses and speed, its @patter properties, its host scopes, and the scopes other engines own.
        static void readProperties(const J& root, Bundle& out)
        {
            if (const J* p = field(root, "padAfterDefault")) readPad(*p, out.hasPadAfterDefault, out.padAfterDefault);
            // The project's speed for an estimate: a finite number, like a pause; anything else is unset.
            if (const J* p = field(root, "estimateSpeed")) readPad(*p, out.hasEstimateSpeed, out.estimateSpeed);

            if (const J* p = field(root, "properties"))
                eachElement(*p, [&](const J& d) { out.properties.push_back(propDecl(d)); });

            // Declared host scopes (@world). Skipping this is not a missing feature but a silently
            // different story: the reference reads as a graceful false and the gated branch never runs.
            if (const J* reg = field(root, "scopeRegistry"))
            {
                out.scopeRegistry.present = true;
                if (const J* p = field(*reg, "version"))
                    if (T::isNumber(*p)) out.scopeRegistry.version = static_cast<int>(A::num(*p));
                if (const J* p = field(*reg, "scopes"))
                    eachElement(*p, [&](const J& s)
                    {
                        HostScopeSpec spec;
                        spec.token = reqString(s, "token");
                        if (const J* w = field(s, "writable"))
                            if (T::isBool(*w)) { spec.hasWritable = true; spec.writable = A::boolean(*w); }
                        // Present-but-empty is a declared scope with nothing in it; ABSENT is opaque.
                        if (const J* decls = field(s, "declarations"))
                            if (A::isArray(*decls))
                            {
                                spec.hasDeclarations = true;
                                eachElement(*decls, [&](const J& d) { spec.declarations.push_back(hostDecl(d)); });
                            }
                        out.scopeRegistry.scopes.push_back(spec);
                    });
            }

            // Other engines' scopes the content names (`story`). Skipped, a write to one would land in
            // @patter under a dotted name, and a game that never registered it would hear nothing.
            if (const J* p = field(root, "externalScopes")) out.externalScopes = strList(*p);
        }

        // Every locale's string table.
        static void readStrings(const J& root, Bundle& out)
        {
            if (const J* strs = field(root, "strings"))
                eachField(*strs, [&](const std::string& locale, const J& table)
                {
                    std::map<std::string, std::string> t;
                    eachField(table, [&](const std::string& id, const J& s) { t[id] = text(s); });
                    out.strings[locale] = t;
                });
        }

        // The gameData fields each node kind declares.
        static void readGameDataFields(const J& root, Bundle& out)
        {
            if (const J* gdf = field(root, "gameDataFields"))
                eachField(*gdf, [&](const std::string& kind, const J& list)
                {
                    std::vector<GameDataField> fields;
                    eachElement(list, [&](const J& f)
                    {
                        GameDataField gf;
                        gf.name = reqString(f, "name");
                        if (const J* q = field(f, "type")) gf.type = text(*q);
                        if (const J* q = field(f, "default")) { gf.hasDefault = true; gf.def = value(*q); }
                        if (const J* q = field(f, "values")) gf.values = strList(*q);
                        if (const J* q = field(f, "stages")) gf.stages = strList(*q);
                        if (const J* q = field(f, "purpose")) gf.purpose = text(*q);
                        fields.push_back(gf);
                    });
                    out.gameDataFields[kind] = fields;
                    out.gameDataKinds.push_back(kind);
                });
        }

        // The Patter extensions the project takes: each one's declarations by node kind, and the project node's
        // values. Every other node's values sit on the node, under `extensions`, read below.
        static void readExtensions(const J& root, Bundle& out)
        {
            if (const J* exts = field(root, "extensions"))
                eachField(*exts, [&](const std::string& id, const J& e)
                {
                    if (!T::isObject(e)) return;
                    BundleExtension ext;
                    if (const J* p = field(e, "version")) ext.version = text(*p);
                    if (const J* fs = field(e, "fields"))
                        eachField(*fs, [&](const std::string& kind, const J& list)
                        {
                            std::vector<ExtensionFieldDecl> decls;
                            eachElement(list, [&](const J& d) { if (T::isObject(d)) decls.push_back(extensionDecl(d)); });
                            ext.fields.set(kind, std::move(decls));
                        });
                    if (const J* p = field(e, "project")) if (T::isObject(*p)) ext.project = extensionValues(*p);
                    out.extensions.set(id, std::move(ext));
                });
        }

        // Every scene and its blocks, in authored order.
        static void readScenes(const J& root, Bundle& out)
        {
            eachField(reqObject(root, "scenes"), [&](const std::string& key, const J& s)
            {
                Scene sc = scene(s);
                // The fields arrive in document order, which is the authored scene order.
                if (!out.scenes.count(key)) out.sceneOrder.push_back(key);
                out.scenes[key] = std::move(sc);
            });
        }

        static Scene scene(const J& s)
        {
            if (!T::isObject(s)) missing("scene");
            Scene scene;
            scene.id = reqString(s, "id");
            if (const J* p = field(s, "name")) scene.name = text(*p);
            if (const J* p = field(s, "gameId")) scene.gameId = text(*p);
            if (const J* p = field(s, "tags")) scene.tags = strList(*p);
            if (const J* p = field(s, "gameData")) scene.gameData = gameData(*p);
            if (const J* p = field(s, "extensions")) scene.extensions = nodeExtensions(*p);
            if (const J* p = field(s, "padAfterDefault")) readPad(*p, scene.hasPadAfterDefault, scene.padAfterDefault);
            if (const J* p = field(s, "sceneProps")) eachElement(*p, [&](const J& d) { scene.sceneProps.push_back(propDecl(d)); });
            if (const J* p = field(s, "onEntry")) scene.onEntry = effects(*p);
            eachElement(reqArray(s, "blocks"), [&](const J& b) { scene.blocks.push_back(block(b)); });
            return scene;
        }

        static Block block(const J& b)
        {
            if (!T::isObject(b)) missing("block");
            Block block;
            block.id = reqString(b, "id");
            if (const J* p = field(b, "name")) block.name = text(*p);
            if (const J* p = field(b, "gameId")) block.gameId = text(*p);
            if (const J* p = field(b, "tags")) block.tags = strList(*p);
            if (const J* p = field(b, "gameData")) block.gameData = gameData(*p);
            if (const J* p = field(b, "extensions")) block.extensions = nodeExtensions(*p);
            if (const J* p = field(b, "padAfterDefault")) readPad(*p, block.hasPadAfterDefault, block.padAfterDefault);
            if (const J* p = field(b, "children")) eachElement(*p, [&](const J& c) { block.children.push_back(node(c)); });
            return block;
        }

        [[noreturn]] static void missing(const char* key)
        {
            throw std::runtime_error(std::string("bundle: missing/invalid field '") + key + "'");
        }

        // A JSON null reads as an absent field. The compiler never writes one, but a hand-edited bundle
        // might, and the plugin's loader already treated a null host-scope default this way.
        static const J* field(const J& o, const char* key)
        {
            const J* p = T::find(o, key);
            return p && !T::isNull(*p) ? p : nullptr;
        }

        static const J& reqObject(const J& o, const char* key)
        {
            const J* p = field(o, key);
            if (!p || !T::isObject(*p)) missing(key);
            return *p;
        }

        static const J& reqArray(const J& o, const char* key)
        {
            const J* p = field(o, key);
            if (!p || !A::isArray(*p)) missing(key);
            return *p;
        }

        static std::string reqString(const J& o, const char* key)
        {
            const J* p = field(o, key);
            if (!p || !A::isString(*p)) missing(key);
            return A::str(*p);
        }

        // Optional scalars of the wrong type read as unset ("" or false) rather than asking the library to
        // convert, which in Unreal logs an error per field.
        static std::string text(const J& v) { return A::isString(v) ? A::str(v) : std::string(); }
        static bool flag(const J& v) { return T::isBool(v) && A::boolean(v); }

        // A pause in seconds (line padding): set only when it is a finite number; anything else reads as
        // unset, so the beat falls back to the defaults above it.
        static void readPad(const J& v, bool& has, double& out)
        {
            if (!T::isNumber(v)) return;
            const double d = A::num(v);
            if (std::isfinite(d)) { has = true; out = d; }
        }

        template <typename Fn>
        static void eachElement(const J& arr, Fn&& fn)
        {
            if (!A::isArray(arr)) return;
            const std::size_t n = A::size(arr);
            for (std::size_t i = 0; i < n; ++i) fn(A::at(arr, i));
        }

        template <typename Fn>
        static void eachField(const J& obj, Fn&& fn)
        {
            if (T::isObject(obj)) T::forEachField(obj, fn);
        }

        static std::vector<std::string> strList(const J& arr)
        {
            std::vector<std::string> out;
            eachElement(arr, [&](const J& x) { out.push_back(text(x)); });
            return out;
        }

        // Anything that is not a boolean, number, string, or flag list reads as false, as the plugin's
        // loader always did, rather than failing a game's whole bundle over one value.
        static PatterValue value(const J& v)
        {
            if (T::isBool(v)) return PatterValue::Bool(A::boolean(v));
            if (T::isNumber(v)) return PatterValue::Num(A::num(v));
            if (A::isString(v)) return PatterValue::Str(A::str(v));
            if (A::isArray(v)) return PatterValue::Flags(strList(v));
            return PatterValue::Bool(false);
        }

        static std::shared_ptr<GameData> gameData(const J& obj)
        {
            auto gd = std::make_shared<GameData>();
            eachField(obj, [&](const std::string& key, const J& v) { (*gd)[key] = value(v); });
            return gd;
        }

        // Any JSON value as the neutral tree, exactly as written: a null is kept (an extension value may be
        // one), and an object keeps its document order.
        static JsonTree tree(const J& v)
        {
            if (T::isNull(v)) return JsonTree();
            if (T::isBool(v)) return JsonTree::makeBool(A::boolean(v));
            if (T::isNumber(v)) return JsonTree::makeNumber(A::num(v));
            if (A::isString(v)) return JsonTree::makeString(A::str(v));
            if (A::isArray(v))
            {
                JsonTree out = JsonTree::makeArray();
                eachElement(v, [&](const J& x) { out.arr.push_back(tree(x)); });
                return out;
            }
            JsonTree out = JsonTree::makeObject();
            eachField(v, [&](const std::string& key, const J& x) { out.obj.emplace_back(key, tree(x)); });
            return out;
        }

        // One extension's values on a node, field name -> value, raw.
        static ExtensionValues extensionValues(const J& obj)
        {
            ExtensionValues out;
            eachField(obj, [&](const std::string& key, const J& v) { out.set(key, tree(v)); });
            return out;
        }

        // A node's `extensions`: extension id -> its values. An extension whose values aren't an object
        // carries none.
        static NodeExtensions nodeExtensions(const J& obj)
        {
            NodeExtensions out;
            eachField(obj, [&](const std::string& id, const J& v) { out.set(id, T::isObject(v) ? extensionValues(v) : ExtensionValues{}); });
            return out;
        }

        // A compiled extension field declaration. Its default is read as it is, a null one included.
        static ExtensionFieldDecl extensionDecl(const J& o)
        {
            ExtensionFieldDecl d;
            if (const J* p = field(o, "name")) d.name = text(*p);
            if (const J* p = field(o, "type")) d.type = text(*p);
            if (const J* p = T::find(o, "default")) d.defaultValue = tree(*p);
            if (const J* p = field(o, "values")) d.values = strList(*p);
            if (const J* p = field(o, "stages")) d.stages = strList(*p);
            if (const J* p = field(o, "to")) d.to = text(*p);
            if (const J* p = field(o, "fields")) eachElement(*p, [&](const J& f) { if (T::isObject(f)) d.fields.push_back(extensionDecl(f)); });
            if (const J* p = field(o, "key"))
                if (T::isObject(*p))
                {
                    ExtensionKeyDecl key;
                    if (const J* q = field(*p, "type")) key.type = text(*q);
                    if (const J* q = field(*p, "to")) key.to = text(*q);
                    d.key = key;
                }
            if (const J* p = field(o, "of")) if (T::isObject(*p)) d.of = std::make_shared<ExtensionFieldDecl>(extensionDecl(*p));
            if (const J* p = field(o, "id")) d.id = text(*p);
            if (const J* p = field(o, "min")) if (T::isNumber(*p)) d.min = A::num(*p);
            if (const J* p = field(o, "max")) if (T::isNumber(*p)) d.max = A::num(*p);
            if (const J* p = field(o, "required")) if (T::isBool(*p)) d.required = A::boolean(*p);
            return d;
        }

        static Expression expression(const J& o)
        {
            Expression e;
            const J* ast = field(o, "ast");
            if (!ast) missing("ast");
            e.ast = DeserialiseAstFrom<J>(*ast);
            if (const J* p = field(o, "src")) e.src = text(*p);   // the source text, for an error report
            return e;
        }

        static std::vector<Effect> effects(const J& arr)
        {
            std::vector<Effect> out;
            eachElement(arr, [&](const J& x)
            {
                Effect ef;
                ef.target = reqString(x, "target");
                ef.value = expression(reqObject(x, "value"));
                out.push_back(ef);
            });
            return out;
        }

        static PropertyDecl propDecl(const J& o)
        {
            PropertyDecl d;
            d.name = reqString(o, "name");
            d.type = reqString(o, "type");
            if (const J* p = field(o, "shared")) { d.hasShared = true; d.shared = flag(*p); }
            if (const J* p = field(o, "temporary")) d.temporary = flag(*p);
            if (const J* p = field(o, "default")) { d.hasDefault = true; d.def = value(*p); }
            if (const J* p = field(o, "values")) d.values = strList(*p);
            if (const J* p = field(o, "stages")) d.stages = strList(*p);
            return d;
        }

        static HostScopeDecl hostDecl(const J& o)
        {
            HostScopeDecl d;
            d.name = reqString(o, "name");
            d.type = reqString(o, "type");
            if (const J* p = field(o, "values")) d.values = strList(*p);
            if (const J* p = field(o, "stages")) d.stages = strList(*p);
            if (const J* p = field(o, "default")) { d.hasDefault = true; d.def = value(*p); }
            if (const J* p = field(o, "writable"))
                if (T::isBool(*p)) { d.hasWritable = true; d.writable = A::boolean(*p); }
            return d;
        }

        static Beat beat(const J& o)
        {
            Beat b;
            b.id = reqString(o, "id");
            b.kind = reqString(o, "kind");
            // Set (even to "") or absent: a step keeps a "" speaker field, as every runtime does.
            if (const J* p = field(o, "character")) { b.hasCharacter = true; b.character = text(*p); }
            if (const J* p = field(o, "direction")) { b.hasDirection = true; b.direction = text(*p); }
            if (const J* p = field(o, "qualifier")) { b.hasQualifier = true; b.qualifier = text(*p); }
            if (const J* p = field(o, "padAfter")) readPad(*p, b.hasPadAfter, b.padAfter);   // line padding
            if (const J* p = field(o, "action")) b.action = flag(*p);   // action text: a text beat only
            if (const J* p = field(o, "gameData")) b.gameData = gameData(*p);
            if (const J* p = field(o, "extensions")) b.extensions = nodeExtensions(*p);
            if (const J* p = field(o, "tags")) b.tags = strList(*p);
            return b;
        }

        static NodePtr node(const J& o)
        {
            auto n = std::make_shared<Node>();
            n->id = reqString(o, "id");
            n->type = reqString(o, "type");
            if (const J* p = field(o, "condition")) n->condition = std::make_shared<Expression>(expression(*p));
            if (const J* p = field(o, "onEnter")) n->onEnter = effects(*p);
            if (const J* p = field(o, "onExit")) n->onExit = effects(*p);
            if (const J* p = field(o, "gameData")) n->gameData = gameData(*p);
            if (const J* p = field(o, "extensions")) n->extensions = nodeExtensions(*p);
            if (const J* p = field(o, "tags")) n->tags = strList(*p);
            if (const J* p = field(o, "padAfterDefault")) readPad(*p, n->hasPadAfterDefault, n->padAfterDefault);
            // Option-position flags, on a bare snippet option as on an Option group.
            if (const J* p = field(o, "sticky")) n->sticky = flag(*p);
            if (const J* p = field(o, "fallback")) n->fallback = flag(*p);
            if (const J* p = field(o, "secretUntilEligible")) n->secretUntilEligible = flag(*p);

            if (n->isGroup())
            {
                if (const J* p = field(o, "selector")) n->selector = text(*p);
                if (const J* p = field(o, "children")) eachElement(*p, [&](const J& c) { n->children.push_back(node(c)); });
                if (const J* p = field(o, "prompt")) n->prompt = std::make_shared<Beat>(beat(*p));
                if (const J* p = field(o, "shared")) n->shared = flag(*p);
                if (const J* op = field(o, "options"))
                {
                    n->options = std::make_shared<SelectorOptions>();
                    if (const J* p = field(*op, "order")) n->options->order = text(*p);
                    if (const J* p = field(*op, "exhaust")) n->options->exhaust = text(*p);
                }
            }
            else
            {
                if (const J* p = field(o, "beats")) eachElement(*p, [&](const J& b) { n->beats.push_back(beat(b)); });
                if (const J* jp = field(o, "jump"))
                {
                    n->jump = std::make_shared<Jump>();
                    n->jump->to = reqString(*jp, "to");
                    if (const J* p = field(*jp, "mode")) n->jump->mode = text(*p);
                }
            }
            return n;
        }
    };

    /** Read a compiled bundle's root JSON object into a Bundle. J is the host's JSON node type; it needs
     *  BundleJson<J> and AstJson<J> (see above). Throws on a missing or malformed required field. */
    template <typename J>
    inline Bundle parseBundle(const J& root)
    {
        return BundleReader<J>::read(root);
    }
}
