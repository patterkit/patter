// UPatterFlow, the Blueprint and C++ handle on one playable flow (a patter::Flow). It holds the core flow by
// a shared handle, because the engine rebuilds or drops its flows (load, hot swap, close, reset) underneath
// wrappers that outlive them; it then reads as closed.
#pragma once

#include <memory>

#include "CoreMinimal.h"
#include "UObject/Object.h"
#include "PatterTypes.h"
#include "PatterFlow.generated.h"

class UPatterEngine;

namespace patter { class Flow; }

UCLASS(BlueprintType)
class PATTERPLAYRUNTIME_API UPatterFlow : public UObject
{
	GENERATED_BODY()

public:
	// Run until the next line / text / gameEvent / choice / end. A content error on the way (a condition or
	// an effect that fails to evaluate) does not stop the flow: the engine plays through it and reports it
	// through UPatterEngine::OnError. A refusal (the flow can't be advanced: a jump cycle with nothing to
	// deliver, say) gives an empty End step, logged, and its message in GetLastError.
	UFUNCTION(BlueprintCallable, Category = "Patterplay")
	FPatterStep Advance();

	// Pick an eligible option by id; the next Advance() runs it. A refusal (no choice pending, an unknown or
	// ineligible option) changes nothing, is logged, and its message is in GetLastError.
	UFUNCTION(BlueprintCallable, Category = "Patterplay")
	void Choose(const FString& OptionId);

	// Why this flow's last Advance, AdvanceToStop, Choose, Goto, or Reset was refused; empty when it wasn't.
	// Set on a refusal and cleared by the next of them that succeeds. Blueprint can't catch what the core
	// throws, so the message is kept here (and logged to LogPatterplay) for a game to show or act on.
	UFUNCTION(BlueprintPure, Category = "Patterplay")
	FString GetLastError() const { return LastError; }

	UFUNCTION(BlueprintPure, Category = "Patterplay")
	bool IsEnded() const;

	// The flow's current scene id ("" before it enters one). Pass it to FPatterDebugLink::Observe.
	UFUNCTION(BlueprintPure, Category = "Patterplay")
	FString CurrentScene() const;

	// Advance repeatedly, collecting every beat played, until a choice or the end. The terminal
	// choice / end is returned in OutStop; the return value is what played on the way to it.
	UFUNCTION(BlueprintCallable, Category = "Patterplay", meta = (ReturnDisplayName = "Played"))
	TArray<FPatterStep> AdvanceToStop(FPatterStep& OutStop);

	// The options of the pending choice (empty when the flow is not at one).
	UFUNCTION(BlueprintPure, Category = "Patterplay")
	TArray<FPatterOption> GetChoices() const;

	// Read a property by ref, as the story sees it from this flow: @scene included, which the engine's
	// GetProperty cannot reach. False when it is unset.
	UFUNCTION(BlueprintPure, Category = "Patterplay")
	bool GetProperty(const FString& Ref, FPatterValue& OutValue) const;

	// A quality's ladder, for game code holding one of its values: the position of Stage on the ladder of the
	// quality Ref names (@patter, @scene in the scene this flow is in, or a host scope), or -1 when it isn't one of the stages (or Ref isn't a quality, which is logged).
	UFUNCTION(BlueprintPure, Category = "Patterplay|Qualities")
	int32 StageIndex(const FString& Ref, const FString& Stage) const;

	// -1, 0 or 1 in OutOrder as stage A is below, at or above stage B on that ladder, the order a condition
	// compares them in. False, logged, when either isn't a stage or Ref isn't a quality.
	UFUNCTION(BlueprintPure, Category = "Patterplay|Qualities")
	bool CompareStages(const FString& Ref, const FString& A, const FString& B, int32& OutOrder) const;

	// The stage after Stage on that ladder in OutStage, staying on the top rung, as advance() does. False,
	// logged, when Stage isn't a stage or Ref isn't a quality.
	UFUNCTION(BlueprintPure, Category = "Patterplay|Qualities")
	bool NextStage(const FString& Ref, const FString& Stage, FString& OutStage) const;

	// Write a property by ref from this flow, @scene included. The GAME's write, so a host declaration's
	// read-only flag (the story's promise) does not refuse it. Returns "" when the write landed, else why it
	// was refused, with nothing changed (and logged): a value that doesn't fit the property's declaration,
	// in the same words on every runtime (`"@patter.gold" takes a number; "lots" doesn't fit`), or a name
	// the content doesn't declare in @patter, this scene's @scene, or a host scope the bundle declares. An
	// opaque host scope takes anything.
	UFUNCTION(BlueprintCallable, Category = "Patterplay", meta = (ReturnDisplayName = "Refusal"))
	FString SetProperty(const FString& Ref, const FPatterValue& Value);

