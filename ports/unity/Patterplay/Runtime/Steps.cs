// Building what a flow hands the game: a step for a beat, a choice option's prompt, and the strings, speaker names,
// captions, and pauses they carry. `interpolate` is the flow's own, so `{@ref}` slots read its values.

using System;
using System.Collections.Generic;
using System.Linq;

namespace Patterkit.Patterplay
{
    /// <summary>The speaker fields a line step or a line prompt carries.</summary>
    internal struct Speaker
    {
        public string Character, CharacterName, Direction, Qualifier, QualifierName, SpeakerLabel;

        public void ApplyTo(StepResult step)
        {
            step.Character = Character; step.CharacterName = CharacterName; step.Direction = Direction;
            step.Qualifier = Qualifier; step.QualifierName = QualifierName; step.SpeakerLabel = SpeakerLabel;
        }

        public void ApplyTo(ChoicePrompt prompt)
        {
            prompt.Character = Character; prompt.CharacterName = CharacterName; prompt.Direction = Direction;
            prompt.Qualifier = Qualifier; prompt.QualifierName = QualifierName; prompt.SpeakerLabel = SpeakerLabel;
        }

        /// <summary>The speaker a prompt was shown with.</summary>
        public static Speaker Of(ChoicePrompt shown) => new Speaker
        {
            Character = shown.Character, CharacterName = shown.CharacterName, Direction = shown.Direction,
            Qualifier = shown.Qualifier, QualifierName = shown.QualifierName, SpeakerLabel = shown.SpeakerLabel,
        };
    }

    internal static class Steps
    {
        /// <summary>A line's speaker, resolved in the active locale.</summary>
        private static Speaker SpeakerOf(FlowHost host, Beat beat) => new Speaker
        {
            Character = beat.Character,
            CharacterName = CharacterName(host, beat.Character),
            Direction = beat.Direction,
            Qualifier = beat.Qualifier,
            QualifierName = QualifierName(host, beat.Qualifier),
            SpeakerLabel = SpeakerLabelOf(host, beat.Character, beat.Qualifier),
        };

        /// <summary>
        /// A beat as a step. Text beats always interpolate `{@ref}` slots; line beats do only in a project that isn't
        /// voiced. Closed captions apply to dialogue lines only. With captions off, a line goes silent when the
        /// caption character speaks it or stripping its cues leaves nothing: it still fires (its audio plays), with
        /// no text and no speaker.
        /// </summary>
        public static StepResult StepOf(FlowHost host, Beat beat, Func<string, string> interpolate)
        {
            var tags = BundleIndex.TagsOrNull(host, beat.Id);
            var gameData = GameDataHelpers.CopyGameData(beat.GameData);
            var extensions = BundleIndex.ExtensionsOrNull(beat.Extensions);
            switch (beat.Kind)
            {
                case "gameEvent":
                    return new StepResult { Type = StepType.GameEvent, Id = beat.Id, GameData = gameData, Extensions = extensions, Tags = tags };
                case "text":
                    return WithSpoken(host, new StepResult
                    {
                        Type = StepType.Text, Id = beat.Id, Text = interpolate(ResolveString(host, beat.Id)), PadAfter = PadOf(host, beat.Id),
                        Action = beat.Action, GameData = gameData, Extensions = extensions, Tags = tags,
                    }, beat, interpolate);
                case "line":
                {
                    string raw = ResolveString(host, beat.Id);
                    bool off = !host.CaptionsOn;
                    bool captionChar = off && !string.IsNullOrEmpty(host.CaptionCharacter) && beat.Character == host.CaptionCharacter;
                    string text = captionChar ? "" : CaptionLine(host, host.Bundle.Voiced ? raw : interpolate(raw));
                    bool silent = off && text.Length == 0;
                    var step = new StepResult { Type = StepType.Line, Id = beat.Id, Text = text };
                    (silent ? new Speaker() : SpeakerOf(host, beat)).ApplyTo(step);
                    step.PadAfter = PadOf(host, beat.Id); // a silent line still fires, so it still carries its pause
                    step.GameData = gameData;
                    step.Extensions = extensions;
                    step.Tags = tags;
                    return WithSpoken(host, step, beat, interpolate);
                }
                default: throw new Exception($"unknown beat kind: {beat.Kind}");
            }
        }

