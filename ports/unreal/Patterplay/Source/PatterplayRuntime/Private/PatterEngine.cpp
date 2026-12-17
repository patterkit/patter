#include "PatterEngine.h"
#include "PatterBundle.h"
#include "PatterDebug.h"
#include "PatterWorld.h"
#include "PatterLog.h"
#include "Patter/Engine.h"
#include "Patter/LiveBundle.h"
#include "Patter/Save.h"
#include "PatterConvert.h"
#include "PatterCall.h"
#include "UObject/Package.h" // GetTransientPackage() - not transitively available in the Game target

using namespace PatterConvert;

// ----- UPatterEngine ----------------------------------------------------------

namespace
{
	// Each bound container is an external scope in the registry under its token, read and written through
	// the container; the core keeps the bindings for its whole life, hot swaps included. A null container
	// binds nothing (the scope is self-backed, as if it weren't in the map).
	patter::EngineOptions ToCoreOptions(const TMap<FString, UPatterWorld*>& HostScopes,
		const std::shared_ptr<patter::ScopeRegistry>& Registry, const FPatterEngineOptions& Options)
	{
		patter::EngineOptions Opts;
		for (const TPair<FString, UPatterWorld*>& Scope : HostScopes)
			if (Scope.Value) Opts.hostScopes[Std(Scope.Key)] = Scope.Value->MakeHostScope();
		Opts.registry = Registry;
		Opts.hasSeed = Options.bUseSeed;
		Opts.seed = static_cast<double>(Options.Seed);
		Opts.locale = Std(Options.Locale);
		Opts.replayPromptOnChoose = Options.bReplayPromptOnChoose;
		Opts.closedCaptions = Options.bClosedCaptions;
		Opts.log = Options.bLog;
		return Opts;
	}

	// A problem the core reported and carried on past: always a Warning in the log, so none is ever silent.
	void LogPlayError(const patter::PlayError& Err)
	{
		// Braced: UE_LOG is a block of its own, so it can't stand before an `else`.
		if (Err.kind == "setup")
		{
			UE_LOG(LogPatterplay, Warning, TEXT("Patterplay: %s"), UTF8_TO_TCHAR(Err.message.c_str()));
		}
		else if (Err.kind == "save" || Err.kind == "dry-choice")
		{
			UE_LOG(LogPatterplay, Warning, TEXT("Patterplay: flow '%s': %s"), UTF8_TO_TCHAR(Err.flow.c_str()), UTF8_TO_TCHAR(Err.message.c_str()));
		}
		else
		{
			UE_LOG(LogPatterplay, Warning, TEXT("Patterplay: %s on %s in flow '%s' failed, played through: %s"),
				UTF8_TO_TCHAR(Err.kind.c_str()), UTF8_TO_TCHAR(Err.node.c_str()), UTF8_TO_TCHAR(Err.flow.c_str()), UTF8_TO_TCHAR(Err.message.c_str()));
		}
	}

	// A saved value a load put back to its default: a Warning in the log, so a drifted save is never silent.
	void LogRefit(const patter::LoadMisfit& M)
	{
		UE_LOG(LogPatterplay, Warning, TEXT("Patterplay: the save's %s.%s was %s, which no longer fits its declaration; it is back at its default"),
			UTF8_TO_TCHAR(M.scope.c_str()), UTF8_TO_TCHAR(M.name.c_str()), UTF8_TO_TCHAR(M.value.toJsonString().c_str()));
	}
}

UPatterEngine* UPatterEngine::Create(UPatterBundle* Bundle, const TMap<FString, UPatterWorld*>& HostScopes)
{
	return Build(Bundle, HostScopes, nullptr, FPatterEngineOptions());
}

UPatterEngine* UPatterEngine::CreateWithOptions(UPatterBundle* Bundle, const FPatterEngineOptions& Options, const TMap<FString, UPatterWorld*>& HostScopes)
{
	return Build(Bundle, HostScopes, nullptr, Options);
}

