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
- The proposed host-owned `## Connected development` section names `nuget` as
  the default package type, and that alone is complete: Vibe64 puts each
  connected `nuget` dependency in effect in the session and proves it, and Save
  moves the project's manifest and lockfile to its version once that is
  published. Declare a Sources file and Prepare/Verify entries only for what
  Vibe64 does not do: a composition the project assembles (Verify required) or a
  `custom` connection's script.
- Vibe64's NuGet treatment: an untracked `Directory.Build.targets` beside each
  consuming project turns the connected `PackageReference` into a
  `ProjectReference` to the checkout and restores, so project files,
  `nuget.config` and `packages.lock.json` stay unchanged. Do not restore in
  locked mode while connected.
- Running a web process: bind the supplied listen host and port, trust forwarded
  headers only from a loopback proxy, and read secrets from the environment.
  ASP.NET Core: call `UseForwardedHeaders` with the loopback addresses in
  `KnownProxies`, and take the listen URL from `ASPNETCORE_URLS` or `--urls`.
  Before running a second copy, apply the "Running on more than one server"
  section of the sanity checks guide below. ASP.NET Core copies share their
  Data Protection keys (`PersistKeysToDbContext`), or each refuses the cookies
  another issued; a shared cache comes from `AddStackExchangeRedisCache`, and
  SignalR's `AddStackExchangeRedis` backplane still needs sticky sessions.
  Before deploying, apply the guide's "Environments" section: ASP.NET Core
  reads the name from `ASPNETCORE_ENVIRONMENT` (`Development`, `Staging`,
  `Production`) and assumes `Production` when it is unset, so check it is set.
- Sanity checks with C#. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with the
  project's own test framework and data-access tools, as their official
  documentation describes them: count a list's queries at a few rows and at a
  realistic number, let independent test collections run in parallel with a
  database each, and read the slowest tests after each run.
- Test time limits with C#. Apply the "Tests: time limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with the test
  framework's and the test platform's own settings:
  - MSTest's default limit is `TestTimeout` in the `.runsettings` `<MSTest>`
    element (milliseconds) or `testconfig.json`'s `timeout.test`, and
    `[Timeout(ms)]` is a test's exception. NUnit's `[CancelAfter(ms)]` goes on
    a test or a fixture, and xUnit v3's `[Fact(Timeout = ms)]` on any test,
    async or not; xUnit's timeouts are reliable only under the `conservative`
    parallel algorithm or with parallelization off. MSTest and xUnit v3 fail a
    test at its limit and leave it running in the background, xUnit v3
    signalling `TestContext.Current.CancellationToken` and MSTest its token
    only with `CooperativeCancellation = true`; NUnit signals the token and
    waits for the test to observe it. None of them stops a test stuck in a
    call that ignores the token.
  - The platform stops a stuck test from outside: VSTest's
    `dotnet test --blame-hang-timeout <duration>` dumps and ends the test host
    and its children once one test runs past it
    (`--blame-hang-dump-type none` skips the dump); on
    Microsoft.Testing.Platform, the HangDump extension's
    `--hangdump --hangdump-timeout <duration>` dumps and ends the test host's
    process tree after that long without activity (`--hangdump-type None`,
    MTP 2.1+, skips the dump). The run's bound is `TestSessionTimeout` in the
    `.runsettings` `<RunConfiguration>` (milliseconds), or
    `--timeout <value>[h|m|s]` on Microsoft.Testing.Platform.
  - Microsoft.Testing.Platform 2.4+ prints the slowest tests with
    `--show-slowest-tests <n>`; VSTest's `--logger trx` keeps each test's
    duration.
  - Playwright for .NET starts tests signed in from a state saved once:
    `context.StorageStateAsync(new() { Path = ... })`, then
    `browser.NewContextAsync(new() { StorageStatePath = ... })`. Tests create
    their records through the app's API or the database, and only the sign-in
    screen's own test fills its form.

## Connected development

- Default package type: `nuget`

## Deslop

- Preserve established namespaces, public contracts, dependency injection,
  async ownership, disposal, nullable annotations, and project conventions.
- Keep private helpers with their owning type. Consolidate repeated mapping,
  validation, and error translation at an existing application boundary.
- Remove redundant service wrappers, interfaces with no useful substitution
  boundary, and extension methods that only rename direct framework behavior.
