# Stack piece: go

## Description

Go package, exported callable, interface, concurrency, resource, and test conventions.

## Requires

- Nothing.

## Indexers

- `go`

## Deslop

- Preserve package ownership, exported APIs, context propagation, error
  wrapping, goroutine lifetime, and standard Go tooling conventions.
- Keep unexported helpers close to their caller. Consolidate repeated setup,
  validation, cleanup, and conversion only at a clear package boundary.
- Remove unnecessary interfaces, constructor wrappers, channels, and generic
  helpers that make direct control flow harder to follow.
