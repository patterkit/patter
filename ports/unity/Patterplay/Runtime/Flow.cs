// A Flow: one playable conversation. It has its own cursor, PRNG, visit counts, and selector cursors, and its own
// half of @patter and @scene (the not-shared properties); it shares everything else through the engine's FlowHost.
// Evaluation and reporting are in Flow.Evaluation.cs, its bags in Flow.Bags.cs, and saving in Flow.Save.cs.

using System;
using System.Collections.Generic;
using System.Linq;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    public sealed partial class Flow
    {
        public string Id { get; }
        private readonly FlowHost _host;
        private uint _rngState;
        private readonly Mulberry32 _prng = new Mulberry32(0u);

        // The cursor. `_stack` is the continuation stack: each frame is a position within a block's (or run group's)
        // children; the top frame is the run in progress, lower ones are pending call returns. A snippet's beats are
        // delivered from `_activeSnippet` and `_beatIndex`.
        private bool _started;
        private bool _flowEnded;
        /// <summary>Closed by the engine (see Close). Terminal, unlike `_flowEnded`: an ended flow is only out of
        /// content, and Goto revives it.</summary>
        private bool _closed;
        /// <summary>The choice that last ran dry, while nothing has been delivered since: if the flow ends with it
        /// set, it ended because that choice ran dry.</summary>
        private string _dryChoice;
        /// <summary>The choice whose running dry ended this flow, once it has (the End step's RanDry); saved.</summary>
        private string _ranDry;
        private string _currentSceneId;
        private List<StackFrame> _stack = new List<StackFrame>();
        private Node _activeSnippet;
        private int _beatIndex;
        private ChoiceState _pendingChoice;
        /// <summary>With ReplayPromptOnChoose, the chosen option's prompt, to deliver before its content.</summary>
        private PendingPrompt _pendingPrompt;
        /// <summary>The chosen option that owns `_pendingPrompt`, so a save taken before it's delivered can find it again.</summary>
        private string _pendingPromptOwnerId;
        private Dictionary<string, SelectorState> _selectors = new Dictionary<string, SelectorState>();
        /// <summary>Per-node entry counts for this flow.</summary>
        private Dictionary<string, int> _visitCounts = new Dictionary<string, int>();

        private readonly List<LogEntry> _log = new List<LogEntry>();
        /// <summary>Counts up across the flow's life; survives ClearLog so order is stable.</summary>
        private int _seq;

        /// <summary>What this flow adds to a property lookup (see Properties.cs).</summary>
        private readonly FlowScopes _scopes;
        /// <summary>This flow's Interpolate, as the step builders take it.</summary>
        private readonly Func<string, string> _interpolate;

        internal Flow(string id, FlowHost host, double seed)
        {
            Id = id;
            _host = host;
            _rngState = Mulberry32.ToUint32(seed);
            _local = NewLocal(); // registered by Begin / Restore
            _scopes = new FlowScopes
            {
                SceneId = () => _currentSceneId,
                Local = () => _local,
                SceneBag = SceneBagFor,
                RegistryQualities = () => { Context(); return _registryQualities; },
            };
            _interpolate = Interpolate;
            _evalCtx = new EvalContext
            {
                // The dialect's host hooks; PatterDialect casts the opaque object back to PatterHost.
                Host = new PatterHost
                {
                    NextRandom = Rng,
                    Visits = id2 => _visitCounts.TryGetValue(id2, out var v) ? v : 0,
                    PatterVisits = id2 => _host.SharedVisits.TryGetValue(id2, out var v) ? v : 0,
                },
                // A property's stage ladder, so ordering compares by position and advance() steps. @scene
                // declarations belong to whichever scene the flow is in at the time.
                Qualities = (scope, name) => Properties.QualityLadder(_host, scope, name, _currentSceneId, _registryQualities),
            };
            _patterView = new ResolverScope(n => Properties.ReadPatter(_host, _scopes, n));
            _sceneView = new ResolverScope(n => Properties.ReadScene(_scopes, n));
        }

        // =========================================================================
        // Starting, moving, and closing
        // =========================================================================

        /// <summary>Begin this flow at a scene (and optionally a block within it), or at the project's start. The
        /// engine's own entry point (OpenFlow, and Goto on an unstarted flow); a game calls <see cref="Reset"/>.</summary>
        internal void Begin(string sceneId, string blockId)
        {
            (sceneId, blockId) = StartAddress(sceneId, blockId);
            // Starting resets this flow's bags, which a rollback can't put back: only a flow opened inside the
            // checkpoint may start in one.
            if (_host.Journal != null && !_host.Journal.Opened.Contains(this))
                throw new Exception("a flow can't be started or reset while a checkpoint is open");
            // This flow's bags go, and so does anything a load left waiting for them.
            ReleaseBags(false);
            _host.Registry.DiscardParked(PatterKeys.Flow(Id));
            MountLocal();
            ResetCursor();
            Land(sceneId, blockId);
            Settle();
        }

        /// <summary>With no address, the project's start when the bundle carries one (passed over when it names a
        /// scene or block the bundle doesn't have); else the address as given.</summary>
        private (string sceneId, string blockId) StartAddress(string sceneId, string blockId)
        {
            var start = _host.Bundle.Start;
            if (sceneId != null || blockId != null || start == null || start.Scene == null || !_host.Bundle.Scenes.ContainsKey(start.Scene))
                return (sceneId, blockId);
            bool blockInScene = start.Block != null && _host.BlockToScene.TryGetValue(start.Block, out var startSid) && startSid == start.Scene;
            return (start.Scene, blockInScene ? start.Block : null);
        }

        /// <summary>Everything a start clears: the cursor, visits, and selector cursors.</summary>
        private void ResetCursor()
        {
            _selectors.Clear();
            _visitCounts.Clear();
            _stack = new List<StackFrame>();
            _currentSceneId = null;
            _flowEnded = false;
            _dryChoice = null; _ranDry = null;
            _activeSnippet = null;
            _beatIndex = 0;
            ClearPending();
            _started = true;
        }

        /// <summary>Enter the start: a block, or a scene's first block (the bundle's first scene when none is named).</summary>
        private void Land(string sceneId, string blockId)
        {
            if (blockId != null)
            {
                if (!_host.BlockToScene.TryGetValue(blockId, out var sid)) throw new Exception($"unknown block: {blockId}");
                EnterScene(sid);
                _stack = new List<StackFrame> { new StackFrame { SceneId = sid, ContainerId = blockId, Index = 0 } };
                Enter(blockId);
                return;
            }
            string id = sceneId ?? _host.Bundle.Scenes.Keys.FirstOrDefault();
            if (id == null || !_host.Bundle.Scenes.TryGetValue(id, out var scene))
                throw new Exception(id != null ? $"unknown scene: {id}" : "no scenes in bundle");
            EnterScene(id);
            var first = scene.Blocks.FirstOrDefault();
            if (first != null) { _stack = new List<StackFrame> { new StackFrame { SceneId = id, ContainerId = first.Id, Index = 0 } }; Enter(first.Id); }
        }

        /// <summary>Forget everything in this flow and begin again: its own properties, cursor, call stack, selector
        /// cursors, visit counts, and anything waiting to be delivered. Shared state is untouched. No scene: the
        /// bundle's start, else the first authored scene.</summary>
        public void Reset(string sceneId = null, string blockId = null) => Begin(sceneId, blockId);

        /// <summary>Send this flow's cursor to an address, as an authored `go` jump would: the target scene's onEntry
        /// effects run, entering counts as a visit, and the call stack is replaced. `scene` and `block` are gameIds or
        /// internal ids; `block` is looked up within `scene`. "END" ends the flow.
        ///
        /// It takes effect at once: beats left in the snippet being delivered are abandoned, and a pending choice is
        /// dropped. A flow that never started starts here; one that ended resumes here. Returns false, leaving the
        /// cursor where it was, when the address doesn't resolve. It moves, never resets.</summary>
        public bool Goto(string scene, string block = null)
        {
            if (_closed) return false;
            Touch();
            if (scene == "END")
            {
                _started = true; ClearPending();
                _activeSnippet = null; _beatIndex = 0;
                _flowEnded = true; _stack = new List<StackFrame>();
                _dryChoice = null; _ranDry = null; // the host ended it: "ended", whatever ran dry before
                return true;
            }
            // Both addresses resolve before any state changes, so a bad one moves nothing.
            string sceneId = Addresses.ResolveScene(_host, scene);
            if (sceneId == null) return false;
            string blockId = null;
            if (block != null)
            {
                blockId = Addresses.ResolveBlock(_host, sceneId, block);
                if (blockId == null) return false;
            }
            if (!_started) { Begin(sceneId, blockId); return true; }

            ClearPending();
            _activeSnippet = null; _beatIndex = 0;
            _flowEnded = false;
            _dryChoice = null; _ranDry = null;
            EnterTarget(blockId ?? sceneId, "jump");
            Settle();
            return true;
        }

        /// <summary>Finish this flow for good. The engine calls it on a flow it drops (CloseFlow, Reset, and
        /// re-opening a name). A closed flow is inert: Advance reports the end and Goto refuses, so a reference a game
        /// still holds can't change the shared world. Unlike ending, a close is never revived.</summary>
        public void Close()
        {
            ReleaseBags(false);
            _closed = true;
            _flowEnded = true;
            _stack = new List<StackFrame>();
            _activeSnippet = null;
            _beatIndex = 0;
            ClearPending();
        }

        /// <summary>True once the engine has closed this flow.</summary>
        public bool IsClosed => _closed;

        /// <summary>The scene the cursor is in; read right after Advance it's the scene of the beat just played. Null
        /// before the flow has started.</summary>
        public string CurrentScene => _currentSceneId;

        public bool IsEnded() => _flowEnded;

        // =========================================================================
        // Playing
        // =========================================================================

        /// <summary>Run until the next line, text, game event, choice, or the end of the flow.</summary>
        public StepResult Advance()
        {
            if (_closed) return StepResult.End(); // a stale reference drives nothing
            if (!_started) throw new Exception("flow has not been started");
            Touch();
            if (_pendingPrompt != null) return DeliverPrompt();
            Settle();
            if (!_flowEnded && _activeSnippet == null && _pendingChoice == null) _flowEnded = true;
            if (_flowEnded) return EndResult();
            _dryChoice = null; // a choice or a beat comes after it: play carried on past the dry choice
            if (_pendingChoice != null) return new StepResult { Type = StepType.Choice, GroupId = _pendingChoice.GroupId, Options = Offer(_pendingChoice) };
            return Steps.StepOf(_host, _activeSnippet.Beats[_beatIndex++], _interpolate);
        }

        /// <summary>A replayed prompt is delivered first, before the chosen option's content.</summary>
        private StepResult DeliverPrompt()
        {
            var p = _pendingPrompt;
            _pendingPrompt = null;
            _pendingPromptOwnerId = null;
            return p.Shown != null ? Steps.ReplayedStep(_host, p.Beat, p.Shown, _interpolate) : Steps.StepOf(_host, p.Beat, _interpolate);
        }

        /// <summary>The End step. The first time a flow reports its end straight after a choice ran dry, that choice
        /// is why it ended: say so through OnError, once.</summary>
        private StepResult EndResult()
        {
            if (_dryChoice != null)
            {
                var group = _dryChoice;
                _dryChoice = null;
                _ranDry = group;
                Report(new PlayError { Flow = Id, Kind = "dry-choice", Node = group,
                    Message = $"choice '{group}' ran dry (no option left to take, and no fallback) with nothing after it, so the flow ended there" });
            }
            return StepResult.End(_ranDry != null ? FlowEndReason.RanDry : FlowEndReason.Ended);
        }

        /// <summary>Advance until a choice or the end, collecting every beat played on the way; the choice or end is
        /// Stop. Always terminates: each Advance makes progress, or throws on a jump cycle with no content.</summary>
        public AdvanceToStopResult AdvanceToStop()
        {
            var res = new AdvanceToStopResult();
            while (true)
            {
                var r = Advance();
                if (r.Type == StepType.Choice || r.Type == StepType.End) { res.Stop = r; return res; }
                res.Played.Add(r);
            }
        }

        /// <summary>The step this flow would deliver for beat <paramref name="beatId"/> now, as Advance would give it:
        /// text in the active locale, interpolated against this flow's values (unless the project is voiced), captions
        /// applied, with its speaker, pause, Game Data, and tags. It doesn't move the flow, count a visit, or run an
        /// effect. Null for an id that is neither a beat nor an option's prompt.</summary>
        public StepResult StepFor(string beatId)
            => beatId != null && _host.BeatIndex.TryGetValue(beatId, out var beat) ? Steps.StepOf(_host, beat, _interpolate) : null;

        /// <summary>Drive the cursor to the next stop: a beat ready on the active snippet, a pending choice, or the
        /// end. Runs onExit and jump seams and walks the block's run; a finished run returns to its caller or ends the
        /// flow.</summary>
        private void Settle()
        {
            int transitions = 0;
            for (;;)
            {
                // Conditions can gate jumps, so validation can't rule out a jump cycle: one is an error, not a hang.
                if (++transitions > 10000) throw new Exception("flow did not settle after 10000 transitions - likely a jump cycle with no deliverable content");
                if (_flowEnded || _pendingChoice != null) return;
                if (_activeSnippet != null)
                {
                    if (_beatIndex < (_activeSnippet.Beats?.Count ?? 0)) return; // a beat is ready
                    LeaveSnippet();
                    continue;
                }
                if (_stack.Count == 0) { _flowEnded = true; return; }
                WalkRun(_stack[_stack.Count - 1]);
            }
        }

        /// <summary>The active snippet has delivered every beat: run its onExit and follow its jump.</summary>
        private void LeaveSnippet()
        {
            var snippet = _activeSnippet;
            RunEffects(snippet.OnExit, snippet.Id);
            _activeSnippet = null;
            _beatIndex = 0;
            ResolveJump(snippet.Jump);
        }

        /// <summary>One step of the run on top of the stack: skip the children whose condition doesn't hold, then
        /// enter the next one, or return to the caller when the run is done. The children skipped are traced, since
        /// "why didn't my line play?" is answered here.</summary>
        private void WalkRun(StackFrame frame)
        {
            if (frame.SceneId != _currentSceneId) _currentSceneId = frame.SceneId; // resumed scene (no reseed)
            var children = BundleIndex.ChildrenOf(_host, frame.ContainerId);
            if (children == null) { _stack.RemoveAt(_stack.Count - 1); return; } // the container has gone since the save
            int from = frame.Index;
            while (frame.Index < children.Count && !Eligible(children[frame.Index], "run")) frame.Index++;
            if (_host.Tracing && frame.Index != from)
            {
                var seen = new List<(string, bool)>();
                for (int i = from; i <= frame.Index && i < children.Count; i++)
                    seen.Add((children[i].Id, i == frame.Index));
                Emit(new LogEntry { Type = "select", Group = frame.ContainerId, Selector = "run",
                    Children = seen,
                    Picked = frame.Index < children.Count ? children[frame.Index].Id : null });
            }
            if (frame.Index >= children.Count) { _stack.RemoveAt(_stack.Count - 1); return; } // run done: back to the caller
            EnterChild(children[frame.Index++]); // past it now: that's where an option's content gathers back to
        }

        /// <summary>Set the current scene, count the entry, seed its @scene props, and run its onEntry (every entry).</summary>
        private void EnterScene(string sceneId)
        {
            if (!_host.Bundle.Scenes.TryGetValue(sceneId, out var scene)) throw new Exception($"unknown scene: {sceneId}");
            _currentSceneId = sceneId;
            Enter(sceneId);
            SeedScene(scene);
            RunEffects(scene.OnEntry, scene.Id);
        }

        /// <summary>Play one child of the run. A snippet begins delivering. A `run` group pushes a nested run; a
        /// `choice` stops for the host; a branch or sequence picks one child and plays it, and picking nothing adds
        /// nothing.</summary>
        private void EnterChild(Node node)
        {
            Enter(node.Id);
            if (node.IsSnippet) { BeginSnippet(node); return; }
            string selector = node.Selector ?? "run";
            if (selector == "run") { _stack.Add(new StackFrame { SceneId = _currentSceneId, ContainerId = node.Id, Index = 0 }); return; }
            if (selector == "choice") { SetupChoice(node); return; }
            var pick = SelectChild(node);
            if (pick != null) EnterChild(pick);
        }

        private void BeginSnippet(Node snippet)
        {
            RunEffects(snippet.OnEnter, snippet.Id);
            _activeSnippet = snippet;
            _beatIndex = 0;
        }

        /// <summary>No jump: the snippet falls through and the run carries on.</summary>
        private void ResolveJump(Jump jump)
        {
            if (jump == null) return;
            EnterTarget(jump.To, jump.Mode == "call" ? "call" : "jump");
        }

        /// <summary>Go to a scene, a block, or `END`. A `call` pushes a frame, so the caller's run (already past its
        /// child) resumes after; a `jump` replaces the whole stack. `END` ends the flow whatever the stack holds.</summary>
        private void EnterTarget(string to, string mode)
        {
            if (_host.Tracing) Emit(new LogEntry { Type = "jump", To = to, Mode = mode });
            if (to == "END") { _flowEnded = true; _stack = new List<StackFrame>(); return; }

            string sceneId, containerId;
            if (_host.Bundle.Scenes.TryGetValue(to, out var scene))
            {
                EnterScene(to);
                var first = scene.Blocks.FirstOrDefault();
                if (first == null) { if (mode == "jump") _stack = new List<StackFrame>(); return; } // empty scene
                sceneId = to; containerId = first.Id;
            }
            else
            {
                if (!_host.BlockToScene.TryGetValue(to, out var sid)) throw new Exception($"jump target not found: {to}");
                if (sid != _currentSceneId) EnterScene(sid);
                sceneId = sid; containerId = to;
            }

            Enter(containerId);
            var frame = new StackFrame { SceneId = sceneId, ContainerId = containerId, Index = 0 };
            if (mode == "call") _stack.Add(frame); else _stack = new List<StackFrame> { frame };
        }

        // =========================================================================
        // Choices
        // =========================================================================

        /// <summary>The options of a pending choice (empty when not at one), their prompts built in the language in use.</summary>
        public List<ChoiceOption> GetChoices() => _pendingChoice != null ? Offer(_pendingChoice) : new List<ChoiceOption>();

        /// <summary>Pick an eligible option by id; the next Advance runs it.</summary>
        public void Choose(string id)
        {
            var choice = _pendingChoice;
            if (choice == null) throw new Exception("no choice is pending");
            var option = choice.Options.FirstOrDefault(o => o.Id == id);
            if (option == null) throw new Exception($"unknown choice option: {id}");
            if (!option.Eligible) throw new Exception($"choice option is not eligible: {id}");
            Touch();
            var node = choice.ById[id];
            if (_host.Tracing) Emit(new LogEntry { Type = "chose", Group = choice.GroupId, Option = id });
            _pendingChoice = null;
            QueuePromptReplay(choice, node);
            // The run is already past the choice group, so an option that ends without a jump carries on from there.
            EnterChild(node);
        }

        /// <summary>With ReplayPromptOnChoose, queue the chosen option's authored prompt, exactly as the choice showed
        /// it (the one prompt that doesn't follow a language change). A prompt borrowed from the option's first line
        /// isn't replayed, since that line is about to play anyway. A choice not delivered since a load shows its
        /// prompt as it would be now.</summary>
        private void QueuePromptReplay(ChoiceState choice, Node node)
        {
            var authored = _host.ReplayPromptOnChoose ? Steps.AuthoredPromptOf(node) : null;
            var shown = authored == null ? null : choice.Shown.TryGetValue(node.Id, out var was) ? was : Steps.PromptOf(_host, node, _interpolate);
            _pendingPrompt = authored != null && shown != null ? new PendingPrompt { Beat = authored, Shown = Steps.ClonePrompt(shown) } : null;
            _pendingPromptOwnerId = _pendingPrompt != null ? node.Id : null;
        }

        /// <summary>A pending choice's options as the game is handed them: each prompt built now (and remembered, for
        /// a replay to speak as shown), and the game's own copy of each option's gameData.</summary>
        private List<ChoiceOption> Offer(ChoiceState choice)
        {
            var offered = new List<ChoiceOption>();
            foreach (var o in choice.Options)
            {
                var node = choice.ById[o.Id];
                var prompt = Steps.PromptOf(_host, node, _interpolate);
                choice.Shown[o.Id] = prompt;
                offered.Add(new ChoiceOption
                {
                    Id = o.Id, Prompt = prompt, Eligible = o.Eligible,
                    GameData = GameDataHelpers.CopyGameData(o.GameData), Extensions = BundleIndex.ExtensionsOrNull(node.Extensions),
                });
            }
            return offered;
        }

        /// <summary>Reach a choice group. It's offered only when the player can take something; otherwise its eligible
        /// fallback plays, or with none the choice runs dry and the run carries on past it.</summary>
        private void SetupChoice(Node group)
        {
            var (options, byId, fallbacks) = OptionsOf(group);
            if (options.Any(o => o.Eligible))
            {
                // The offered set, greyed options too, as the player sees it.
                if (_host.Tracing) Emit(new LogEntry { Type = "choice", Group = group.Id,
                    Options = options.Select(o => (o.Id, o.Eligible)).ToList() });
                _pendingChoice = new ChoiceState { GroupId = group.Id, Options = options, ById = byId };
                return;
            }
            var fallback = fallbacks.FirstOrDefault(f => Eligible(f, "fallback"));
            if (fallback != null) { EnterChild(fallback); return; }
            RunDry(group);
        }

        /// <summary>A choice's options as they stand: a followed option is gone unless it's sticky; an ineligible one
        /// shows greyed unless it's secret until eligible. Fallbacks are never options.</summary>
        private (List<SavedChoiceOption> options, Dictionary<string, Node> byId, List<Node> fallbacks) OptionsOf(Node group)
        {
            var options = new List<SavedChoiceOption>();
            var byId = new Dictionary<string, Node>();
            var fallbacks = new List<Node>();
            foreach (var child in group.Children)
            {
                if (child.Fallback) { fallbacks.Add(child); continue; }
                if (!child.Sticky && (_visitCounts.TryGetValue(child.Id, out var vc) ? vc : 0) >= 1) continue;
                bool eligible = Eligible(child, "option");
                if (!eligible && child.SecretUntilEligible) continue;
                options.Add(new SavedChoiceOption { Id = child.Id, Eligible = eligible, GameData = child.GameData });
                byId[child.Id] = child;
            }
            return (options, byId, fallbacks);
        }

        /// <summary>A choice with nothing to take and no fallback: traced, heard live through OnDryChoice, and
        /// remembered as why the flow ended if it ends before anything else plays.</summary>
        private void RunDry(Node group)
        {
            if (_host.Tracing) Emit(new LogEntry { Type = "dry", Group = group.Id });
            _host.OnDryChoice?.Invoke(group.Id);
            _dryChoice = group.Id;
        }

        // =========================================================================
        // Selectors (branch and sequence)
        // =========================================================================

        /// <summary>Pick one child of a branch or sequence. Each child's condition is evaluated once, for both the
        /// trace's verdicts and the pick. A steerer, when set, is asked after the selector has run.</summary>
        private Node SelectChild(Node group)
        {
            var verdicts = group.Children.Select(c => (c.Id, Holds(c))).ToList();
            var eligible = new List<Node>();
            for (int k = 0; k < verdicts.Count; k++) if (verdicts[k].Item2) eligible.Add(group.Children[k]);
            string order = group.Options?.Order ?? "sequential";
            string exhaust = group.Options?.Exhaust ?? "once";

            Node picked = null;
            if (eligible.Count > 0)
            {
                var st = CursorOf(group);
                switch (group.Selector)
                {
                    case "branch": picked = eligible[0]; break;
                    case "sequence":
                        picked = order == "shuffle" ? Selectors.PickShuffle(eligible, exhaust, st, Rng)
                            : order == "specificity" ? Selectors.PickSpecificity(eligible, exhaust, st, Rng, SpecScore)
                            : Selectors.PickSequential(eligible, exhaust, st);
                        break;
                    default: return null; // run and choice are handled in EnterChild
                }
            }
            // Asked even when nothing is eligible: a bake may want a child whose condition is false.
            if (_host.Steer != null && (group.Selector == "branch" || group.Selector == "sequence"))
                picked = SteerPick(group, verdicts, picked);
            if (_host.Tracing)
            {
                bool sequence = group.Selector == "sequence";
                Emit(new LogEntry { Type = "select", Group = group.Id, Selector = group.Selector ?? "default",
                    Order = sequence ? order : null, Exhaust = sequence ? exhaust : null,
                    Children = verdicts, Picked = picked?.Id });
            }
            return picked;
        }

        /// <summary>The steerer's answer to a pick, which replaces the selector's. An answer that isn't one of the
        /// group's children throws, as Choose with an unknown id does.</summary>
        private Node SteerPick(Node group, List<(string Id, bool Eligible)> verdicts, Node picked)
        {
            string fallback = picked?.Id ?? "";
            string answer = _host.Steer.Pick(new PickPoint { Flow = Id, Group = group.Id, Selector = group.Selector,
                Children = new List<(string Id, bool Eligible)>(verdicts), Default = fallback });
            if (answer == null) throw new Exception($"steer: pick for {group.Id} answered null, not a child id or \"\"");
            if (answer == fallback) return picked;
            var child = answer == "" ? null : group.Children.FirstOrDefault(c => c.Id == answer);
            if (answer != "" && child == null)
                throw new Exception($"steer: pick for {group.Id} answered \"{answer}\", which isn't one of its children");
            if (_host.Tracing) Emit(new LogEntry { Type = "steered", Node = group.Id, Kind = "pick", Default = fallback, Answer = answer });
            return child;
        }

        /// <summary>A group's cursor: shared across flows (`group.Shared`) or this flow's own.</summary>
        private SelectorState CursorOf(Node group)
        {
            var journal = _host.Journal;
            return Selectors.CursorFor(group.Shared ? _host.SharedSelectors : _selectors, group.Id, journal,
                journal != null ? Journal.CopiedSelectors(journal, this, group.Shared) : null);
        }

        // =========================================================================
        // Properties
        // =========================================================================

        /// <summary>Read a property by ref: @patter or @scene (each routed by its `shared` flag), or any other scope the
        /// registry holds (a host scope, another engine's).</summary>
        public ExprValue GetProperty(string refStr) => Properties.ReadProperty(_host, refStr, _scopes);

        /// <summary>Write a property by ref, as the game: a `writable: false` declaration binds the story, not the game.
        /// Throws, changing nothing, on a value that doesn't fit the declaration, or a name the content doesn't declare
        /// (an @scene name in the scene this flow is in).</summary>
        public void SetProperty(string refStr, ExprValue value) => Properties.WriteProperty(_host, refStr, value, asGame: true, _scopes);

        /// <summary>The position of <paramref name="value"/> on the ladder of the quality <paramref name="refStr"/>
        /// names (@patter, @scene in the scene this flow is in, or a host scope), or -1 when it isn't one of the
        /// stages. Throws EvalError when the ref isn't a quality.</summary>
        public int StageIndex(string refStr, ExprValue value) => Stages.Index(Properties.LadderOf(_host, refStr, _scopes), value);

        /// <summary>-1, 0 or 1 as stage <paramref name="a"/> is below, at or above <paramref name="b"/> on the ladder
        /// of the quality the ref names. Throws EvalError when either isn't a stage, or the ref isn't a quality.</summary>
        public int CompareStages(string refStr, ExprValue a, ExprValue b) => Properties.CompareStages(Properties.LadderOf(_host, refStr, _scopes), a, b);

        /// <summary>The stage after <paramref name="value"/> on the ladder of the quality the ref names, staying on the
        /// top rung, as advance() does. Throws EvalError when the value isn't a stage, or the ref isn't a quality.</summary>
        public string NextStage(string refStr, ExprValue value) => Properties.NextStage(Properties.LadderOf(_host, refStr, _scopes), value);

        /// <summary>Expand inline {@ref} slots against this flow's current values. For an IDs-only game that looked a
        /// string up in its own localisation: flow.Interpolate(text).</summary>
        public string Interpolate(string raw) => Interp.Expand(raw, GetProperty);

        /// <summary>Apply the project's caption rule to a string, whatever the captions setting. For an IDs-only game
        /// with captions off: StripCaptions(Interpolate(text)). Embedded play does this for dialogue lines itself.</summary>
        public string StripCaptions(string raw) => Steps.StripCaptions(_host, raw);

        // =========================================================================
        // Logs, visits, and bags
        // =========================================================================

        /// <summary>This flow's own bags: its not-shared @patter half and its per-scene @scene props, each prefixed with
        /// the flow id so one path space holds every flow. The shared halves are the engine's ListBags.</summary>
        public List<LogMount> ListBags() => Properties.LogMounts(_local, $"{Id}/@patter.", _sceneBags, $"{Id}/");

        /// <summary>This flow's decisions, in order. Empty unless the engine was made with Log = true.</summary>
        public IReadOnlyList<LogEntry> Log() => _log;

        /// <summary>Drop the retained entries. Seq keeps counting, so order survives a clear.</summary>
        public void ClearLog() => _log.Clear();

        /// <summary>How many times this flow has entered each node, by node id: a copy, the game's to keep.</summary>
        public IReadOnlyDictionary<string, int> GetVisitCounts() => new Dictionary<string, int>(_visitCounts);

        // =========================================================================
        // Checkpoint bookkeeping
        // =========================================================================

        /// <summary>Drop everything waiting to be delivered: an open choice, and a chosen option's prompt still to be
        /// replayed. Every move that abandons the flow's place (Begin, Goto, Close) does this.</summary>
        private void ClearPending()
        {
            _pendingChoice = null;
            _pendingPrompt = null;
            _pendingPromptOwnerId = null;
        }

        /// <summary>Inside a checkpoint, the first change to this flow records its cursor and PRNG (a handful of fields
        /// and a copy of the call stack), so a rollback can put them back. Its visits, selector cursors, and property
        /// values record themselves change by change.</summary>
        private void Touch()
        {
            var journal = _host.Journal;
            if (journal == null || journal.Flows.Contains(this)) return;
            journal.Flows.Add(this);
            var rngState = _rngState; var started = _started; var flowEnded = _flowEnded;
            var dryChoice = _dryChoice; var ranDry = _ranDry;
            var currentSceneId = _currentSceneId; var activeSnippet = _activeSnippet; var beatIndex = _beatIndex;
            var pendingChoice = _pendingChoice; var pendingPrompt = _pendingPrompt; var pendingPromptOwnerId = _pendingPromptOwnerId;
            var stack = _stack.Select(f => f.Clone()).ToList(); // frames advance in place, so copy them
            journal.Undo.Add(() =>
            {
                _rngState = rngState; _started = started; _flowEnded = flowEnded;
                _dryChoice = dryChoice; _ranDry = ranDry;
                _currentSceneId = currentSceneId; _activeSnippet = activeSnippet; _beatIndex = beatIndex;
                _pendingChoice = pendingChoice; _pendingPrompt = pendingPrompt; _pendingPromptOwnerId = pendingPromptOwnerId;
                _stack = stack;
            });
        }
    }
}
