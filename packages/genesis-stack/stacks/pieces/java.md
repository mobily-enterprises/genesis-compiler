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
- The proposed host-owned `## Connected development` section names `maven` as
  the default package type. It does not declare repositories or
  executable preparation. When connected development is needed, preserve that
  default in the complete project-owned section and declare the application's
  real Sources file and Prepare/Verify commands. An explicit `custom` connection
  uses its project-defined script instead of `maven` treatment. Do not invent a
  working recipe from the component name.
- A proven Maven treatment (Maven 3.9.3+): Prepare installs each connected
  checkout into an untracked project-local repository chained in front of the
  user's, `mvn -f <source root> install -Dmaven.repo.local=<project
  repository> -Dmaven.repo.local.tail=<user repository>`, and writes the same
  two arguments to an ignored `.mvn/maven.config`, so ordinary `mvn` commands
  resolve the connected build under unchanged coordinates and `pom.xml` stays
  unchanged. Verify resolves the classpath through Maven and requires the jar
  to match the checkout's freshly built one. Run Prepare again after editing
  connected source.
- Running a web process: bind the supplied listen host and port, trust forwarded
  headers only from a loopback proxy, and read secrets from the environment.
  For Spring Boot select `spring-boot`; its piece owns the framework traps.
  Before running a second copy, apply the "Running on more than one server"
  section of the sanity checks guide below. Before deploying, apply the
  guide's "Environments" section.
- Sanity checks with Java. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with the
  project's own build, test runner and data-access tools, as their official
  documentation describes them: count a list's queries at a few rows and at a
  realistic number, run test classes in parallel, and read the slowest tests
  after each run. JUnit Jupiter runs tests in one thread until
  `junit.jupiter.execution.parallel.enabled` is `true`.

## Connected development

- Default package type: `maven`

## Deslop

- Preserve established packages, public interfaces, dependency injection,
  lifecycle ownership, checked-error policy, and build-tool conventions.
- Keep private helpers with their owning class. Consolidate repeated mapping,
  validation, and resource handling at an existing service or domain boundary.
- Remove empty facades, single-implementation abstractions, and builder or DTO
  layers that do not protect a real public or compatibility boundary.
