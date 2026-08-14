# Select Stack components

Records the technology guidance and checks that apply to the current project.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/stack.js`
- `src/index/stack-composition.js`
- `src/index/stack-command.js`
- `src/index/stack-piece.js`
- `src/index/agent-skills.js`
- `src/index/code-index.js`

## Public contract

`addStack()` selects requested components and their dependency closure in
`genesis/stack.md` without discarding project verification commands or its
optional Launch contract. Unknown, cyclic, or conflicting selections fail with
a concrete diagnostic. The CLI exposes the operation as `genesis stack add`. A
matching `genesis/stack/<component>.md` may add to or override only the selected
component's Description and Deslop guidance. Selection also synchronizes the
complete authoritative Agent Skill directories declared by selected pieces;
unmanaged and locally customized project skills are preserved. Selection also
refreshes both derived City files so newly selected structural indexers become
available immediately.

## Implementation map

- `resolveStackPieces()` — computes dependency closure and detects conflicts.
- `parseStackCommandLines()` — validates shell-free verification command data.
- `parseStackLaunchLines()` — validates declarative launch targets and argument arrays.
- `parseStackPieceCustomizationSource()` — reads the bounded Add and Override Markdown sections.
- `readStack()` — resolves the stored selection for prompt, check, and verify.
- `syncProjectSkills()` — updates only the selected skill copies Genesis owns.
- `buildProjectIndex()` — applies the selected indexer set to the derived City projections.
