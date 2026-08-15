# Verify the project

Runs the concrete checks selected for the project and records exactly what
passed.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/verification.js`
- `src/index/project-state.js`
- `src/index/process.js`
- `src/index/stack-environment-defaults.js`
- `src/index/stack-preflight.js`
- `src/index/workspace-setup.js`

## Public contract

`verify()` first observes the selected technology's Workspace setup readiness.
A missing declared project marker returns `unconfigured` without evaluating
later resources or running a command; a conflicting setup contract is blocked.
Once the workspace exists, verification applies public Stack defaults beneath
explicit environment values, reports missing Stack-declared inputs, then runs
every declared command directly without a shell. Only a complete successful run
writes `.genesis/verification.json` for the exact code, Stack, and commands; a
failed run clears prior passing evidence. The Stack identity covers selected
components and concrete environment defaults, resource, Workspace setup,
Launch, and command contracts, not Description, Guidance, Deslop, or Agent
Skill prose.

## Implementation map

- `missingStackResources()` — checks generic alternatives declared by Stack data.
- `inspectWorkspaceSetupForStack()` — shares readiness semantics with hosts before verification.
- `withStackEnvironmentDefaults()` — resolves public defaults beneath explicit environment values.
- `runProcess()` — executes one bounded command without a shell.
- `writeVerification()` — atomically records passing evidence.
