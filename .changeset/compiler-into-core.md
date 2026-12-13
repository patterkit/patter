---
"@patterkit/core": minor
---

**The compiler is now part of this package.** Everything `@patterkit/compiler` exported (`exportBundle`,
`compileExpression`, `validateConditions`, the extension pass, and the rest) is exported from `@patterkit/core` under
the same names, so change the import and remove `@patterkit/compiler`, which isn't published any more. Nothing about
the compiler has changed, and a project compiles to the same bundle as before.
