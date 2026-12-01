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
  the default package type, and that alone is complete: Vibe64 puts each
  connected `maven` dependency in effect in the session and proves it, and Save
  moves the project's manifest and lockfile to its version once that is
  published. Declare a Sources file and Prepare/Verify entries only for what
  Vibe64 does not do: a composition the project assembles (Verify required) or a
  `custom` connection's script.
- Vibe64's Maven treatment (Maven 3.9.3 or later): each connected checkout is
  installed into the untracked `.development/maven-connected-repository`,
  chained in front of the user's Maven repository, and an untracked
  `.mvn/maven.config` selects it for every `mvn` of the session, so `pom.xml`
  stays unchanged; a save is installed again. Do not track `.mvn/maven.config`.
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
