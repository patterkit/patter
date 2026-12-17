// Steps: building the step a beat delivers and the prompt an option shows, and resolving their strings, names,
// captions, and pauses. Free functions over the FlowHost; `interp` fills a text's {placeholders} from the flow's
// properties. Mirrors the JS runtime's steps.ts.
#pragma once

#include <cstddef>
#include <functional>
#include <memory>
#include <string>
#include <vector>
#include "FlowHost.h"
#include "BundleIndex.h"
#include "Interp.h"
#include "StepResult.h"

namespace patter
{
    /** Fills a text's {placeholders} from a flow's properties. */
    using Interpolate = std::function<std::string(const std::string&)>;

    // ----- Strings and names -----

    // A project-level string (`cast:`, `qualifier:`, `speaker:`): the active locale's, then the default
    // locale's; `source` reads the default locale only. Null when neither has it.
    inline const std::string* locString(const FlowHost& host, const std::string& key, bool source = false)
    {
        if (!source) { auto a = host.strings->find(key); if (a != host.strings->end()) return &a->second; }
        auto d = host.defaultStrings->find(key);
        return d != host.defaultStrings->end() ? &d->second : nullptr;
    }

    // A speaker's shown name: the `cast:<name>` string (see locString), else the cast's displayName. Null when
    // neither gives one. Every name a line or a beat shows comes through here.
    inline const std::string* characterName(const FlowHost& host, const std::string& character, bool source = false)
    {
        if (const std::string* s = locString(host, "cast:" + character, source)) return s;
        auto c = host.castDisplay.find(character);
        return c != host.castDisplay.end() ? &c->second : nullptr;
    }

    // A speaker qualifier's shown name, as a speaker's is: the `qualifier:<gameId>` string, else the authored
    // name. Null when neither gives one.
    inline const std::string* qualifierName(const FlowHost& host, const std::string& gameId, bool source = false)
    {
        if (const std::string* s = locString(host, "qualifier:" + gameId, source)) return s;
        auto q = host.qualifierDisplay.find(gameId);
        return q != host.qualifierDisplay.end() ? &q->second : nullptr;
    }

    // A qualified speaker's label: the pattern with its placeholders filled. Every `{name}` and every
    // `{qualifier}` is replaced, as plain text; nothing else in the pattern is read (and nothing the names
    // bring with them). The one composition rule, on every runtime and in Patterpad.
    inline std::string formatSpeakerLabel(const std::string& pattern, const std::string& name, const std::string& qualifier)
    {
        auto replaceAll = [](const std::string& text, const std::string& token, const std::string& with) {
            std::string out;
            std::size_t from = 0;
            for (std::size_t at; (at = text.find(token, from)) != std::string::npos; from = at + token.size())
                out.append(text, from, at - from).append(with);
            return out.append(text, from, std::string::npos);
        };
        // The name goes in last, so a `{qualifier}` inside the name stays as it is (as the reference does).
        std::string out;
        std::size_t from = 0;
        for (std::size_t at; (at = pattern.find("{name}", from)) != std::string::npos; from = at + 6)
            out.append(replaceAll(pattern.substr(from, at - from), "{qualifier}", qualifier)).append(name);
        return out.append(replaceAll(pattern.substr(from), "{qualifier}", qualifier));
    }

    // The name to show for a line's speaker: with a qualifier, the character's own label for that pair when the
    // bundle overrides it (the `speaker:<name>:<gameId>` string, else the authored label), else the speaker
    // pattern (`{name} ({qualifier})`, the `speaker:pattern` string, else the bundle's) filled with the
    // character's and the qualifier's shown names; with none, the character's shown name. Each piece is looked
    // up as locString does (`source` reads the default locale only), and the token stands in for a
    // name the cast doesn't give, as the gameId does for a qualifier's. False with no character (or an empty
    // one), and in IDs-only mode, where the game maps the tokens itself.
    inline bool speakerLabelOf(const FlowHost& host, bool hasCharacter, const std::string& character,
                               bool hasQualifier, const std::string& qualifier, std::string& out, bool source = false)
    {
        if (!hasCharacter || character.empty() || host.emitIds) return false;
        const std::string* found = characterName(host, character, source);
        const std::string name = found ? *found : character;
        if (!hasQualifier) { out = name; return true; }
        auto own = host.speakerLabels.find({character, qualifier});
        if (own != host.speakerLabels.end())
        {
            const std::string* label = locString(host, "speaker:" + character + ":" + qualifier, source);
            out = label ? *label : own->second;
            return true;
        }
        const std::string* shown = qualifierName(host, qualifier, source);
        const std::string* pattern = locString(host, "speaker:pattern", source);
        out = formatSpeakerLabel(pattern ? *pattern : host.speakerPattern, name, shown ? *shown : qualifier);
        return true;
    }