UPatterEngine* UPatterEngine::CreateWithWorld(UPatterBundle* Bundle, UPatterWorld* World)
{
	// The existing host-scopes path under the one token a Patter project declares. Build already treats a
	// null container as no binding; leaving it out of the map says the same thing plainly.
	TMap<FString, UPatterWorld*> HostScopes;
	if (World) HostScopes.Add(TEXT("world"), World);
	return Build(Bundle, HostScopes, nullptr, FPatterEngineOptions());
}

UPatterEngine* UPatterEngine::CreateWithRegistry(UPatterBundle* Bundle, const std::shared_ptr<patter::ScopeRegistry>& Registry,
	const TMap<FString, UPatterWorld*>& HostScopes, const FPatterEngineOptions& Options)
{
	if (!Registry)
	{
		UE_LOG(LogPatterplay, Error, TEXT("Patterplay: CreateWithRegistry called with a null registry"));
		return nullptr;
	}
	return Build(Bundle, HostScopes, Registry, Options);
}

UPatterEngine* UPatterEngine::Build(UPatterBundle* Bundle, const TMap<FString, UPatterWorld*>& HostScopes,
	const std::shared_ptr<patter::ScopeRegistry>& Registry, const FPatterEngineOptions& Options)
{
	if (!Bundle || !Bundle->Raw())
	{
		UE_LOG(LogPatterplay, Error, TEXT("Patterplay: Create called with a null/unparsed bundle"));
		return nullptr;
	}
	patter::EngineOptions Opts = ToCoreOptions(HostScopes, Registry, Options);
	UPatterEngine* E = NewObject<UPatterEngine>(GetTransientPackage());
	E->BundleRef = Bundle;
	for (const TPair<FString, UPatterWorld*>& Scope : HostScopes) if (Scope.Value) E->HostScopeRefs.Add(Scope.Key, Scope.Value);
	E->HookCallbacks(Opts);
	E->bBuilding = true;
	if (!PatterCall::Try([&] { E->Engine = std::make_shared<patter::Engine>(*Bundle->Raw(), Opts); })) return nullptr;
	E->bBuilding = false;
	E->TapTrace();
	return E;
}

// The core's callbacks raise the Blueprint events. Each holds the engine weakly: the callbacks live in the
// core's creation options, which a hot swap hands on to the replacement core. A problem found while the core
// is being built (a Setup report) comes before a game can bind OnError: it is held, and delivered on the
// first OpenFlow. The core has already put it in the decision log.
void UPatterEngine::HookCallbacks(patter::EngineOptions& Opts)
{
	TWeakObjectPtr<UPatterEngine> Weak(this);
	Opts.onDryChoice = [Weak](const std::string& GroupId)
	{
		if (UPatterEngine* Self = Weak.Get()) Self->OnDryChoice.Broadcast(Ue(GroupId));
	};
	Opts.onError = [Weak](const patter::PlayError& Err)
	{
		LogPlayError(Err);
		UPatterEngine* Self = Weak.Get();
		if (!Self) return;
		if (Self->bBuilding) { Self->HeldErrors.Add(ToUeError(Err)); return; }
		Self->OnError.Broadcast(ToUeError(Err));
	};
	Opts.onRefit = [Weak](const std::vector<patter::LoadMisfit>& Misfits)
	{
		for (const patter::LoadMisfit& M : Misfits)
		{
			LogRefit(M);
			if (UPatterEngine* Self = Weak.Get()) Self->OnRefit.Broadcast(Ue(M.scope), Ue(M.name), ToUeValue(M.value));
		}
	};
}

void UPatterEngine::DeliverHeldErrors()
{
	if (HeldErrors.Num() == 0) return;
	// Taken out first, so a handler that opens a flow doesn't hear them twice.
	const TArray<FPatterPlayError> Held = MoveTemp(HeldErrors);
	HeldErrors.Reset();
	for (const FPatterPlayError& Err : Held) OnError.Broadcast(Err);
}

FString UPatterEngine::Write(const TFunctionRef<void()>& Call)
{
	if (!Engine) return TEXT("the engine has no core");
	return PatterCall::Refusal(Call);
}

