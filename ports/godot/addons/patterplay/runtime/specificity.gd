# PatterSpecificity: this addon's name for the shared Best-match scorer, vendored beside it as
# expr/expr_specificity.gd (the shared source declares no class_name).
class_name PatterSpecificity

const Impl := preload("expr/expr_specificity.gd")

## Score `node` via `eval_truthy` (a Callable(node Array) -> bool that must
## never raise; an erroring condition counts as false). Root polarity defaults
## to true (production only scores conditions already known eligible).
static func matched_specificity(node: Array, eval_truthy: Callable, want: bool = true) -> int:
	return Impl.matched_specificity(node, eval_truthy, want)
