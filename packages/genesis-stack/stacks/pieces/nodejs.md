# Stack piece: nodejs

## Description

Node.js package, command, module, dependency, and test conventions.

## Requires

- Nothing.

## Indexers

- `javascript`

## Adoption

- Identify the package manager from the lockfile and preserve the existing
  module system, supported Node.js version, package entrypoints, and executable
  commands.
- Record the source's real dependency installation, build, verification,
  development, and production commands. Do not assume `npm run develop`,
  `npm test`, or `npm start` exists merely because a current foundation uses it.
- Identify every long-running process, its workdir, host/port handling,
  readiness signal, and shutdown ownership before declaring Outputs.

## Deslop

- Preserve the package's existing module system, package manager, public
  exports, registered commands, and supported runtime.
- Prefer direct modules and Node.js built-ins over wrappers that merely rename
  an operation.
- Keep single-consumer helpers private and close to their caller. Consolidate
  repeated argument, path, serialization, error, and process-lifecycle logic
  only when one clear shared operation exists.
- Make subprocess, listener, timer, and cleanup ownership obvious. Remove dead
  entrypoints and duplicate public exports instead of maintaining aliases.
