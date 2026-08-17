# Stack piece: shell

## Description

Shell script function, process, environment, portability, and test conventions.

## Requires

- Nothing.

## Indexers

- `shell`

## Deslop

- Preserve the script's supported shell, command-line contract, environment
  semantics, quoting rules, exit statuses, and process ownership.
- Keep private functions close to their callers. Consolidate repeated argument
  parsing, validation, cleanup, and command execution only at a clear script or
  sourced-library boundary.
- Remove needless command wrappers, subshells, pipelines, aliases, and dynamic
  evaluation that obscure a direct, safely quoted operation.
