using UnrealBuildTool;

public class PatterplayEditor : ModuleRules
{
	public PatterplayEditor(ReadOnlyTargetRules Target) : base(Target)
	{
		// The state panel's Load path parses save JSON via the std core, which reports foreign
		// blobs with std::runtime_error (Patter/Save.h) - same setting as the runtime module.
		bEnableExceptions = true;

		PCHUsage = ModuleRules.PCHUsageMode.UseExplicitOrSharedPCHs;
		IncludeOrderVersion = EngineIncludeOrderVersion.Latest;

		PublicDependencyModuleNames.AddRange(new string[]
		{
			"Core",
			"CoreUObject",
			"Engine",
			"UnrealEd",
			"PatterplayRuntime",
		});

		PrivateDependencyModuleNames.AddRange(new string[]
		{
			"Slate",
			"SlateCore",
			"InputCore",
			"WorkspaceMenuStructure",
			"PropertyEditor",    // the bundle inspector's details customisation
			"DesktopPlatform",   // native Save/Load file dialogs on the state panel
			"AssetDefinition",   // the bundle's Content Browser type: name, colour, and the Reimport commands
			"AssetTools",        // the import test checks the type the Content Browser's menu sees
		});
	}
}
