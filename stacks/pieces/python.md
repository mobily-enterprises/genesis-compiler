# Stack piece: python

## Description

Python package, module, callable, dependency, and test conventions.

## Requires

- Nothing.

## Indexers

- `python`

## Deslop

- Preserve established package boundaries, public imports, typing style,
  dependency injection, and synchronous or asynchronous execution conventions.
- Keep single-consumer helpers private and close to their caller. Consolidate
  repeated validation, serialization, resource lifetime, and error translation
  only at one clear existing seam.
- Remove pass-through modules, speculative base classes, and utility wrappers
  that merely rename standard Python or framework operations.