FPatterLocales UPatterEngine::Locales() const
{
	FPatterLocales Out;
	if (!Engine) return Out;
	const patter::Locales L = Engine->locales();
	Out.Default = Ue(L.defaultLocale);
	for (const std::string& Locale : L.included) Out.Included.Add(Ue(Locale));
	return Out;
}

void UPatterEngine::TapTrace()
{
	// Held weakly, like the other callbacks. Only a bound event pays for the entry's conversion.
	TWeakObjectPtr<UPatterEngine> Weak(this);
	Engine->onTrace([Weak](const std::string&, const patter::LogEntry& Entry)
	{
		UPatterEngine* Self = Weak.Get();
		if (Self && Self->OnTrace.IsBound()) Self->OnTrace.Broadcast(ToUeLogEntry(Entry));
	});
}

UPatterWorld* UPatterEngine::GetHostScope(const FString& Token) const
{
	// Matched case-sensitively, as the engine matches a token: an FString map's own Find ignores case.
	for (const TPair<FString, TObjectPtr<UPatterWorld>>& Scope : HostScopeRefs)
		if (Scope.Key.Equals(Token, ESearchCase::CaseSensitive)) return Scope.Value.Get();
	return nullptr;
}

UPatterFlow* UPatterEngine::OpenFlow(const FString& Id, const FString& Scene, const FString& Block, bool bUseSeed, int64 Seed)
{
	FString Refusal;
	return OpenFlowOrRefuse(Id, Scene, Block, Refusal, bUseSeed, Seed);
}

UPatterFlow* UPatterEngine::OpenFlowOrRefuse(const FString& Id, const FString& Scene, const FString& Block, FString& OutRefusal, bool bUseSeed, int64 Seed)
{
	OutRefusal.Reset();
	if (!Engine) { OutRefusal = TEXT("the engine has no core"); return nullptr; }
	DeliverHeldErrors();   // what the engine reported while it was built, now OnError can have been bound
	try
	{
		const int64_t SeedValue = static_cast<int64_t>(Seed);
		Engine->openFlow(Std(Id), Std(Scene), Std(Block), bUseSeed ? &SeedValue : nullptr);
		UPatterFlow* Flow = NewObject<UPatterFlow>(this);
		Flow->Init(this, Id, Engine->flowPtr(Std(Id))); // an OWNING handle: see UPatterFlow::Flow
		// A reopen REPLACES: the core has closed the flow this name used to mean, so its wrapper
		// leaves the list. Kept, the next re-bind by id would point it at this new flow.
		WrappedFlows.RemoveAll([&Id](const TWeakObjectPtr<UPatterFlow>& Weak) { return !Weak.IsValid() || Weak->Id() == Id; });
		WrappedFlows.Add(Flow); // so a live hot swap can re-bind the wrapper by id
		return Flow;
	}
	catch (const std::exception& Ex)
	{
		OutRefusal = UTF8_TO_TCHAR(Ex.what());
		UE_LOG(LogPatterplay, Error, TEXT("Patterplay: %s"), *OutRefusal);
		return nullptr;
	}
}

TArray<UPatterFlow*> UPatterEngine::Flows()
{
	TArray<UPatterFlow*> Out;
	if (!Engine) return Out;
	for (patter::Flow* F : Engine->flows())
		if (UPatterFlow* Wrapper = GetFlow(Ue(F->id()))) Out.Add(Wrapper);
	return Out;
}

bool UPatterEngine::GetProperty(const FString& Ref, FPatterValue& OutValue) const
{
	OutValue = FPatterValue();
	if (!Engine) return false;
	return PatterCall::Value([&]
	{
		const patter::PatterValue* V = Engine->getProperty(Std(Ref));
		if (!V) return false;
		OutValue = ToUeValue(*V);
		return true;
	}, false);
}