    // A beat's text in the active locale. An IDs-only build gives the id (the game resolves text itself); a
    // string only the default locale has is marked untranslated.
    inline std::string resolveString(const FlowHost& host, const std::string& id)
    {
        if (host.emitIds) return id;
        auto a = host.strings->find(id);
        if (a != host.strings->end()) return a->second;
        auto d = host.defaultStrings->find(id);
        if (d != host.defaultStrings->end()) return "<Untranslated: " + id + "> " + d->second;
        return id;
    }

    // The shown name of a beat's speaker: the first of the active cast string, the default one, and the cast's
    // displayName that exists (an empty string included). False with no character, and in IDs-only mode.
    inline bool shownCharacterName(const FlowHost& host, const Beat& beat, std::string& out)
    {
        if (!beat.hasCharacter || host.emitIds) return false;
        const std::string* name = characterName(host, beat.character);
        if (!name) return false;
        out = *name; return true;
    }

    // The shown name of a beat's speaker qualifier, resolved as a speaker's is. False with no qualifier, and in
    // IDs-only mode (the game maps the `qualifier` gameId itself).
    inline bool shownQualifierName(const FlowHost& host, const Beat& beat, std::string& out)
    {
        if (!beat.hasQualifier || host.emitIds) return false;
        const std::string* name = qualifierName(host, beat.qualifier);
        if (!name) return false;
        out = *name; return true;
    }

    // Copy a line beat's speaker onto a step or a prompt (which share the field names), each field as the beat
    // sets it: a "" is kept, only an unset field is absent.
    template <typename Target>
    void speakerOf(const FlowHost& host, const Beat& beat, Target& r)
    {
        if (beat.hasCharacter) { r.hasCharacter = true; r.character = beat.character; }
        std::string cn; if (shownCharacterName(host, beat, cn)) { r.hasCharacterName = true; r.characterName = cn; }
        if (beat.hasDirection) { r.hasDirection = true; r.direction = beat.direction; }
        if (beat.hasQualifier) { r.hasQualifier = true; r.qualifier = beat.qualifier; }
        std::string qn; if (shownQualifierName(host, beat, qn)) { r.hasQualifierName = true; r.qualifierName = qn; }
        std::string sl; if (speakerLabelOf(host, beat.hasCharacter, beat.character, beat.hasQualifier, beat.qualifier, sl)) { r.hasSpeakerLabel = true; r.speakerLabel = sl; }
    }

    // ----- Captions and pauses -----

    // Caption-strip a dialogue line only when captions are off; otherwise pass it through.
    inline std::string captionLine(const FlowHost& host, const std::string& text)
    {
        return host.captionsOn ? text : patter::stripCaptions(text, host.captionOpen, host.captionClose);
    }

    // The project's caption rule, applied whether captions are on or off.
    inline std::string stripCaptionsFor(const FlowHost& host, const std::string& text)
    {
        return patter::stripCaptions(text, host.captionOpen, host.captionClose);
    }

    // A line or text beat's resolved pause (line padding): its own `padAfter`, else the nearest default above
    // it, else the project's, else the built-in one; clamped to zero on a snippet's last line.
    inline double padOf(const FlowHost& host, const std::string& beatId)
    {
        auto it = host.padIndex.find(beatId);
        return it != host.padIndex.end() ? it->second.resolved : DEFAULT_PAD_AFTER;
    }

    // ----- Steps -----

    // A beat's accumulated author tags on its step: present only when non-empty (as gameData is).
    inline void tagsOnto(const FlowHost& host, const std::string& beatId, StepResult& r)
    {
        auto it = host.tagIndex.find(beatId);
        if (it != host.tagIndex.end() && !it->second.empty()) { r.hasTags = true; r.tags = it->second; }
    }

    // How a line or text beat is spoken (StepResult's spoken fields): its text in the project's main language,
    // interpolated as the shown text is (a voiced project's lines aren't), caption cues always left out, and
    // empty for the caption character's lines; that language; and the project's speed for an estimate. No text
    // in an IDs-only build, or for a beat the main language has no string for.
    inline void spokenOf(const FlowHost& host, const Beat& beat, StepResult& r, const Interpolate& interp)
    {
        const Bundle& bundle = *host.bundle;
        r.estimateSpeed = bundle.hasEstimateSpeed ? bundle.estimateSpeed : DEFAULT_ESTIMATE_SPEED;
        if (host.emitIds) return;
        auto source = host.defaultStrings->find(beat.id);
        if (source == host.defaultStrings->end()) return;
        r.hasSpokenText = true;
        if (beat.kind == "text") r.spokenText = interp(source->second);
        else if (beat.character == host.captionCharacter) r.spokenText = std::string();
        else r.spokenText = patter::stripCaptions(bundle.voiced ? source->second : interp(source->second), host.captionOpen, host.captionClose);
        r.hasSpokenLocale = true; r.spokenLocale = bundle.locales.defaultLocale;
    }

