#include "PatterFlow.h"
#include "PatterEngine.h"
#include "PatterLog.h"
#include "Patter/Engine.h"
#include "PatterConvert.h"
#include "PatterCall.h"

using namespace PatterConvert;

void UPatterFlow::Init(UPatterEngine* InOwner, const FString& InId, const std::shared_ptr<patter::Flow>& InFlow) { Owner = InOwner; FlowId = InId; Flow = InFlow; }

void UPatterFlow::Close()
{
	if (Owner) Owner->CloseFlow(FlowId); // the engine finishes and drops it, then re-binds this wrapper
}

bool UPatterFlow::Guard(const TFunctionRef<void()>& Call)
{
	LastError.Reset();
	try { Call(); return true; }
	catch (const std::exception& Ex)
	{
		LastError = UTF8_TO_TCHAR(Ex.what());
		UE_LOG(LogPatterplay, Error, TEXT("Patterplay: flow '%s': %s"), *FlowId, *LastError);
		return false;
	}
}

FPatterStep UPatterFlow::Advance()
{
	if (!Flow) return FPatterStep();
	// A content error doesn't reach here: the core plays through it and reports it (OnError), so the flow
	// carries on. What can still arrive is a refusal of a different kind, such as a jump cycle with nothing
	// to deliver: the step is an empty End, and GetLastError says why (Blueprint can't catch a throw).
	FPatterStep Step;
	Guard([&] { Step = ToUeStep(Flow->advance()); });
	return Step;
}

void UPatterFlow::Choose(const FString& OptionId)
{
	if (!Flow) return;
	Guard([&] { Flow->choose(Std(OptionId)); });
}

bool UPatterFlow::IsEnded() const { return Flow ? Flow->isEnded() : true; }

FString UPatterFlow::CurrentScene() const { return Flow ? Ue(Flow->currentScene()) : FString(); }

TArray<FPatterStep> UPatterFlow::AdvanceToStop(FPatterStep& OutStop)
{
	TArray<FPatterStep> Played;
	OutStop = FPatterStep();
	if (!Flow) return Played;
	Guard([&]
	{
		patter::AdvanceToStopResult Res = Flow->advanceToStop();
		for (const patter::StepResult& S : Res.played) Played.Add(ToUeStep(S));
		OutStop = ToUeStep(Res.stop);
	});
	return Played;
}

bool UPatterFlow::Goto(const FString& Scene, const FString& Block)
{
	if (!Flow) return false;
	bool bMoved = false;
	Guard([&] { bMoved = Flow->gotoAddress(Std(Scene), Std(Block)); });
	return bMoved;
}

void UPatterFlow::Reset(const FString& Scene, const FString& Block)
{
	if (!Flow) return;
	Guard([&] { Flow->reset(Std(Scene), Std(Block)); });
}

bool UPatterFlow::IsClosed() const { return Flow ? Flow->isClosed() : true; }

TArray<FPatterOption> UPatterFlow::GetChoices() const
{
	TArray<FPatterOption> Out;
	if (!Flow) return Out;
	for (const patter::ChoiceOption& O : Flow->getChoices()) Out.Add(ToUeOption(O));
	return Out;
}

bool UPatterFlow::GetProperty(const FString& Ref, FPatterValue& OutValue) const
{
	OutValue = FPatterValue();
	if (!Flow) return false;
	return PatterCall::Value([&]
	{
		const patter::PatterValue* V = Flow->getProperty(Std(Ref));
		if (!V) return false;
		OutValue = ToUeValue(*V);
		return true;
	}, false);
}

int32 UPatterFlow::StageIndex(const FString& Ref, const FString& Stage) const
{
	if (!Flow) return -1;
	return PatterCall::Value([&] { return Flow->stageIndex(Std(Ref), patter::PatterValue::Str(Std(Stage))); }, -1);
}

bool UPatterFlow::CompareStages(const FString& Ref, const FString& A, const FString& B, int32& OutOrder) const
{
	OutOrder = 0;
	if (!Flow) return false;
	return PatterCall::Try([&] { OutOrder = Flow->compareStages(Std(Ref), patter::PatterValue::Str(Std(A)), patter::PatterValue::Str(Std(B))); });
}

bool UPatterFlow::NextStage(const FString& Ref, const FString& Stage, FString& OutStage) const
{
	OutStage = FString();
	if (!Flow) return false;
	return PatterCall::Try([&] { OutStage = Ue(Flow->nextStage(Std(Ref), patter::PatterValue::Str(Std(Stage)))); });
}

FString UPatterFlow::SetProperty(const FString& Ref, const FPatterValue& Value)
{
	if (!Flow) return FString::Printf(TEXT("flow '%s' is closed"), *FlowId);
	return PatterCall::Refusal([&] { Flow->setProperty(Std(Ref), FromUeValue(Value)); });
}

TArray<FPatterLogEntry> UPatterFlow::Log() const
{
	TArray<FPatterLogEntry> Out;
	if (!Flow) return Out;
	for (const patter::LogEntry& E : Flow->log()) Out.Add(ToUeLogEntry(E));
	return Out;
}

void UPatterFlow::ClearLog() { if (Flow) Flow->clearLog(); }

FString UPatterFlow::Interpolate(const FString& Text)
{
	if (!Flow) return Text;
	return PatterCall::Value([&] { return Ue(Flow->interpolate(Std(Text))); }, Text);
}

FString UPatterFlow::StripCaptions(const FString& Text)
{
	return Flow ? Ue(Flow->stripCaptions(Std(Text))) : Text;
}

TMap<FString, int32> UPatterFlow::GetVisitCounts() const
{
	TMap<FString, int32> Out;
	if (Flow) for (const auto& KV : Flow->getVisitCounts()) Out.Add(Ue(KV.first), KV.second);
	return Out;
}

bool UPatterFlow::StepFor(const FString& BeatId, FPatterStep& OutStep)
{
	OutStep = FPatterStep();
	if (!Flow) return false;
	return PatterCall::Value([&]
	{
		std::optional<patter::StepResult> S = Flow->stepFor(Std(BeatId));
		if (!S) return false;
		OutStep = ToUeStep(*S);
		return true;
	}, false);
}
