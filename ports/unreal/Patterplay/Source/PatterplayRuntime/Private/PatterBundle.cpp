#include "PatterBundle.h"
#include "PatterBundleLoader.h"
#include "PatterLog.h"
#include "Patter/Bundle.h"
#include "UObject/Package.h" // GetTransientPackage() - not transitively available in the Game target
#include "UObject/AssetRegistryTagsContext.h" // FAssetRegistryTagsContext - the Game target has no AssetImportData.h to bring it in
#if WITH_EDITORONLY_DATA
#include "EditorFramework/AssetImportData.h"
#endif

UPatterBundle* UPatterBundle::LoadFromString(const FString& InJson)
{
	UPatterBundle* B = NewObject<UPatterBundle>(GetTransientPackage());
	B->Json = InJson;
	return B->Parse() ? B : nullptr;
}

bool UPatterBundle::Parse()
{
	TPimplPtr<patter::Bundle> NewBundle = MakePimpl<patter::Bundle>();
	FString Error;
	if (!PatterLoadBundle(Json, *NewBundle, Error))
	{
		UE_LOG(LogPatterplay, Error, TEXT("Patterplay: failed to parse bundle - %s"), *Error);
		// Kept on the asset as well as logged: the details panel shows it, so a bad export is
		// diagnosed where somebody is looking rather than in a log they have to think to open.
		LoadError = Error;
		return false;
	}
	LoadError.Empty();
	Bundle = MoveTemp(NewBundle);
	return true;
}

bool UPatterBundle::DeclaresWorld() const
{
	const patter::Bundle* B = Raw();
	if (!B || !B->scopeRegistry.present) return false;
	for (const auto& Scope : B->scopeRegistry.scopes)
		if (Scope.token == "world") return true;
	return false;
}

void UPatterBundle::PostInitProperties()
{
#if WITH_EDITORONLY_DATA
	if (!HasAnyFlags(RF_ClassDefaultObject))
	{
		AssetImportData = NewObject<UAssetImportData>(this, TEXT("AssetImportData"));
	}
#endif
	Super::PostInitProperties();
}

void UPatterBundle::GetAssetRegistryTags(FAssetRegistryTagsContext Context) const
{
	Super::GetAssetRegistryTags(Context);
#if WITH_EDITORONLY_DATA
	if (AssetImportData)
	{
		Context.AddTag(FAssetRegistryTag(SourceFileTagName(), AssetImportData->GetSourceData().ToJson(),
			FAssetRegistryTag::TT_Hidden));
	}
#endif
}

void UPatterBundle::PostLoad()
{
	Super::PostLoad();
	if (!Json.IsEmpty()) Parse();
}