    // The step a beat delivers. With captions off, a line goes silent when the caption character speaks it (the
    // whole line is a caption) or stripping its cues leaves it empty: it still fires (its audio plays), with no
    // text and no speaker.
    inline StepResult stepOf(const FlowHost& host, const Beat& beat, const Interpolate& interp)
    {
        StepResult r;
        r.extensions = beat.extensions;   // Patter extension values, raw, on every kind of beat
        if (beat.kind == "gameEvent") { r.type = StepType::GameEvent; r.id = beat.id; r.gameData = copyGameData(beat.gameData); tagsOnto(host, beat.id, r); return r; }
        if (beat.kind == "text") { r.type = StepType::Text; r.id = beat.id; r.text = interp(resolveString(host, beat.id)); r.padAfter = padOf(host, beat.id); r.action = beat.action; spokenOf(host, beat, r, interp); r.gameData = copyGameData(beat.gameData); tagsOnto(host, beat.id, r); return r; }
        std::string raw = resolveString(host, beat.id);
        r.type = StepType::Line; r.id = beat.id;
        r.padAfter = padOf(host, beat.id);   // a silent line still fires, so it still carries its pause
        spokenOf(host, beat, r, interp);
        bool ccOff = !host.captionsOn;
        bool captionChar = ccOff && !host.captionCharacter.empty() && beat.character == host.captionCharacter;
        std::string text = captionChar ? std::string() : captionLine(host, host.bundle->voiced ? raw : interp(raw));
        r.text = text;
        bool silent = ccOff && text.empty();
        if (!silent) speakerOf(host, beat, r);
        r.gameData = copyGameData(beat.gameData);   // the game's own copy
        tagsOnto(host, beat.id, r);
        return r;
    }

    // ----- Prompts -----

    // The first snippet among `children` (depth first) with a line or text beat.
    inline const Node* firstTextSnippetIn(const std::vector<NodePtr>& children)
    {
        const Node* found = nullptr;
        walkNodes(children, [&](const Node* n) {
            if (!found && n->isSnippet())
                for (const auto& b : n->beats) if (b.kind == "line" || b.kind == "text") { found = n; break; }
        });
        return found;
    }

    // An option's authored prompt beat: an Option group's own prompt. The only prompt a replay speaks.
    inline const Beat* authoredPromptOf(const Node* node)
    {
        return node->isGroup() && node->prompt ? node->prompt.get() : nullptr;
    }

    // The beat an option shows as its prompt: its authored prompt, else its first line or text beat.
    inline const Beat* promptBeatOf(const Node* node)
    {
        if (node->isGroup() && node->prompt) return node->prompt.get();
        const Node* snippet = node->isSnippet() ? node : firstTextSnippetIn(node->children);
        if (!snippet) return nullptr;
        for (const auto& b : snippet->beats) if (b.kind == "line" || b.kind == "text") return &b;
        return nullptr;
    }

    // The prompt an option shows, or null when it has none. A line-kind prompt is dialogue, so captions apply.
    inline std::shared_ptr<ChoicePrompt> promptOf(const FlowHost& host, const Node* node, const Interpolate& interp)
    {
        const Beat* beat = promptBeatOf(node);
        if (!beat) return nullptr;
        auto p = std::make_shared<ChoicePrompt>();
        std::string text = interp(resolveString(host, beat->id));
        if (beat->kind == "line")
        {
            p->kind = "line"; p->text = captionLine(host, text);
            speakerOf(host, *beat, *p);
        }
        else { p->kind = "text"; p->text = text; }
        p->hasPadAfter = true; p->padAfter = padOf(host, beat->id);
        return p;
    }

    // A replayed prompt as a step: the beat's id, gameData, and tags, and the text and speaker fields the choice
    // showed.
    inline StepResult replayedStep(const FlowHost& host, const Beat& beat, const ChoicePrompt& shown, const Interpolate& interp)
    {
        StepResult r;
        r.id = beat.id; r.text = shown.text; r.gameData = copyGameData(beat.gameData); r.extensions = beat.extensions; r.padAfter = padOf(host, beat.id);
        spokenOf(host, beat, r, interp);
        tagsOnto(host, beat.id, r);
        if (shown.kind == "text") { r.type = StepType::Text; return r; }
        r.type = StepType::Line;
        if (shown.hasCharacter) { r.hasCharacter = true; r.character = shown.character; }
        if (shown.hasCharacterName) { r.hasCharacterName = true; r.characterName = shown.characterName; }
        if (shown.hasDirection) { r.hasDirection = true; r.direction = shown.direction; }
        if (shown.hasQualifier) { r.hasQualifier = true; r.qualifier = shown.qualifier; }
        if (shown.hasQualifierName) { r.hasQualifierName = true; r.qualifierName = shown.qualifierName; }
        if (shown.hasSpeakerLabel) { r.hasSpeakerLabel = true; r.speakerLabel = shown.speakerLabel; }
        return r;
    }
}
