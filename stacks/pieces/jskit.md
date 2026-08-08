# Stack piece: jskit

## Description

JSKIT scaffolding, package generators, Vue surfaces, and Genesis module boundaries.

## Requires

- `nodejs`

## Execution environments

### `browser`

- Kind: `browser`.
- Components: `jskit`.
- May use: `shared-runtime` via `in-process`.
- May use: `server` via `transport`.
- Runs Vue pages and browser surfaces through browser platform APIs.

### `shared-runtime`

- Kind: `universal`.
- Components: `jskit`.
- Runs platform-neutral JSKIT package contracts unchanged in browser and server
  hosts and uses only APIs and dependencies available in both.

### `server`

- Kind: `server`.
- Components: `nodejs`, `jskit`.
- May use: `shared-runtime` via `in-process`.
- May use: `browser` via `build`.
- Runs JSKIT server packages and the application HTTP process on Node.js.

### `command-line`

- Kind: `command-line`.
- Components: `nodejs`, `jskit`.
- Runs JSKIT lifecycle commands and executable project tooling on Node.js.

### `build`

- Kind: `build-tool`.
- Components: `nodejs`, `jskit`.
- May use: `browser` via `build`.
- Builds and verifies browser-consumable output without becoming a browser
  runtime.

## Environment

- `PORT` and `HOST` may select the Fastify listener when the generated
  application exposes those inputs.
- `JSKIT_SERVER_SURFACE`, or the compatible project fallback
  `SERVER_SURFACE`, may select a server surface.
- `VITE_SURFACE`, `VITE_DEV_PORT`, `VITE_API_PROXY_TARGET`, and
  `VITE_CLIENT_ENTRY` may select client surfaces and development bindings.
- Declare only the inputs actually supported by the assembled application.
  Secret values remain external.

## Seeding

- Consult the installed JSKIT agent documentation and authoritative
  documentation for the selected release before choosing commands.
- Create the native application with `@jskit-ai/create-app` and its required
  options. When the generator requires an empty target, scaffold into a
  temporary child directory, integrate the meaningful result, and remove the
  temporary directory.
- Use `jskit add package` and `jskit add bundle` for JSKIT-owned lifecycle
  changes. Do not imitate generator output or hand-edit managed projections
  when a native command owns the mutation.
- A feature generator is applicable only when its generated product behavior
  satisfies the immutable requirements. If a generator necessarily adds
  forbidden authentication, accounts, tenancy, or another product capability,
  retain the JSKIT scaffold and lifecycle but implement that feature through
  documented JSKIT package interfaces. Record the generator incompatibility in
  Project guidance; do not imitate its managed output.
- Inspect `AGENTS.md`, `.jskit/lock.json`, generated package descriptors,
  package scripts, and the complete generated tree before deciding that
  construction is complete.
- Preserve the generated lock, configuration, package, CI, and test structure;
  remove dependency directories, build output, caches, verification receipts,
  and temporary scaffolds from project source.

## Development

### Genesis structure

- Program primaries are externally meaningful JSKIT packages under
  `packages/<package>/`, executable commands, framework-invoked JavaScript or
  MJS configuration, Vue Router route documents and routed hosts under
  `src/pages/`, named public surfaces and placement contracts, and the Vite
  HTML document.
- For every routed primary under `src/pages/`, derive its public route from the
  installed JSKIT/Vite file-routing convention, record `route` boundary
  evidence with the inspected router source, exact route in `resource`, and
  routed Program symbol in `symbols`, and state that exact route in the
  provider Program. A Program module that navigates to that route links the
  routed provider under Uses and states the same route; it does not pretend to
  import the destination component.
- Treat every Vue file discovered beneath the configured `routesFolder` as a
  public routed document, regardless of whether its directory name begins
  with `_` or resembles a private component folder. Never allocate a private
  Vue auxiliary beneath that tree unless the inspected router configuration
  proves an exact exclusion for its path. Inline single-consumer presentation
  into the routed primary or keep it under a non-route source root and record
  that exact ownership instead. After generation or conversion, inspect the
  generated route manifest and reject unexpected component or helper routes.
- `packages/main/` is application composition, configuration, registration,
  and lightweight glue rather than a feature bucket. Substantial server
  capabilities belong in dedicated local packages.
- Package-internal providers, actions, services, repositories, schemas,
  validators, route adapters, layouts, root hosts, fallback views, and
  single-consumer presentation components remain private support of their
  nearest public package, command, route, document, surface, or tool primary.
- Framework-fixed private files remain at their authoritative locations and
  are recorded as exact ownership paths. A fixed location does not itself make
  an externally invoked file private.
