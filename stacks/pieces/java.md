# Stack piece: java

## Description

Java package, public type, dependency, lifecycle, and test conventions.

## Requires

- Nothing.

## Indexers

- `java`

## Deslop

- Preserve established packages, public interfaces, dependency injection,
  lifecycle ownership, checked-error policy, and build-tool conventions.
- Keep private helpers with their owning class. Consolidate repeated mapping,
  validation, and resource handling at an existing service or domain boundary.
- Remove empty facades, single-implementation abstractions, and builder or DTO
  layers that do not protect a real public or compatibility boundary.
