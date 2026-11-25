# Inspect the Stack environment contract

Returns the effective environment-file projection declaration to a host without
returning supplied values or taking ownership of secrets.

## Sources

- `src/index.js`
- `src/index/contracts.js`
- Main: `src/index/environment-files.js`
- `src/index/git.js`
- `src/index/stack.js`
- `src/index/stack-environment-defaults.js`
- `src/index/stack-environment-files.js`
- `src/index/stack-piece.js`
- `src/index/stack-preflight.js`
- `src/index/stack-process.js`
- `packages/genesis-stack/stacks/pieces/jskit.md`
- `packages/genesis-stack/stacks/pieces/jskit-mysql.md`
- `packages/genesis-stack/stacks/pieces/jskit-postgresql.md`

## Public contract

`inspectEnvironment()` reads the effective Stack and returns the
`genesis.environment.v2` contract with `ready`, `missing-inputs`, `unknown`, or
`unconfigured` status. It checks the declared resources' inputs against the
`environment` its caller passes as the Env the project's commands receive
(`stackResourceInputs()`); Genesis's own process environment is not that Env, so
without one a Stack that declares resources is `unknown`, with no diagnostics,
never `missing-inputs`. The CLI's `inspect environment` passes its own shell's
Env. The contract carries its identity hash, selected components, public non-secret
`environmentDefaults`, resource declarations, value-free diagnostics, and
normalized project-relative environment files. Each default identifies its
name and value; each file has an explicit format and project source. It reads
the enclosing Git repository by default; `rootMode: "directory"` reads an
explicit absolute directory without Git, with the Stack-section rules.

Every resource alternative maps consumer-defined semantic fields to concrete
environment names and exactly one alternative is preferred. Optional bindings
identify additional non-required values without changing readiness. Genesis
validates those declarations and can report which concrete inputs are absent,
but does not interpret the semantic fields or choose how a host provisions
them. It applies defaults beneath explicit host values when evaluating
resources and verification, but never returns supplied values, writes a
projection, stores a secret, or chooses which host values are included.

Component resource, default, and file declarations are proposals composed only
while a Stack selection or legacy migration materializes them. Ordinary reads
use the resulting project sections, including an explicit `- Nothing.`. The
concrete `jskit` component proposes the conventional `.env` dotenv projection.

## Implementation map

- `parseStackEnvironmentFileLines()` — parses and validates readable dotenv declarations.
- `composeStackEnvironmentFiles()` — deterministically composes component proposals during materialization.
- `parseStackEnvironmentDefaultLines()` — parses public non-secret component constants.
- `composeStackEnvironmentDefaults()` — collapses matching proposed defaults and rejects conflicts during materialization.
- `parseStackResourceLines()` — validates semantic resource bindings and one preferred alternative.
- `withStackEnvironmentDefaults()` — applies defaults beneath explicit host values.
- `missingStackResources()` — checks the concrete names declared by each alternative without interpreting their semantics.
- `stackResourceInputs()` — checks the declared inputs against the caller's Env with defaults beneath, or reports them unknown without one; prompts, `check()` and this inspection share it.
- `inspectProjectEnvironment()` — returns the normalized host contract without returning or writing values.
- `isCanonicalProjectWorkdir()` — provides the shared project-relative path boundary.
