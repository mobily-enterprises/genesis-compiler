# Inspect Stack environment files

Returns the effective environment-file projection declaration to a host without
returning supplied values or taking ownership of secrets.

## Sources

- `src/index.js`
- `src/index/environment-files.js`
- `src/index/stack.js`
- `src/index/stack-environment-defaults.js`
- `src/index/stack-environment-files.js`
- `src/index/stack-piece.js`
- `src/index/stack-process.js`
- `packages/genesis-stack/stacks/pieces/jskit.md`

## Public contract

`inspectEnvironment()` reads the effective Stack and returns `ready`,
`missing-inputs`, or `unconfigured` with its identity hash, selected components,
public non-secret `environmentDefaults`, resource declarations, value-free diagnostics, and
normalized project-relative environment files. Each default identifies its
name, value, and component sources; each file has an explicit format and source.
Genesis applies defaults beneath explicit host values when evaluating resources
and verification, but never returns supplied values, writes a projection,
stores a secret, or chooses which host values are included.

A project `## Environment files` section replaces component defaults,
including with `- Nothing.`. Without a project section, component declarations
compose and identical paths collapse. The concrete `jskit` component declares
the conventional `.env` dotenv projection.

## Implementation map

- `parseStackEnvironmentFileLines()` — parses and validates readable dotenv declarations.
- `composeStackEnvironmentFiles()` — applies project replacement or deterministic component composition.
- `parseStackEnvironmentDefaultLines()` — parses public non-secret component constants.
- `composeStackEnvironmentDefaults()` — collapses matching defaults and rejects conflicts.
- `withStackEnvironmentDefaults()` — applies defaults beneath explicit host values.
- `inspectProjectEnvironment()` — returns the normalized host contract without returning or writing values.
- `isCanonicalProjectWorkdir()` — provides the shared project-relative path boundary.
