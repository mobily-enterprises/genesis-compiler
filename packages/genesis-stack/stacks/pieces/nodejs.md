# Stack piece: nodejs

## Description

Node.js package, command, module, dependency, and test conventions.

## Requires

- Nothing.

## Indexers

- `javascript`

## Guidance

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing Node module/command entry point, JSON parsing and server environment resolver with the selected HTTP client or provider SDK. Preserve promise cancellation and raw webhook bytes; use the application’s existing database transactions.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.
- The proposed host-owned `## Connected development` section names `npm` as the
  default package type, and that alone is complete: Vibe64 puts each connected
  `npm` dependency in effect in the session and proves it, and Save moves the
  project's manifest and lockfile to its version once that is published. Declare
  a Sources file and Prepare/Verify entries only for what Vibe64 does not do: a
  composition the project assembles (Verify required) or a `custom` connection's
  script.
- Vibe64's npm treatment: every installed copy of a connected package, nested
  ones included, becomes exactly the files `npm pack` would publish from the
  session's checkout, and a dependency it needs that the application lacks is
  installed with `npm install --no-save`; `package.json` and `package-lock.json`
  stay unchanged. Do not track `node_modules`. A development server that bundles
  dependencies ahead, such as Vite, shows client changes once it restarts.
- Publishing a library to npm: the host-owned `## Packaging` section declares
  the package (`npm` packer, its Workdir, `Version from: package.json`) only
  when a publishing target is added; the host builds with `npm pack` from the
  saved commit and owns tags, credentials and uploads. Keep `name`, `version`,
  `license`, `files` (or `.npmignore`) and an `exports`/`main` entry correct in
  `package.json`; never commit tarballs, tokens or `.npmrc` credentials, and
  remove `"private": true` only for a package that is really published. A
  build step before packing (TypeScript, bundling) is a declared Build command
  such as `npm run build`, not a `prepublishOnly` script. A project using
  Changesets or release-please keeps that tool and declares
  `Version from: external`.
- Long-running web processes accept their listen host and port from arguments
  or the environment rather than hard-coding them, and fail if the port is
  taken instead of silently choosing another. For Express or Next.js select
  `express` or `nextjs`; that piece owns the framework traps. Before running a
  second copy, apply the "Running on more than one server" section of the
  sanity checks guide below. Before deploying, apply the guide's
  "Environments" section.
- A dependency that node-gyp compiles (one with a `binding.gyp` and no prebuilt
  binary for the platform) needs Python and a C++ toolchain, so every step that
  installs or rebuilds it also uses `cpp` and `python`, the Deployment's
  Runtimes included.
- Sanity checks with Node.js. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with Node's and
  Playwright's own tools:
  - Test concurrency follows one rule, the machine's test budget:
    `V64_TEST_CONCURRENCY` when the host running the tests sets it (a runner
    sharing a machine sets it for each run), otherwise half the CPUs the
    process may use, at least 1. `node --test` runs that many files at once
    (`--test-concurrency=<budget>`), Vitest that many workers, and Playwright
    half that many workers, at least 1, since each drives a browser and often
    its own app server. Their own defaults (`os.availableParallelism() - 1`
    files, half the logical cores for Playwright) ignore a shared machine and
    the browsers' cost. The host sets the budget; a framework that computes it
    (the selected framework piece names its helper) is how scripts and configs
    read it; none fixes a number. Never force `--test-concurrency=1` to hide a
    collision between files, or `workers: 1`; fix their isolation. A file that
    truly cannot run beside others runs in its own command, which states why.
  - The default `--test-timeout` is `Infinity`, so a hung file never fails: set
    one. `--test-force-exit` hides what keeps a file alive; find and release it
    instead.
  - Playwright runs a file's tests in order unless `fullyParallel` is set. Its
    default test timeout is 30 seconds, and `maxFailures` defaults to 0, no
    cap: set a low cap only on a diagnosis run.
  - Count a list's queries at a few rows and at a realistic number through the
    database client's query event or log.
  - Narrow in the database client's query (its `where`, `limit` and count),
    never with an array's `filter`, `find`, `some` or `slice` on rows already
    read.
