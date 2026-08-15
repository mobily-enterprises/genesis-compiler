# Inspect Stack launch targets

Returns exact declarative launch data to a host without taking ownership of
execution.

## Sources

- `src/index.js`
- `src/index/launch.js`
- `src/index/stack.js`
- `src/index/stack-environment-defaults.js`
- `src/index/stack-launch.js`
- `src/index/stack-process.js`
- `src/index/stack-preflight.js`
- `stacks/pieces/jskit.md`
- `stacks/pieces/nodejs.md`
- `stacks/pieces/php.md`

## Public contract

`inspectLaunch()` reads the selected Stack and returns `ready`, `blocked`, or
`unconfigured` with its identity hash, selected components, abstract runtime
requirements, public environment defaults, resource declarations and
diagnostics, and normalized launch targets. It inspects supplied environment
values but never returns them. Each
target contains argument arrays, a project-relative working directory, an
optional preferred port, an application path, and exactly one final server
step. A target may also expose a normalized application-owned preview identity
command capability: its project-owned command argv, protocol, supported
identity types, optional environment variable names, runtimes, and timeout.
Genesis never reads or returns a value for those names. Genesis does not choose
a runtime, reserve a port, start or monitor a process, decide readiness, run an
identity command, supply a secret, control a browser, or manage Git and
credentials.

An explicit readable project Launch section replaces component defaults.
Otherwise component targets compose as complete units; duplicate target ids and
multiple defaults are rejected rather than merged or inferred. The `jskit`
component declares build followed by `npm start`; generic `nodejs` and `php`
declare no target.

## Implementation map

- `parseStackLaunchLines()` — validates the concise Target, step, and optional Preview identity Markdown blocks.
- `composeStackLaunchTargets()` — applies project replacement or unambiguous component composition.
- `isSafeProcessExecutable()` and `isCanonicalProjectWorkdir()` — share process-boundary validation with Workspace setup.
- `missingStackResources()` — reports declared missing inputs without exposing their values.
- `withStackEnvironmentDefaults()` — applies integration constants beneath explicit host values.
