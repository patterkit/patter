---
"@patterkit/model": minor
---

**The Patter dialect is now part of this package.** Everything `@patterkit/dialect` exported (the dialect itself,
`buildSchema`, `interpolate`, `stripCaptions`, `splitRef`, and the rest) is exported from `@patterkit/model` under the
same names, so change the import and remove `@patterkit/dialect`, which isn't published any more. Nothing about the
dialect has changed.
