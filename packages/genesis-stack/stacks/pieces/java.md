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
  `junit.jupiter.execution.parallel.enabled` is `true` and
  `junit.jupiter.execution.parallel.mode.default` (or
  `junit.jupiter.execution.parallel.mode.classes.default`, for classes only)
  is `concurrent`: enabling alone still runs every test in the same thread.
- Test time limits with Java. Apply the "Tests: time limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with JUnit
  Jupiter and the build tool:
  - `junit.jupiter.execution.timeout.default = <n> s` in
    `src/test/resources/junit-platform.properties` (or Surefire's
    `configurationParameters`) limits every test and lifecycle method
    (`junit.jupiter.execution.timeout.testable.method.default` the tests
    alone), and `@Timeout(<n>)` on a test or class is its exception, with a
    comment giving its measured time and reason. The default thread mode,
    `SAME_THREAD`, interrupts the test's own thread, which keeps thread-bound
    state such as Spring's test transactions working, but a test that ignores
    the interrupt runs on; `SEPARATE_THREAD`
    (`junit.jupiter.execution.timeout.thread.mode.default`) fails it at the
    limit, with the side effects JUnit's documentation warns of.
    `junit.jupiter.execution.timeout.threaddump.enabled = true` prints every
    thread's stack when a limit fires.
  - The build tool bounds the rest: Maven Surefire's
    `forkedProcessTimeoutInSeconds` (`surefire.timeout`) kills a forked test
    JVM past it, and Gradle's
    `tasks.test { timeout.set(Duration.ofMinutes(<n>)) }` interrupts the test
    task.
  - Surefire's `target/surefire-reports/TEST-*.xml` and Gradle's
    `build/test-results/test/*.xml` hold each test's time. Neither prints a
    slowest list, so each run reads its slowest tests from those reports and
    keeps them.
  - Playwright for Java starts tests signed in from a state saved once:
    `context.storageState(new BrowserContext.StorageStateOptions().setPath(...))`,
    then
    `browser.newContext(new Browser.NewContextOptions().setStorageStatePath(...))`.
    Tests create their records through the app's API or the database, and
    only the sign-in screen's own test fills its form.

## Connected development

- Default package type: `maven`

## Deslop

- Preserve established packages, public interfaces, dependency injection,
  lifecycle ownership, checked-error policy, and build-tool conventions.
- Keep private helpers with their owning class. Consolidate repeated mapping,
  validation, and resource handling at an existing service or domain boundary.
- Remove empty facades, single-implementation abstractions, and builder or DTO
  layers that do not protect a real public or compatibility boundary.
