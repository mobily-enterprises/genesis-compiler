# Stack piece: cpp

## Description

C and C++ translation-unit, header, callable, ownership, build, and test conventions.

## Requires

- Nothing.

## Indexers

- `cpp`

## Guidance

- Derive one smallest C or C++ lane from established product intent: an
  executable, a reusable library, or both; the supported platform; and the
  first observable behavior. Ask only unresolved product or interface
  questions instead of presenting build systems and frameworks as product
  choices.
- Follow one build and test path selected by the request or existing source.
  Read only the exact official guidance it requires; do not survey alternative
  build systems, libraries, engines, or layouts unless a concrete failure
  requires one exact investigation.

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing C/C++ executable or server and selected JSON/configuration and HTTP/TLS libraries. Make request bounds, cancellation and buffer lifetime explicit; preserve raw webhook bytes and application transaction boundaries.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.
- This component has no package-ecosystem default and proposes no
  `## Connected development` section. A connection it consumes should use an
  explicit `custom` type with a project-defined script, for example a CMake
  build that uses the connected source. When a project selects several
  languages, its own complete `## Connected development` section chooses the
  one default.
- A proven custom treatment for CMake FetchContent: the project script
  configures an untracked build tree with
  `-DFETCHCONTENT_SOURCE_DIR_<UPPERNAME>=<source root>`, so `CMakeLists.txt`
  stays unchanged, and verifies from `compile_commands.json` that the
  dependency's sources come from the connected checkout rather than a
  `_deps/*-src` download. The project owns the repository-to-dependency name
  mapping.
- Sanity checks with C++. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with the
  project's own build and test driver, as its official documentation describes
  it: tests run in parallel, each with its own temporary directory and a
  system-picked port, and the slowest tests are read after each run. CTest
  runs tests one at a time unless given `--parallel <n>`.
- Test time limits with C++. Apply the "Tests: time limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with CTest:
  `ctest --timeout <seconds>` limits each test that has no `TIMEOUT` property
  of its own, and past its limit CTest kills the test's process and moves on.
  A test's exception is `set_tests_properties(<name> PROPERTIES TIMEOUT
  <seconds>)` beside its `add_test`, with a comment giving its measured time
  and reason. CTest prints each test's time but no slowest list;
  `--output-junit <file>` (CMake 3.21+) keeps each test's time, and the whole
  command keeps a bound of its own (the host's check, or coreutils `timeout`).

## Adoption

- Identify the actual build system and presets, compiler and language level,
  package/runtime dependencies, generated-source steps, and supported build
  configurations without substituting a preferred CMake or Meson layout.
- Record exact configure/build/test commands and the executable argv, workdir,
  host/port handling, HTTP readiness predicate, and signal/shutdown contract for
  every web-service target.
- Preserve public headers, ABI and platform assumptions. Treat databases,
  queues, TLS material, and external service credentials as explicit Resources,
  not implicit properties of the native binary.

## Deslop

- Preserve public header boundaries, ABI expectations, build configuration,
  const correctness, lifetime ownership, and the codebase's C or C++ level.
- Keep file-local helpers internal and near their callers. Consolidate repeated
  allocation, cleanup, conversion, and error paths with explicit ownership.
- Remove unused wrappers, speculative templates, duplicate overload plumbing,
  and abstractions that obscure control flow without protecting a real boundary.
