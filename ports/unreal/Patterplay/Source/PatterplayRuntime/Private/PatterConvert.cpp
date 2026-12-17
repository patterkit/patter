// The converters from the std core's results to the structs Blueprint sees: steps, options, beats, the
// outline, problems, and the decision log.
#include "PatterConvert.h"
#include "Patter/Engine.h"

namespace PatterConvert
{
	namespace
	{
		// The speaker fields a step and a choice prompt share, under the same names on both sides.
		template <typename TFrom, typename TTo>
		void CopySpeaker(const TFrom& S, TTo& Out)
		{
			Out.bHasCharacter = S.hasCharacter;
			if (S.hasCharacter) Out.Character = Ue(S.character);
			Out.bHasCharacterName = S.hasCharacterName;
			if (S.hasCharacterName) Out.CharacterName = Ue(S.characterName);
			Out.bHasDirection = S.hasDirection;
			if (S.hasDirection) Out.Direction = Ue(S.direction);
			Out.bHasQualifier = S.hasQualifier;
			if (S.hasQualifier) Out.Qualifier = Ue(S.qualifier);
			Out.bHasQualifierName = S.hasQualifierName;
			if (S.hasQualifierName) Out.QualifierName = Ue(S.qualifierName);
			Out.bHasSpeakerLabel = S.hasSpeakerLabel;
			if (S.hasSpeakerLabel) Out.SpeakerLabel = Ue(S.speakerLabel);
		}
	}

	EPatterPropertyType ToUePropertyType(const std::string& T)
	{
		if (T == "number") return EPatterPropertyType::Number;
		if (T == "string") return EPatterPropertyType::String;
		if (T == "flags") return EPatterPropertyType::Flags;
		if (T == "enum") return EPatterPropertyType::Enum;
		if (T == "quality") return EPatterPropertyType::Quality;
		return EPatterPropertyType::Boolean;
	}

	EPatterBeatKind ToUeBeatKind(const std::string& K)
	{
		if (K == "text") return EPatterBeatKind::Text;
		if (K == "gameEvent") return EPatterBeatKind::GameEvent;
		return EPatterBeatKind::Line;
	}

	FPatterBeatInfo ToUeBeat(const patter::BeatInfo& B)
	{
		FPatterBeatInfo Out;
		Out.Id = Ue(B.id);
		Out.Kind = ToUeBeatKind(B.kind);
		Out.Character = Ue(B.character);
		Out.CharacterName = Ue(B.characterName);
		Out.Direction = Ue(B.direction);
		Out.Qualifier = Ue(B.qualifier);
		Out.QualifierName = Ue(B.qualifierName);
		Out.SpeakerLabel = Ue(B.speakerLabel);
		Out.PadAfter = B.padAfter;
		Out.bHasOwnPadAfter = B.hasOwnPadAfter;
		if (B.hasOwnPadAfter) Out.OwnPadAfter = B.ownPadAfter;
		Out.Text = Ue(B.text);
		Out.GameData = ToUeGameData(B.gameData);
		Out.Extensions = ToUeExtensions(B.extensions);
		for (const std::string& T : B.tags) Out.Tags.Add(Ue(T));
		return Out;
	}

	int32 ToUeOutlineNode(const patter::OutlineNode& N, TArray<FPatterOutlineNode>& Nodes)
	{
		FPatterOutlineNode Node;
		Node.Type = Ue(N.type);
		Node.Id = Ue(N.id);
		for (const std::string& T : N.tags) Node.Tags.Add(Ue(T));
		Node.Selector = Ue(N.selector);
		Node.bHasPrompt = N.hasPrompt;
		if (N.hasPrompt) Node.Prompt = ToUeBeat(N.prompt);
		for (const patter::BeatInfo& B : N.beats) Node.Beats.Add(ToUeBeat(B));
		Node.JumpTo = Ue(N.jumpTo);
		Node.JumpMode = Ue(N.jumpMode);

		const int32 MyIndex = Nodes.Add(Node);           // reserve this node's slot (index stays stable)
		TArray<int32> ChildIndices;
		for (const patter::OutlineNode& C : N.children) ChildIndices.Add(ToUeOutlineNode(C, Nodes));
		Nodes[MyIndex].ChildIndices = MoveTemp(ChildIndices);
		return MyIndex;
	}

	FPatterOption ToUeOption(const patter::ChoiceOption& O)
	{
		FPatterOption Opt;
		Opt.Id = Ue(O.id);
		Opt.bEligible = O.eligible;
		if (O.gameData) Opt.GameData = ToUeGameData(*O.gameData);
		Opt.Extensions = ToUeExtensions(O.extensions);
		if (O.prompt)
		{
			FPatterChoicePrompt& P = Opt.Prompt;
			Opt.bHasPrompt = true;
			P.Kind = O.prompt->kind == "line" ? EPatterPromptKind::Line : EPatterPromptKind::Text;
			P.Text = Ue(O.prompt->text);
			CopySpeaker(*O.prompt, P);
			P.PadAfter = O.prompt->padAfter;   // line padding: the prompt's resolved pause
		}
		return Opt;
	}