        /// <summary>A replayed prompt as a step: the beat's id, gameData, and tags, with the text and speaker the
        /// choice showed.</summary>
        public static StepResult ReplayedStep(FlowHost host, Beat beat, ChoicePrompt shown, Func<string, string> interpolate)
        {
            var step = new StepResult { Type = shown.Kind == "text" ? StepType.Text : StepType.Line, Id = beat.Id, Text = shown.Text };
            if (shown.Kind != "text") Speaker.Of(shown).ApplyTo(step);
            step.PadAfter = PadOf(host, beat.Id);
            step.GameData = GameDataHelpers.CopyGameData(beat.GameData);
            step.Extensions = BundleIndex.ExtensionsOrNull(beat.Extensions);
            step.Tags = BundleIndex.TagsOrNull(host, beat.Id);
            return WithSpoken(host, step, beat, interpolate);
        }

        /// <summary>A line or text step with how its beat is spoken: its text in the project's main language,
        /// interpolated as the shown text is (a voiced project's lines aren't), caption cues always left out, and
        /// empty for the caption character's lines; that language; and the project's speed for an estimate. No text
        /// in an IDs-only bundle, or for a beat the main language has no string for.</summary>
        private static StepResult WithSpoken(FlowHost host, StepResult step, Beat beat, Func<string, string> interpolate)
        {
            step.EstimateSpeed = host.Bundle.EstimateSpeed ?? Bundle.DefaultEstimateSpeed;
            if (host.EmitIds || !host.DefaultStrings.TryGetValue(beat.Id, out var source)) return step;
            if (beat.Kind == "text") step.SpokenText = interpolate(source);
            else if (beat.Character == host.CaptionCharacter) step.SpokenText = "";
            else step.SpokenText = StripCaptions(host, host.Bundle.Voiced ? source : interpolate(source));
            step.SpokenLocale = host.Bundle.Locales.Default;
            return step;
        }

        /// <summary>An option's prompt: the Option group's `prompt` beat, resolved and interpolated (choice labels are
        /// on-screen text), else its first content line; null when even that is absent. A line prompt is dialogue, so
        /// captions apply to it.</summary>
        public static ChoicePrompt PromptOf(FlowHost host, Node node, Func<string, string> interpolate)
        {
            var beat = PromptBeatOf(node);
            if (beat == null) return null;
            string text = interpolate(ResolveString(host, beat.Id));
            double padAfter = PadOf(host, beat.Id);
            if (beat.Kind != "line") return new ChoicePrompt { Kind = "text", Text = text, PadAfter = padAfter };
            var prompt = new ChoicePrompt { Kind = "line", Text = CaptionLine(host, text), PadAfter = padAfter };
            SpeakerOf(host, beat).ApplyTo(prompt);
            return prompt;
        }

        /// <summary>An option's authored prompt beat: an Option group's own prompt. The only prompt a replay speaks.</summary>
        public static Beat AuthoredPromptOf(Node node) => node.IsGroup ? node.Prompt : null;

        /// <summary>The prompt beat of an option: the Option group's prompt, else its first content line.</summary>
        private static Beat PromptBeatOf(Node node)
        {
            if (node.IsGroup && node.Prompt != null) return node.Prompt;
            Node snippet = node.IsSnippet ? node : FirstTextSnippetIn(node.Children);
            return (snippet?.Beats ?? new List<Beat>()).FirstOrDefault(b => b.Kind == "line" || b.Kind == "text");
        }

        /// <summary>The first snippet with a line or text beat within a child list, depth-first in authored order.</summary>
        private static Node FirstTextSnippetIn(List<Node> children)
        {
            Node found = null;
            BundleIndex.WalkNodes(children, n =>
            {
                if (found == null && n.IsSnippet && (n.Beats ?? new List<Beat>()).Any(b => b.Kind == "line" || b.Kind == "text"))
                    found = n;
            });
            return found;
        }

        /// <summary>A copy of a prompt, for the flow to keep as shown.</summary>
        public static ChoicePrompt ClonePrompt(ChoicePrompt p) => p == null ? null : new ChoicePrompt
        {
            Kind = p.Kind, Text = p.Text, Character = p.Character, CharacterName = p.CharacterName, Direction = p.Direction,
            Qualifier = p.Qualifier, QualifierName = p.QualifierName, SpeakerLabel = p.SpeakerLabel, PadAfter = p.PadAfter,
        };

        // --- Strings, names, captions, pauses ------------------------------------------