- Test time limits with Node.js. Apply the "Tests: time limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with each
  runner's own settings. None of them bounds a file: Playwright's
  `globalTimeout` bounds its run, and every other test command keeps a bound
  of its own (the host's check, or coreutils `timeout`):
  - `node --test`: `--test-timeout=<ms>` limits each test (its default,
    `Infinity`, is no limit), and a test's own `{ timeout }` option is its
    exception. Node's documentation warns that a test blocking the thread is
    not stopped by it. Node prints no slowest list: add
    `--test-reporter=junit --test-reporter-destination=<file>` beside
    `--test-reporter=spec --test-reporter-destination=stdout`, and read and
    keep each test's `time` there.
  - Vitest: `testTimeout` (5 s by default, 15 s in browser mode) and
    `hookTimeout` in the config; `test(name, fn, ms)` is a test's exception.
    `slowTestThreshold` (300 ms by default) marks slow tests in the results,
    and `reporters: ['default', ['junit', { outputFile: '<file>' }]]` keeps
    each test's time.
  - Jest: `testTimeout` (5 s by default); `test(name, fn, ms)` is a test's
    exception. `slowTestThreshold` (5 s by default) marks slow tests, and
    `--json --outputFile=<file>` keeps each test's `duration`.
  - Playwright: `timeout` (30 s a test by default) covers the test, its
    `beforeEach` hooks and its fixtures; set `globalTimeout` (none by default)
    for the run, and `use.actionTimeout` and `use.navigationTimeout` (none by
    default) so one stuck action fails in seconds. `test.setTimeout(ms)` or
    `test.slow()` (three times the limit) inside a test is its exception, and
    a slow worker-scoped fixture takes its own `{ timeout }`.
    `reportSlowTests` lists slow files, by default only those over 5 minutes:
    set its `threshold` from the suite's measured times. The `list` reporter
    prints each test's time, and `['junit', { outputFile: '<file>' }]` keeps
    them.
  - Playwright tests create their records through the app's API (the
    `request` fixture) or the database, and start signed in: a `setup` project
    signs in once, through an API request where the app allows, saves
    `storageState`, and the browser projects depend on it; a worker-scoped
    fixture signs each worker in once, with its own account, when tests change
    server-side state. Only the sign-in screen's own test fills its form.

## Adoption

- Identify the package manager from the lockfile and preserve the existing
  module system, supported Node.js version, package entrypoints, and executable
  commands.
- For optional architecture package boundaries, propose a project-owned
  `## Package discovery` section with
  `` ### Discovery `npm`: Direct dependencies ``, `` - Adapter: `npm` ``,
  `` - Manifest: `package.json` `` and `` - Package root: `node_modules` ``.
  These are npm's usual project defaults, not a scan of every manifest or dependency tree. Declare additional manifests
  explicitly for independent packages, relative to the project; the package root
  is relative to each manifest's directory. Preserve an existing declaration.
  Only direct declarations and declared public entry files are inspected.
  Project-owned `file:` dependencies remain inspectable source; installed
  external packages are opaque. Linked or unavailable entries, runtime exports,
  re-exports and unsupported parsers retain explicit partial coverage. Do not
  install dependencies just to open an architecture view.
- Record the source's real dependency installation, build, verification,
  development, and production commands. Do not assume `npm run develop`,
  `npm test`, or `npm start` exists merely because a current foundation uses it.
- Identify every long-running process, its workdir, host/port handling,
  readiness signal, and shutdown ownership before declaring Outputs.
- For a host's optional `## Resource estimates` section (an opaque section
  whose grammar belongs to that host), distinguish dependency preparation,
  startup/build, and the ready runtime of each real declared output. For an
  unmeasured Node web development target, initial planning candidates are
  startup 1024 MiB typical / 1536 MiB high and running 768 MiB typical / 1536 MiB
  high; preparation can initially use 1024 MiB typical / 1536 MiB high. These
  are not benchmarks, guaranteed minima, or hard limits, and are not defaults
  for every small Node command. Prefer the selected framework's concrete
  proposal or measured application evidence, preserving an existing project
  declaration. Never infer a command or add Node's estimate to a framework
  estimate for the same process tree. Host measurements and owner limits stay
  in runtime-local state, not in this source contract.

## Connected development

- Default package type: `npm`

## Deslop

- Preserve the package's existing module system, package manager, public
  exports, registered commands, and supported runtime.
- Prefer direct modules and Node.js built-ins over wrappers that merely rename
  an operation.
- Keep single-consumer helpers private and close to their caller. Consolidate
  repeated argument, path, serialization, error, and process-lifecycle logic
  only when one clear shared operation exists.
- Make subprocess, listener, timer, and cleanup ownership obvious. Remove dead
  entrypoints and duplicate public exports instead of maintaining aliases.
