# Stack piece: cpp

## Description

C and C++ translation-unit, header, callable, ownership, build, and test conventions.

## Requires

- Nothing.

## Indexers

- `cpp`

## Deslop

- Preserve public header boundaries, ABI expectations, build configuration,
  const correctness, lifetime ownership, and the codebase's C or C++ level.
- Keep file-local helpers internal and near their callers. Consolidate repeated
  allocation, cleanup, conversion, and error paths with explicit ownership.
- Remove unused wrappers, speculative templates, duplicate overload plumbing,
  and abstractions that obscure control flow without protecting a real boundary.
