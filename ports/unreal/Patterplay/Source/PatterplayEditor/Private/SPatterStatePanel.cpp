#include "SPatterStatePanel.h"

#include "PatterDebug.h"
#include "PatterDebugLink.h"
#include "PatterEngine.h"
#include "PatterTypes.h"

#include "Widgets/SBoxPanel.h"
#include "Widgets/Text/STextBlock.h"
#include "Widgets/Input/SCheckBox.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SComboBox.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Input/SNumericEntryBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "Widgets/Layout/SBox.h"
#include "Styling/CoreStyle.h"

#include "DesktopPlatformModule.h"
#include "Framework/Application/SlateApplication.h"
#include "Misc/FileHelper.h"
#include "Misc/MessageDialog.h"
#include "Patter/Save.h"

#define LOCTEXT_NAMESPACE "PatterStatePanel"

void SPatterStatePanel::Construct(const FArguments& InArgs)
{
	ChildSlot
	[
		SNew(SScrollBox)
		+ SScrollBox::Slot()
		[
			SAssignNew(Body, SVerticalBox)
		]
	];

	ChangedHandle = FPatterDebug::OnChanged().AddSP(this, &SPatterStatePanel::Rebuild);
	Rebuild();

	// Poll a few times a second: cheap Signature() check, only a real Rebuild() on a structural change.
	RegisterActiveTimer(0.25f, FWidgetActiveTimerDelegate::CreateSP(this, &SPatterStatePanel::OnRefresh));
}

SPatterStatePanel::~SPatterStatePanel()
{
	FPatterDebug::OnChanged().Remove(ChangedHandle);
}

EActiveTimerReturnType SPatterStatePanel::OnRefresh(double, float)
{
	if (Signature() != LastSignature)
	{
		Rebuild();
	}
	return EActiveTimerReturnType::Continue;
}

FString SPatterStatePanel::Signature() const
{
	FString S;
	for (const FPatterDebug::FEntry& E : FPatterDebug::List())
	{
		S += E.Label + TEXT("|");
		if (UPatterEngine* Engine = E.Engine.Get())
		{
			for (const FPatterPropertyRow& R : Engine->ListProperties())
			{
				S += R.Path + TEXT(",");
			}
		}
		S += TEXT(";");
	}
	return S;
}

void SPatterStatePanel::Rebuild()
{
	if (!Body.IsValid())
	{
		return;
	}
	Body->ClearChildren();
	EnumSources.Reset();
	LastSignature = Signature();

	AddLinkStatus();

	TArray<FPatterDebug::FEntry> Entries = FPatterDebug::List();
	if (Entries.Num() == 0)
	{
		Body->AddSlot().AutoHeight().Padding(10.f)
		[
			SNew(STextBlock)
			.AutoWrapText(true)
			.Text(LOCTEXT("NoEngines",
				"No live engines. In Play mode, call RegisterForDebug(\"label\") on your UPatterEngine "
				"(or FPatterDebug::Register) after creating it, and its @patter properties appear here."))
		];
		return;
	}

	for (const FPatterDebug::FEntry& E : Entries)
	{
		if (UPatterEngine* Engine = E.Engine.Get()) AddEngine(E.Label, E.Engine, Engine);
	}
}

/** The run's decisions: what the engine CHOSE, not what it produced. A step says which line
 *  played; this says why THAT line and not its siblings. Matches the Godot panel and the Unity
 *  window, and the Storylet Engine's before them. */
void SPatterStatePanel::BuildLog(UPatterEngine* Engine)
{
	Body->AddSlot().AutoHeight().Padding(10.f, 10.f, 10.f, 2.f)
	[
		SNew(STextBlock)
		.Text(LOCTEXT("LogSection", "Log (decisions)"))
		.ColorAndOpacity(FSlateColor::UseSubduedForeground())
	];

	const TArray<FPatterLogEntry> Entries = Engine->Log();
	if (Entries.Num() == 0)
	{
		Body->AddSlot().AutoHeight().Padding(16.f, 0.f, 10.f, 6.f)
		[
			SNew(STextBlock).Text(LOCTEXT("LogEmpty", "(empty - create the engine with logging on)"))
		];
		return;
	}

	for (const FPatterLogEntry& E : Entries)
	{
		Body->AddSlot().AutoHeight().Padding(14.f, 1.f, 10.f, 1.f)
		[
			SNew(STextBlock).Text(FText::FromString(FormatLogEntry(E)))
		];
	}
}

