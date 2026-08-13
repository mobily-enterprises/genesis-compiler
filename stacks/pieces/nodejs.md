# Stack piece: nodejs

## Description

Node.js package, command, module, dependency, and test conventions.

## Requires

- Nothing.

## Knowledge

- Skill: `skills/nodejs/SKILL.md`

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
