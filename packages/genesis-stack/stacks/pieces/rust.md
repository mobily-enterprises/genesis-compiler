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
  the default package type, and that alone is complete: Vibe64 puts each
  connected `cargo` dependency in effect in the session and proves it, and Save
  moves the project's manifest and lockfile to its version once that is
  published. Declare a Sources file and Prepare/Verify entries only for what
  Vibe64 does not do: a composition the project assembles (Verify required) or a
  `custom` connection's script.
- Vibe64's Cargo treatment: an untracked `.cargo/config.toml` patches each
  connected crate to its checkout and points `resolver.lockfile-path` at a
  derived lockfile, so `Cargo.toml` and `Cargo.lock` stay unchanged. It needs
  Cargo 1.97 or later; do not track `.cargo/config.toml`.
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
- Test time limits with Rust. Apply the "Tests: time limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with
  cargo-nextest, since `cargo test` has no time limit (libtest's
  `--report-time` and `--ensure-time` are unstable):
  - In `.config/nextest.toml`, under `[profile.default]`,
    `slow-timeout = { period = "<duration>", terminate-after = <n> }` marks a
    test slow after each period and ends it after `terminate-after` periods
    (SIGTERM, then SIGKILL after `grace-period`, 10 s by default). Each test
    runs in its own process, so it ends from outside.
    `global-timeout = "<duration>"` (nextest 0.9.100+) bounds the run.
  - A test's exception is an override in the same file, with a comment giving
    its measured time and reason: `[[profile.default.overrides]]` with
    `filter = 'test(<name>)'` and its own `slow-timeout`.
  - nextest prints each test's time and marks slow ones `SLOW`;
    `final-status-level = "slow"` repeats them at the end, and
    `[profile.ci.junit]` with `path = "junit.xml"` keeps each test's time
    (in `target/nextest/ci/` when run with `--profile ci`).

## Connected development

- Default package type: `cargo`

## Deslop

- Preserve module visibility, ownership and borrowing, error types, feature
  gates, async runtime boundaries, and Cargo workspace conventions.
- Keep private functions near their callers. Consolidate repeated conversion,
  validation, and resource cleanup only when one ownership model remains clear.
- Remove needless traits, boxes, clones, wrapper types, and generic layers that
  do not protect a real semantic or compatibility boundary.