int32 UPatterEngine::StageIndex(const FString& Ref, const FString& Stage) const
{
	if (!Engine) return -1;
	return PatterCall::Value([&] { return Engine->stageIndex(Std(Ref), patter::PatterValue::Str(Std(Stage))); }, -1);
}

bool UPatterEngine::CompareStages(const FString& Ref, const FString& A, const FString& B, int32& OutOrder) const
{
	OutOrder = 0;
	if (!Engine) return false;
	return PatterCall::Try([&] { OutOrder = Engine->compareStages(Std(Ref), patter::PatterValue::Str(Std(A)), patter::PatterValue::Str(Std(B))); });
}

bool UPatterEngine::NextStage(const FString& Ref, const FString& Stage, FString& OutStage) const
{
	OutStage = FString();
	if (!Engine) return false;
	return PatterCall::Try([&] { OutStage = Ue(Engine->nextStage(Std(Ref), patter::PatterValue::Str(Std(Stage)))); });
}

FString UPatterEngine::SetProperty(const FString& Ref, const FPatterValue& Value)
{
	return Write([&] { Engine->setProperty(Std(Ref), FromUeValue(Value)); });
}

TMap<FString, int32> UPatterEngine::GetVisitCounts() const
{
	TMap<FString, int32> Out;
	if (Engine) for (const auto& KV : Engine->getVisitCounts()) Out.Add(Ue(KV.first), KV.second);
	return Out;
}

FString UPatterEngine::Locale() const { return Engine ? Ue(Engine->locale()) : FString(); }

bool UPatterEngine::IsSourceDebug() const { return Engine && Engine->isSourceDebug(); }

bool UPatterEngine::ClosedCaptions() const { return Engine ? Engine->closedCaptions() : true; }

FString UPatterEngine::SceneAddress(const FString& SceneId) const { return Engine ? Ue(Engine->sceneAddress(Std(SceneId))) : FString(); }

FString UPatterEngine::BlockAddress(const FString& BlockId) const { return Engine ? Ue(Engine->blockAddress(Std(BlockId))) : FString(); }

TArray<FString> UPatterEngine::TagsForScene(const FString& SceneRef) const
{
	TArray<FString> Out;
	if (!Engine) return Out;
	PatterCall::Try([&] { for (const std::string& T : Engine->tagsForScene(Std(SceneRef))) Out.Add(Ue(T)); });
	return Out;
}

TArray<FString> UPatterEngine::TagsForBlock(const FString& SceneRef, const FString& BlockRef) const
{
	TArray<FString> Out;
	if (!Engine) return Out;
	PatterCall::Try([&] { for (const std::string& T : Engine->tagsForBlock(Std(SceneRef), Std(BlockRef))) Out.Add(Ue(T)); });
	return Out;
}

TArray<FPatterGameDataEntry> UPatterEngine::GameDataForScene(const FString& SceneRef) const
{
	if (!Engine) return {};
	return PatterCall::Value([&] { return ToUeGameData(Engine->gameDataForScene(Std(SceneRef))); }, {});
}

TArray<FPatterGameDataEntry> UPatterEngine::GameDataForBlock(const FString& SceneRef, const FString& BlockRef) const
{
	if (!Engine) return {};
	return PatterCall::Value([&] { return ToUeGameData(Engine->gameDataForBlock(Std(SceneRef), Std(BlockRef))); }, {});
}

TArray<FPatterExtensionValues> UPatterEngine::ExtensionsForScene(const FString& SceneRef) const
{
	if (!Engine) return {};
	return PatterCall::Value([&] { return ToUeExtensions(Engine->extensionsForScene(Std(SceneRef))); }, {});
}

TArray<FPatterExtensionValues> UPatterEngine::ExtensionsForBlock(const FString& SceneRef, const FString& BlockRef) const
{
	if (!Engine) return {};
	return PatterCall::Value([&] { return ToUeExtensions(Engine->extensionsForBlock(Std(SceneRef), Std(BlockRef))); }, {});
}

