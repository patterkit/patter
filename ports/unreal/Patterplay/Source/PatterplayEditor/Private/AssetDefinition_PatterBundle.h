// What the Content Browser knows about a Patter bundle: its name, its colour, and that it's an imported
// asset. The last is what shows the Imported Asset commands (Reimport, Reimport With New File, Open Source
// Location) on its menu, and lets the editor reimport it when its .patterc changes on disk. The reimport
// itself is UPatterBundleFactory's.
#pragma once

#include "AssetDefinitionDefault.h"
#include "AssetDefinition_PatterBundle.generated.h"

UCLASS()
class UAssetDefinition_PatterBundle : public UAssetDefinitionDefault
{
	GENERATED_BODY()

public:
	virtual FText GetAssetDisplayName() const override;
	virtual FLinearColor GetAssetColor() const override;
	virtual TSoftClassPtr<UObject> GetAssetClass() const override;
	virtual bool CanImport() const override { return true; }
};
