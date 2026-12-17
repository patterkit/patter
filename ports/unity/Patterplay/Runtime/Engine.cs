// The Engine: one compiled bundle, the state every conversation shares, and a set of named flows. Saving and
// loading are in Engine.Save.cs. docs/architecture.md describes the design every runtime shares.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    public sealed partial class Engine
    {
        private readonly FlowHost _host;
        private readonly double _defaultSeed;
        private readonly Dictionary<string, Flow> _flows = new Dictionary<string, Flow>();
        /// <summary>Every locale's string table, kept so the locale can change live; replaced by ReplaceStrings.</summary>
        private Dictionary<string, Dictionary<string, string>> _allStrings;
        /// <summary>The locale in use, as the resolver found it.</summary>
        private LocaleChoice _currentLocale;
        /// <summary>The locale the game asked for, which HotSwap and ReplaceStrings resolve again against their
        /// bundle. Null for the bundle's default.</summary>
        private string _requestedLocale;
        /// <summary>The options this engine was built with, reused by HotSwap for the replacement.</summary>
        private readonly EngineOptions _creationOptions;
        /// <summary>A source-only debug build: the strings are the source language, not a shippable localised build.</summary>
        private readonly bool _sourceDebug;
        /// <summary>The run's decisions, every flow's, each naming its flow. Written only with EngineOptions.Log.</summary>
        private readonly List<LogEntry> _engineLog = new List<LogEntry>();

        /// <summary>Where a problem goes when the engine was built without <see cref="EngineOptions.OnError"/>. By
        /// default a "[Patterplay]" warning on standard error; the Unity layer points it at Debug.LogWarning. Read at
        /// each report, so setting it reaches engines already built.</summary>
        public static Action<PlayError> DefaultOnError = e => System.Console.Error.WriteLine("[Patterplay] " + e);

        /// <summary>Where a value a load put back goes when the engine was built without
        /// <see cref="EngineOptions.OnRefit"/>: a "[Patterplay]" warning on standard error, which the Unity layer
        /// points at Debug.LogWarning, as it does DefaultOnError.</summary>
        public static Action<LoadMisfit> DefaultOnRefit = m => System.Console.Error.WriteLine(
            $"[Patterplay] the save's {m.Scope}.{m.Name} was {m.Value?.ToJsonString()}, which no longer fits its declaration; it is back at its default");

        public Engine(Bundle bundle, EngineOptions options = null)
        {
            options = options ?? new EngineOptions();
            _creationOptions = options;
            // Set-up problems, reported as the constructor ends, once the engine can report them.
            var setup = new List<(string node, string message)>();

            _allStrings = bundle.Strings;
            _requestedLocale = options.Locale;
            _currentLocale = LocaleChoice.Resolve(bundle, options.Locale);
            if (_currentLocale.Problem != null) setup.Add((options.Locale, _currentLocale.Problem));
            var loc = bundle.Localisation;
            _sourceDebug = loc != null && loc.Mode == "ids" && loc.SourceDebug;
            if (_sourceDebug) System.Console.Error.WriteLine("[Patterplay] source-only DEBUG build: strings are the source language for debugging, not a shippable localised build.");

            var speakers = SpeakerTables(bundle);
            _defaultSeed = Mulberry32.ToUint32(options.Seed ?? 0x9e3779b9);
            var indexes = BundleIndex.BuildSceneIndexes(bundle);
            var tagIndex = Tags.BuildTagIndex(bundle);
            var patter = Scopes.SplitPatterProperties(bundle);

            var registry = options.Registry ?? new ScopeRegistry();
            bool ownsRegistry = options.Registry == null || options.OwnsRegistry;
            // "@patter." so a row addresses itself the way GetProperty takes it (`@gold` is the shorthand).
            var patterBag = new PropertyBag(patter.shared.Select(Scopes.ToScopeDecl), null, "@patter.");
            var hostScopes = Scopes.MountEngineScopes(registry, bundle, options.HostScopes, ownsRegistry, patterBag, setup);

            _host = new FlowHost
            {
                Bundle = bundle,
                EmitIds = loc != null && loc.Mode == "ids" && !loc.SourceDebug,
                Strings = _currentLocale.TableOf(_allStrings),
                DefaultStrings = LocaleChoice.DefaultTable(_allStrings, bundle),
                CaptionsOn = options.ClosedCaptions,
                CaptionOpen = bundle.ClosedCaptions?.Open ?? "[",
                CaptionClose = bundle.ClosedCaptions?.Close ?? "]",
                CastDisplay = speakers.castDisplay, QualifierDisplay = speakers.qualifierDisplay, SpeakerLabels = speakers.speakerLabels,
                SpeakerPattern = bundle.SpeakerPattern ?? Bundle.DefaultSpeakerPattern,
                CaptionCharacter = string.IsNullOrEmpty(bundle.ClosedCaptions?.Character) ? "SFX" : bundle.ClosedCaptions.Character,
                NodeIndex = indexes.NodeIndex, BlockToScene = indexes.BlockToScene, BlockById = indexes.BlockById,
                SceneGameIdToId = indexes.SceneGameIdToId, BlockGameIdToId = indexes.BlockGameIdToId,
                TagIndex = tagIndex, PadIndex = Pads.BuildPadIndex(bundle),
                BeatIndex = BundleIndex.BuildBeatIndex(bundle), OptionChoice = BundleIndex.BuildOptionChoice(bundle),
                Registry = registry, OwnsRegistry = ownsRegistry, PatterBag = patterBag,
                SelfBackedTokens = hostScopes.selfBacked, BoundTokens = hostScopes.bound,
                PatterSharedDecls = patter.shared, PatterLocalDecls = patter.local, PatterSharedNames = patter.sharedNames,
                SceneSharedNames = Scopes.SharedSceneNames(bundle),
                CustomRng = options.Rng, ReplayPromptOnChoose = options.ReplayPromptOnChoose,
                LogEnabled = options.Log, Tracing = options.Log, EngineLog = _engineLog,
                OnDryChoice = options.OnDryChoice, Steer = options.Steer, OnError = options.OnError, OnRefit = options.OnRefit,
            };

            // The `patter` bag (and any self-backed host scope) claimed values the game may have loaded first.
            _host.ReportRefits();
            // Last, so the game's handler and the log hear about an engine that's ready to be asked. The engine a
            // refused HotSwap load falls back on makes none: the replacement before it already did.
            if (!options.SetupReported) foreach (var (node, message) in setup) ReportSetup(node, message);
        }

        /// <summary>The cast's and qualifiers' authored names, and the overridden speaker labels: the fallbacks when
        /// no loc string exists.</summary>
        private static (Dictionary<string, string> castDisplay, Dictionary<string, string> qualifierDisplay, Dictionary<string, string> speakerLabels)
            SpeakerTables(Bundle bundle)
        {
            var castDisplay = new Dictionary<string, string>();
            foreach (var c in bundle.Cast ?? new List<Cast>())
                if (!string.IsNullOrEmpty(c.DisplayName)) castDisplay[c.Name] = c.DisplayName;
            var qualifierDisplay = new Dictionary<string, string>();
            foreach (var q in bundle.Qualifiers ?? new List<Qualifier>())
                if (q != null && !string.IsNullOrEmpty(q.GameId) && q.Name != null) qualifierDisplay[q.GameId] = q.Name;
            var speakerLabels = new Dictionary<string, string>();
            foreach (var c in bundle.Cast ?? new List<Cast>())
                if (c?.QualifierLabels != null)
                    foreach (var kv in c.QualifierLabels)
                        if (kv.Value != null) speakerLabels[c.Name + "\0" + kv.Key] = kv.Value;
            return (castDisplay, qualifierDisplay, speakerLabels);
        }

        /// <summary>Report a set-up problem (a "setup" PlayError, which belongs to no flow): to OnError, and to the log.</summary>
        private void ReportSetup(string node, string message)
        {
            _host.ReportError(new PlayError { Flow = "", Kind = "setup", Node = node, Message = message });
            _host.EmitEngine(new LogEntry { Type = "diagnostic", Kind = "setup", Node = node, Message = message });
        }

        // =========================================================================
        // Flows
        // =========================================================================

        /// <summary>Open (and start) a named flow; re-opening a name replaces it. Throws on an address that doesn't
        /// resolve (an unknown scene, or a block that isn't in the named scene) before anything changes: nothing is
        /// opened, and a flow already open under <paramref name="id"/> carries on.</summary>
        public Flow OpenFlow(string id, string scene = null, string block = null, double? seed = null)
        {
            Scopes.AssertExternalScopes(_host);
            var (sceneId, blockId) = Addresses.ResolveOpenAddress(_host, scene, block);
            // Re-opening a name replaces it: the old flow is closed, so a reference the game still holds can't keep
            // driving the shared world.
            _flows.TryGetValue(id, out var prior);
            var journal = _host.Journal;
            if (journal != null && prior != null && !prior.IsClosed)
                throw new Exception($"OpenFlow would replace the open flow '{id}', which can't be undone while a checkpoint is open");
            prior?.Close();
            var flow = new Flow(id, _host, seed ?? _defaultSeed);
            // Opened inside a checkpoint: rolling back closes it and puts back whatever the name meant.
            Journal.RecordOpenedFlow(journal, flow, () =>
            {
                flow.Close();
                if (prior != null) _flows[id] = prior; else _flows.Remove(id);
            });
            _flows[id] = flow;
            flow.Begin(sceneId, blockId);
            return flow;
        }

        /// <summary>"Play this address and give me everything it produced": the one-call bark form. The named flow is
        /// reused if it exists (moved with Goto) and opened at the address if not, then run to its next stop. Reuse
        /// is the point: a flow owns its selector cursors, so a shuffle keeps its bag across calls. An empty list
        /// means nothing was left to play. Throws if the address doesn't resolve.</summary>
        public List<StepResult> RunFlow(string flow, string scene, string block = null)
        {
            Flow f;
            if (_flows.TryGetValue(flow, out var existing))
            {
                if (!existing.Goto(scene, block))
                    throw new Exception($"runFlow: address not found: {scene}{(block == null ? "" : " / " + block)}");
                f = existing;
            }
            else f = OpenFlow(flow, scene, block);

            return f.AdvanceToStop().Played;
        }

        /// <summary>The id of RunText's throwaway flow, as OnError and the trace name it. Never registered as a flow.</summary>
        private const string RunTextFlow = "(runText)";

        /// <summary>"Give me just the text at this address": for a letter, a book page, a sign, or any other block of
        /// prose with no dialogue in it. Plays the address and returns the text of every text beat it delivers,
        /// interpolated and in the shown language, joined with <paramref name="separator"/>. Game events are skipped.
        /// "" means the address had nothing to give.
        ///
        /// With no <paramref name="flow"/>, it plays on a throwaway flow that's never registered or saved, so reading
        /// the same address twice gives the same text unless the state behind it has changed. Its writes to shared
        /// properties and shared selectors stay. Name a flow to play on that flow instead, reused as RunFlow reuses
        /// it, so variations move on from call to call.
        ///
        /// Throws when the address doesn't resolve, and when the content reaches a line of dialogue or a choice,
        /// where it stops. A named flow is left where it stopped; a throwaway one is closed.</summary>
        public string RunText(string scene, string block = null, string flow = null, string separator = "\n")
        {
            string where = $"{scene}{(block == null ? "" : " / " + block)}";
            bool throwaway = flow == null;
            var f = throwaway ? ThrowawayFlow(scene, block) : FlowAt(flow, scene, block, where);
            separator ??= "\n";
            var texts = new List<string>();
            try
            {
                for (;;)
                {
                    var r = f.Advance();
                    if (r.Type == StepType.End) break;
                    if (r.Type == StepType.Text) texts.Add(r.Text);
                    else if (r.Type == StepType.Line)
                        throw new Exception($"runText: {where} has a line of dialogue ({r.Id}): runText plays text only, so use runFlow for dialogue");
                    else if (r.Type == StepType.Choice)
                        throw new Exception($"runText: {where} reaches a choice ({r.GroupId}): runText plays text only, so use runFlow for choices");
                }
            }
            finally
            {
                if (throwaway) f.Close();
            }
            return string.Join(separator, texts);
        }

        /// <summary>RunText's named flow: reused and moved, or opened at the address.</summary>
        private Flow FlowAt(string id, string scene, string block, string where)
        {
            if (!_flows.TryGetValue(id, out var existing)) return OpenFlow(id, scene, block);
            if (!existing.Goto(scene, block)) throw new Exception($"runText: address not found: {where}");
            return existing;
        }

        /// <summary>RunText's throwaway flow, started at the address. Inside a checkpoint its bags go when it closes.</summary>
        private Flow ThrowawayFlow(string scene, string block)
        {
            Scopes.AssertExternalScopes(_host);
            var (sceneId, blockId) = Addresses.ResolveOpenAddress(_host, scene, block);
            var flow = new Flow(RunTextFlow, _host, _defaultSeed);
            Journal.RecordOpenedFlow(_host.Journal, flow);
            try { flow.Begin(sceneId, blockId); }
            catch { flow.Close(); throw; }
            return flow;
        }

        public Flow GetFlow(string id) => _flows.TryGetValue(id, out var f) ? f : null;

        /// <summary>Every open flow.</summary>
        public List<Flow> Flows() => new List<Flow>(_flows.Values);

        /// <summary>Close (remove) a flow. The flow is finished, not merely forgotten, so a reference the game still
        /// holds can't keep advancing it.</summary>
        public void CloseFlow(string id)
        {
            RefuseInCheckpoint("CloseFlow");
            if (_flows.TryGetValue(id, out var f)) f.Close();
            _flows.Remove(id);
        }

        /// <summary>Reset the whole game to its initial state: close every flow, reseed the shared @patter globals to
        /// their declared defaults, and clear all shared state (shared @scene bags, shared visit counts and
        /// selectors). Host scopes are untouched. Open fresh flows with OpenFlow afterwards.</summary>
        public void Reset()
        {
            RefuseInCheckpoint("Reset");
            foreach (var f in _flows.Values) f.Close();
            _flows.Clear();
            _host.PatterBag.Reseed(_host.PatterSharedDecls.Select(Scopes.ToScopeDecl));
            _host.SharedVisits.Clear();
            _host.SharedSelectors.Clear();
            DropSharedSceneBags(false);
            // Values loaded for bags nobody has claimed yet are the old game's too. Other engines' stay.
            _host.Registry.DiscardParked("patter/");
        }

        /// <summary>Remove every shared @scene bag from the registry, keeping their values parked when
        /// <paramref name="keep"/>.</summary>
        private void DropSharedSceneBags(bool keep)
        {
            foreach (var s in _host.SharedSceneBags.Keys) _host.Registry.Remove(PatterKeys.SharedScene(s), keep);
            _host.SharedSceneBags.Clear();
        }

        /// <summary>Remove every bag this engine registered, keeping the values parked when <paramref name="keep"/>
        /// (a live reload handing its state to a replacement), and close its flows. The engine is inert afterwards.</summary>
        private void Release(bool keep)
        {
            foreach (var f in _flows.Values) { f.ReleaseBags(keep); f.Close(); }
            _flows.Clear();
            DropSharedSceneBags(keep);
            var reg = _host.Registry;
            foreach (var t in new[] { "patter" }.Concat(_host.SelfBackedTokens))
                if (reg.Has(t)) reg.Remove(t, keep);
            foreach (var t in _host.BoundTokens)
                if (reg.Has(t)) reg.Remove(t);
        }

        // =========================================================================
        // Locale, captions, and steering
        // =========================================================================

        /// <summary>The locale in use: the one the game asked for, or the one it fell back to (`fr` for `fr-FR`, the
        /// default for a locale the bundle doesn't have).</summary>
        public string Locale => _currentLocale.Locale;

        /// <summary>The bundle's locales: its default, and every locale it includes. A fresh copy each call.</summary>
        public Locales Locales => new Locales
        {
            Default = _host.Bundle.Locales.Default,
            Included = new List<string>(_host.Bundle.Locales.Included ?? new List<string>()),
        };

        /// <summary>True for a source-only debug build: the embedded strings are the source language, not a shippable
        /// localised build. An IDs-only ship build is false.</summary>
        public bool IsSourceDebug => _sourceDebug;

        /// <summary>The bundle's build hash, for PatterDebugLink, so the editor can tell whether the running game
        /// matches the open project.</summary>
        public string BuildId => _host.Bundle?.ContentHash ?? "";

        /// <summary>
        /// Switch the locale while the game runs. Later string lookups (new beats, a pending choice's options,
        /// character names, `{@ref}` slots) use it; the flows' places and state are untouched. Every open flow shares
        /// the string table, so it reaches them all at once.
        ///
        /// Case and `_` / `-` don't matter: an exact match wins, then the language alone (`fr` for `fr-FR`), then the
        /// bundle's default, whose text then keeps the `&lt;Untranslated: id&gt;` marker so the gap shows. Anything
        /// but an exact match is reported ("setup"). An IDs-only bundle takes the locale as given, unreported.
        /// </summary>
        public void SetLocale(string locale)
        {
            _requestedLocale = locale;
            UseLocale(LocaleChoice.Resolve(_host.Bundle, locale));
            if (_currentLocale.Problem != null) ReportSetup(locale, _currentLocale.Problem);
        }

        private void UseLocale(LocaleChoice choice)
        {
            _currentLocale = choice;
            _host.Strings = choice.TableOf(_allStrings);
        }

        /// <summary>Whether closed captions are shown (full dialogue text).</summary>
        public bool ClosedCaptions => _host.CaptionsOn;

        /// <summary>Turn closed captions on or off while the game runs. Off, later dialogue lines have their caption
        /// cues and the whitespace round them stripped; nothing else changes. It reaches every open flow at once and
        /// isn't saved.</summary>
        public void SetClosedCaptions(bool on) => _host.CaptionsOn = on;

        /// <summary>Tooling only (a bake, a test): set or clear the steerer (see <see cref="ISteerer"/>). It takes
        /// effect from the next decision any of its flows makes; a HotSwap replacement keeps it. Null clears it.
        /// Never call it in a shipped game.</summary>
        public void SetSteer(ISteerer steerer) => _host.Steer = steerer;

        // =========================================================================
        // Live refresh
        // =========================================================================

        /// <summary>Swap every locale's string table from a freshly compiled bundle whose structure is unchanged (the
        /// same structure hash). Nothing restarts: the next beat delivered reads the new text. A structural edit needs
        /// <see cref="HotSwap"/> instead.</summary>
        public void ReplaceStrings(Bundle bundle)
        {
            _allStrings = bundle.Strings;
            // The requested locale resolves again against the new tables; a fallback is reported only when it
            // changed, so a live text edit doesn't repeat what the game has already heard.
            string was = _currentLocale.Problem;
            UseLocale(LocaleChoice.Resolve(bundle, _requestedLocale));
            _host.DefaultStrings = LocaleChoice.DefaultTable(_allStrings, _host.Bundle);
            string now = _currentLocale.Problem;
            if (now != null && now != was) ReportSetup(_requestedLocale, now);
        }

        /// <summary>
        /// Rebuild on an edited bundle with the whole run carried over: the game is saved, a new engine is built on
        /// the same registry, and the save is loaded into it, so an edit under a flow's place works out as it would
        /// for any load. The locale asked for, the captions setting, and the steerer carry over too.
        ///
        /// Returns the replacement engine. This one hands its bags over and closes its flows: discard it, and get
        /// flows again with <c>next.GetFlow(id)</c>. If the load fails, the swap falls back to a fresh engine with
        /// each saved flow restarted at the top of the scene it was in; shared properties carry over.
        /// </summary>
        public Engine HotSwap(Bundle bundle)
        {
            RefuseInCheckpoint("HotSwap");
            var snapshot = SaveGame();
            // On a game's registry this engine's values are parked again, to be refitted as the replacement claims
            // them: the snapshot doesn't carry the game's registry. A standalone engine's snapshot carries its own.
            var values = _host.OwnsRegistry ? null : OwnRegistryValues();
            Release(true);
            if (values != null) _host.Registry.Load(values, keepParked: true, refit: true);
            var next = Replacement(bundle, reported: false);
            try
            {
                next.LoadGame(snapshot);
                return CarryOver(next);
            }
            catch (Exception)
            {
                return CarryOver(FallbackReplacement(bundle, next, snapshot, values));
            }
        }

        /// <summary>This engine's own values in the game's registry: @patter, its self-backed host scopes, and every
        /// bag under `patter/`.</summary>
        private OrderedMap<string, OrderedMap<string, ExprValue>> OwnRegistryValues()
        {
            var own = new OrderedMap<string, OrderedMap<string, ExprValue>>();
            var tokens = new HashSet<string>(new[] { "patter" }.Concat(_host.SelfBackedTokens));
            foreach (var kv in _host.Registry.Save())
                if (tokens.Contains(kv.Key) || kv.Key.StartsWith("patter/", StringComparison.Ordinal)) own.Set(kv.Key, kv.Value);
            return own;
        }

        /// <summary>A new engine on <paramref name="bundle"/> with this one's options, registry, and requested locale.
        /// <paramref name="reported"/> marks a fallback, whose replacement has already made its set-up reports.</summary>
        private Engine Replacement(Bundle bundle, bool reported)
        {
            var options = _creationOptions.OnRegistry(_host.Registry, _host.OwnsRegistry, reported);
            if (_requestedLocale != null) options.Locale = _requestedLocale;
            return new Engine(bundle, options);
        }

        /// <summary>When a hot swap's load fails: hand back what <paramref name="failed"/> took, park the saved values
        /// again (refitted), and restart each saved flow at the top of the scene it was in (dropped when that scene
        /// has gone).</summary>
        private Engine FallbackReplacement(Bundle bundle, Engine failed, SaveGame snapshot, OrderedMap<string, OrderedMap<string, ExprValue>> values)
        {
            failed.Release(true);
            var again = _host.OwnsRegistry ? snapshot.Registry : values;
            if (again != null) _host.Registry.Load(again, keepParked: true, refit: true);
            var fresh = Replacement(bundle, reported: true);
            foreach (var kv in snapshot.Flows)
            {
                try { fresh.OpenFlow(kv.Key, kv.Value.CurrentSceneId); }
                catch (Exception) { /* scene deleted: drop the flow */ }
            }
            return fresh;
        }

        /// <summary>What a hot swap carries over that isn't save state: the captions setting and the steerer.</summary>
        private Engine CarryOver(Engine next)
        {
            next.SetClosedCaptions(_host.CaptionsOn);
            next.SetSteer(_host.Steer);
            return next;
        }

        // =========================================================================
        // Addresses and the authored structure
        // =========================================================================

        /// <summary>A scene's host-facing address (gameId) by internal id, or null if unknown.</summary>
        public string SceneAddress(string sceneId) => Addresses.SceneAddress(_host, sceneId);

        /// <summary>A block's host-facing address (gameId) by internal id, or null if unknown.</summary>
        public string BlockAddress(string blockId) => Addresses.BlockAddress(_host, blockId);

        /// <summary>The authored structure as a tree: scenes, blocks, children (groups kept), and a snippet's beats.
        /// Static, with per-beat data at the source locale.</summary>
        public List<OutlineScene> GetOutline() => Outline.Of(_host);

        /// <summary>Every beat in document order, flattened through groups, each with its scene, block, and snippet:
        /// the linear view of GetOutline.</summary>
        public List<FlatBeat> GetBeatSequence() => Outline.BeatSequence(_host);

        /// <summary>Every cast member the project declares, in authored order. A superset of any scene's cast.</summary>
        public List<string> GetCast() => Outline.ProjectCast(_host);

        /// <summary>A scene's cast: the character ID of every speaker with a line anywhere in it, deduped, in
        /// first-appearance order. Static: it's who can speak in the scene, behind any condition, not who a
        /// playthrough heard. Empty for an unknown ref.</summary>
        public List<string> CastForScene(string sceneRef) => Outline.CastForScene(_host, sceneRef);

        /// <summary>One block's cast, by scene and block ref (id or gameId). CastForScene for a block.</summary>
        public List<string> CastForBlock(string sceneRef, string blockRef) => Outline.CastForBlock(_host, sceneRef, blockRef);

        /// <summary>A beat's tags, its own and every ancestor's, deduped, outermost first: what its step carries. Empty
        /// for an unknown id. A copy.</summary>
        public List<string> TagsForBeat(string beatId)
            => beatId != null && _host.TagIndex.TryGetValue(beatId, out var t) ? new List<string>(t) : new List<string>();

        /// <summary>A scene's own tags, by internal id or gameId address. A copy.</summary>
        public List<string> TagsForScene(string sceneRef) => Outline.TagsForScene(_host, sceneRef);

        /// <summary>A block's accumulated tags (scene and block), by scene and block ref (id or gameId). A copy.</summary>
        public List<string> TagsForBlock(string sceneRef, string blockRef) => Outline.TagsForBlock(_host, sceneRef, blockRef);

        /// <summary>A scene's own author gameData, by internal id or gameId address: the raw overrides, as a beat's
        /// step carries its own, not merged with the declared field defaults (resolve those with
        /// GameDataHelpers.EffectiveGameData). Not inherited by its blocks. The game's own copy; empty (never null)
        /// when none or unknown.</summary>
        public GameData GameDataForScene(string sceneRef) => Outline.GameDataForScene(_host, sceneRef);

        /// <summary>A block's own author gameData, by scene and block ref (id or gameId). Raw, like GameDataForScene,
        /// and the scene's isn't folded in. The game's own copy; empty (never null) when none or unknown.</summary>
        public GameData GameDataForBlock(string sceneRef, string blockRef) => Outline.GameDataForBlock(_host, sceneRef, blockRef);

        /// <summary>A scene's own Patter extension values, by extension id: raw, as the bundle carries them, never
        /// read by the engine (fill in defaults with GameDataHelpers.EffectiveGameData). Not inherited by its blocks.
        /// A fresh map each call; empty (never null) when none or unknown.</summary>
        public OrderedMap<string, OrderedMap<string, object>> ExtensionsForScene(string sceneRef) => Outline.ExtensionsForScene(_host, sceneRef);

        /// <summary>A block's own Patter extension values, by scene and block ref. Raw, like ExtensionsForScene; the
        /// scene's aren't folded in.</summary>
        public OrderedMap<string, OrderedMap<string, object>> ExtensionsForBlock(string sceneRef, string blockRef) => Outline.ExtensionsForBlock(_host, sceneRef, blockRef);

        /// <summary>A snippet's own Patter extension values, by snippet id. Raw, like ExtensionsForScene. Empty when
        /// none, unknown, or the id isn't a snippet's.</summary>
        public OrderedMap<string, OrderedMap<string, object>> ExtensionsForSnippet(string snippetId) => Outline.ExtensionsForSnippet(_host, snippetId);

        // =========================================================================
        // Properties
        // =========================================================================

        /// <summary>Read a shared property (@patter, or a host or other engine's scope) by ref. @scene refs are
        /// refused: they belong to a flow.</summary>
        public ExprValue GetProperty(string refStr) => Properties.ReadProperty(_host, refStr);

        /// <summary>Write a shared property by ref, as the game: a declaration's `writable: false` binds the story's
        /// writes, not the game's. Throws, changing nothing, on a value that doesn't fit the property's declaration
        /// (a string for a number, a value an enum or a quality doesn't list, a flag a flags property doesn't), and
        /// on a name the content doesn't declare. An opaque host scope, and another engine's scope, are their owners'
        /// to check.</summary>
        public void SetProperty(string refStr, ExprValue value) => Properties.WriteProperty(_host, refStr, value, asGame: true);

        /// <summary>The position of <paramref name="value"/> on the ladder of the quality <paramref name="refStr"/>
        /// names (@patter or a host scope such as @world), or -1 when it isn't one of the stages. Throws EvalError
        /// when the ref isn't a quality. @scene qualities are read on a Flow.</summary>
        public int StageIndex(string refStr, ExprValue value) => Stages.Index(Properties.LadderOf(_host, refStr), value);

        /// <summary>-1, 0 or 1 as stage <paramref name="a"/> is below, at or above <paramref name="b"/> on the ladder
        /// of the quality the ref names. Throws EvalError when either isn't a stage, or the ref isn't a quality.</summary>
        public int CompareStages(string refStr, ExprValue a, ExprValue b) => Properties.CompareStages(Properties.LadderOf(_host, refStr), a, b);

        /// <summary>The stage after <paramref name="value"/> on the ladder of the quality the ref names, staying on the
        /// top rung, as advance() does. Throws EvalError when the value isn't a stage, or the ref isn't a quality.</summary>
        public string NextStage(string refStr, ExprValue value) => Properties.NextStage(Properties.LadderOf(_host, refStr), value);

        /// <summary>The shared @patter properties, for a live state inspector: each with its ref, type, current value,
        /// and default. A flow's own properties are listed on the flow.</summary>
        public List<PropertyRow> ListProperties()
        {
            var rows = new List<PropertyRow>();
            foreach (var d in _host.PatterSharedDecls)
            {
                string name = d.Name.ToLowerInvariant();
                rows.Add(new PropertyRow
                {
                    // The qualified ref, as the shared bag writes every other scope's; `@gold` is the shorthand.
                    Path = "@patter." + d.Name,
                    Name = d.Name,
                    Type = d.Type,
                    Values = d.Values,
                    Stages = d.Stages,
                    Value = _host.PatterBag.Get(name) ?? Scopes.PropDefault(d),
                    Default = Scopes.PropDefault(d),
                    // A shared @patter property has no read-only form; the row carries the field for the Storylet
                    // Engine, whose properties have one.
                    Writable = true,
                });
            }
            return rows;
        }

        /// <summary>The shared bags with the path each answers to in a log: the @patter globals, and one per scene for
        /// the shared @scene props. What a state logger mounts. A load replaces every bag, so list them again after
        /// one.</summary>
        public List<LogMount> ListBags() => Properties.LogMounts(_host.PatterBag, null, _host.SharedSceneBags, "");

        /// <summary>How many times each node has been entered across every flow, by node id. With each flow's own
        /// GetVisitCounts, every visit count the run keeps. A copy, the game's to keep.</summary>
        public IReadOnlyDictionary<string, int> GetVisitCounts() => new Dictionary<string, int>(_host.SharedVisits);

        // =========================================================================
        // Checkpoints
        // =========================================================================

        /// <summary>
        /// Open a checkpoint: until <see cref="Rollback"/> or <see cref="Commit"/>, the engine keeps what it needs to
        /// undo every change the story makes. Rollback puts the game back as it was: property values (a host's
        /// `@world` included, written back through the game), visit counts, selector cursors, `@scene` bags made
        /// since, every flow's cursor and PRNG, and any flow opened since (closed and forgotten). Commit keeps
        /// everything and stops recording.
        ///
        /// It's for asking "would this say anything?": move a flow, advance it, and roll back if it had nothing to
        /// give. One checkpoint at a time. Inside one, the calls that replace or drop flows or their bags wholesale
        /// (Reset, LoadGame, HotSwap, CloseFlow, RestoreFlow, OpenFlow on the name of an open flow, and a flow's own
        /// Reset and Restore) throw. Not undone: log entries already recorded, and draws from a custom Rng.
        /// </summary>
        public Checkpoint Checkpoint()
        {
            if (_host.Journal != null) throw new Exception("a checkpoint is already open: roll it back or commit it first");
            var journal = new Journal();
            _host.Journal = journal;
            return new Checkpoint(journal);
        }

        /// <summary>Undo everything since <see cref="Checkpoint()"/>, and close it.</summary>
        public void Rollback(Checkpoint checkpoint)
        {
            EndCheckpoint(checkpoint);
            checkpoint.Journal.RollBack();
            checkpoint.Journal.Forget();
        }

        /// <summary>Keep everything since <see cref="Checkpoint()"/>, and close it.</summary>
        public void Commit(Checkpoint checkpoint)
        {
            EndCheckpoint(checkpoint);
            checkpoint.Journal.Forget();
        }

        /// <summary>True while a checkpoint is open.</summary>
        public bool InCheckpoint => _host.Journal != null;

        private void EndCheckpoint(Checkpoint checkpoint)
        {
            if (checkpoint == null || _host.Journal != checkpoint.Journal) throw new Exception("that checkpoint is not the open one");
            _host.Journal = null;
        }

        private void RefuseInCheckpoint(string what)
        {
            if (_host.Journal != null) throw new Exception($"{what} can't be undone, so it isn't allowed while a checkpoint is open");
        }

        // =========================================================================
        // The decision log
        // =========================================================================

        /// <summary>The run's decisions, in order, each naming the flow it happened in. Empty unless the engine was
        /// made with Log = true. A flow's own log reads as one conversation; this one reads every flow as one
        /// sequence.</summary>
        public IReadOnlyList<LogEntry> Log() => _engineLog;

        /// <summary>Drop the retained entries. Seq doesn't restart, so two reads either side of a clear agree on order.</summary>
        public void ClearLog() => _engineLog.Clear();

        /// <summary>A live tap on the run's decisions, as they happen, each with the flow it happened in, with the log
        /// on or off. Returns its own unsubscribe.</summary>
        public Action OnTrace(Action<string, LogEntry> handler)
        {
            _host.TraceHandlers.Add(handler);
            _host.Tracing = true;
            return () =>
            {
                _host.TraceHandlers.Remove(handler);
                _host.Tracing = _host.LogEnabled || _host.TraceHandlers.Count > 0;
            };
        }
    }
}
