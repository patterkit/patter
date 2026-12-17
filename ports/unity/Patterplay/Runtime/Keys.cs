// The registry keys the engine keeps its bags under. They are in every save, so every runtime writes the same
// ones. An id is escaped (`%` and `/`) so a flow named `npc/bob` can't collide with another flow's scene.

using System;
using System.Collections.Generic;
using Wildwinter.Expr;

namespace Patterkit.Patterplay
{
    internal static class PatterKeys
    {
        /// <summary>The owner label on everything this engine registers: named in a clash error and carried on the
        /// registry's examiner rows, so one inspector can group a combined game by engine.</summary>
        public const string Owner = "Patter";

        private static string Esc(string id) => id.Replace("%", "%25").Replace("/", "%2F");
        /// <summary>An escaped id back as it was.</summary>
        public static string Unesc(string key) => key.Replace("%2F", "/").Replace("%25", "%");
        /// <summary>A scene's shared @scene props (one bag per scene, every flow's).</summary>
        public static string SharedScene(string sceneId) => "patter/scene/" + Esc(sceneId);
        /// <summary>Everything one flow registers starts with this.</summary>
        public static string Flow(string flowId) => "patter/flow/" + Esc(flowId) + "/";
        /// <summary>A flow's not-shared @patter globals.</summary>
        public static string FlowGlobals(string flowId) => Flow(flowId) + "patter";
        /// <summary>A flow's not-shared @scene props for one scene.</summary>
        public static string FlowScene(string flowId, string sceneId) => Flow(flowId) + "scene/" + Esc(sceneId);

        /// <summary>One flow's own values (a <see cref="FlowState"/>'s) as registry sections under flow
        /// <paramref name="id"/>'s keys.</summary>
        public static OrderedMap<string, OrderedMap<string, ExprValue>> FlowSections(string id, FlowState state)
        {
            var sections = new OrderedMap<string, OrderedMap<string, ExprValue>>();
            if (state.Scopes != null) sections.Set(FlowGlobals(id), OrderedOf(state.Scopes));
            foreach (var kv in state.SceneBags ?? new Dictionary<string, Dictionary<string, ExprValue>>())
                sections.Set(FlowScene(id, kv.Key), OrderedOf(kv.Value));
            return sections;
        }

        /// <summary>The inverse of <see cref="FlowSections"/>: flow <paramref name="id"/>'s sections in a registry
        /// save, without the id, onto <paramref name="into"/>. Values still waiting in the registry for a scene the
        /// flow hasn't re-entered are in the save, so they come too.</summary>
        public static void FlowValuesFrom(string id, OrderedMap<string, OrderedMap<string, ExprValue>> saved, FlowState into)
        {
            into.Scopes = null;
            into.SceneBags = new Dictionary<string, Dictionary<string, ExprValue>>();
            string prefix = Flow(id);
            foreach (var pair in saved)
            {
                if (!pair.Key.StartsWith(prefix, StringComparison.Ordinal)) continue;
                string rest = pair.Key.Substring(prefix.Length);
                if (rest == "patter") into.Scopes = FlatOf(pair.Value);
                else if (rest.StartsWith("scene/", StringComparison.Ordinal))
                    into.SceneBags[Unesc(rest.Substring("scene/".Length))] = FlatOf(pair.Value);
            }
        }

        /// <summary>A flat name/value map as PropertyBag.Load and the registry take it.</summary>
        public static OrderedMap<string, ExprValue> OrderedOf(Dictionary<string, ExprValue> flat)
        {
            var values = new OrderedMap<string, ExprValue>();
            foreach (var e in flat ?? new Dictionary<string, ExprValue>()) values.Set(e.Key, e.Value);
            return values;
        }

        /// <summary>The inverse of <see cref="OrderedOf"/>: a registry section as a flat name/value map.</summary>
        public static Dictionary<string, ExprValue> FlatOf(OrderedMap<string, ExprValue> values)
        {
            var flat = new Dictionary<string, ExprValue>();
            foreach (var e in values) flat[e.Key] = e.Value;
            return flat;
        }
    }
}
