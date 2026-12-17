// Calling into the std core from the UObject layer. Blueprint can't catch what the core throws, so each call
// is made here: a throw is logged ("Patterplay: <message>") and turned into a fallback value, a false, or a
// refusal string the caller returns.
#pragma once

#include "CoreMinimal.h"
#include "PatterLog.h"

#include <exception>
#include <type_traits>

namespace PatterCall
{
	/** Run `Call`; on a throw, log it and return false. */
	template <typename TCall>
	bool Try(TCall&& Call)
	{
		try { Call(); return true; }
		catch (const std::exception& Ex)
		{
			UE_LOG(LogPatterplay, Error, TEXT("Patterplay: %s"), UTF8_TO_TCHAR(Ex.what()));
			return false;
		}
	}

	/** Return what `Call` returns; on a throw, log it and return `Fallback`. */
	template <typename TCall>
	std::invoke_result_t<TCall&> Value(TCall&& Call, std::invoke_result_t<TCall&> Fallback)
	{
		try { return Call(); }
		catch (const std::exception& Ex)
		{
			UE_LOG(LogPatterplay, Error, TEXT("Patterplay: %s"), UTF8_TO_TCHAR(Ex.what()));
			return Fallback;
		}
	}

	/** Run `Call`; return the refusal (the core's message, logged) when it throws, else an empty string. */
	template <typename TCall>
	FString Refusal(TCall&& Call)
	{
		try { Call(); return FString(); }
		catch (const std::exception& Ex)
		{
			const FString Message = UTF8_TO_TCHAR(Ex.what());
			UE_LOG(LogPatterplay, Error, TEXT("Patterplay: %s"), *Message);
			return Message;
		}
	}
}
