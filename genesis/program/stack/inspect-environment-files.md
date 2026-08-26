# Inspect the Stack environment contract

Returns the effective environment-file projection declaration to a host without
returning supplied values or taking ownership of secrets.

## Sources

- `src/index.js`
- `src/index/contracts.js`
- `src/index/environment-files.js`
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
`genesis.environment.v2` contract with `ready`, `missing-inputs`, or
`unconfigured` status, its identity hash, selected components, public non-secret
`environmentDefaults`, resource declarations, value-free diagnostics, and
normalized project-relative environment files. Each default identifies its
name, value, and component sources; each file has an explicit format and source.

Every resource alternative maps consumer-defined semantic fields to concrete
environment names and exactly one alternative is preferred. Optional bindings
identify additional non-required values without changing readiness. Genesis
validates those declarations and can report which concrete inputs are absent,
but does not interpret the semantic fields or choose how a host provisions
them. It applies defaults beneath explicit host values when evaluating
resources and verification, but never returns supplied values, writes a
projection, stores a secret, or chooses which host values are included.

A project `## Environment files` section replaces component defaults,
including with `- Nothing.`. Without a project section, component declarations
compose and identical paths collapse. The concrete `jskit` component declares
the conventional `.env` dotenv projection.

## Implementation map

- `parseStackEnvironmentFileLines()` — parses and validates readable dotenv declarations.
- `composeStackEnvironmentFiles()` — applies project replacement or deterministic component composition.
- `parseStackEnvironmentDefaultLines()` — parses public non-secret component constants.
- `composeStackEnvironmentDefaults()` — collapses matching defaults and rejects conflicts.
- `parseStackResourceLines()` — validates semantic resource bindings and one preferred alternative.
- `withStackEnvironmentDefaults()` — applies defaults beneath explicit host values.
- `missingStackResources()` — checks the concrete names declared by each alternative without interpreting their semantics.
- `inspectProjectEnvironment()` — returns the normalized host contract without returning or writing values.
- `isCanonicalProjectWorkdir()` — provides the shared project-relative path boundary.