        /// <summary>A string in the active locale. A key it's missing falls back to the default locale's text, marked
        /// `&lt;Untranslated: id&gt;` so the gap shows; a key the default lacks too gives its bare id. An IDs-only
        /// build gives the id, for the game to look up itself.</summary>
        public static string ResolveString(FlowHost host, string id)
        {
            if (host.EmitIds) return id;
            if (host.Strings.TryGetValue(id, out var active)) return active;
            if (host.DefaultStrings.TryGetValue(id, out var source)) return $"<Untranslated: {id}> {source}";
            return id;
        }

        /// <summary>A shown name: the string <paramref name="key"/> in the active locale (unless
        /// <paramref name="source"/>), else the default locale, else <paramref name="authored"/>.</summary>
        private static string ShownName(FlowHost host, string key, string authored, bool source)
        {
            string found = !source && host.Strings.TryGetValue(key, out var active) ? active
                : host.DefaultStrings.TryGetValue(key, out var d) ? d : null;
            return found ?? authored;
        }

        /// <summary>A character's shown name: the `cast:&lt;name&gt;` string, else the cast's display name; null when
        /// neither gives one.</summary>
        public static string CharacterNameOf(FlowHost host, string character, bool source = false)
        {
            if (character == null) return null;
            return ShownName(host, "cast:" + character, host.CastDisplay.TryGetValue(character, out var disp) ? disp : null, source);
        }

        /// <summary>A speaker qualifier's shown name, as a character's is: the `qualifier:&lt;gameId&gt;` string, else
        /// the authored name; null when neither gives one.</summary>
        public static string QualifierNameOf(FlowHost host, string qualifier, bool source = false)
        {
            if (qualifier == null) return null;
            return ShownName(host, "qualifier:" + qualifier, host.QualifierDisplay.TryGetValue(qualifier, out var disp) ? disp : null, source);
        }

        /// <summary>A character's name on a delivered step: omitted in IDs-only mode, where the game maps the ID.</summary>
        private static string CharacterName(FlowHost host, string character) => host.EmitIds ? null : CharacterNameOf(host, character);

        /// <summary>A qualifier's name on a delivered step: omitted in IDs-only mode, where the game maps the gameId.</summary>
        private static string QualifierName(FlowHost host, string qualifier) => host.EmitIds ? null : QualifierNameOf(host, qualifier);

        /// <summary>
        /// The name to show for a line's speaker: with a qualifier, the character's own label for that pair when the
        /// project overrides it, else the speaker pattern (`{name} ({qualifier})`) filled with the two shown names;
        /// with none, the character's shown name. The character's token stands in for a name the cast doesn't give,
        /// and the qualifier's gameId for one it has none of. Null with no character, and in IDs-only mode.
        /// </summary>
        public static string SpeakerLabelOf(FlowHost host, string character, string qualifier, bool source = false)
        {
            if (string.IsNullOrEmpty(character) || host.EmitIds) return null;
            string name = CharacterNameOf(host, character, source) ?? character;
            if (qualifier == null) return name;
            if (host.SpeakerLabels.TryGetValue(character + "\0" + qualifier, out var own))
                return ShownName(host, "speaker:" + character + ":" + qualifier, own, source);
            string shown = QualifierNameOf(host, qualifier, source) ?? qualifier;
            return FormatSpeakerLabel(ShownName(host, "speaker:pattern", host.SpeakerPattern, source), name, shown);
        }

        /// <summary>A qualified speaker's label: the pattern with every `{name}` and every `{qualifier}` replaced as
        /// plain text (the name filled in is not read for `{qualifier}`); nothing else in the pattern is read.</summary>
        private static string FormatSpeakerLabel(string pattern, string name, string qualifier)
        {
            var parts = pattern.Split(new[] { "{name}" }, StringSplitOptions.None);
            for (int i = 0; i < parts.Length; i++) parts[i] = parts[i].Replace("{qualifier}", qualifier);
            return string.Join(name, parts);
        }

        /// <summary>Remove every caption cue between the project's delimiters, and collapse the whitespace.</summary>
        public static string StripCaptions(FlowHost host, string raw) => Interp.StripCaptions(raw, host.CaptionOpen, host.CaptionClose);

        /// <summary>A dialogue line's text with its caption cues stripped when captions are off.</summary>
        private static string CaptionLine(FlowHost host, string text) => host.CaptionsOn ? text : StripCaptions(host, text);

        /// <summary>A line or text beat's resolved pause: its own `padAfter`, else the nearest default above it, else
        /// the project's, else the built-in one; clamped to zero on a snippet's last line.</summary>
        public static double PadOf(FlowHost host, string beatId)
            => host.PadIndex.TryGetValue(beatId, out var pad) ? pad.Resolved : Bundle.DefaultPadAfter;
    }
}
