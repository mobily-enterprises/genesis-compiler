# Stack piece: kotlin

## Description

Kotlin package, public callable, coroutine, nullability, build, and test conventions.

## Requires

- Nothing.

## Indexers

- `kotlin`

## Deslop

- Preserve package visibility, nullability, coroutine ownership, public types,
  dependency injection, and Gradle or multiplatform conventions.
- Keep private functions near their caller. Consolidate repeated mapping,
  validation, state, and error translation at an existing boundary.
- Remove redundant extension functions, wrappers, sealed hierarchies, and
  generic layers that do not make the domain or lifecycle clearer.