- A side-effect-only browser bootstrap loaded by one HTML document belongs to
  that document. Public routes and handlers appear in Program behavior but do
  not become separate modules when one command or package is their only
  independent production owner.
- JSKIT-generated developer-platform launchers such as
  `.vibe64/bin/preview-identity` are retained framework operational artifacts,
  not application Program boundaries. Preserve their executable mode and exact
  generator-owned path. Do not invent a supported-language wrapper merely
  because the launcher has no installed target adapter.
- Apply the minimum-public-surface rule. JavaScript exports and test imports do
  not promote private helpers. A helper directly required by two independent
  Program primaries becomes a justified shared Program boundary or the
  architecture must be reworked.
- Assign a package-exported, platform-neutral contract that is executed
  directly by independent browser and server Program modules to
  `shared-runtime`. Keep its host-specific consumers in `browser` and `server`;
  their public application interaction still crosses `transport`.

### Native generators

- Treat a generator invocation as one adoption event, not as a list the caller
  must reconstruct manually. The caller may pass the generated Program file or
  one representative implementation file to `genesis convert`, together with
  a concise `--hint` naming the JSKIT generator and feature. Conversion uses
  imports, package descriptors, routes, tests, migrations, package manifests,
  and `.jskit/lock.json` to discover the evidence-backed family. Concurrent
  changed files without that evidence remain unrelated and untouched.
- When a future JSKIT generator emits `genesis/...md`, that Program is the
  authoritative feature contract. Preserve it byte-for-byte, use its declared
  public boundary and symbols, bind the generated primary and private support
  through realization metadata, and block rather than silently rewriting the
  Program when implementation does not satisfy it. JSKIT does not need to call
  Genesis internally.
- When the native generator does not emit Program, use the representative
  implementation anchor to plan the minimum public Program architecture in the
  ordinary conversion pass. The reviewed plan remains the point at which the
  developer accepts ownership and public boundaries.
- `feature-server-generator scaffold` creates one dedicated non-CRUD server
  package. A framework-loaded descriptor is a small plugin Program that Uses
  the separately exposed service when the generated provider supplies public
  route or transport operations; the service owns its provider, route
  registration, and single-consumer helpers. Without such a distinct public
  service boundary, keep the generated server capability together. The fact
  that JSKIT lifecycle tooling also reads the descriptor does not make either
  boundary a command-line module.
  Package-exported actions remain their observed external boundary; a
  validator used directly by both that action boundary and the provider-owned
  route adapter may form a justified shared server module.
- `crud-server-generator scaffold` creates three public boundaries: the small
  JSKIT plugin descriptor loaded by the framework, the authenticated service
  owning the provider and private server layers and routes, and the exported
  shared-runtime resource contract. The plugin Program Uses the service
  operations and shared resource; it never claims the transport operations as
  its own Provides merely because the descriptor registers the provider.
  Server actions, route adapters, repository, and service helpers remain
  private implementation of the service;
  `scaffold-field` extends that resource family after a schema change.
- `crud-ui-generator crud` creates a route tree from a shared CRUD contract.
- When a generated CRUD form-fields file carries separate create and edit
  lifecycle markers and the corresponding routed primaries directly consume
  its different field-table exports, describe that exact file in the Project
  stack guidance as one indivisible generated structured-value module only
  when both routed Program modules already name their respective values under
  Uses. Keep that declared module shared and do not require every field table
  to be consumed by every route. Source imports alone cannot invent those
  public Program dependencies: with authoritative Programs that omit them,
  conversion must regroup the implementation so the field tables remain
  private or block for a deliberate Program correction.
- `ui-generator` groups `page` output with its placement, `placed-element`
  output with its component and placement, `add-subpages` output with its
  routed host, and `outlet` output with the Vue host owning the placement seam.
- Generator-owned dependencies, files, migrations, text mutations, and CI
  projections remain tracked by `.jskit/lock.json`.

### Retained output and verification

- Retain `package.json`, `package-lock.json`, local declarative package
  manifests, `.jskit/lock.json`, migration files, structured data,
  deployment declarations, managed CI, static assets, generated declarations,
  and unsupported-suffix artifacts.
- Treat `node_modules/`, `dist/`, coverage, Playwright results and reports,
  `.vite/`, `.jskit/cache/`, and `.jskit/verification/` as disposable output.
- Keep server, client, and end-to-end tests as retained verification associated
  with the public primary they exercise. Tests do not own implementation.

## Commands

- Prepare `dependencies`: `npm` `ci`
- Develop `frontend`: `npm` `run` `dev`
- Develop `backend`: `npm` `run` `server`
- Verify `server tests`: `npm` `test`
- Verify `client tests`: `npm` `run` `test:client`
- Verify `lint`: `npm` `run` `lint`
- Verify `production build`: `npm` `run` `build`
