# Stack piece: csharp

## Description

C# namespace, public type, dependency, lifecycle, and test conventions.

## Requires

- Nothing.

## Indexers

- `csharp`

## Guidance

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing .NET command/server and JSON/configuration facilities with the selected HttpClient/provider SDK. Preserve authorization, cancellation tokens, disposal, raw webhook bytes and application transaction boundaries.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.

## Deslop

- Preserve established namespaces, public contracts, dependency injection,
  async ownership, disposal, nullable annotations, and project conventions.
- Keep private helpers with their owning type. Consolidate repeated mapping,
  validation, and error translation at an existing application boundary.
- Remove redundant service wrappers, interfaces with no useful substitution
  boundary, and extension methods that only rename direct framework behavior.
