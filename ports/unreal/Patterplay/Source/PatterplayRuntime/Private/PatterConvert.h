// The conversions the UObject layer makes between the std core and Unreal, once: strings and Patter values
// both ways, and the core's results as the structs Blueprint sees (PatterConvert.cpp). Every file in this
// module that needs one includes this rather than defining its own, so a unity build never sees the same
// file-local helper twice.
#pragma once

#include "CoreMinimal.h"
#include "PatterTypes.h"
#include "PatterStructure.h"
#include "Patter/PatterValue.h"
#include "Patter/Bundle.h"     // NodeExtensions, ExtensionValues
#include "Patter/JsonTree.h"   // jsonText

#include <string>
#include <vector>

namespace patter
{
	struct BeatInfo;
	struct OutlineNode;
	struct ChoiceOption;
	struct PlayError;
	struct StepResult;
	struct LogEntry;
}

namespace PatterConvert
{
	inline std::string Std(const FString& S) { return std::string(TCHAR_TO_UTF8(*S)); }
	inline FString Ue(const std::string& S) { return FString(UTF8_TO_TCHAR(S.c_str())); }

	/** A core value as Blueprint sees it. Display is the core's own rendering. */
	inline FPatterValue ToUeValue(const patter::PatterValue& V)
	{
		FPatterValue Out;
		if (V.isNumber()) { Out.Kind = EPatterValueKind::Number; Out.Number = V.n; }
		else if (V.isString()) { Out.Kind = EPatterValueKind::String; Out.String = Ue(V.s); }
		else if (V.isFlags()) { Out.Kind = EPatterValueKind::Flags; for (const std::string& F : V.f) Out.Flags.Add(Ue(F)); }
		else { Out.Kind = EPatterValueKind::Boolean; Out.bBool = V.b; }
		Out.Display = Ue(V.toDisplayString());
		return Out;
	}

	/** A Blueprint value as the core takes it. Display is ignored on the way in. */
	inline patter::PatterValue FromUeValue(const FPatterValue& V)
	{
		switch (V.Kind)
		{
			case EPatterValueKind::Number: return patter::PatterValue::Num(V.Number);
			case EPatterValueKind::String: return patter::PatterValue::Str(Std(V.String));
			case EPatterValueKind::Flags:
			{
				std::vector<std::string> Flags;
				for (const FString& F : V.Flags) Flags.push_back(Std(F));
				return patter::PatterValue::Flags(std::move(Flags));
			}
			default: return patter::PatterValue::Bool(V.bBool);
		}
	}

	/** One Patter extension's values on a node, each as strict JSON text, in bundle order. */
	inline TArray<FPatterExtensionEntry> ToUeExtensionEntries(const patter::ExtensionValues& Values)
	{
		TArray<FPatterExtensionEntry> Out;
		Out.Reserve(static_cast<int32>(Values.size()));
		for (const auto& Pair : Values)
		{
			FPatterExtensionEntry Entry;
			Entry.Name = Ue(Pair.first);
			Entry.Json = Ue(patter::jsonText(Pair.second));
			Out.Add(MoveTemp(Entry));
		}
		return Out;
	}

	/** A node's Patter extension values, one entry per extension, in bundle order. */
	inline TArray<FPatterExtensionValues> ToUeExtensions(const patter::NodeExtensions& Extensions)
	{
		TArray<FPatterExtensionValues> Out;
		Out.Reserve(static_cast<int32>(Extensions.size()));
		for (const auto& Pair : Extensions)
		{
			FPatterExtensionValues Values;
			Values.Extension = Ue(Pair.first);
			Values.Values = ToUeExtensionEntries(Pair.second);
			Out.Add(MoveTemp(Values));
		}
		return Out;
	}

	inline EPatterPropertyType ToUeValueType(const patter::PatterValue& V)
	{
		if (V.isNumber()) return EPatterPropertyType::Number;
		if (V.isString()) return EPatterPropertyType::String;
		if (V.isFlags()) return EPatterPropertyType::Flags;
		return EPatterPropertyType::Boolean;
	}

	// One Game Data map as Blueprint's entry rows (name, type, display value), for the outline's beats and
	// delivered steps alike.
	template <typename TPairs>
	TArray<FPatterGameDataEntry> ToUeGameData(const TPairs& Pairs)
	{
		TArray<FPatterGameDataEntry> Out;
		for (const auto& KV : Pairs)
		{
			FPatterGameDataEntry E;
			E.Name = Ue(KV.first);
			E.Type = ToUeValueType(KV.second);
			E.Value = Ue(KV.second.toDisplayString());
			E.TypedValue = ToUeValue(KV.second);
			Out.Add(E);
		}
		return Out;
	}

	// ----- The core's results, defined in PatterConvert.cpp -----

	EPatterPropertyType ToUePropertyType(const std::string& Type);
	EPatterBeatKind ToUeBeatKind(const std::string& Kind);
	FPatterBeatInfo ToUeBeat(const patter::BeatInfo& Beat);
	/** Flatten an outline node (and its subtree) into the block's flat Nodes array; returns this node's index. A
	 *  group's children become ChildIndices into the same array (Blueprint can't nest a struct). */
	int32 ToUeOutlineNode(const patter::OutlineNode& Node, TArray<FPatterOutlineNode>& Nodes);
	FPatterOption ToUeOption(const patter::ChoiceOption& Option);
	FPatterPlayError ToUeError(const patter::PlayError& Error);
	FPatterStep ToUeStep(const patter::StepResult& Step);
	FPatterLogEntry ToUeLogEntry(const patter::LogEntry& Entry);
}
