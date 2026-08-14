# Initialize Genesis

Installs the small explanatory project structure and Codex integration without
selecting technology or replacing existing authored material.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/init.js`
- `src/index/blueprint.js`
- `src/index/stack.js`
- `src/index/codex-hooks.js`

## Public contract

`initialize()` creates an empty `genesis/blueprint.md`, an empty optional
`genesis/stack.md`, and the project-local Codex hooks while preserving every
existing file and existing hook. It selects no technology. Repeating it is
idempotent. It is the direct starting operation for a new project and the
initialization step reused by existing-project adoption.

## Implementation map

- `initializeProject()` — creates missing project files and delegates hook installation.
- `installCodexHooks()` — merges Genesis lifecycle hooks into existing Codex configuration.
- `parseBlueprintSource()` — defines the small Blueprint structure used later.
