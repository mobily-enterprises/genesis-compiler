# Stack piece: kotlin

## Description

Kotlin package, public callable, coroutine, nullability, build, and test conventions.

## Requires

- Nothing.

## Indexers

- `kotlin`

## Guidance

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing Kotlin command/server and target-compatible serialization/configuration facilities with native HTTP/provider libraries. Keep coroutine cancellation and resource ownership explicit; preserve raw webhook bytes and app transaction boundaries.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.
- The proposed host-owned `## Connected development` section names `gradle` as
  the default package type. It does not declare repositories or
  executable preparation. When connected development is needed, preserve that
  default in the complete project-owned section and declare the application's
  real Sources file and Prepare/Verify commands. An explicit `custom` connection
  uses its project-defined script instead of `gradle` treatment. Do not invent a
  working recipe from the component name.
- A proven Gradle treatment: Prepare writes an ignored init script, such as
  `.development/connected.init.gradle.kts`, containing
  `settingsEvaluated { includeBuild("<source root>") }`, and connected launches
  pass `-I <init script>`; Gradle substitutes the matching `group:name` with
  the included build from source, so no tracked settings or lockfiles change.
  Verify resolves `runtimeClasspath` and requires each connected artifact to
  come from an included build inside its source root.
- Running a web process: bind the supplied listen host and port, trust forwarded
  headers only from a loopback proxy, and read secrets from the environment.
  Spring Boot: set `server.address`/`server.port` from the supplied values and
  `server.forward-headers-strategy=framework`. Before running a second copy,
  apply the "Running on more than one server" section of the sanity checks
  guide below. Before deploying, apply the guide's "Environments" section.
- Sanity checks with Kotlin. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with the
  project's own build, test runner and data-access tools, as their official
  documentation describes them: count a list's queries at a few rows and at a
  realistic number, run test classes in parallel, and read the slowest tests
  after each run. Gradle runs one test process unless `maxParallelForks` is
  raised. For Spring Boot, its piece adds the framework's view.

## Connected development

- Default package type: `gradle`

## Deslop

- Preserve package visibility, nullability, coroutine ownership, public types,
  dependency injection, and Gradle or multiplatform conventions.
- Keep private functions near their caller. Consolidate repeated mapping,
  validation, state, and error translation at an existing boundary.
- Remove redundant extension functions, wrappers, sealed hierarchies, and
  generic layers that do not make the domain or lifecycle clearer.