/** One line per entry. A `select` names the children it walked AND their verdicts, the losing
 *  one marked (x), because naming only the winner answers what happened and not why. */
FString SPatterStatePanel::FormatLogEntry(const FPatterLogEntry& E)
{
	FString Stamp = FString::Printf(TEXT("[%d] "), E.Seq);
	if (!E.Flow.IsEmpty()) Stamp += E.Flow + TEXT(" ");

	TArray<FString> Parts;
	for (const FPatterLogConsidered& C : E.Type == TEXT("choice") ? E.Options : E.Children)
		Parts.Add(C.bEligible ? C.Id : C.Id + (E.Type == TEXT("choice") ? TEXT(" (greyed)") : TEXT(" (x)")));
	const FString Joined = FString::Join(Parts, TEXT(", "));

	if (E.Type == TEXT("select"))
		return FString::Printf(TEXT("%sselect %s [%s]: %s -> %s"), *Stamp, *E.Group, *E.Selector,
			*Joined, E.Picked.IsEmpty() ? TEXT("(nothing)") : *E.Picked);
	if (E.Type == TEXT("choice"))
		return FString::Printf(TEXT("%schoice %s: %s"), *Stamp, *E.Group, *Joined);
	if (E.Type == TEXT("chose"))
		return FString::Printf(TEXT("%schose %s -> %s"), *Stamp, *E.Group, *E.Option);
	if (E.Type == TEXT("dry"))
		return FString::Printf(TEXT("%sdry %s (nothing takeable, no eligible fallback)"), *Stamp, *E.Group);
	if (E.Type == TEXT("jump"))
		return FString::Printf(TEXT("%sjump %s (%s)"), *Stamp, *E.To, *E.Mode);
	if (E.Type == TEXT("write"))
		return FString::Printf(TEXT("%swrite %s: %s -> %s"), *Stamp, *E.Target,
			E.bHasPrev ? *E.Prev : TEXT("<unset>"), *E.Value);
	if (E.Type == TEXT("diagnostic"))
		return FString::Printf(TEXT("%s%s on %s failed, played through: %s%s"), *Stamp, *E.Kind, *E.Node, *E.Message,
			E.Source.IsEmpty() ? TEXT("") : *FString::Printf(TEXT(" (%s)"), *E.Source));
	return Stamp + TEXT("(unknown)");
}

// The Live Link's state, above the engines. From inside a running game "the editor isn't listening" and "I
// never attached" look the same, and that's the first question a link's user asks.
void SPatterStatePanel::AddLinkStatus()
{
	TArray<TSharedPtr<FPatterDebugLink>> Links = FPatterDebug::Links();
	FString LinkText = TEXT("Live Link: not attached (FPatterDebug::RegisterLink)");
	if (Links.Num() > 0)
	{
		TArray<FString> Lines;
		for (const TSharedPtr<FPatterDebugLink>& L : Links)
		{
			Lines.Add(FString::Printf(TEXT("Live Link: %s - %s - build %s"), *L->State(), *L->Url(), *L->Build()));
		}
		LinkText = FString::Join(Lines, TEXT("\n"));
	}
	Body->AddSlot().AutoHeight().Padding(10.f, 10.f, 10.f, 2.f)
	[
		SNew(STextBlock).AutoWrapText(true).Text(FText::FromString(LinkText))
	];
}

