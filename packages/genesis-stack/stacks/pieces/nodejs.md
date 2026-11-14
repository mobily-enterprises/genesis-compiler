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
- The proposed host-owned `## Connected development` section names `npm` as
  the default package type. It does not declare repositories or executable
  preparation. When connected development is needed, preserve that default in
  the complete project-owned section and declare the application's real source
  map, preparation and verification commands. An explicit `custom` connection
  uses its project-defined script instead of npm treatment. Do not invent a
  working recipe from the component name.
- A proven npm treatment: Prepare runs
  `npm install --no-save --install-links=false <source root>...` for the
  connected dependencies, which links each checkout into `node_modules` while
  `package.json` and `package-lock.json` stay unchanged; Verify resolves each
  package from the application root and fails unless it resolves to its
  connected source root. An ordinary `npm ci` restores the published packages.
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
- Sanity checks with Node.js. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with Node's and
  Playwright's own tools:
  - `node --test` runs test files in parallel: `--test-concurrency` defaults to
    `os.availableParallelism() - 1`, and a shared machine passes its budget as
    `--test-concurrency=<n>`. Never force `--test-concurrency=1` to hide a
    collision between files; fix their isolation. A file that truly cannot run
    beside others runs in its own command, which states why.
  - The default `--test-timeout` is `Infinity`, so a hung file never fails: set
    one. `--test-force-exit` hides what keeps a file alive; find and release it
    instead.
  - Playwright runs test files in parallel on half the logical cores, and a
    file's tests in order unless `fullyParallel` is set. Never set `workers: 1`
    to hide a collision. Its default test timeout is 30 seconds, and
    `maxFailures` defaults to 0, no cap: set a low cap only on a diagnosis run.
  - Count a list's queries at a few rows and at a realistic number through the
    database client's query event or log.
  - Narrow in the database client's query (its `where`, `limit` and count),
    never with an array's `filter`, `find`, `some` or `slice` on rows already
    read.

## Adoption

- Identify the package manager from the lockfile and preserve the existing
  module system, supported Node.js version, package entrypoints, and executable
  commands.
- For optional architecture package boundaries, propose a project-owned
  `## Package discovery` section with `### Discovery \`npm\`: Direct dependencies`,
  `- Adapter: \`npm\``, `- Manifest: \`package.json\`` and
  `- Package root: \`node_modules\``. These are npm's usual project defaults,
  not a scan of every manifest or dependency tree. Declare additional manifests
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
