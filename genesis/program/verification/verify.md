# Verify the project

Runs the concrete checks selected for the project and records exactly what
passed.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/verification.js`
- `src/index/project-state.js`
- `src/index/process.js`
- `src/index/stack-preflight.js`

## Public contract

`verify()` reports missing Stack-declared environment inputs before execution,
then runs every declared command directly without a shell. Only a complete
successful run writes `.genesis/verification.json` for the exact code, Stack,
and commands; a failed run clears prior passing evidence. The Stack identity
covers selected components and concrete resource, Workspace setup, Launch, and
command contracts, not Description, Guidance, Deslop, or Agent Skill prose.

## Implementation map

- `missingStackResources()` — checks generic alternatives declared by Stack data.
- `runProcess()` — executes one bounded command without a shell.
- `writeVerification()` — atomically records passing evidence.
