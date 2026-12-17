// Building what a flow hands the game: a step for a beat, a choice option's prompt, and the strings, speaker
// names, captions, and pauses they carry. `interpolate` is the flow's own, so `{@ref}` slots read its values.

import { stripCaptions, walkNodes, castStringKey, qualifierStringKey, speakerLabelKey, formatSpeakerLabel, SPEAKER_PATTERN_KEY, DEFAULT_PAD_AFTER, DEFAULT_ESTIMATE_SPEED } from "@patterkit/model";
import type { Beat, CompiledSnippet, LineBeat, TextBeat } from "@patterkit/model";
import { copyGameData, extensionsField, tagsField } from "./bundle-index.js";
import type { FlowHost, SelectableNode } from "./flow-host.js";
import type { ChoicePrompt, SpokenFields, StepResult } from "./types.js";

export type Interpolate = (raw: string) => string;

/** The speaker fields a line step or a line prompt carries, in this order. */
interface Speaker {
  character: string | undefined;
  characterName: string | undefined;
  direction: string | undefined;
  qualifier: string | undefined;
  qualifierName: string | undefined;
  speakerLabel: string | undefined;
}

const NO_SPEAKER: Speaker = {
  character: undefined, characterName: undefined, direction: undefined,
  qualifier: undefined, qualifierName: undefined, speakerLabel: undefined,
};

/** A line's speaker, resolved in the active locale. */
function speakerOf(host: FlowHost, beat: LineBeat): Speaker {
  return {
    character: beat.character,
    characterName: characterName(host, beat.character),
    direction: beat.direction,
    qualifier: beat.qualifier,
    qualifierName: qualifierName(host, beat.qualifier),
    speakerLabel: speakerLabelOf(host, beat.character, beat.qualifier),
  };
}

/**
 * A beat as a step. Text beats always interpolate `{@ref}` slots; line beats do only in a project that isn't
 * voiced. Closed captions apply to dialogue lines only. With captions off, a line goes silent when the caption
 * character speaks it or stripping its cues leaves nothing: it still fires (its audio plays, its visit counts),
 * with no text and no speaker.
 */
export function stepOf(host: FlowHost, beat: Beat, interpolate: Interpolate): StepResult {
  const withTags = tagsField(host, beat.id);
  switch (beat.kind) {
    case "gameEvent":
      return { type: "gameEvent", id: beat.id, gameData: copyGameData(beat.gameData), ...extensionsField(beat.extensions), ...withTags };
    case "text":
      return { type: "text", id: beat.id, text: interpolate(resolveString(host, beat.id)), padAfter: padOf(host, beat.id), ...(beat.action ? { action: true as const } : {}), ...spokenOf(host, beat, interpolate), gameData: copyGameData(beat.gameData), ...extensionsField(beat.extensions), ...withTags };
    case "line": {
      const raw = resolveString(host, beat.id);
      const off = !host.captionsOn;
      const captionChar = off && beat.character === host.captionCharacter;
      const text = captionChar ? "" : captionLine(host, host.bundle.voiced ? raw : interpolate(raw));
      const silent = off && text.length === 0;
      return {
        type: "line",
        id: beat.id,
        text,
        ...(silent ? NO_SPEAKER : speakerOf(host, beat)),
        padAfter: padOf(host, beat.id), // a silent line still fires, so it still carries its pause
        ...spokenOf(host, beat, interpolate),
        gameData: copyGameData(beat.gameData),
        ...extensionsField(beat.extensions),
        ...withTags,
      };
    }
  }
}

/** A replayed prompt as a step: the beat's id, gameData, and tags, with the text and speaker the choice showed. */
export function replayedStep(host: FlowHost, beat: LineBeat | TextBeat, shown: ChoicePrompt, interpolate: Interpolate): StepResult {
  const withTags = tagsField(host, beat.id);
  if (shown.kind === "text") return { type: "text", id: beat.id, text: shown.text, padAfter: padOf(host, beat.id), ...spokenOf(host, beat, interpolate), gameData: copyGameData(beat.gameData), ...extensionsField(beat.extensions), ...withTags };
  return {
    type: "line", id: beat.id, text: shown.text,
    character: shown.character, characterName: shown.characterName, direction: shown.direction,
    qualifier: shown.qualifier, qualifierName: shown.qualifierName, speakerLabel: shown.speakerLabel, padAfter: padOf(host, beat.id),
    ...spokenOf(host, beat, interpolate),
    gameData: copyGameData(beat.gameData), ...extensionsField(beat.extensions), ...withTags,
  };
}

/** How a line or text beat is spoken (`SpokenFields`): its text in the project's main language, interpolated as
 *  the shown text is (a voiced project's lines aren't), caption cues always left out, and empty for the caption
 *  character's lines; that language; and the project's speed for an estimate. No text in an IDs-only bundle, or
 *  for a beat the main language has no string for. */
function spokenOf(host: FlowHost, beat: LineBeat | TextBeat, interpolate: Interpolate): SpokenFields {
  const estimateSpeed = host.bundle.estimateSpeed ?? DEFAULT_ESTIMATE_SPEED;
  const source = host.emitIds ? undefined : host.defaultStrings[beat.id];
  if (source === undefined) return { estimateSpeed };
  let spokenText: string;
  if (beat.kind === "text") spokenText = interpolate(source);
  else if (beat.character === host.captionCharacter) spokenText = "";
  else spokenText = stripCaptionsFor(host, host.bundle.voiced ? source : interpolate(source));
  return { spokenText, spokenLocale: host.bundle.locales.default, estimateSpeed };
}

