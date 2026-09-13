# Stack piece: rust

## Description

Rust module, public item, ownership, error, async, Cargo, and test conventions.

## Requires

- Nothing.

## Indexers

- `rust`

## Guidance

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing Rust command/server and selected JSON/configuration crates with native HTTP/provider libraries. Preserve error handling, ownership and async cancellation; retain raw webhook bytes and application transaction boundaries.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.

## Deslop

- Preserve module visibility, ownership and borrowing, error types, feature
  gates, async runtime boundaries, and Cargo workspace conventions.
- Keep private functions near their callers. Consolidate repeated conversion,
  validation, and resource cleanup only when one ownership model remains clear.
- Remove needless traits, boxes, clones, wrapper types, and generic layers that
  do not protect a real semantic or compatibility boundary.
