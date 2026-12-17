// The public types a game meets beyond the engine and its flows: a host scope, a reported problem, a steerer
// and the points it answers, and a decision-log entry. Steps and choice options are in StepResult.cs, options
// in EngineOptions.cs, and the save records in SaveState.cs.

using System.Collections.Generic;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    /// <summary>A host scope the story reads and writes (`@world`), whose values the game keeps. Bind one per token
    /// through <see cref="EngineOptions.HostScopes"/>; Patterplay never saves its values. A standalone engine backs
    /// a declared scope nobody bound with a bag of its own, so a standalone build plays the same story.</summary>
    public interface IHostScope
    {
        /// <summary>The current value, or null when the scope has no such property. A null for a declared name
        /// reads as that declaration's default; an undeclared name reads as false.</summary>
        ExprValue Get(string name);
        void Set(string name, ExprValue value);
    }

    /// <summary>
    /// A problem the engine reported and carried on past. The story never stops for one: a condition that fails
    /// counts as false, an effect that fails is skipped and the rest of its list still runs, and a part of a
    /// Best-match condition that fails scores as false. The engine also reports how it was set up ("setup"), a
    /// load whose place has gone from the build ("save"), and a choice that ran dry and so ended the flow
    /// ("dry-choice"). Each goes to <see cref="EngineOptions.OnError"/> and to the decision log as a `diagnostic`
    /// entry; one made while the engine is being built arrives as the constructor ends.
    /// </summary>
    public sealed class PlayError
    {
        /// <summary>The flow it happened in; "" for a "setup" report, which belongs to no flow.</summary>
        public string Flow;
        /// <summary>"condition", "effect", "best-match", "setup", "save", or "dry-choice".</summary>
        public string Kind;
        /// <summary>The snippet, group, or option whose condition failed, or that owns the effect (a scene, for its
        /// onEntry). For "setup", the locale or host-scope token at fault. For "save", the saved snippet (or, at a
        /// pending choice, its group) that has gone. For "dry-choice", the choice group.</summary>
        public string Node;
        /// <summary>The expression's source text, when the bundle carries it; null otherwise.</summary>
        public string Source;
        public string Message;

        /// <summary>One line for a console: what it was, where, and why.</summary>
        public override string ToString()
            => Kind == "setup" ? Message
            : Kind == "save" || Kind == "dry-choice" ? $"flow '{Flow}': {Message}"
            : $"{Kind} on {Node} in flow '{Flow}' failed, played through: {Message}";
    }

    /// <summary>
    /// A tool's hand on the flow's decisions (<see cref="EngineOptions.Steer"/>), for a bake or a test that has to
    /// reach content whatever the game's data says, never for play. A method a steerer leaves out answers its
    /// point's default. Steering changes no values: effects run as written.
    /// </summary>
    public interface ISteerer
    {
        /// <summary>A node's condition, as a run, a choice, or a fallback reaches it: return whether it holds. Asked
        /// only for a node that has a condition. An option answered true is offered as eligible, a hidden one
        /// included.</summary>
        bool Gate(GatePoint point) => point.Default;
        /// <summary>A branch or sequence about to pick one child: return the child's id to play, or "" for none.
        /// Asked once per pick, after the selector has run, so its cursor moves as it would have. An id that isn't
        /// one of the group's children (or null) throws.</summary>
        string Pick(PickPoint point) => point.Default;
    }

    /// <summary>A condition the flow has reached (see <see cref="ISteerer.Gate"/>).</summary>
    public sealed class GatePoint
    {
        /// <summary>The flow's id.</summary>
        public string Flow;
        /// <summary>The snippet, group, or option whose condition this is.</summary>
        public string Node;
        /// <summary>"run" (a run's child, skipped if false), "option" (a choice's option, greyed or hidden), or
        /// "fallback" (a choice's fallback).</summary>
        public string Where;
        /// <summary>The condition's text, as authored ("" when the bundle doesn't carry it).</summary>
        public string Source;
        /// <summary>What the condition says now: false if it failed to evaluate.</summary>
        public bool Default;
    }

    /// <summary>A branch or sequence about to pick (see <see cref="ISteerer.Pick"/>).</summary>
    public sealed class PickPoint
    {
        /// <summary>The flow's id.</summary>
        public string Flow;
        /// <summary>The branch or sequence.</summary>
        public string Group;
        /// <summary>"branch" or "sequence".</summary>
        public string Selector;
        /// <summary>Every child, in authored order, with its condition's real verdict.</summary>
        public List<(string Id, bool Eligible)> Children;
        /// <summary>The child the engine would pick, or "" for none.</summary>
        public string Default;
    }

    /// <summary>One retained decision: what the engine chose and why. `Type` says which fields an entry carries;
    /// the rest are null. `Seq` counts up across the flow and survives ClearLog.
    /// <list type="bullet">
    /// <item>select: Group, Selector, Order and Exhaust (a sequence's), Children, Picked (null when nothing was takeable)</item>
    /// <item>choice: Group, Options</item>
    /// <item>chose: Group, Option</item>
    /// <item>dry: Group</item>
    /// <item>jump: To, Mode</item>
    /// <item>write: Target, Value, Prev (null when there was none)</item>
    /// <item>diagnostic: a problem the engine played through (see <see cref="PlayError"/>): Kind, Node, Source, Message</item>
    /// <item>steered: a steerer's answer that overruled the engine, logged before the entry it changed: Node, Kind
    /// ("gate" or "pick"), Default and Answer (a bool for a gate; a child id, "" for none, for a pick)</item>
    /// </list></summary>
    public sealed class LogEntry
    {
        public string Type;
        public int Seq;
        public string Scene;
        /// <summary>The flow this happened in, on the engine's stream; null on a flow's own log.</summary>
        public string Flow;

        /// <summary>The group a select, choice, chose, or dry entry is about.</summary>
        public string Group;
        public string Selector;
        public string Order;
        public string Exhaust;
        /// <summary>Every child a select considered, with its verdict.</summary>
        public List<(string Id, bool Eligible)> Children;
        public string Picked;
        /// <summary>Every option a choice offered, with the ones a condition greyed out marked.</summary>
        public List<(string Id, bool Eligible)> Options;
        public string Option;
        public string To;
        public string Mode;
        public string Target;
        public ExprValue Value;
        public ExprValue Prev;
        /// <summary>A diagnostic's <see cref="PlayError.Kind"/>; a steered entry's "gate" or "pick".</summary>
        public string Kind;
        public string Node;
        /// <summary>A diagnostic's expression source, when the bundle carries it.</summary>
        public string Source;
        public string Message;
        /// <summary>A steered entry's default: a bool for a gate, a child id ("" for none) for a pick.</summary>
        public object Default;
        /// <summary>A steered entry's answer: a bool for a gate, a child id ("" for none) for a pick.</summary>
        public object Answer;

        /// <summary>A copy, for the engine's stream.</summary>
        internal LogEntry Copy() => (LogEntry)MemberwiseClone();
    }
}
