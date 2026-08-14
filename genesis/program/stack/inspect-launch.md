# Inspect Stack launch targets

Returns exact declarative launch data to a host without taking ownership of
execution.

## Sources

- `src/index.js`
- `src/index/launch.js`
- `src/index/stack.js`
- `src/index/stack-launch.js`
- `src/index/stack-preflight.js`

## Public contract

`inspectLaunch()` reads the selected Stack and returns `ready`, `blocked`, or
`unconfigured` with its identity hash, selected components, abstract runtime
requirements, resource declarations and diagnostics, and normalized launch
targets. It inspects supplied environment values but never returns them. Each
target contains argument arrays, a project-relative working directory, an
optional preferred port, an application path, and exactly one final server
step. Genesis does not choose a runtime, reserve a port, start or monitor a
process, decide readiness, control a browser, or manage Git and credentials.

An explicit project Launch contract replaces component defaults. Otherwise
component targets compose as complete units; duplicate target ids and multiple
defaults are rejected rather than merged or inferred.

## Implementation map

- `parseStackLaunchLines()` — validates the strict versioned fenced JSON contract.
- `composeStackLaunchTargets()` — applies project replacement or unambiguous component composition.
- `missingStackResources()` — reports declared missing inputs without exposing their values.
