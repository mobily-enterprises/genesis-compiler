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
- The proposed host-owned `## Connected development` section names `gomod` as
  the default package type. It does not declare repositories or
  executable preparation. When connected development is needed, preserve that
  default in the complete project-owned section and declare the application's
  real Sources file and Prepare/Verify commands. An explicit `custom` connection
  uses its project-defined script instead of `gomod` treatment. Do not invent a
  working recipe from the component name.
- A proven Go modules treatment: Prepare writes an untracked, ignored `go.work`
  at the module root with `use . <source root>...` (also ignore
  `go.work.sum`). Workspace modules replace the required versions, so `go.mod`
  and `go.sum` stay unchanged. Verify `go env GOWORK` and that
  `go list -deps ./...` loads each connected module from its source root, then
  `go build ./...`. Do not set `-mod=mod` or run `go work sync` while connected.
- Running a web process: bind the supplied listen host and port, trust forwarded
  headers only from a loopback proxy, and read secrets from the environment.
  Take the listen address from an argument or environment variable rather than
  hard-coding it.

## Connected development

- Default package type: `gomod`

## Deslop

- Preserve package ownership, exported APIs, context propagation, error
  wrapping, goroutine lifetime, and standard Go tooling conventions.
- Keep unexported helpers close to their caller. Consolidate repeated setup,
  validation, cleanup, and conversion only at a clear package boundary.
- Remove unnecessary interfaces, constructor wrappers, channels, and generic
  helpers that make direct control flow harder to follow.
