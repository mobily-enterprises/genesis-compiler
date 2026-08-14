# Stack piece: rust

## Description

Rust module, public item, ownership, error, async, Cargo, and test conventions.

## Requires

- Nothing.

## Indexers

- `rust`

## Deslop

- Preserve module visibility, ownership and borrowing, error types, feature
  gates, async runtime boundaries, and Cargo workspace conventions.
- Keep private functions near their callers. Consolidate repeated conversion,
  validation, and resource cleanup only when one ownership model remains clear.
- Remove needless traits, boxes, clones, wrapper types, and generic layers that
  do not protect a real semantic or compatibility boundary.
