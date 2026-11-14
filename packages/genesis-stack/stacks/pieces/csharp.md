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
  the default package type. It does not declare repositories or
  executable preparation. When connected development is needed, preserve that
  default in the complete project-owned section and declare the application's
  real Sources file and Prepare/Verify commands. An explicit `custom` connection
  uses its project-defined script instead of `nuget` treatment. Do not invent a
  working recipe from the component name.
- A proven NuGet treatment: Prepare writes an untracked, Git-excluded
  `Directory.Build.targets` beside each consuming project that replaces the
  connected `PackageReference` with a `ProjectReference` to the checkout's
  project and moves the restore lock under `obj/`, so project files,
  `nuget.config` and `packages.lock.json` stay unchanged and no shadow package
  enters a NuGet cache. Do not restore in locked mode while connected. Verify
  that `obj/project.assets.json` resolves each package as a project at its
  source root.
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

## Connected development

- Default package type: `nuget`

## Deslop

- Preserve established namespaces, public contracts, dependency injection,
  async ownership, disposal, nullable annotations, and project conventions.
- Keep private helpers with their owning type. Consolidate repeated mapping,
  validation, and error translation at an existing application boundary.
- Remove redundant service wrappers, interfaces with no useful substitution
  boundary, and extension methods that only rename direct framework behavior.