// One live engine: its label, the Save State and Load State buttons (the tagged patter/save@0 envelope in a
// .patterstate file), its @patter properties, and its log.
void SPatterStatePanel::AddEngine(const FString& Label, TWeakObjectPtr<UPatterEngine> WeakEngine, UPatterEngine* Engine)
{
	Body->AddSlot().AutoHeight().Padding(10.f, 10.f, 10.f, 2.f)
	[
		SNew(STextBlock)
		.Text(FText::FromString(Label))
		.Font(FCoreStyle::GetDefaultFontStyle("Bold", 11))
	];
	Body->AddSlot().AutoHeight().Padding(10.f, 2.f, 10.f, 2.f)
	[
		SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth().Padding(0.f, 0.f, 6.f, 0.f)
		[
			SNew(SButton)
			.Text(LOCTEXT("SaveState", "Save State..."))
			.OnClicked_Lambda([WeakEngine]() { SPatterStatePanel::SaveStateToFile(WeakEngine.Get()); return FReply::Handled(); })
		]
		+ SHorizontalBox::Slot().AutoWidth()
		[
			SNew(SButton)
			.Text(LOCTEXT("LoadState", "Load State..."))
			.OnClicked_Lambda([WeakEngine]() { SPatterStatePanel::LoadStateFromFile(WeakEngine.Get()); return FReply::Handled(); })
		]
	];
	Body->AddSlot().AutoHeight().Padding(10.f, 0.f, 10.f, 4.f)
	[
		SNew(STextBlock)
		.Text(LOCTEXT("PatterSection", "@patter properties"))
		.ColorAndOpacity(FSlateColor::UseSubduedForeground())
	];

	TArray<FPatterPropertyRow> Rows = Engine->ListProperties();
	if (Rows.Num() == 0)
	{
		Body->AddSlot().AutoHeight().Padding(16.f, 0.f, 10.f, 6.f)
		[
			SNew(STextBlock).Text(LOCTEXT("None", "(none)"))
		];
		return;
	}
	for (const FPatterPropertyRow& Row : Rows)
	{
		Body->AddSlot().AutoHeight().Padding(14.f, 1.f, 10.f, 1.f)
		[
			BuildRow(Engine, Row)
		];
	}

	BuildLog(Engine);
}

