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
  the default package type, and that alone is complete: Vibe64 puts each
  connected `gomod` dependency in effect in the session and proves it, and Save
  moves the project's manifest and lockfile to its version once that is
  published. Declare a Sources file and Prepare/Verify entries only for what
  Vibe64 does not do: a composition the project assembles (Verify required) or a
  `custom` connection's script.
- Vibe64's Go modules treatment: an untracked `go.work` (`use . <checkout>`)
  puts each connected module in place of its required version, so `go.mod` and
  `go.sum` stay unchanged. Keep `go.work` and `go.work.sum` untracked, and do
  not set `-mod=mod` or run `go work sync` while connected.
- Running a web process: bind the supplied listen host and port, trust forwarded
  headers only from a loopback proxy, and read secrets from the environment.
  Take the listen address from an argument or environment variable rather than
  hard-coding it. Before running a second copy, apply the "Running on more
  than one server" section of the sanity checks guide below. Before deploying,
  apply the guide's "Environments" section.
- Sanity checks with Go. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with Go's own
  tools:
  - `go test ./...` runs packages in parallel (`-p` defaults to GOMAXPROCS),
    but a package's tests run one at a time unless they call `t.Parallel()`.
    Mark independent slow tests parallel; a test that uses `t.Setenv` cannot
    be.
  - Release what a test starts with `t.Cleanup` and `t.TempDir`, which run when
    the test and its subtests complete, and listen on `127.0.0.1:0`.
  - `-timeout` (10 minutes per test binary by default) bounds a hang; never
    raise it to make slow tests pass. `-shuffle=on` proves order independence
    and is off by default. Keep `-failfast` for diagnosis runs.
- Test time limits with Go. Apply the "Tests: time limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with `go test`'s
  own flags:
  - `-timeout` bounds each package's test binary (10 minutes by default): past
    it the binary panics, naming the tests still running, so a stuck test ends
    from outside its goroutine. Set it from the slowest package's measured
    time; a package that needs longer runs in a command of its own,
    `go test -timeout=<duration> ./<package>`, beside a comment giving its
    measured time and reason.
  - `go help testflag` names no per-test limit: a test that waits on something
    bounds that wait itself, with `context.WithTimeout` or the binary's
    deadline from `t.Deadline()`.
  - `-json` reports each test's `Elapsed` seconds on its `pass` or `fail`
    event: keep that output, and sort it for each run's slowest tests (`-v`
    prints the same times as text).

## Connected development

- Default package type: `gomod`

## Deslop

- Preserve package ownership, exported APIs, context propagation, error
  wrapping, goroutine lifetime, and standard Go tooling conventions.
- Keep unexported helpers close to their caller. Consolidate repeated setup,
  validation, cleanup, and conversion only at a clear package boundary.
- Remove unnecessary interfaces, constructor wrappers, channels, and generic
  helpers that make direct control flow harder to follow.