TArray<FPatterExtensionValues> UPatterEngine::ExtensionsForSnippet(const FString& SnippetId) const
{
	if (!Engine) return {};
	return PatterCall::Value([&] { return ToUeExtensions(Engine->extensionsForSnippet(Std(SnippetId))); }, {});
}

TArray<FPatterStep> UPatterEngine::RunFlow(const FString& FlowName, const FString& Scene, const FString& Block)
{
	TArray<FPatterStep> Played;
	if (!Engine) return Played;
	PatterCall::Try([&] { for (const patter::StepResult& S : Engine->runFlow(Std(FlowName), Std(Scene), Std(Block))) Played.Add(ToUeStep(S)); });
	return Played;
}

FString UPatterEngine::RunText(const FString& Scene, const FString& Block, const FString& FlowName, const FString& Separator)
{
	if (!Engine) return FString();
	return PatterCall::Value([&] { return Ue(Engine->runText(Std(Scene), Std(Block), Std(FlowName), Std(Separator))); }, FString());
}

TArray<FString> UPatterEngine::TagsForBeat(const FString& BeatId) const
{
	TArray<FString> Out;
	if (!Engine) return Out;
	for (const std::string& T : Engine->tagsForBeat(Std(BeatId))) Out.Add(Ue(T));
	return Out;
}

TArray<FString> UPatterEngine::GetCast() const
{
	TArray<FString> Out;
	if (!Engine) return Out;
	for (const std::string& N : Engine->getCast()) Out.Add(Ue(N));
	return Out;
}

TArray<FString> UPatterEngine::CastForScene(const FString& SceneRef) const
{
	TArray<FString> Out;
	if (!Engine) return Out;
	for (const std::string& N : Engine->castForScene(Std(SceneRef))) Out.Add(Ue(N));
	return Out;
}

TArray<FString> UPatterEngine::CastForBlock(const FString& SceneRef, const FString& BlockRef) const
{
	TArray<FString> Out;
	if (!Engine) return Out;
	for (const std::string& N : Engine->castForBlock(Std(SceneRef), Std(BlockRef))) Out.Add(Ue(N));
	return Out;
}

void UPatterEngine::SetLocale(const FString& Locale)
{
	if (!Engine) return;
	PatterCall::Try([&] { Engine->setLocale(Std(Locale)); });
}

void UPatterEngine::SetClosedCaptions(bool bOn)
{
	if (Engine) Engine->setClosedCaptions(bOn);
}

double UPatterEngine::GetPropertyNumber(const FString& Ref) const
{
	if (!Engine) return 0.0;
	const patter::PatterValue* V = Engine->getProperty(Std(Ref));
	return (V && V->isNumber()) ? V->n : 0.0;
}

FString UPatterEngine::GetPropertyString(const FString& Ref) const
{
	if (!Engine) return FString();
	const patter::PatterValue* V = Engine->getProperty(Std(Ref));
	return V ? Ue(V->toDisplayString()) : FString();
}

bool UPatterEngine::GetPropertyBool(const FString& Ref) const
{
	if (!Engine) return false;
	const patter::PatterValue* V = Engine->getProperty(Std(Ref));
	return (V && V->isBool()) ? V->b : false;
}

// A refused write (a value that doesn't fit, an undeclared name, a scope the game lent with no setter, an
// @scene ref) is returned and logged, never thrown through Blueprint.
FString UPatterEngine::SetPropertyNumber(const FString& Ref, double Value)
{
	return Write([&] { Engine->setProperty(Std(Ref), patter::PatterValue::Num(Value)); });
}

FString UPatterEngine::SetPropertyBool(const FString& Ref, bool bValue)
{
	return Write([&] { Engine->setProperty(Std(Ref), patter::PatterValue::Bool(bValue)); });
}

FString UPatterEngine::SetPropertyString(const FString& Ref, const FString& Value)
{
	return Write([&] { Engine->setProperty(Std(Ref), patter::PatterValue::Str(Std(Value))); });
}

FString UPatterEngine::BuildId() const
{
	return (BundleRef && BundleRef->Raw()) ? Ue(BundleRef->Raw()->contentHash) : FString();
}

