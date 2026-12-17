// mulberry32 - the seeded PRNG behind random() / shuffle. The algorithm is the
// SHARED source, vendored from expr/ports/unreal/Mulberry32.h to
// Expr/Mulberry32.h beside this; it is the kernel's, named in `patter` by Kernel.h.
//
// The state is reached through state() / setState() rather than a public field, as
// the JS `state()` spells it.
#pragma once

#include "Patter/Kernel.h"   // the shared PRNG, Expr/Mulberry32.h, and its names in `patter`
