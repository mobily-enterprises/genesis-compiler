# Initialize Genesis

Installs the small explanatory project structure and Codex integration without
selecting technology or replacing existing authored material.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/init.js`
- `src/index/blueprint.js`
- `src/index/engineering.js`
- `src/index/stack.js`
- `src/index/agent-skills.js`
- `src/index/codex-hooks.js`
- `src/index/code-index.js`

## Public contract

`initialize()` creates an empty `genesis/blueprint.md`, a default focused
`genesis/engineering.md`, an empty optional `genesis/stack.md`, the Genesis
workflow Agent Skills, selected Stack skills,
and the project-local Codex hooks while preserving authored files, unmanaged or
customized skills, and existing hooks. It also creates the derived Machine and
Program City files; with no selected technology, Machine City is explicitly
unconfigured while Program City remains usable. It selects no technology.
Repeating it is idempotent. It is the direct starting operation for a new
project and the initialization step reused by existing-project adoption.

## Implementation map

- `initializeProject()` — creates missing project files and delegates skill and hook installation.
- `syncProjectSkills()` — synchronizes only Genesis-owned skill copies.
- `installCodexHooks()` — merges Genesis lifecycle hooks into existing Codex configuration.
- `parseBlueprintSource()` — defines the small Blueprint structure used later.
- `parseEngineeringSource()` — defines the portable engineering selection structure.
- `buildProjectIndex()` — refreshes both replaceable City projections.