FString UPatterEngine::ApplyLiveBundle(UPatterBundle* NewBundle)
{
	if (!Engine || !NewBundle || !NewBundle->Raw()) return TEXT("error");
	// The core's rule picks the tier (patter::applyLiveBundle, the one rule in C++); the wrapper keeps the bundle
	// alive and, after a hot swap, takes the replacement in place. With no bundle to compare against, the core
	// reads the empty one as a structure change.
	const patter::Bundle NoBundle;
	const patter::Bundle& Current = (BundleRef && BundleRef->Raw()) ? *BundleRef->Raw() : NoBundle;
	try
	{
		patter::LiveBundleResult Result = patter::applyLiveBundle(Engine, Current, *NewBundle->Raw());
		if (Result.kind == "text")
		{
			StringsBundleRef = NewBundle; // the core now points into this bundle's tables: keep it alive
			return TEXT("text");
		}
		AdoptReplacement(std::move(Result.engine), NewBundle);
		return TEXT("structure");
	}
	catch (const std::exception& Ex)
	{
		// As HotSwap's failure: the flows re-bind, and every wrapper reads as closed rather than dangling.
		UE_LOG(LogPatterplay, Error, TEXT("Patterplay: hot swap failed - %s"), UTF8_TO_TCHAR(Ex.what()));
		RebindFlows();
		return TEXT("error");
	}
}

void UPatterEngine::ReplaceStrings(UPatterBundle* NewBundle)
{
	if (!Engine || !NewBundle || !NewBundle->Raw()) return;
	Engine->replaceStrings(*NewBundle->Raw());
	StringsBundleRef = NewBundle; // the core now points into this bundle's tables: keep it alive
}

void UPatterEngine::AdoptReplacement(std::shared_ptr<patter::Engine> Next, UPatterBundle* NewBundle)
{
	Engine = std::move(Next);
	BundleRef = NewBundle;
	StringsBundleRef = nullptr;
	RebindFlows(); // the swap rebuilt the flows; the same re-bind the load path needs
	TapTrace();
}

bool UPatterEngine::HotSwap(UPatterBundle* NewBundle)
{
	if (!Engine || !NewBundle || !NewBundle->Raw()) return false;
	try
	{
		// The wrapper swaps IN PLACE (this UObject + every flow handle stay valid) around the core's own
		// hotSwap: the old core hands every property bag to the replacement on the same registry (the
		// same world stays bound), the cursors carry across, and so do locale and captions. Then each
		// flow wrapper re-binds by id. The old core is released and inert once the swap starts.
		AdoptReplacement(std::shared_ptr<patter::Engine>(Engine->hotSwap(*NewBundle->Raw())), NewBundle);
		return true;
	}
	catch (const std::exception& Ex)
	{
		// The core falls back on a fresh engine itself when the restore fails, so reaching here means no
		// replacement could be built at all. The old core has already released its flows: re-bind, and
		// every wrapper reads as closed rather than dangling. (A swap refused because a checkpoint is open
		// lands here too, before anything changed: the re-bind then finds every flow where it was.)
		UE_LOG(LogPatterplay, Error, TEXT("Patterplay: hot swap failed - %s"), UTF8_TO_TCHAR(Ex.what()));
		RebindFlows();
		return false;
	}
}

UPatterFlow* UPatterEngine::GetFlow(const FString& FlowName)
{
	if (!Engine) return nullptr;
	std::shared_ptr<patter::Flow> F = Engine->flowPtr(Std(FlowName));
	if (!F) return nullptr; // not open: null, not an inert wrapper nobody asked for
	// Hand back the wrapper we already made for THIS flow, so a Blueprint that fetches twice gets one
	// object rather than two views of it. Matched by the flow it holds, not by id: after a reopen the
	// old wrapper carries the same id and the closed flow.
	for (const TWeakObjectPtr<UPatterFlow>& Weak : WrappedFlows)
		if (UPatterFlow* Wrapper = Weak.Get())
			if (Wrapper->Flow == F) return Wrapper;
	UPatterFlow* Flow = NewObject<UPatterFlow>(this);
	Flow->Init(this, FlowName, F);
	WrappedFlows.Add(Flow);
	return Flow;
}

