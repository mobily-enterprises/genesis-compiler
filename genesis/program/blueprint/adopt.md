# Adopt Genesis in an existing codebase

Adds Genesis's explanatory structure to code that already exists and returns
the prompt for describing that code without importing, moving, or replacing it.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- `src/index/init.js`
- Main: `src/index/prompt.js`
- `prompts/describe.txt`

## Public contract

`adoptProject()` and `genesis adopt [product guidance...]` preserve the existing
implementation, idempotently initialize the empty Blueprint, optional Stack,
Program directory, current project-format marker, Genesis workflow Agent Skills,
selected Stack skills, and project-local Codex and OpenCode guidance adapters,
then return a directly usable `describe` prompt. Optional guidance is included
in that prompt.
Repeating adoption preserves authored Genesis material, unmanaged or customized
skills, and source code. Existing non-current Genesis material is migrated
through the separate migration operation rather than reinterpreted by adoption.

The prompt lets an agent divide a large codebase inspection among subagents
when useful, but requires one coherent Blueprint and subsystem-oriented Program
plus explicit unresolved uncertainty. Genesis returns the prompt; it does not
start an agent.

## Implementation map

- `initializeProject()` — creates only missing Genesis material, synchronizes skills, and merges local hooks.
- `generateProjectPrompt()` — constructs the initial `describe` prompt.
