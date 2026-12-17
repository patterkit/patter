// The Inspector for an imported .patterc: what the game may call, and which bundle this is, read off the
// asset with nothing running. The rows come from BundleInfo.DescribeBundle, the description every runtime's
// view renders in the same order. Foldouts are kept in SessionState, so they survive a domain reload.

using System;
using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEngine;
using Wildwinter.Expr;

namespace Patterkit.Patterplay.Editor
{
    [CustomEditor(typeof(PatterBundleAsset))]
    public sealed class PatterBundleAssetEditor : UnityEditor.Editor
    {
        private const string KeyPrefix = "Patterplay.BundleInspector.";

        private static bool Foldout(string key, string label, int count, bool defaultOpen)
        {
            string stateKey = KeyPrefix + key;
            bool open = SessionState.GetBool(stateKey, defaultOpen);
            string title = count >= 0 ? $"{label}  ({count})" : label;
            bool next = EditorGUILayout.Foldout(open, title, true, EditorStyles.foldoutHeader);
            if (next != open) SessionState.SetBool(stateKey, next);
            return next;
        }

        public override void OnInspectorGUI()
        {
            var asset = (PatterBundleAsset)target;
            Bundle b;
            try { b = asset.Bundle; }
            catch (Exception e) { EditorGUILayout.HelpBox(e.Message, MessageType.Error); return; }

            var d = BundleInfo.DescribeBundle(b);
            DrawIdentity(d.Identity);
            DrawAddresses(d.Addresses);
            DrawHostScopes(d.HostScopes);
            DrawStoryProperties(d.Properties);
            DrawGameData(d.GameData);
            DrawCounts(d.Counts);
            DrawRawJson(asset.Json);
        }

        private static void DrawIdentity(BundleIdentity id)
        {
            EditorGUILayout.LabelField(string.IsNullOrEmpty(id.Project) ? "(unnamed project)" : id.Project, EditorStyles.largeLabel);
            // Shipping a source-debug build is a mistake otherwise visible only as "Localisation: IDs-only".
            if (id.SourceDebug)
                EditorGUILayout.HelpBox("SOURCE DEBUG build: the strings are the source language, for debugging. Not shippable.", MessageType.Warning);

            if (!Foldout("identity", "Identity", -1, true)) return;
            using (new EditorGUI.IndentLevelScope())
            {
                if (!string.IsNullOrEmpty(id.Version)) Row("Version", id.Version);
                Row("Schema", id.Schema);
                Row("Default locale", id.DefaultLocale);
                Row("Locales", id.Locales.Count > 0 ? string.Join(", ", id.Locales) : "-");
                Row("Strings", id.Localisation == "ids" ? "IDs-only (the game localises)" : "embedded");
                if (id.Voiced) Row("Voiced", "yes");
                if (!string.IsNullOrEmpty(id.Hash)) Row("Hash", id.Hash);
                // An equal Structure and a different Hash means a text-only edit, which a live refresh can swap in.
                if (!string.IsNullOrEmpty(id.StructureHash)) Row("Structure", id.StructureHash);
            }
        }

        private static void DrawAddresses(List<AddressSummary> addresses)
        {
            if (!Foldout("addresses", "Addresses", addresses.Count, true)) return;
            using (new EditorGUI.IndentLevelScope())
            {
                if (addresses.Count == 0) EditorGUILayout.LabelField("no scenes");
                foreach (var a in addresses)
                {
                    Row(a.GameId, a.Name);
                    // Nested, because a block address belongs to its scene: the pair is the address.
                    using (new EditorGUI.IndentLevelScope())
                        foreach (var blk in a.Blocks) Row(blk.GameId, blk.Name);
                }
            }
        }

        private static void DrawHostScopes(List<HostScopeSummary> scopes)
        {
            if (!Foldout("host", "Host properties", scopes.Sum(s => s.Properties.Count), true)) return;
            using (new EditorGUI.IndentLevelScope())
            {
                if (scopes.Count == 0) EditorGUILayout.LabelField("the game supplies nothing");
                foreach (var s in scopes)
                {
                    Row("@" + s.Token, s.Opaque ? "any name, unchecked" : $"{s.Properties.Count} declared"
                        + (s.Writable ? "" : "  (read-only)"));
                    using (new EditorGUI.IndentLevelScope())
                        foreach (var p in s.Properties) PropertyRow(p);
                }
            }
        }

        private static void DrawStoryProperties(OwnedProperties owned)
        {
            int count = owned.Patter.Count + owned.Scene.Sum(s => s.Properties.Count);
            if (!Foldout("owned", "Story properties", count, false)) return;
            using (new EditorGUI.IndentLevelScope())
            {
                if (count == 0) EditorGUILayout.LabelField("none declared");
                foreach (var p in owned.Patter) PropertyRow(p);
                foreach (var s in owned.Scene)
                {
                    Row("@scene", s.GameId);
                    using (new EditorGUI.IndentLevelScope())
                        foreach (var p in s.Properties) PropertyRow(p);
                }
            }
        }

        private static void DrawGameData(List<GameDataSummary> gameData)
        {
            if (gameData.Count == 0 || !Foldout("gamedata", "Game data", gameData.Sum(g => g.Fields.Count), false)) return;
            using (new EditorGUI.IndentLevelScope())
                foreach (var g in gameData)
                {
                    EditorGUILayout.LabelField("on " + g.Kind, EditorStyles.miniBoldLabel);
                    using (new EditorGUI.IndentLevelScope())
                        foreach (var f in g.Fields) Row(f.Name, f.Type);
                }
        }

        private static void DrawCounts(BundleCounts c)
        {
            if (!Foldout("counts", "Counts", -1, false)) return;
            using (new EditorGUI.IndentLevelScope())
            {
                Row("Scenes", c.Scenes.ToString());
                Row("Blocks", c.Blocks.ToString());
                Row("Groups", c.Groups.ToString());
                Row("Snippets", c.Snippets.ToString());
                // Beats is what GetBeatSequence walks; a choice prompt hangs off its group and is counted apart.
                Row("Beats", c.Beats.ToString());
                Row("Choice prompts", c.Prompts.ToString());
                Row("Game events", c.GameEvents.ToString());
                Row("Cast", c.Cast.ToString());
            }
        }

        /// <summary>The raw asset, at the bottom: a preview and a button to copy the whole thing.</summary>
        private static void DrawRawJson(string json)
        {
            if (!Foldout("json", "Raw JSON", -1, false)) return;
            using (new EditorGUI.IndentLevelScope())
            {
                if (GUILayout.Button("Copy to clipboard")) EditorGUIUtility.systemCopyBuffer = json ?? "";
                EditorGUILayout.SelectableLabel(Preview(json), EditorStyles.textArea, GUILayout.Height(120));
            }
        }

        private static void Row(string label, string value) => EditorGUILayout.LabelField(label, value);

        /// <summary>A declaration line. "no default" is the part an integrator is scanning for: it is
        /// the value the host must supply, or a condition reads the type default and a branch never
        /// fires.</summary>
        private static void PropertyRow(PropertySummary p)
            => EditorGUILayout.LabelField(p.Name, p.HasDefault ? p.Type : p.Type + "   (no default)");

        /// <summary>A compiled bundle can be megabytes; the Inspector should not try to lay all of it
        /// out. The button copies the whole thing.</summary>
        private static string Preview(string json)
        {
            if (string.IsNullOrEmpty(json)) return "";
            const int max = 4000;
            return json.Length <= max ? json : json.Substring(0, max) + "\n... (" + json.Length + " chars; use Copy)";
        }
    }
}
