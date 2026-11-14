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
- The proposed host-owned `## Connected development` section names `cargo` as
  the default package type. It does not declare repositories or
  executable preparation. When connected development is needed, preserve that
  default in the complete project-owned section and declare the application's
  real Sources file and Prepare/Verify commands. An explicit `custom` connection
  uses its project-defined script instead of `cargo` treatment. Do not invent a
  working recipe from the component name.
- A proven Cargo treatment: Prepare writes an untracked, ignored
  `.cargo/config.toml` with `[patch.crates-io]` (or `[patch."<git url>"]`)
  `<crate> = { path = "<source root>" }` and `resolver.lockfile-path` pointing
  at an untracked copy of `Cargo.lock`; a patch otherwise rewrites the tracked
  lockfile. This requires Cargo 1.97 or later. Verify with
  `cargo metadata --locked` that each crate resolves from its source root with
  no registry source, then `cargo build --locked`.
- Running a web process: bind the supplied listen host and port, trust forwarded
  headers only from a loopback proxy, and read secrets from the environment.
  Take the listen address from an argument or environment variable rather than
  hard-coding it. Before running a second copy, apply the "Running on more
  than one server" section of the sanity checks guide below. Before deploying,
  apply the guide's "Environments" section.
- Sanity checks with Rust. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with Cargo's
  test runner and the project's data-access tools, as their official
  documentation describes them: tests run beside each other, so each gets its
  own temporary directory and a system-picked port, and a list's queries are
  counted at a few rows and at a realistic number.

## Connected development

- Default package type: `cargo`

## Deslop

- Preserve module visibility, ownership and borrowing, error types, feature
  gates, async runtime boundaries, and Cargo workspace conventions.
- Keep private functions near their callers. Consolidate repeated conversion,
  validation, and resource cleanup only when one ownership model remains clear.
- Remove needless traits, boxes, clones, wrapper types, and generic layers that
  do not protect a real semantic or compatibility boundary.
