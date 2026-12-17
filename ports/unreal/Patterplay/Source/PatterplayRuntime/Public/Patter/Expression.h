// A forwarding header, kept so a game that includes "Patter/Expression.h" keeps
// compiling. The evaluator is the shared kernel's (Expr/Expr.h) and the dialect
// is Dialect.h.
//
// New code should include Patter/Dialect.h (which brings in the evaluator it
// configures) directly.
#pragma once

#include "Patter/Ast.h"
#include "Patter/Dialect.h"
#include "Patter/Kernel.h"