// The editor for one property, by its type: a toggle, a number, a dropdown (an enum's values or a quality's
// stages), the flags, or a text field.
TSharedRef<SWidget> SPatterStatePanel::BuildEditor(TWeakObjectPtr<UPatterEngine> Engine, const FPatterPropertyRow& Row)
{
	const FString Ref = Row.Path;
	TSharedRef<SWidget> Editor = SNullWidget::NullWidget;

	switch (Row.Type)
	{
	case EPatterPropertyType::Boolean:
		Editor = SNew(SCheckBox)
			.IsChecked_Lambda([Engine, Ref]()
			{
				UPatterEngine* E = Engine.Get();
				return (E && E->GetPropertyBool(Ref)) ? ECheckBoxState::Checked : ECheckBoxState::Unchecked;
			})
			.OnCheckStateChanged_Lambda([Engine, Ref](ECheckBoxState State)
			{
				if (UPatterEngine* E = Engine.Get()) { E->SetPropertyBool(Ref, State == ECheckBoxState::Checked); }
			});
		break;

	case EPatterPropertyType::Number:
		Editor = SNew(SNumericEntryBox<double>)
			.AllowSpin(false)
			.Value_Lambda([Engine, Ref]() -> TOptional<double>
			{
				UPatterEngine* E = Engine.Get();
				return E ? TOptional<double>(E->GetPropertyNumber(Ref)) : TOptional<double>();
			})
			.OnValueCommitted_Lambda([Engine, Ref](double NewValue, ETextCommit::Type)
			{
				if (UPatterEngine* E = Engine.Get()) { E->SetPropertyNumber(Ref, NewValue); }
			});
		break;

	case EPatterPropertyType::Enum:
	case EPatterPropertyType::Quality: // a stage edits as a dropdown of its ladder
	{
		TSharedRef<TArray<TSharedPtr<FString>>> Options = MakeShared<TArray<TSharedPtr<FString>>>();
		const TArray<FString>& Choices =
			Row.Type == EPatterPropertyType::Quality ? Row.Stages : Row.Values;
		for (const FString& V : Choices) { Options->Add(MakeShared<FString>(V)); }
		EnumSources.Add(Options);

		TSharedPtr<FString> Initial;
		if (UPatterEngine* E = Engine.Get())
		{
			const FString Cur = E->GetPropertyString(Ref);
			for (const TSharedPtr<FString>& O : *Options) { if (*O == Cur) { Initial = O; break; } }
		}

		Editor = SNew(SComboBox<TSharedPtr<FString>>)
			.OptionsSource(&(*Options))
			.InitiallySelectedItem(Initial)
			.OnGenerateWidget_Lambda([](TSharedPtr<FString> In)
			{
				return SNew(STextBlock).Text(FText::FromString(In.IsValid() ? *In : FString()));
			})
			.OnSelectionChanged_Lambda([Engine, Ref](TSharedPtr<FString> In, ESelectInfo::Type)
			{
				if (In.IsValid()) { if (UPatterEngine* E = Engine.Get()) { E->SetPropertyString(Ref, *In); } }
			})
			[
				SNew(STextBlock).Text_Lambda([Engine, Ref]()
				{
					UPatterEngine* E = Engine.Get();
					return FText::FromString(E ? E->GetPropertyString(Ref) : FString());
				})
			];
		break;
	}

	case EPatterPropertyType::Flags:
		Editor = SNew(SEditableTextBox)
			.HintText(LOCTEXT("FlagsHint", "comma, separated"))
			.Text_Lambda([Engine, Ref]()
			{
				UPatterEngine* E = Engine.Get();
				return E ? FText::FromString(FString::Join(E->GetPropertyFlags(Ref), TEXT(", "))) : FText::GetEmpty();
			})
			.OnTextCommitted_Lambda([Engine, Ref](const FText& Text, ETextCommit::Type)
			{
				UPatterEngine* E = Engine.Get();
				if (!E) { return; }
				TArray<FString> Parts;
				Text.ToString().ParseIntoArray(Parts, TEXT(","), true);
				for (FString& P : Parts) { P.TrimStartAndEndInline(); }
				Parts.RemoveAll([](const FString& S) { return S.IsEmpty(); });
				E->SetPropertyFlags(Ref, Parts);
			});
		break;

	default: // String (and any unrecognised type) -> a text field.
		Editor = SNew(SEditableTextBox)
			.Text_Lambda([Engine, Ref]()
			{
				UPatterEngine* E = Engine.Get();
				return E ? FText::FromString(E->GetPropertyString(Ref)) : FText::GetEmpty();
			})
			.OnTextCommitted_Lambda([Engine, Ref](const FText& Text, ETextCommit::Type)
			{
				if (UPatterEngine* E = Engine.Get()) { E->SetPropertyString(Ref, Text.ToString()); }
			});
		break;
	}
	return Editor;
}

