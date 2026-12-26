# Verify the project

Runs the concrete checks selected for the project and records exactly what
passed.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/verification.js`
- `src/index/project-state.js`
- `src/index/project-files.js`
- `src/index/process.js`
- `src/index/stack-environment-defaults.js`
- `src/index/stack-preflight.js`

## Public contract

`verify()` applies public Stack defaults beneath explicit environment values,
reports missing Stack-declared inputs, then runs every Genesis-owned
Verification command directly without a shell. Only a complete successful run
writes `.genesis/verification.json` for the exact code, Stack, and commands; a
failed run clears prior passing evidence. The code is identified before the
first command and again after the last: when it changed meanwhile (another
agent's edit, or a command writing files Git sees), the run passes but records
no evidence and reports `VERIFICATION_CODE_CHANGED`. The Stack identity covers selected
components, declarations, Verification commands, and opaque consumer sections,
not Description, Guidance, Adoption, Post-change, Deslop, or Agent Skill prose.
The code identity names each of the project's own Git-visible files by its Git
object id and mode: Git answers for every file its status shows unchanged
without reading it, and `git hash-object` names a changed or untracked file as
Git would store it, so recording or checking evidence reads only the files
changed since the last commit or staging, and staging or committing verified
code keeps it verified. Evidence an older Genesis recorded by content hashes
(`schemaVersion` 1) reads as stale, never malformed, until verification runs
again. The evidence file is read only as a regular file (a FIFO or link there
reads as `invalid`), and it is a local record, not an attestation: anyone who can
write the worktree can write a matching one.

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
- `gitVisibleFileIdentities()` — names each Git-visible file by its Git object id, reading only the files Git does not know unchanged.
- `inspectProjectVerification()` — the declared commands and Stack identity, without running them.
