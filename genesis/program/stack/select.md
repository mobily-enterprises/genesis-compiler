# Select Stack components

Records the technology guidance and checks that apply to the current project.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/stack.js`
- `src/index/stack-composition.js`
- `src/index/stack-command.js`

## Public contract

`addStack()` selects requested components and their dependency closure in
`genesis/stack.md` without discarding project verification commands. Unknown,
cyclic, or conflicting selections fail with a concrete diagnostic. The CLI
exposes the operation as `genesis stack add`.

## Implementation map

- `resolveStackPieces()` — computes dependency closure and detects conflicts.
- `parseStackCommandLines()` — validates shell-free verification command data.
- `readStack()` — resolves the stored selection for prompt, check, and verify.