void UPatterEngine::CloseFlow(const FString& FlowName)
{
	if (!Engine) return;
	if (!PatterCall::Try([&] { Engine->closeFlow(Std(FlowName)); })) return; // refused while a checkpoint is open
	RebindFlows(); // the flow is gone; its wrapper must stop pointing at a map entry that is not there
}

FString UPatterEngine::CaptureFlow(const FString& FlowName)
{
	if (!Engine) return FString();
	return PatterCall::Value([&] { return Ue(patter::serializeFlowState(Engine->captureFlow(Std(FlowName)))); }, FString());
}

UPatterFlow* UPatterEngine::RestoreFlow(const FString& FlowName, const FString& State)
{
	if (!Engine) return nullptr;
	if (!PatterCall::Try([&] { Engine->restoreFlow(Std(FlowName), patter::deserializeFlowState(Std(State))); })) return nullptr; // refused while a checkpoint is open
	return GetFlow(FlowName); // a fresh wrapper, held for re-binding as OpenFlow's is
}

void UPatterEngine::Reset()
{
	if (!Engine) return;
	if (!PatterCall::Try([&] { Engine->reset(); })) return; // refused while a checkpoint is open
	RebindFlows(); // every flow went with it
}

void UPatterEngine::Checkpoint()
{
	if (!Engine) return;
	PatterCall::Try([&] { OpenCheckpoint = std::make_shared<patter::Checkpoint>(Engine->checkpoint()); });
}

void UPatterEngine::Rollback()
{
	if (!Engine) return;
	// With none held, the core is handed an empty checkpoint, which it refuses as not the open one.
	const bool bRolledBack = PatterCall::Try([&]
	{
		Engine->rollback(OpenCheckpoint ? *OpenCheckpoint : patter::Checkpoint());
		OpenCheckpoint.reset();
	});
	if (!bRolledBack) return;
	RebindFlows(); // a flow opened inside the checkpoint is closed and gone: its wrapper reads as closed
}

void UPatterEngine::Commit()
{
	if (!Engine) return;
	PatterCall::Try([&]
	{
		Engine->commit(OpenCheckpoint ? *OpenCheckpoint : patter::Checkpoint());
		OpenCheckpoint.reset();
	});
}

bool UPatterEngine::InCheckpoint() const { return Engine && Engine->inCheckpoint(); }

void UPatterEngine::RebindFlows()
{
	WrappedFlows.RemoveAll([](const TWeakObjectPtr<UPatterFlow>& Weak) { return !Weak.IsValid(); });
	if (!Engine) // no core: nothing to point at, and a stale pointer is the thing we are here to avoid
	{
		for (const TWeakObjectPtr<UPatterFlow>& Weak : WrappedFlows)
			if (UPatterFlow* Wrapper = Weak.Get()) Wrapper->Rebind(nullptr);
		return;
	}
	for (const TWeakObjectPtr<UPatterFlow>& Weak : WrappedFlows)
		if (UPatterFlow* Wrapper = Weak.Get())
			Wrapper->Rebind(Engine->flowPtr(Std(Wrapper->Id())));
	// A wrapper whose flow did not survive (closed, reset, not in the save) is closed for good: it
	// leaves the list, so a later re-bind cannot revive it on the next flow opened under its name.
	WrappedFlows.RemoveAll([](const TWeakObjectPtr<UPatterFlow>& Weak) { return !Weak.IsValid() || Weak->IsClosed(); });
}

TArray<FString> UPatterEngine::GetPropertyFlags(const FString& Ref) const
{
	TArray<FString> Out;
	if (!Engine) return Out;
	const patter::PatterValue* V = Engine->getProperty(Std(Ref));
	if (V && V->isFlags()) for (const std::string& S : V->f) Out.Add(Ue(S));
	return Out;
}