/**
 * An option's prompt (spec §5): the Option group's `prompt` beat, resolved and interpolated (choice labels are
 * on-screen text). An option with no authored prompt falls back to its first content line. Undefined only when
 * even that is absent. A line prompt is dialogue, so captions apply to it.
 */
export function promptOf(host: FlowHost, node: SelectableNode, interpolate: Interpolate): ChoicePrompt | undefined {
  const beat = promptBeatOf(node);
  if (!beat) return undefined;
  const text = interpolate(resolveString(host, beat.id));
  const padAfter = padOf(host, beat.id);
  return beat.kind === "line"
    ? { kind: "line", text: captionLine(host, text), ...speakerOf(host, beat), padAfter }
    : { kind: "text", text, padAfter };
}

/** An option's authored prompt beat: an Option group's own `prompt`. The only prompt a replay speaks. */
export function authoredPromptOf(node: SelectableNode): LineBeat | TextBeat | undefined {
  return node.type === "group" ? node.prompt : undefined;
}

/** The prompt beat of an option: the Option group's `prompt`, else its first content line. */
function promptBeatOf(node: SelectableNode): LineBeat | TextBeat | undefined {
  if (node.type === "group" && node.prompt) return node.prompt;
  const snippet = node.type === "snippet" ? node : firstTextSnippetIn(node.children);
  return (snippet?.beats ?? []).find((b): b is LineBeat | TextBeat => b.kind === "line" || b.kind === "text");
}

/** The first snippet with a line or text beat within a child list, depth-first in authored order. */
function firstTextSnippetIn(children: SelectableNode[]): CompiledSnippet | undefined {
  let found: CompiledSnippet | undefined;
  walkNodes<SelectableNode>(children, (n) => {
    if (!found && n.type === "snippet" && (n.beats ?? []).some((b) => b.kind === "line" || b.kind === "text")) {
      found = n;
    }
  });
  return found;
}

// --- Strings, names, captions, pauses -------------------------------------------

/** A string in the active locale. A key it's missing falls back to the default locale's text, marked
 *  `<Untranslated: id>` so the gap shows; a key the default lacks too gives its bare id. An IDs-only build
 *  gives the id, for the game to look up itself. */
export function resolveString(host: FlowHost, id: string): string {
  if (host.emitIds) return id;
  const active = host.strings[id];
  if (active !== undefined) return active;
  const source = host.defaultStrings[id];
  return source !== undefined ? `<Untranslated: ${id}> ${source}` : id;
}

/** A shown name: the string `key` in the active locale (unless `source`), else the default locale, else
 *  the authored value. */
export function shownName(host: FlowHost, key: string, authored: string | undefined, source = false): string | undefined {
  return (source ? undefined : host.strings[key]) ?? host.defaultStrings[key] ?? authored;
}

/** A character's player-facing name, or undefined when it has none (the game then shows the character ID).
 *  Omitted in IDs-only mode, where the game maps the ID itself. */
function characterName(host: FlowHost, character: string | undefined): string | undefined {
  if (character === undefined || host.emitIds) return undefined;
  return shownName(host, castStringKey(character), host.castDisplay.get(character));
}

/** A speaker qualifier's shown name, resolved as a character's is. */
function qualifierName(host: FlowHost, qualifier: string | undefined): string | undefined {
  if (qualifier === undefined || host.emitIds) return undefined;
  return shownName(host, qualifierStringKey(qualifier), host.qualifierDisplay.get(qualifier));
}

/**
 * The name to show for a line's speaker: with a qualifier, the character's own label for that pair when the
 * project overrides it, else the speaker pattern (`{name} ({qualifier})`) filled with the two shown names; with
 * none, the character's shown name. Each piece is looked up as `shownName` does (`source` reads the default
 * locale only), and the character's token stands in for a name the cast doesn't give. Undefined with no
 * character, and in IDs-only mode.
 */
export function speakerLabelOf(host: FlowHost, character: string | undefined, qualifier: string | undefined, source = false): string | undefined {
  if (!character || host.emitIds) return undefined;
  const name = shownName(host, castStringKey(character), host.castDisplay.get(character), source) ?? character;
  if (qualifier === undefined) return name;
  const own = host.speakerLabels.get(`${character}\u0000${qualifier}`);
  if (own !== undefined) return shownName(host, speakerLabelKey(character, qualifier), own, source);
  const shown = shownName(host, qualifierStringKey(qualifier), host.qualifierDisplay.get(qualifier), source) ?? qualifier;
  return formatSpeakerLabel(shownName(host, SPEAKER_PATTERN_KEY, host.speakerPattern, source)!, name, shown);
}

/** Remove every caption cue between the project's delimiters, and collapse the whitespace. */
export function stripCaptionsFor(host: FlowHost, raw: string): string {
  return stripCaptions(raw, host.captionOpen, host.captionClose);
}

/** A dialogue line's text with its caption cues stripped when captions are off. */
function captionLine(host: FlowHost, text: string): string {
  return host.captionsOn ? text : stripCaptionsFor(host, text);
}

/** A line or text beat's resolved pause: its own `padAfter`, else the nearest default above it, else the
 *  project's, else the built-in one; clamped to zero on a snippet's last line. */
export function padOf(host: FlowHost, beatId: string): number {
  return host.padIndex.get(beatId)?.resolved ?? DEFAULT_PAD_AFTER;
}
