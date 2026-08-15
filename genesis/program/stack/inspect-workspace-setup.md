# Inspect Stack workspace setup

Returns one exact dependency-preparation recipe to a host without taking
ownership of execution.

## Sources

- `src/index.js`
- `src/index/workspace-setup.js`
- `src/index/stack.js`
- `src/index/stack-workspace-setup.js`
- `src/index/stack-process.js`
- `src/index/stack-piece.js`
- `src/index/utils.js`
- `stacks/pieces/jskit.md`
- `stacks/pieces/nodejs.md`
- `stacks/pieces/php.md`

## Public contract

`inspectWorkspaceSetup()` reads the effective Stack and returns `ready`,
`blocked`, or `unconfigured` with its Stack hash, exact ready-recipe hash,
selected components, recipe source, distinct abstract runtime requirements, normalized ordered
steps, and diagnostics. Each step contains a human label, exact argument array,
runtime requirements, canonical project-relative working directory, and an
optional project-relative readiness marker. A missing marker keeps the result
unconfigured with a `STACK_WORKSPACE_SETUP_WAITING` diagnostic until a later
inspection; it is not a command failure or ambiguity. The
API accepts an environment object for host-boundary consistency but v1 neither
reads nor returns its values. General Stack resources do not gate workspace
preparation.

One project `## Workspace setup` section replaces every component default.
Without it, exactly one component recipe is used, none is unconfigured, and
several are blocked as ambiguous rather than guessed or merged. `jskit` waits
for `package.json`, then provides `npm install` with the `nodejs` runtime;
generic `nodejs` and `php` provide no installer. Genesis never executes a step
or owns runtime versions, caches, process isolation, credentials, or session
lifecycle.

## Implementation map

- `parseStackWorkspaceSetupLines()` — parses readable ordered Prepare entries and optional readiness markers into safe argv data.
- `composeStackWorkspaceSetup()` — applies project precedence and reports competing component recipes.
- `inspectProjectWorkspaceSetup()` — returns the normalized host contract and exact ready-recipe hash without executing it.
- `isSafeProcessExecutable()` and `isCanonicalProjectWorkdir()` — share process-boundary validation with verification and Launch declarations.
