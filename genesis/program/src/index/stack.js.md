# Stack selection

Source: `src/index/stack.js`
Subsystem: `src/index`

Resolves the project's selected technology components into prompt guidance,
resource declarations, cleanup advice, and verification commands.

## Public contract

`addStackPieces()` stores selected component ids and their dependency closure in
`genesis/stack.md`. `readStack()` validates that file against the installed
catalog and returns the resolved Stack. Project verification commands replace
component defaults; technology-specific behavior remains in Stack-piece data.
