#include "AssetDefinition_PatterBundle.h"
#include "PatterBundle.h"

#define LOCTEXT_NAMESPACE "PatterplayEditor"

FText UAssetDefinition_PatterBundle::GetAssetDisplayName() const
{
	return LOCTEXT("PatterBundleAssetName", "Patter Bundle");
}

FLinearColor UAssetDefinition_PatterBundle::GetAssetColor() const
{
	return FLinearColor(FColor(64, 156, 140));
}

TSoftClassPtr<UObject> UAssetDefinition_PatterBundle::GetAssetClass() const
{
	return UPatterBundle::StaticClass();
}

#undef LOCTEXT_NAMESPACE
