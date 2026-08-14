# Select Stack components

Records the technology guidance and checks that apply to the current project.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/stack.js`
- `src/index/stack-composition.js`
- `src/index/stack-command.js`
- `src/index/stack-piece.js`

## Public contract

`addStack()` selects requested components and their dependency closure in
`genesis/stack.md` without discarding project verification commands. Unknown,
cyclic, or conflicting selections fail with a concrete diagnostic. The CLI
exposes the operation as `genesis stack add`. A matching
`genesis/stack/<component>.md` may add to or override only the selected
component's Description and Deslop guidance.

## Implementation map

- `resolveStackPieces()` — computes dependency closure and detects conflicts.
- `parseStackCommandLines()` — validates shell-free verification command data.
- `parseStackPieceCustomizationSource()` — reads the bounded Add and Override Markdown sections.
- `readStack()` — resolves the stored selection for prompt, check, and verify.