	// A core PlayError as Blueprint sees it.
	FPatterPlayError ToUeError(const patter::PlayError& Err)
	{
		FPatterPlayError Out;
		Out.Flow = Ue(Err.flow);
		Out.Kind = Err.kind == "effect" ? EPatterPlayErrorKind::Effect
			: Err.kind == "best-match" ? EPatterPlayErrorKind::BestMatch
			: Err.kind == "setup" ? EPatterPlayErrorKind::Setup
			: Err.kind == "save" ? EPatterPlayErrorKind::Save
			: Err.kind == "dry-choice" ? EPatterPlayErrorKind::DryChoice
			: EPatterPlayErrorKind::Condition;
		Out.Node = Ue(Err.node);
		Out.Source = Ue(Err.source);
		Out.Message = Ue(Err.message);
		return Out;
	}

	FPatterStep ToUeStep(const patter::StepResult& S)
	{
		FPatterStep Out;
		switch (S.type)
		{
			case patter::StepType::Line: Out.Type = EPatterStepType::Line; break;
			case patter::StepType::Text: Out.Type = EPatterStepType::Text; break;
			case patter::StepType::GameEvent: Out.Type = EPatterStepType::GameEvent; break;
			case patter::StepType::Choice: Out.Type = EPatterStepType::Choice; break;
			case patter::StepType::End: Out.Type = EPatterStepType::End; break;
		}
		Out.Id = Ue(S.id);
		Out.Text = Ue(S.text);
		CopySpeaker(S, Out);
		Out.PadAfter = S.padAfter;   // line padding: set on a line or text step, 0 on the rest
		Out.bAction = S.action;      // action text: a text step only, never a replayed prompt
		// How it's spoken: the main language's text and that language, unset in an IDs-only build, and the speed.
		Out.bHasSpokenText = S.hasSpokenText;
		if (S.hasSpokenText) Out.SpokenText = Ue(S.spokenText);
		Out.bHasSpokenLocale = S.hasSpokenLocale;
		if (S.hasSpokenLocale) Out.SpokenLocale = Ue(S.spokenLocale);
		Out.EstimateSpeed = S.estimateSpeed;
		// Game Data + tags cross the UObject boundary too: host events ride on Game Data (#116), so a
		// Blueprint host must be able to read them straight off the step (parity with the other ports).
		if (S.gameData) Out.GameData = ToUeGameData(*S.gameData);
		Out.Extensions = ToUeExtensions(S.extensions);   // Patter extension values, raw, as JSON text
		if (S.hasTags) for (const std::string& T : S.tags) Out.Tags.Add(Ue(T));
		if (S.type == patter::StepType::Choice) Out.GroupId = Ue(S.groupId);
		if (S.type == patter::StepType::End && S.reason == patter::FlowEndReason::RanDry) Out.EndReason = EPatterFlowEndReason::RanDry;
		for (const patter::ChoiceOption& O : S.options) Out.Options.Add(ToUeOption(O));
		return Out;
	}

	FPatterLogEntry ToUeLogEntry(const patter::LogEntry& E)
	{
		const auto Verdicts = [](const std::vector<std::pair<std::string, bool>>& List)
		{
			TArray<FPatterLogConsidered> Out;
			for (const auto& C : List)
			{
				FPatterLogConsidered Item;
				Item.Id = Ue(C.first);
				Item.bEligible = C.second;
				Out.Add(Item);
			}
			return Out;
		};
		FPatterLogEntry Row;
		Row.Type = Ue(E.type);
		Row.Seq = E.seq;
		Row.Flow = Ue(E.flow);
		Row.Scene = Ue(E.scene);
		Row.Group = Ue(E.group);
		Row.Selector = Ue(E.selector);
		Row.Order = Ue(E.order);
		Row.Exhaust = Ue(E.exhaust);
		Row.Children = Verdicts(E.children);
		Row.Picked = Ue(E.picked);
		Row.Options = Verdicts(E.options);
		Row.Option = Ue(E.option);
		Row.To = Ue(E.to);
		Row.Mode = Ue(E.mode);
		Row.Target = Ue(E.target);
		if (E.type == "write") Row.Value = Ue(E.value.toDisplayString());
		Row.bHasPrev = E.hasPrev;
		if (E.hasPrev) Row.Prev = Ue(E.prev.toDisplayString());
		Row.Kind = Ue(E.kind);
		Row.Node = Ue(E.node);
		Row.Source = Ue(E.source);
		Row.Message = Ue(E.message);
		return Row;
	}
}
