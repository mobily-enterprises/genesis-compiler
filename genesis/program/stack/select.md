# Select Stack components

Records the technology guidance and checks that apply to the current project.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/stack.js`
- `src/index/stack-composition.js`
- `src/index/stack-command.js`
- `src/index/stack-environment-defaults.js`
- `src/index/stack-workspace-setup.js`
- `src/index/stack-process.js`
- `src/index/stack-piece.js`
- `src/index/agent-skills.js`
- `src/index/code-index.js`

## Public contract

`addStack()` selects requested components and their dependency closure in
`genesis/stack.md` without discarding project verification commands or its
optional Workspace setup and Launch contracts or matching customization files.
Unknown, cyclic, or conflicting selections fail with a concrete diagnostic. The
CLI exposes the operation as `genesis stack add`. A matching
`genesis/stack/<component>.md` may add to or override only the selected
component's Description, Guidance, and Deslop prose. Selection also synchronizes
the complete authoritative Agent Skill directories declared by selected pieces;
unmanaged and locally customized project skills are preserved. Selection also
refreshes both derived City files so newly selected structural indexers become
available immediately.

## Implementation map

- `resolveStackPieces()` — computes dependency closure and detects conflicts.
- `parseStackCommandLines()` — validates shell-free verification command data.
- `composeStackEnvironmentDefaults()` — composes public integration constants and rejects conflicts.
- `parseStackWorkspaceSetupLines()` — validates ordered shell-free preparation steps and optional project-relative readiness markers.
- `composeStackWorkspaceSetup()` — applies the project override or reports competing component defaults without merging them.
- `parseStackLaunchLines()` — validates readable Launch targets, argument tokens, and optional Preview identity capabilities.
- `parseStackPieceCustomizationSource()` — reads the bounded Add and Override Markdown sections.
- `readStack()` — resolves and composes the stored selection, executable contracts, public environment defaults, and effective prose without hashing prose as evidence.
- `syncProjectSkills()` — updates only the selected skill copies Genesis owns.
- `buildProjectIndex()` — applies the selected indexer set to the derived City projections.
