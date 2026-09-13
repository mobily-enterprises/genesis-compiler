# Stack piece: go

## Description

Go package, exported callable, interface, concurrency, resource, and test conventions.

## Requires

- Nothing.

## Indexers

- `go`

## Guidance

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing Go command/server, encoding/json and environment configuration with its HTTP client or provider SDK. Propagate context cancellation and timeouts, retain raw webhook bytes and use the existing database transaction owner.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.

## Deslop

- Preserve package ownership, exported APIs, context propagation, error
  wrapping, goroutine lifetime, and standard Go tooling conventions.
- Keep unexported helpers close to their caller. Consolidate repeated setup,
  validation, cleanup, and conversion only at a clear package boundary.
- Remove unnecessary interfaces, constructor wrappers, channels, and generic
  helpers that make direct control flow harder to follow.
