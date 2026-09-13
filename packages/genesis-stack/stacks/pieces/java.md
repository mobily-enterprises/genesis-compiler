# Stack piece: java

## Description

Java package, public type, dependency, lifecycle, and test conventions.

## Requires

- Nothing.

## Indexers

- `java`

## Guidance

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing Java command/server and selected JSON/configuration facilities with native JVM HTTP/provider libraries. Preserve framework authorization, resource closure, raw webhook bytes and application transaction boundaries.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.

## Deslop

- Preserve established packages, public interfaces, dependency injection,
  lifecycle ownership, checked-error policy, and build-tool conventions.
- Keep private helpers with their owning class. Consolidate repeated mapping,
  validation, and resource handling at an existing service or domain boundary.
- Remove empty facades, single-implementation abstractions, and builder or DTO
  layers that do not protect a real public or compatibility boundary.
