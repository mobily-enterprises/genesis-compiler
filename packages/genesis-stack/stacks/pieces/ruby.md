# Stack piece: ruby

## Description

Ruby module, class, callable, dependency, lifecycle, and test conventions.

## Requires

- Nothing.

## Indexers

- `ruby`

## Deslop

- Preserve established modules, public entry points, dependency boundaries,
  lifecycle callbacks, and Bundler and test conventions.
- Keep private methods with their owning class or module. Consolidate repeated
  coercion, validation, persistence, and error handling at an existing seam.
- Remove forwarding objects, metaprogramming, concerns, and service layers that
  obscure a direct operation without protecting a real shared boundary.
