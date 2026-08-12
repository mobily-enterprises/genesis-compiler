# Stack piece: nodejs

## Description

Node.js runtime, package lifecycle, module-boundary, and verification guidance.

## Requires

- Nothing.

## Agent skill

- `nodejs`

## Technology profile

- `nodejs`

## Capabilities

- `technology:nodejs`

## Execution environments

### `project`

- Kind: `project`.
- Components: `nodejs`.
- Retains the compatibility environment for target-bound Program while a
  project moves to explicit neutral bindings.

### `node-library`

- Kind: `library-host`.
- Components: `nodejs`.
- Loads public ECMAScript-module package exports in a supported Node.js
  consumer.

### `command-line`

- Kind: `command-line`.
- Components: `nodejs`.
- May use: `node-library` via `in-process`.
- Runs executable package commands through the Node.js process boundary. A
  public command identity is one single-token executable name and an exact root
  `package.json#bin` key whose target is an owned JavaScript executable;
  `package.json#scripts` entries are lifecycle conveniences, not public-surface
  registrations.

## Environment

- Node.js itself imposes no application-specific runtime inputs. Declare actual
  application environment names without values, and keep secrets external.

## Deslop

- Keep the externally meaningful package and command surface no larger than
  its real consumers require.
- Consolidate repeated path, argument, error, serialization, and process
  lifecycle logic under one clear owner instead of accumulating tiny wrappers.
- Prefer direct ECMAScript modules and Node.js platform facilities over custom
  abstraction layers that only rename the underlying operation.
- Make asynchronous ownership and cleanup explicit; do not duplicate listeners,
  timers, subprocess teardown, or rejection handling across nearby modules.

## Boundary harness

### `command`

```json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "node-public-boundaries@1",
  "role": "primary",
  "invocationKinds": ["command"],
  "lifecycle": {
    "disposable": true,
    "start": null,
    "setup": [],
    "reset": [],
    "cleanup": []
  },
  "resources": [],
  "inventory": {
    "strategy": "node-package@1",
    "nativeSurfaces": []
  }
}
```

### `library`

```json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "node-public-boundaries@1",
  "role": "primary",
  "invocationKinds": ["library"],
  "lifecycle": {
    "disposable": true,
    "start": null,
    "setup": [],
    "reset": [],
    "cleanup": []
  },
  "resources": [],
  "inventory": {
    "strategy": "node-package@1",
    "nativeSurfaces": []
  }
}
```
