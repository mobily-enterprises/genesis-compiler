# Verify the project

Runs the concrete checks selected for the project and records exactly what
passed.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/verification.js`
- `src/index/project-state.js`
- `src/index/process.js`
- `src/index/stack-environment-defaults.js`
- `src/index/stack-preflight.js`

## Public contract

`verify()` applies public Stack defaults beneath explicit environment values,
reports missing Stack-declared inputs, then runs every Genesis-owned
Verification command directly without a shell. Only a complete successful run
writes `.genesis/verification.json` for the exact code, Stack, and commands; a
failed run clears prior passing evidence. The Stack identity covers selected
components, declarations, Verification commands, and opaque consumer sections,
not Description, Guidance, Adoption, Post-change, Deslop, or Agent Skill prose.

`inspectVerification()` returns the same declared commands, each `{ label, argv }`
in order, and the Stack identity `verify()` records with them, from one Stack
read under the `genesis.verification-inspection.v1` contract. It runs, writes
and checks nothing, so a host can recognise a declared check without composing
a prompt or indexing the codebase.

## Implementation map

- `missingStackResources()` — checks generic alternatives declared by Stack data.
- `withStackEnvironmentDefaults()` — resolves public defaults beneath explicit environment values.
- `runProcess()` — executes one bounded command without a shell.
- `writeVerification()` — atomically records passing evidence.
- `inspectProjectVerification()` — the declared commands and Stack identity, without running them.
