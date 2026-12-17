// A flow's evaluation, effects, visits, and PRNG, and how it reports what it carried on past.

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    public sealed partial class Flow
    {
        // The eval context is built once and refreshed only when the registry's set of scopes moves (its Revision):
        // each scope resolves live state when read, but another engine registering `@story` after this flow opened
        // must still be readable. @patter and @scene are this flow's merged views of both halves.
        private readonly EvalContext _evalCtx;
        private readonly IScopeSource _patterView;
        private readonly IScopeSource _sceneView;
        private int _ctxRevision = -1;
        private Func<string, string, List<string>> _registryQualities;

        // =========================================================================
        // Evaluation, effects, and visits
        // =========================================================================

        /// <summary>The eval context, its scopes refreshed if the registry's set of scopes has moved since.</summary>
        private EvalContext Context()
        {
            var reg = _host.Registry;
            if (reg.Revision != _ctxRevision)
            {
                var basis = reg.ToEvalContext();
                _evalCtx.Scopes.Clear();
                foreach (var kv in basis.Scopes) _evalCtx.Scopes[kv.Key] = kv.Value; // every registered scope, other engines' too
                _evalCtx.Scopes["patter"] = _patterView;
                _evalCtx.Scopes["scene"] = _sceneView;
                _registryQualities = basis.Qualities;
                _ctxRevision = reg.Revision;
            }
            return _evalCtx;
        }

        /// <summary>Run an effect list. <paramref name="owner"/> is the snippet or scene it belongs to, for a report.
        /// An effect that fails is skipped and reported, and the rest still run.</summary>
        private void RunEffects(List<Effect> effects, string owner)
        {
            if (effects == null) return;
            foreach (var e in effects)
            {
                try
                {
                    var value = EvalExpr(e.Value);
                    var prev = _host.Tracing ? GetProperty(e.Target) : null;
                    // The story writes: a read-only host property refuses it.
                    Properties.WriteProperty(_host, e.Target, value, asGame: false, _scopes);
                    if (_host.Tracing) Emit(new LogEntry { Type = "write", Target = e.Target, Value = value, Prev = prev });
                }
                catch (Exception err)
                {
                    ReportError("effect", owner, e.Value, err);
                }
            }
        }

        /// <summary>Whether a node's condition holds. A condition that fails to evaluate counts as false, and is reported.</summary>
        private bool Holds(Node node)
        {
            if (node.Condition == null) return true;
            try { return Truthy(EvalExpr(node.Condition)); }
            catch (Exception err) { ReportError("condition", node.Id, node.Condition, err); return false; }
        }

        /// <summary>Whether a run's child, a choice's option, or a choice's fallback is taken: its condition, unless a
        /// steerer answers otherwise (asked only for a node that has a condition).</summary>
        private bool Eligible(Node node, string where)
        {
            bool verdict = Holds(node);
            if (_host.Steer == null || node.Condition == null) return verdict;
            bool answer = _host.Steer.Gate(new GatePoint { Flow = Id, Node = node.Id, Where = where,
                Source = node.Condition.Src ?? "", Default = verdict });
            if (answer != verdict && _host.Tracing)
                Emit(new LogEntry { Type = "steered", Node = node.Id, Kind = "gate", Default = verdict, Answer = answer });
            return answer;
        }

        private ExprValue EvalExpr(Expression expr)
        {
            try { return Expr.Evaluate(expr.Ast, Context(), PatterDialect.Instance); }
            catch (Exception e) when (KernelErrors.Is(e)) { throw KernelErrors.As(e); }
        }

        /// <summary>A child's Best-match score: 0 with no condition (the filler tier), else how many of its
        /// condition's parts are holding it true now. The scorer walks every part, including an `or` branch
        /// eligibility never evaluated, so a part that fails here scores as false and is reported.</summary>
        private int SpecScore(Node node)
        {
            if (node.Condition == null) return 0;
            return MatchedSpec(node.Condition.Ast, Context(), true,
                e => ReportError("best-match", node.Id, node.Condition, e));
        }

        /// <summary>The shared Best-match scorer (Expr/Specificity.cs), with Patter's truthiness. A part that fails
        /// scores as false.</summary>
        internal static int MatchedSpec(ExprNode node, EvalContext ctx, bool want, Action<Exception> onFail = null)
        {
            return Specificity.MatchedSpecificity(node, n =>
            {
                try { return Truthy(Expr.Evaluate(n, ctx, PatterDialect.Instance)); }
                catch (Exception e) { onFail?.Invoke(e); return false; }
            }, want);
        }

        /// <summary>Patter's truthiness, which the shared value type knows.</summary>
        private static bool Truthy(ExprValue v) => v.Truthy;

        /// <summary>Count an entry of a node, for this flow and across every flow.</summary>
        private void Enter(string id)
        {
            var journal = _host.Journal;
            Journal.RecordMapEntry(journal, _visitCounts, id);
            Journal.RecordMapEntry(journal, _host.SharedVisits, id);
            _visitCounts[id] = (_visitCounts.TryGetValue(id, out var own) ? own : 0) + 1;
            _host.SharedVisits[id] = (_host.SharedVisits.TryGetValue(id, out var shared) ? shared : 0) + 1;
        }

        /// <summary>The next float in [0, 1): the game's custom PRNG, or this flow's own. `_rngState` is the saved
        /// position: the generator is pointed at it, drawn once, and the new state kept.</summary>
        private double Rng()
        {
            if (_host.CustomRng != null) return _host.CustomRng();
            _prng.State = _rngState;
            double draw = _prng.Next();
            _rngState = _prng.State;
            return draw;
        }

        // =========================================================================
        // Reporting
        // =========================================================================

        /// <summary>Report a content error the flow is playing through.</summary>
        private void ReportError(string kind, string node, Expression expr, Exception err)
        {
            string source = string.IsNullOrEmpty(expr?.Src) ? null : expr.Src;
            Report(new PlayError { Flow = Id, Kind = kind, Node = node, Source = source, Message = err.Message });
        }

        /// <summary>Report a problem this flow carried on past: to the game's OnError, and to the log.</summary>
        private void Report(PlayError e)
        {
            _host.ReportError(e);
            if (_host.Tracing) Emit(new LogEntry { Type = "diagnostic", Kind = e.Kind, Node = e.Node, Source = e.Source, Message = e.Message });
        }

        /// <summary>Record one decision, on this flow's log and the engine's, and hand it to any OnTrace. Each caller
        /// checks Tracing first, so with nothing listening the entry is never built.</summary>
        private void Emit(LogEntry e)
        {
            if (!_host.Tracing) return;
            e.Scene = _currentSceneId;
            var wide = e.Copy();
            wide.Flow = Id;
            if (_host.LogEnabled)
            {
                e.Seq = _seq++;
                _log.Add(e);
                wide.Seq = _host.EngineLogSeq++;
                _host.EngineLog.Add(wide);
            }
            if (_host.TraceHandlers.Count > 0)
                foreach (var h in _host.TraceHandlers.ToArray()) h(Id, wide);
        }
    }
}
