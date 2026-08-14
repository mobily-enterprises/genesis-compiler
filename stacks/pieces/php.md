# Stack piece: php

## Description

PHP package, namespace, callable, dependency, and test conventions.

## Requires

- Nothing.

## Indexers

- `php`

## Deslop

- Preserve established namespaces, package boundaries, public interfaces,
  framework lifecycle, dependency injection, and Composer conventions.
- Keep private and protected helpers close to their owning class. Consolidate
  repeated request, validation, mapping, and persistence behavior at the
  existing application seam rather than adding generic utility layers.
- Remove abandoned service wrappers, duplicated facades, and aliases that do
  not protect a real compatibility boundary.
