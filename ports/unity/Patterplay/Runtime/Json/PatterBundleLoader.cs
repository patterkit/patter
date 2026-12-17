// Newtonsoft-based .patterc loader: parse a compiled bundle JSON string into the
// Runtime's Bundle model. Lives in a SEPARATE assembly (Patterplay.Runtime.Json) that
// depends on Newtonsoft, so the core engine stays parser-agnostic. Unity ships
// com.unity.nuget.newtonsoft-json; the dotnet TestHost references the same Newtonsoft.Json
// namespace, so this exact loader is corpus-verified too.

using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    public static class PatterBundleLoader
    {
        public static Bundle Parse(string json)
        {
            // Strings stay strings: Newtonsoft's default reads an ISO-looking string as a date, and an extension's
            // text value (or a line's text) must arrive exactly as the bundle wrote it.
            using (var reader = new JsonTextReader(new System.IO.StringReader(json)) { DateParseHandling = DateParseHandling.None })
                return FromJson(JObject.Load(reader));
        }

        public static Bundle FromJson(JObject b)
        {
            var bundle = new Bundle
            {
                Schema = (string)b["schema"],
                Voiced = (bool?)b["voiced"] ?? false,
            };
            ReadShipping(b, bundle);
            ReadLocalesAndStart(b, bundle);
            ReadHostScopes(b, bundle);
            ReadExternalScopes(b, bundle);
            ReadSpeakers(b, bundle);
            // The project's line-padding default and reading speed (absent = the built-in ones).
            bundle.PadAfterDefault = Num(b["padAfterDefault"]);
            bundle.EstimateSpeed = Num(b["estimateSpeed"]);
            if (b["properties"] is JArray props)
                foreach (var p in props) bundle.Properties.Add(PropDecl((JObject)p));
            if (b["strings"] is JObject strs) bundle.Strings = Strings(strs);
            ReadGameDataFields(b, bundle);
            // Patter extensions: carried for the host, never read by the engine.
            if (b["extensions"] is JObject extensions) bundle.Extensions = ParseBundleExtensions(extensions);
            foreach (var sc in (JObject)b["scenes"])
                bundle.Scenes[sc.Key] = ParseScene((JObject)sc.Value);
            return bundle;
        }

        /// <summary>How the bundle ships: localisation mode, caption delimiters, and the content fingerprints.</summary>
        private static void ReadShipping(JObject b, Bundle bundle)
        {
            if (b["localisation"] is JObject lz)
                bundle.Localisation = new Localisation { Mode = (string)lz["mode"] ?? "embedded", SourceDebug = (bool?)lz["sourceDebug"] ?? false };
            if (b["closedCaptions"] is JObject ccz)
                bundle.ClosedCaptions = new CaptionDelimiters { Open = (string)ccz["open"], Close = (string)ccz["close"], Character = (string)ccz["character"] };
            if (b["content"] is JObject ct)
            {
                bundle.ContentHash = (string)ct["hash"];
                bundle.StructureHash = (string)ct["structureHash"];
                bundle.ContentProject = (string)ct["project"];
                bundle.ContentVersion = (string)ct["version"];
            }
        }

        private static void ReadLocalesAndStart(JObject b, Bundle bundle)
        {
            var loc = (JObject)b["locales"];
            bundle.Locales.Default = (string)loc["default"];
            if (loc["included"] is JArray inc) foreach (var x in inc) bundle.Locales.Included.Add((string)x);
            // Where a flow opened without a scene starts; absent when the project sets none.
            if (b["start"] is JObject st && st["scene"] is JValue startScene && startScene.Type == JTokenType.String)
                bundle.Start = new BundleStart { Scene = (string)startScene, Block = st["block"]?.Type == JTokenType.String ? (string)st["block"] : null };
        }

        /// <summary>Declared host scopes (@world). A runtime that skips this plays a silently different story: the
        /// reference reads as a graceful false and the gated branch is never taken.</summary>
        private static void ReadHostScopes(JObject b, Bundle bundle)
        {
            if (!(b["scopeRegistry"] is JObject reg && reg["scopes"] is JArray scopes)) return;
            bundle.ScopeRegistry = new HostScopeRegistry { Version = (int?)reg["version"] ?? 1 };
            foreach (var sc in scopes)
            {
                var spec = new HostScopeSpec { Token = (string)sc["token"], Writable = (bool?)sc["writable"] };
                // No `declarations` key at all is an opaque scope, which is not the same as an empty list: it
                // accepts any name and seeds nothing.
                if (sc["declarations"] is JArray decls)
                {
                    spec.Declarations = new List<HostScopeDecl>();
                    foreach (var d in decls) spec.Declarations.Add(HostDecl((JObject)d));
                }
                bundle.ScopeRegistry.Scopes.Add(spec);
            }
        }

        /// <summary>Other engines' scopes the content names (`@story.act`): a scope before any engine registers it,
        /// and reported when none has.</summary>
        private static void ReadExternalScopes(JObject b, Bundle bundle)
        {
            if (!(b["externalScopes"] is JArray ext)) return;
            bundle.ExternalScopes = new List<string>();
            foreach (var t in ext) bundle.ExternalScopes.Add((string)t);
        }

        /// <summary>The cast (with each character's own labels for the qualifiers the project overrides), the
        /// qualifiers the content uses, and the speaker pattern (absent = the built-in one).</summary>
        private static void ReadSpeakers(JObject b, Bundle bundle)
        {
            if (b["cast"] is JArray cast)
                foreach (var c in cast)
                {
                    var member = new Cast { Name = (string)c["name"], DisplayName = (string)c["displayName"] };
                    if (c["qualifierLabels"] is JObject labels)
                    {
                        member.QualifierLabels = new Dictionary<string, string>();
                        foreach (var l in labels) member.QualifierLabels[l.Key] = (string)l.Value;
                    }
                    bundle.Cast.Add(member);
                }
            if (b["qualifiers"] is JArray quals)
                foreach (var q in quals)
                    if (q is JObject qo) bundle.Qualifiers.Add(new Qualifier { GameId = (string)qo["gameId"], Name = (string)qo["name"] });
            bundle.SpeakerPattern = (string)b["speakerPattern"];
        }

        private static void ReadGameDataFields(JObject b, Bundle bundle)
        {
            if (!(b["gameDataFields"] is JObject gdf)) return;
            foreach (var kind in gdf)
            {
                var list = new List<GameDataField>();
                foreach (var f in (JArray)kind.Value) list.Add(Field((JObject)f));
                bundle.GameDataFields[kind.Key] = list;
            }
        }

        private static Dictionary<string, Dictionary<string, string>> Strings(JObject e)
        {
            var outd = new Dictionary<string, Dictionary<string, string>>();
            foreach (var locale in e)
            {
                var table = new Dictionary<string, string>();
                foreach (var kv in (JObject)locale.Value) table[kv.Key] = (string)kv.Value;
                outd[locale.Key] = table;
            }
            return outd;
        }

        private static ExprValue ToValue(JToken t)
        {
            switch (t.Type)
            {
                case JTokenType.Boolean: return ExprValue.Bool((bool)t);
                case JTokenType.Integer:
                case JTokenType.Float: return ExprValue.Num((double)t);
                case JTokenType.String: return ExprValue.Str((string)t);
                case JTokenType.Array:
                {
                    var list = new List<string>();
                    foreach (var x in (JArray)t) list.Add((string)x);
                    return ExprValue.Flags(list);
                }
                default: throw new Exception($"unsupported value token: {t.Type}");
            }
        }

        private static GameData ParseGameData(JObject o)
        {
            var gd = new GameData();
            foreach (var p in o) gd[p.Key] = ToValue(p.Value);
            return gd;
        }

        /// <summary>The bundle's extensions section: each extension's version, its compiled declarations by node
        /// kind, and the project node's values, in document order.</summary>
        private static OrderedMap<string, BundleExtension> ParseBundleExtensions(JObject o)
        {
            var extensions = new OrderedMap<string, BundleExtension>();
            foreach (var pair in o)
            {
                if (!(pair.Value is JObject e)) throw new Exception($"extension {pair.Key} is not an object");
                var ext = new BundleExtension { Version = (string)e["version"] };
                if (e["fields"] is JObject fields)
                    foreach (var kind in fields)
                    {
                        var decls = new List<ExtensionFieldDecl>();
                        if (kind.Value is JArray list) foreach (var d in list) decls.Add(ExtensionDecl((JObject)d));
                        ext.Fields.Set(kind.Key, decls);
                    }
                if (e["project"] is JObject project) ext.Project = (OrderedMap<string, object>)ToExtensionTree(project);
                extensions.Set(pair.Key, ext);
            }
            return extensions;
        }

        /// <summary>One compiled extension field declaration. The default is any JSON, held as the neutral tree;
        /// an element declaration (`of`) may leave it out, which HasDefault records.</summary>
        private static ExtensionFieldDecl ExtensionDecl(JObject o)
        {
            var decl = new ExtensionFieldDecl
            {
                Name = (string)o["name"],
                Type = (string)o["type"],
                HasDefault = o.ContainsKey("default"),
                Default = o["default"] != null ? ToExtensionTree(o["default"]) : null,
                Values = o["values"] is JArray vs ? ToStringList(vs) : null,
                Stages = o["stages"] is JArray st ? ToStringList(st) : null,
                To = (string)o["to"],
                IdField = (string)o["id"],
                Min = Num(o["min"]),
                Max = Num(o["max"]),
                Required = (bool?)o["required"],
            };
            if (o["fields"] is JArray fields)
            {
                decl.Fields = new List<ExtensionFieldDecl>();
                foreach (var f in fields) decl.Fields.Add(ExtensionDecl((JObject)f));
            }
            if (o["key"] is JObject key) decl.Key = new ExtensionKeyDecl { Type = (string)key["type"], To = (string)key["to"] };
            if (o["of"] is JObject of) decl.Of = ExtensionDecl(of);
            return decl;
        }

        /// <summary>A node's extension values (extension id -> field -> value), raw as authored, as the neutral
        /// JSON tree. Null when the node has none.</summary>
        private static OrderedMap<string, OrderedMap<string, object>> NodeExtensions(JToken token)
        {
            if (!(token is JObject o)) return null;
            var values = new OrderedMap<string, OrderedMap<string, object>>();
            foreach (var pair in o)
            {
                if (!(pair.Value is JObject fields)) throw new Exception($"extension values for {pair.Key} are not an object");
                values.Set(pair.Key, (OrderedMap<string, object>)ToExtensionTree(fields));
            }
            return values;
        }

        /// <summary>Any JSON as the neutral tree the Runtime holds extension values in: OrderedMap (document
        /// order) / List / bool / double / string / null. Unlike ToAstTree, objects and nulls are allowed.</summary>
        private static object ToExtensionTree(JToken token)
        {
            switch (token.Type)
            {
                case JTokenType.Object:
                {
                    var map = new OrderedMap<string, object>();
                    foreach (var prop in (JObject)token) map.Set(prop.Key, ToExtensionTree(prop.Value));
                    return map;
                }
                case JTokenType.Array:
                {
                    var list = new List<object>();
                    foreach (var item in (JArray)token) list.Add(ToExtensionTree(item));
                    return list;
                }
                case JTokenType.Boolean: return (bool)token;
                case JTokenType.Integer:
                case JTokenType.Float: return (double)token;
                case JTokenType.String: return (string)token;
                case JTokenType.Null: return null;
                default: throw new Exception($"unsupported extension value token: {token.Type}");
            }
        }

        private static HostScopeDecl HostDecl(JObject d) => new HostScopeDecl
        {
            Name = (string)d["name"],
            Type = (string)d["type"],
            Values = d["values"] is JArray vs ? ToStringList(vs) : null,
            Stages = d["stages"] is JArray st122 ? ToStringList(st122) : null,
            Default = d["default"] != null ? ToValue(d["default"]) : null,
            Writable = (bool?)d["writable"],
        };

        private static PropertyDecl PropDecl(JObject p) => new PropertyDecl
        {
            Name = (string)p["name"],
            Type = (string)p["type"],
            Shared = (bool?)p["shared"],
            Temporary = (bool?)p["temporary"] ?? false,
            Default = p["default"] != null ? ToValue(p["default"]) : null,
            Values = p["values"] is JArray vs ? ToStringList(vs) : null,
            Stages = p["stages"] is JArray st134 ? ToStringList(st134) : null,
        };

        private static GameDataField Field(JObject f) => new GameDataField
        {
            Name = (string)f["name"],
            Type = (string)f["type"],
            Default = f["default"] != null ? ToValue(f["default"]) : null,
            Values = f["values"] is JArray vs ? ToStringList(vs) : null,
            Stages = f["stages"] is JArray st ? ToStringList(st) : null,
            Purpose = f["purpose"]?.Type == JTokenType.String && (string)f["purpose"] != "" ? (string)f["purpose"] : null,
        };

        /// <summary>A number field (a pause, a speed), or null when it's absent, not a number, or not finite.</summary>
        private static double? Num(JToken t)
        {
            if (t == null || (t.Type != JTokenType.Integer && t.Type != JTokenType.Float)) return null;
            double v = (double)t;
            return double.IsNaN(v) || double.IsInfinity(v) ? (double?)null : v;
        }

        private static List<string> ToStringList(JArray a)
        {
            var list = new List<string>();
            foreach (var x in a) list.Add((string)x);
            return list;
        }

        // The tag dispatch is the shared deserialiser (Expr/Ast.cs). It takes a normalised tree, so all this
        // layer does is turn Newtonsoft's JToken into plain objects.
        private static ExprNode ParseAst(JArray e)
        {
            // The kernel refuses a malformed tree with its own ExprError; a bundle load throws EvalError.
            try { return Ast.DeserialiseAst((IReadOnlyList<object>)ToAstTree(e)); }
            catch (ExprError err) { throw new EvalError(err.Message); }
        }

        /// <summary>An expression tree as the plain lists and scalars the shared deserialiser takes. Objects and
        /// nulls never appear in one, so they're refused.</summary>
        private static object ToAstTree(JToken token)
        {
            switch (token.Type)
            {
                case JTokenType.Boolean: return token.Value<bool>();
                case JTokenType.Integer:
                case JTokenType.Float: return token.Value<double>();
                case JTokenType.String: return token.Value<string>();
                case JTokenType.Array:
                {
                    var list = new List<object>();
                    foreach (var item in (JArray)token) list.Add(ToAstTree(item));
                    return list;
                }
                default: throw new EvalError($"unsupported ast token kind: {token.Type}");
            }
        }

        private static Expression Expr(JToken e) => new Expression
        {
            Ast = ParseAst((JArray)e["ast"]),
            Src = e["src"] is JValue src && src.Type == JTokenType.String ? (string)src : null,
        };

        private static List<Effect> Effects(JArray e)
        {
            var list = new List<Effect>();
            foreach (var x in e) list.Add(new Effect { Target = (string)x["target"], Value = Expr(x["value"]) });
            return list;
        }

        private static Scene ParseScene(JObject s)
        {
            var scene = new Scene { Id = (string)s["id"], Name = (string)s["name"] ?? "", GameId = (string)s["gameId"] };
            if (s["tags"] is JArray st) scene.Tags = ToStringList(st);
            if (s["sceneProps"] is JArray sp) foreach (var p in sp) scene.SceneProps.Add(PropDecl((JObject)p));
            if (s["onEntry"] is JArray oe) scene.OnEntry = Effects(oe);
            if (s["gameData"] is JObject sgd) scene.GameData = ParseGameData(sgd);
            scene.Extensions = NodeExtensions(s["extensions"]);
            scene.PadAfterDefault = Num(s["padAfterDefault"]);
            foreach (var blk in (JArray)s["blocks"]) scene.Blocks.Add(ParseBlock((JObject)blk));
            return scene;
        }

        private static Block ParseBlock(JObject b)
        {
            var block = new Block { Id = (string)b["id"], Name = (string)b["name"] ?? "", GameId = (string)b["gameId"] };
            if (b["tags"] is JArray bt) block.Tags = ToStringList(bt);
            if (b["gameData"] is JObject bgd) block.GameData = ParseGameData(bgd);
            block.Extensions = NodeExtensions(b["extensions"]);
            block.PadAfterDefault = Num(b["padAfterDefault"]);
            if (b["children"] is JArray ch) foreach (var n in ch) block.Children.Add(ParseNode((JObject)n));
            return block;
        }

        private static Node ParseNode(JObject n)
        {
            var node = new Node { Id = (string)n["id"], Type = (string)n["type"] };
            if (n["condition"] != null) node.Condition = Expr(n["condition"]);
            if (n["onEnter"] is JArray oen) node.OnEnter = Effects(oen);
            if (n["onExit"] is JArray oex) node.OnExit = Effects(oex);
            if (n["gameData"] is JObject gd) node.GameData = ParseGameData(gd);
            node.Extensions = NodeExtensions(n["extensions"]);
            if (n["tags"] is JArray nt) node.Tags = ToStringList(nt);
            node.PadAfterDefault = Num(n["padAfterDefault"]);
            // Option-position flags, on a bare snippet option as on an Option group.
            node.Sticky = (bool?)n["sticky"] ?? false;
            node.Fallback = (bool?)n["fallback"] ?? false;
            node.SecretUntilEligible = (bool?)n["secretUntilEligible"] ?? false;

            if (node.IsGroup)
            {
                node.Selector = (string)n["selector"];
                node.Children = new List<Node>();
                if (n["children"] is JArray ch) foreach (var c in ch) node.Children.Add(ParseNode((JObject)c));
                if (n["prompt"] is JObject pr) node.Prompt = ParseBeat(pr);
                node.Shared = (bool?)n["shared"] ?? false;
                if (n["options"] is JObject op)
                    node.Options = new SelectorOptions { Order = (string)op["order"], Exhaust = (string)op["exhaust"] };
            }
            else
            {
                node.Beats = new List<Beat>();
                if (n["beats"] is JArray bts) foreach (var bt in bts) node.Beats.Add(ParseBeat((JObject)bt));
                if (n["jump"] is JObject jp) node.Jump = new Jump { To = (string)jp["to"], Mode = (string)jp["mode"] };
            }
            return node;
        }

        private static Beat ParseBeat(JObject b)
        {
            var beat = new Beat
            {
                Id = (string)b["id"],
                Kind = (string)b["kind"],
                Character = (string)b["character"],
                Direction = (string)b["direction"],
                Qualifier = (string)b["qualifier"],
                PadAfter = Num(b["padAfter"]),
                Action = b["action"]?.Type == JTokenType.Boolean && (bool)b["action"], // action text; absent = shown text
            };
            if (b["gameData"] is JObject gd) beat.GameData = ParseGameData(gd);
            beat.Extensions = NodeExtensions(b["extensions"]);
            if (b["tags"] is JArray bt) beat.Tags = ToStringList(bt);
            return beat;
        }
    }
}