FString UPatterEngine::SetPropertyFlags(const FString& Ref, const TArray<FString>& Values)
{
	std::vector<std::string> Flags;
	Flags.reserve(Values.Num());
	for (const FString& V : Values) Flags.push_back(Std(V));
	return Write([&] { Engine->setProperty(Std(Ref), patter::PatterValue::Flags(std::move(Flags))); });
}

TArray<FPatterLogEntry> UPatterEngine::Log() const
{
	TArray<FPatterLogEntry> Out;
	if (!Engine) return Out;
	for (const patter::LogEntry& E : Engine->log()) Out.Add(ToUeLogEntry(E));
	return Out;
}

void UPatterEngine::ClearLog()
{
	if (Engine) Engine->clearLog();
}

TArray<FPatterPropertyRow> UPatterEngine::ListProperties() const
{
	TArray<FPatterPropertyRow> Out;
	if (!Engine) return Out;
	for (const patter::PropertyRow& R : Engine->listProperties())
	{
		FPatterPropertyRow Row;
		Row.Path = Ue(R.path);
		Row.Name = Ue(R.name);
		Row.Type = ToUePropertyType(R.type);
		Row.Value = Ue(R.value.toDisplayString());
		Row.Default = Ue(R.defaultValue.toDisplayString());
		Row.bIsDefault = R.value.valueEquals(R.defaultValue);
		// optional on the shared row: absent and empty mean the same thing to a UI.
		if (R.values) for (const std::string& V : *R.values) Row.Values.Add(Ue(V));
		if (R.stages) for (const std::string& V : *R.stages) Row.Stages.Add(Ue(V));
		Row.bWritable = R.writable;
		Out.Add(Row);
	}
	return Out;
}

TArray<FPatterOutlineScene> UPatterEngine::GetOutline() const
{
	TArray<FPatterOutlineScene> Out;
	if (!Engine) return Out;
	for (const patter::OutlineScene& S : Engine->getOutline())
	{
		FPatterOutlineScene Scene;
		Scene.Id = Ue(S.id);
		Scene.GameId = Ue(S.gameId);
		Scene.Name = Ue(S.name);
		Scene.GameData = ToUeGameData(S.gameData);
		Scene.Extensions = ToUeExtensions(S.extensions);
		for (const std::string& T : S.tags) Scene.Tags.Add(Ue(T));
		for (const patter::OutlineBlock& B : S.blocks)
		{
			FPatterOutlineBlock Block;
			Block.Id = Ue(B.id);
			Block.GameId = Ue(B.gameId);
			Block.Name = Ue(B.name);
			Block.GameData = ToUeGameData(B.gameData);
			Block.Extensions = ToUeExtensions(B.extensions);
			for (const std::string& T : B.tags) Block.Tags.Add(Ue(T));
			for (const patter::OutlineNode& N : B.children) Block.RootIndices.Add(ToUeOutlineNode(N, Block.Nodes));
			Scene.Blocks.Add(Block);
		}
		Out.Add(Scene);
	}
	return Out;
}

TArray<FPatterFlatBeat> UPatterEngine::GetBeatSequence() const
{
	TArray<FPatterFlatBeat> Out;
	if (!Engine) return Out;
	for (const patter::FlatBeat& F : Engine->getBeatSequence())
	{
		FPatterFlatBeat Flat;
		Flat.SceneId = Ue(F.sceneId);
		Flat.BlockId = Ue(F.blockId);
		Flat.SnippetId = Ue(F.snippetId);
		Flat.Beat = ToUeBeat(F.beat);
		Out.Add(Flat);
	}
	return Out;
}

void UPatterEngine::RegisterForDebug(const FString& Label)
{
	FPatterDebug::Register(this, Label.IsEmpty() ? GetName() : Label);
}

void UPatterEngine::UnregisterForDebug()
{
	FPatterDebug::Unregister(this);
}

void UPatterEngine::BeginDestroy()
{
	FPatterDebug::Unregister(this);
	Super::BeginDestroy();
}