	// This flow's decisions, in order. Empty unless the engine was created with bLog on.
	UFUNCTION(BlueprintCallable, Category = "Patterplay|Debug")
	TArray<FPatterLogEntry> Log() const;

	// Drop this flow's retained entries. Seq keeps counting.
	UFUNCTION(BlueprintCallable, Category = "Patterplay|Debug")
	void ClearLog();

	// Fill {@ref} interpolations in a string as the story would here, in this flow's state.
	UFUNCTION(BlueprintCallable, Category = "Patterplay")
	FString Interpolate(const FString& Text);

	// Strip the closed-caption cues from a string, as a line is with captions off.
	UFUNCTION(BlueprintCallable, Category = "Patterplay")
	FString StripCaptions(const FString& Text);

	// How many times this flow has entered each node, by node id.
	UFUNCTION(BlueprintCallable, Category = "Patterplay|Debug")
	TMap<FString, int32> GetVisitCounts() const;

	// The step this flow would deliver for a beat right now, exactly as Advance would give it: its text in the
	// active locale, interpolated against this flow's values (unless the project is voiced), closed captions
	// applied, and the speaker's names and label, its pause, Game Data, and tags. It doesn't move the flow,
	// count a visit, or run an effect. False, with an empty step, for an id that is neither a beat nor an
	// option's prompt. For a game that keeps lines by id and shows them again (after a load, or a language
	// switch). Flow.stepFor on every runtime.
	UFUNCTION(BlueprintCallable, Category = "Patterplay", meta = (ReturnDisplayName = "Found"))
	bool StepFor(const FString& BeatId, FPatterStep& OutStep);

	// Send this flow's cursor to an ADDRESS, exactly as an authored `go` jump would: the target scene's
	// onEntry runs, entering counts as a visit, and the callstack is REPLACED (pending call-returns
	// discarded). Scene/Block are host-facing Game IDs (or internal ids); Block is scene-scoped, so it is
	// looked up inside Scene. "END" ends the flow. HOST navigation, so it lands IMMEDIATELY: any beats
	// left in the snippet being delivered are abandoned, and a pending choice is dropped. An unstarted
	// flow starts here; an ended one resumes. Returns false - cursor untouched - if the address does not
	// resolve. It MOVES the cursor; it never resets the flow's state.
	UFUNCTION(BlueprintCallable, Category = "Patterplay")
	bool Goto(const FString& Scene, const FString& Block);

	// Forget everything in this flow and begin again at a scene (empty: the first authored scene), and
	// optionally a block within it: its per-flow properties, cursor, call stack, selector cursors, visit
	// counts, and anything waiting to be delivered. Shared state is untouched. Refused (and logged) while a
	// checkpoint is open, unless the flow was opened inside it. Flow.reset on every runtime.
	UFUNCTION(BlueprintCallable, Category = "Patterplay")
	void Reset(const FString& Scene, const FString& Block);

	// True once the engine has closed this flow (closed, dropped by Reset, or replaced by name). A closed
	// flow is inert: Advance reports the end and Goto refuses.
	UFUNCTION(BlueprintPure, Category = "Patterplay")
	bool IsClosed() const;

	// Finish this flow and drop it from the engine. Inert afterwards, exactly as if the engine had
	// closed it: a flow per speaker needs a way to end one without ending the game.
	UFUNCTION(BlueprintCallable, Category = "Patterplay")
	void Close();

	// The name this flow was opened under: Flow.id on every runtime.
	UFUNCTION(BlueprintPure, Category = "Patterplay")
	FString Id() const { return FlowId; }

	void Init(UPatterEngine* InOwner, const FString& InId, const std::shared_ptr<patter::Flow>& InFlow);
	// Live bundle refresh, a save load, a close: point this wrapper at the flow of the SAME id inside
	// the engine as it is NOW (empty when the flow did not survive - the wrapper then no-ops).
	void Rebind(const std::shared_ptr<patter::Flow>& InFlow) { Flow = InFlow; }

private:
	// GetFlow matches a wrapper to the core's live flow by pointer, not by id alone: after a reopen the
	// old wrapper carries the same id and a closed flow.
	friend class UPatterEngine;

	UPROPERTY()
	TObjectPtr<UPatterEngine> Owner = nullptr;

	FString FlowId; // the flow's id, for re-binding after a load / hot swap
	FString LastError; // see GetLastError
	// Run a refusing call: clear LastError, and on a throw keep and log its message. False when refused.
	bool Guard(const TFunctionRef<void()>& Call);
	// OWNING, not borrowed. The engine rebuilds or drops its flows on loadGame / closeFlow / reset,
	// and this wrapper outlives those by design; holding a share means a missed re-bind reads as a
	// finished flow rather than as freed memory.
	std::shared_ptr<patter::Flow> Flow;
};