TSharedRef<SWidget> SPatterStatePanel::BuildRow(TWeakObjectPtr<UPatterEngine> Engine, const FPatterPropertyRow& Row)
{
	const FString Ref = Row.Path;
	const FString DefaultStr = Row.Default;

	TSharedRef<SWidget> Editor = BuildEditor(Engine, Row);

	const EPatterPropertyType Type = Row.Type;
	auto ResetToDefault = [Engine, Ref, DefaultStr, Type]()
	{
		UPatterEngine* E = Engine.Get();
		if (!E) { return FReply::Handled(); }
		switch (Type)
		{
		case EPatterPropertyType::Boolean: E->SetPropertyBool(Ref, DefaultStr == TEXT("true")); break;
		case EPatterPropertyType::Number:  E->SetPropertyNumber(Ref, FCString::Atof(*DefaultStr)); break;
		case EPatterPropertyType::Flags:
		{
			TArray<FString> Parts;
			DefaultStr.ParseIntoArray(Parts, TEXT(","), true);
			E->SetPropertyFlags(Ref, Parts);
			break;
		}
		default: E->SetPropertyString(Ref, DefaultStr); break; // String + Enum
		}
		return FReply::Handled();
	};

	return SNew(SHorizontalBox)
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0.f, 0.f, 8.f, 0.f)
		[
			SNew(SBox).WidthOverride(150.f)
			[
				SNew(STextBlock).Text(FText::FromString(Ref)).ToolTipText(FText::FromString(Ref))
			]
		]
		+ SHorizontalBox::Slot().FillWidth(1.f).VAlign(VAlign_Center)
		[
			Editor
		]
		+ SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(6.f, 0.f, 0.f, 0.f)
		[
			SNew(SButton)
			.ToolTipText(LOCTEXT("ResetTip", "Reset to default"))
			.IsEnabled_Lambda([Engine, Ref, DefaultStr]()
			{
				UPatterEngine* E = Engine.Get();
				return E && E->GetPropertyString(Ref) != DefaultStr;
			})
			.OnClicked_Lambda(ResetToDefault)
			[
				SNew(STextBlock).Text(FText::FromString(TEXT("↺"))) // circular reset arrow
			]
		];
}

void SPatterStatePanel::SaveStateToFile(UPatterEngine* Engine)
{
	if (!Engine || !Engine->Raw()) return;
	IDesktopPlatform* Desktop = FDesktopPlatformModule::Get();
	if (!Desktop) return;
	TArray<FString> Files;
	const void* Parent = FSlateApplication::Get().FindBestParentWindowHandleForDialogs(nullptr);
	if (!Desktop->SaveFileDialog(Parent, TEXT("Save Patter State"), FPaths::ProjectSavedDir(), TEXT("save.patterstate"),
	                             TEXT("Patter state (*.patterstate)|*.patterstate"), EFileDialogFlags::None, Files) || Files.Num() == 0)
	{
		return;
	}
	const std::string Json = patter::serializeState(*Engine->Raw());
	FFileHelper::SaveStringToFile(FString(UTF8_TO_TCHAR(Json.c_str())), *Files[0],
	                              FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM);
}

void SPatterStatePanel::LoadStateFromFile(UPatterEngine* Engine)
{
	if (!Engine || !Engine->Raw()) return;
	IDesktopPlatform* Desktop = FDesktopPlatformModule::Get();
	if (!Desktop) return;
	TArray<FString> Files;
	const void* Parent = FSlateApplication::Get().FindBestParentWindowHandleForDialogs(nullptr);
	if (!Desktop->OpenFileDialog(Parent, TEXT("Load Patter State"), FPaths::ProjectSavedDir(), TEXT(""),
	                             TEXT("Patter state (*.patterstate)|*.patterstate"), EFileDialogFlags::None, Files) || Files.Num() == 0)
	{
		return;
	}
	FString Text;
	if (!FFileHelper::LoadFileToString(Text, *Files[0]))
	{
		FMessageDialog::Open(EAppMsgType::Ok, LOCTEXT("LoadReadFail", "Could not read the state file."));
		return;
	}
	try
	{
		patter::deserializeState(*Engine->Raw(), std::string(TCHAR_TO_UTF8(*Text)));
		// The load rebuilt the engine's flows, so every UPatterFlow the game holds points at an old one.
		// Re-bind them by id, as UPatterSave::DeserializeState does; without it the game's flows all read
		// as closed after a load from this panel.
		Engine->RebindFlows();
	}
	catch (const std::exception& Err)
	{
		FMessageDialog::Open(EAppMsgType::Ok,
			FText::Format(LOCTEXT("LoadParseFail", "Not a valid Patter state file: {0}"),
			              FText::FromString(UTF8_TO_TCHAR(Err.what()))));
	}
}

#undef LOCTEXT_NAMESPACE
