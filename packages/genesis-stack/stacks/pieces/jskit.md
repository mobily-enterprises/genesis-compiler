# Stack piece: jskit

## Description

AI-first JSKIT runtime capabilities, tested source patterns, Vue surfaces, and
application-owned composition. Authoritative framework documentation:
https://mobily-enterprises.github.io/jskit-ai/

## Requires

- `nodejs`

## Guidance

- Derive one smallest JSKIT lane from established product intent instead of
  asking the user to choose framework shape: a public page uses the minimal
  foundation; navigation or settings uses the shell foundation; persistent
  records add the matching database integration and one CRUD pattern;
  login-required records use the shell, authentication, matching database
  integration, and one CRUD pattern; and an administrative dashboard uses the
  shell plus its relevant authenticated dashboard pattern. These are routing
  examples, not substitutes for unresolved product, access, or data decisions.
- Read the authoritative JSKIT framework guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/` and only the foundation
  and next source pattern required by that lane from
  `https://mobily-enterprises.github.io/jskit-ai/patterns/`. Do not compare every
  foundation, clone the whole framework repository, inspect unrelated package
  internals, or delegate research unless a concrete failure requires one exact
  investigation.
- Before writing or reviewing JSKIT server code (a feature, provider, action,
  service, repository, route, error or test), read the typed features guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features`.
  `npm run lint` checks its rules through `@jskit-ai/config-eslint`, and each
  finding links the section that explains it. Fix a finding in the code; excuse
  one only with the guide's `readable-check: allow` comment and reason prefix.
  Do not add project rules that repeat or contradict the guide.
- Before writing or reviewing JSKIT client code (a Vue component, composable or
  client provider), read the client features guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/client-features`.
  Client code listed in `clientFeaturesConfig` is held to its rules as lint
  errors, the same way the typed features rules hold server code.
- When local authentication is selected, ask whether the relevant application
  surfaces are public or login-required and expose
  `AUTH_LOCAL_SESSION_SECRET` as a required environment name in the project's
  established environment contract and committed environment example. Never
  commit or invent its value; the proposed Deployment lists it as a generated
  secret, so the deployment consumer supplies its production value.
- An application with accounts always has the host's browser-preview login,
  without waiting to be asked: when adding authentication, add the
  `auth/auth-surface` pattern's executable `tools/preview-identity` and copy its
  exact `#### Preview identity` block (Command `tools/preview-identity`,
  Protocol `vibe64.preview-identity.command.v1`, Identity types `email`
  `user-id`, Enabled environment `AUTH_DEV_BYPASS_ENABLED`, Secret environment
  `AUTH_DEV_BYPASS_SECRET`, Runtimes `nodejs`) under each web `Outputs` target
  (`app` and `test-app`).
- The whole browser suite is `npm run test:e2e`: the `browserTestConfig()` in
  `playwright.config.mjs` builds the production frontend once and starts one
  app server and one copy of `BROWSER_TEST_DB_NAME` per Playwright worker, so
  run it that way on a developer machine, a test machine and in CI, and keep
  that config. The `test-app` Outputs target is for interactive checks (Test
  Preview) and managed runs: in a Vibe64 session, where browser suites run
  through the host, `vibe64-helper playwright --target test-app npm-run test:e2e`
  runs the same suite against it, never against the normal target, whose data
  is the person's. Its Run line, `jskit browser-test-server` `{host}` `{port}`
  `{workers}`, serves as many servers of that config as the host's `{workers}`
  asks for (worker *i* on `{port}`+*i*, each on its own copy of the test
  database). It needs `@jskit-ai/jskit-catalog` 0.2.107 or later: 0.2.104 to
  0.2.106 serve one server and refuse `{workers}` (their Run line ends at
  `{port}`), and earlier releases have no such command, so move the project
  with `npm run jskit:update` before declaring the target.
  Which existing accounts the preview uses stays the person's choice; never
  create users for it.
- Environments with JSKIT. Apply the "Environments" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` through
  `APP_ENV`, as JSKIT's environments guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/environments`
  says: `development`, `staging` or `production`, and JSKIT's own `test`
  inside automated test runs. JSKIT's development command sets `development`
  and its test commands `test`; the host gives each deployed environment
  `staging` or `production`. JSKIT and application code decide side effects,
  development shortcuts, the environment banner and test databases through
  JSKIT's one helper for it, never `NODE_ENV`; a missing or unknown
  `APP_ENV`, or a leftover `SIDE_EFFECTS`, refuses to start. Staging sends
  email and SMS only to `STAGING_EMAIL_TO` and `STAGING_SMS_TO` (logged when
  unset), or to the people they are for when the host sets
  `STAGING_REACHES_REAL_PEOPLE=true`, and logs push, webhooks and connector
  writes; development logs all.
- `NODE_ENV=production` picks optimised builds and library modes only, on
  staging and production alike, and a server whose `APP_ENV` is `staging` or
  `production` refuses to start without it. JSKIT never sets it. The proposed
  Deployment sets it on the Serve step only. Never make it a
  project-wide default or set it for dependency installation: `npm ci` would
  then omit the devDependencies the Build step needs, such as Vite.
  `vite build` sets it for its own process only. In staging and production
  JSKIT's local authentication requires `AUTH_LOCAL_SESSION_SECRET`, refuses
  `AUTH_DEV_BYPASS_ENABLED`, and issues `Secure` session and CSRF cookies with
  the `__Host-` prefix, so the first such start signs everyone out once.
- Before creating or modifying JSKIT Vue/Vuetify UI, read the Material 3
  contract at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3`
  completely. A screen of text on neutral surfaces, with no icons, no colour
  role carrying meaning and no focal point, is unfinished, even when it breaks
  no rule.
- Implement Material 3 through JSKIT patterns, shared screens, shell and
  placement seams, app-owned theme configuration, and supported Vuetify APIs.
- Use geometry-preserving Material skeletons for content that is still
  loading, so nothing jumps when the data arrives. A control's own loading
  state is the right signal and stays: `SelectField`'s `loading` while its
  options load, which JSKIT's client guide requires, and the same `loading` on
  `v-autocomplete`, `v-combobox` and `v-data-table` draw Vuetify's thin
  progress line along the control. When possible, avoid ad-hoc spinners: a
  circular indicator on a button (`v-btn`'s `loading` draws one) or in place of
  content, and a whole-page or blocking spinner. A running action keeps a
  stable pending label ("Saving…"): `pending` on `ShellPageAction` and
  `ShellPrimaryAction`, `v-pending` on other buttons, rather than `disabled`.
- Keep resource-load and field errors in context, but route transient
  user-command failures through JSKIT's shared non-layout-shifting action
  feedback/snackbar path.
- Test databases have two names, the only ones JSKIT reads: `TEST_DB_NAME`
  for Node test files and `BROWSER_TEST_DB_NAME` for browser workers, each
  different from `DB_NAME`, `STAGING_DB_NAME`, `PRODUCTION_DB_NAME` and the
  other. The Stack's database Resource binds `testDatabase` to exactly
  `TEST_DB_NAME` and `browserTestDatabase` to exactly
  `BROWSER_TEST_DB_NAME`; a binding to any other name is never read. A run
  gives each test file, and each browser worker, a database of its own: the
  named one, then copies `<name>_1`, `<name>_2`, ... up to the machine's test
  budget, each restored from one stored snapshot of the schema and rows the
  migrations build, which is rebuilt only when a migration or
  `package-lock.json` changes. A browser run's `prepare` module then seeds each
  copy, and `browserTestConfig()` builds the production frontend once per run,
  reused while the files it read are unchanged. So the database user creates,
  uses and drops `<name>_N`: on MySQL or MariaDB grant it `<name>` and
  `<name>\_%`, with each `_` and `%` in the name escaped as `\_` and `\%` too
  (`app\_test` and `app\_test\_%` for `app_test`), since a grant reads an
  unescaped `_` as any one character and `%` as any characters; on
  PostgreSQL `CREATEDB`. A run that cannot make its copies says why at its
  start and end, and fails. Never reset `DB_NAME`, share these names, or point
  a test runner's `DB_NAME` elsewhere to pass safety checks. Only the
  full-history migration check, `jskit migration-history`, replays every
  migration, as its own step, which each JSKIT database piece declares.
- Verification declares each section of the whole suite as its own entry,
  cheapest first: `jskit check`, lint, the Node tests (`npm test`: unit and
  database files), the client tests, then the browser suite on the production
  build (`npm run test:e2e`, whose `browserTestConfig()` builds the production
  frontend, so a separate build entry would build twice). `npm run verify` runs
  exactly these sections, in the same order, browser included, and with a database piece `jskit
  migration-history` last: it is the whole suite a pass or a person runs at
  the end. Each section takes its concurrency from the machine's test budget
  and ends with its slowest files (`jskit test`, Vitest and
  `browserTestConfig()` print them); a slow section is fixed, never dropped.
- Sanity checks with JSKIT. Apply the engineering baseline's checks and
  `.agents/skills/genesis-project/references/sanity-checks.md` with JSKIT's
  mechanics, described at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/sanity-checks`.
  Integration tests restore `TEST_DB_NAME` from the stored schema snapshot,
  rebuilt only when a migration or `package-lock.json` changes, as
  `https://mobily-enterprises.github.io/jskit-ai/guide/app-setup/database-layer#integration-test-databases`
  describes; list, batch and write paths compare their query counts at
  realistic sizes, as
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#query-counts-at-realistic-sizes`
  describes. A read narrows in its query, with the filters the resource's
  `searchSchema` maps (a field, an id list, `q`), never with `filter`, `find`
  or `slice` on rows a query returned; a list's Search box and a lookup field's
  autocomplete send `q` to the server, which narrows only where that resource
  maps `searchSchema.q`.
- Test time limits with JSKIT. JSKIT's runner applies the "Tests: time
  limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` itself:
  `jskit test` bounds each file and the run and prints each run's slowest
  files and tests, `browserTestConfig()` limits each browser test, and
  `test-time-bounds.json` holds the suite's bounds and each measured
  exception. Node tests take their per-test limit from that file's `testMs`
  where `jskit test` applies it; with a JSKIT version that does not, pass
  `--test-timeout=<ms>` to `jskit test`. The current defaults are on
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#test-files-run-in-parallel`
  and
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/test-pass#each-run-takes-the-time-its-work-needs`.
  Use them rather than the nodejs piece's runner settings, and raise a bound
  only as those pages say, with the measurement in the commit.
- Running on more than one server with JSKIT. Apply the "Running on more than
  one server" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` as JSKIT's guide
  at `https://mobily-enterprises.github.io/jskit-ai/guide/app-setup/more-than-one-server`
  says, read completely. Select `jskit-bucket` for stored files and
  `jskit-redis` for live updates; those pieces own their settings. Local
  sign-in keeps users and sessions in the database with
  `@jskit-ai/auth-provider-local-db-core`, and in files under
  `AUTH_LOCAL_STORE_DIR` without it, which ties the app to one server. A
  route's `rateLimit` and auth's own limits count in each copy's memory, so
  each copy allows the whole limit: tell the person when that matters.

- When application integrations are requested or `integrations.json` exists,
  treat that file as the application-owned configuration used by both editor
  forms and CLI work. Inspect the selected provider's installed package README
  and setup instructions before changing its registration, scopes or callbacks.
  For catalogue providers, start with `@jskit-ai/connectors-catalog/README.md`
  and its `docs/<provider-id>.md`; separately packaged providers own their docs.
  Do not configure every provider merely because the catalogue is installed.
- Read credentials through the declared Env references on the server. Keep
  registrations, callbacks, connection persistence and refresh/revocation with
  the application. Use its durable identity rather than deriving identity from
  a deployment URL. Shared administrator connections and each app user's
  connections require distinct authorization and storage scopes.
- For Stripe/Paddle subscription features, read the installed
  `@jskit-ai/payments-core/docs/standalone.md` and `docs/contract.md` before
  composing its ordinary libraries, package migrations and authenticated app
  routes. `extensions.payments` in the same configuration declares plans and
  environment bindings; an editor is not needed to author it. Missing package
  availability or provider credentials must be stated, not silently invented.
- If the project uses an editor integration-setup command, implement the exact
  supplied static operation contract through the app's existing command entry
  point. Keep local administrator authority separate from customer web routes;
  input fields never grant administrator access. Verify the requested provider
  outcomes and denied access with controlled fixtures. Genesis transports
  guidance and opaque declarations; it does not execute integrations or payments.
- Common asks have a JSKIT recipe, a ready plan naming JSKIT's own owners:
  read it before planning, propose the simple way first, then say there are
  other options if you want to discuss. The app on a phone, an icon, push
  notifications or sharing in:
  `https://mobily-enterprises.github.io/jskit-ai/guide/recipes/installable-app`;
  working offline:
  `https://mobily-enterprises.github.io/jskit-ai/guide/recipes/offline-study`;
  whether the app is useful, what is missing or what to build next:
  `https://mobily-enterprises.github.io/jskit-ai/guide/recipes/usefulness-study`;
  charging, plans or credits:
  `https://mobily-enterprises.github.io/jskit-ai/guide/recipes/payments-and-subscriptions`;
  inviting a team, or roles:
  `https://mobily-enterprises.github.io/jskit-ai/guide/recipes/invite-people-with-roles`;
  photos and files:
  `https://mobily-enterprises.github.io/jskit-ai/guide/recipes/file-uploads-and-images`;
  reminders, scheduled emails or digests:
  `https://mobily-enterprises.github.io/jskit-ai/guide/recipes/reminders-and-digests`;
  another language:
  `https://mobily-enterprises.github.io/jskit-ai/guide/recipes/another-language`.
  A study recipe changes nothing and ends in a plan.
- Shipping the app to phones ("install on my phone"): propose the installable
  web app first,
  `https://mobily-enterprises.github.io/jskit-ai/guide/recipes/installable-app`:
  people install it from its website and get push notifications, an unread
  badge and sharing in, with no store. The other option, when the person
  wants to discuss it, is a native store app through Capacitor
  (`https://mobily-enterprises.github.io/jskit-ai/guide/app-extras/mobile-capacitor`):
  the host-owned
  `## Packaging` section is written only when the person adds a mobile target.
  It declares a separate `web-bundle` package whose Build produces the bundled
  client (Output its build folder) with the absolute HTTPS API base the client
  calls, then a `capacitor` package with `Content: package <that id>`,
  `Platforms: android`, a permanent reverse-DNS `Id`, `Name`, a committed
  1024x1024 PNG `Icon` without transparency, `Version from: package.json` and
  one `Permission` line, with a plain reason, per native capability. The host
  generates and discards the native project on every build: never commit
  `android/`, `ios/`, `capacitor.config.*`, Gradle files, build numbers or
  signing keys. Native plugins are ordinary client dependencies at the exact
  versions in `package-lock.json`, and the host's shell is Capacitor 8; it
  blocks a lockfile mismatch or another major. `@jskit-ai/mobile-capacitor`
  depends on Capacitor 8 since jskit-catalog 0.1.293; a project on an older
  JSKIT release moves with `npm run jskit:update` before its client is
  packaged. A deep-link scheme and app-link
  domains live once in `## Environment defaults` (for example `APP_URL_SCHEME`,
  `APP_LINK_DOMAINS`) and Packaging names them with `Deep link scheme from` and
  `App link domains from`; the server's CORS and OAuth callbacks must accept
  the app's origin and scheme.

## Adoption

- Read the authoritative existing-application migration guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/app-setup/existing-application-migration`
  completely before editing Stack or assessing readiness.
- Inventory the coordinated `@jskit-ai/*` package graph, application-owned
  composition, package-owned migrations, explicit repositories/features/named
  actions, and current client resources without running a broad package update.
- Compare the real package scripts with JSKIT's current Workspace setup,
  Outputs, Verification, and consumer-owned Deployment proposal. Genesis keeps
  that extra section opaque; the deployment consumer validates it. Older source
  needs a complete project-owned override until a separately approved port
  supplies the current commands.
- When an established Deployment's Serve step lacks `NODE_ENV=production`, add
  it: a server whose `APP_ENV` is `staging` or `production` refuses to start
  without it. Each deployed environment's settings first hold what staging and
  production require, such as a sender for its email and
  `AUTH_LOCAL_SESSION_SECRET` unless the Deployment generates it; a missing
  value stops the next deployment from starting, naming it.
- When an established Deployment lacks the proposal's
  ``- Generated secrets: `AUTH_LOCAL_SESSION_SECRET` `` entry, add it (keeping
  any names it already lists), so the deployment consumer supplies the
  production session secret the application never commits.
- Inspect existing setup and database preparation for both migration discovery
  and an app-owned idempotent seed. Never infer `db:prepare` from the selected
  component when the script or preparation file does not exist.
- When the project declares an application-owned identity exchange for a host's
  browser preview, preserve its command, selectors, protocol, environment names,
  runtime and timeout in the project's existing section. When an application
  with JSKIT accounts lacks it, add it from the `auth/auth-surface` pattern as
  in Guidance.
  A host-saved identity name/value is not a substitute for this application
  contract.
- Treat generator descriptors, receipts, sync commands, legacy service
  locators, and retired tool manifests as migration evidence only. Translate
  live facts into current source/Stack and report remaining port work; do not
  add compatibility readers or claim adoption performed the port.
- Compare the application's `eslint.config.mjs` with the foundation pattern's:
  `typedFeaturesConfig` over the server and shared code of each converted
  package, `sizeLimitsConfig` over all hand-written code and `formatterConfig`.
  Report the packages not yet listed, and the findings that keep them out, as
  remaining port work; never lower a rule to `warn` or excuse findings in bulk
  to make lint pass.
- Review the proposed `## Resource estimates` section (a host-owned opaque
  section whose grammar belongs to the consuming host) against the application's
  actual Outputs target ids and Workspace setup. Its initial Node development
  estimates are planning hints, not measured requirements, hard memory limits,
  or a promise of available capacity. Keep startup/build and ready runtime
  separate, and give an isolated test target its own estimates. Do not add a
  shared database's full footprint to every application target. Hosts own
  measured history, admission and limits outside project source; they do not
  rewrite this section as they learn. Preserve an existing project section.

## Workspace setup

- Prepare `Install dependencies` from `package.json` `package-lock.json` `packages/*/package.json` `.npmrc` with `nodejs` when `package.json` exists: `npm` `install`

## Environment files

- Dotenv `.env`

## UI discovery

### Discovery `vue-pages`: Application pages

- Adapter: `jskit`
- Surface: `app`
- Mode: `filesystem`
- Page root: `src/pages`
- Registration: `vite.config.mjs`
- Component root: `src/components`
- Component root: `packages`

## Architecture inspection

### Inspector `vue`: Application pages, routes and function calls
- Runtime: `nodejs`
- Directory: `.`
- Command: `node` `node_modules/@jskit-ai/shell-web/src/architecture/cli.js` `--alias` `@=src` `--calls`
- Required files: `node_modules/@jskit-ai/shell-web/src/architecture/cli.js`
- Timeout seconds: `90`
- Max output bytes: `67108864`
- Preview locator: `node_modules/@jskit-ai/architecture-inspector/src/previewLocator.js`

## City regions

- Ignore `**/test/**`
- Ignore `**/tests/**`
- Ignore `**/__tests__/**`
- Ignore `**/*.test.*`
- Ignore `**/*.spec.*`
- Match `packages` as `Packages`: `packages/**`
- Match `source` as `Source`: `src/**`
- Fallback `everything-else` as `Everything else`

## Outputs

### Target `app`: Run app

- Default.
- Mode: `interactive`
- Runtimes: `nodejs`
- Run `Develop`: `npm` `run` `develop`

#### Presentation

- Kind: `web`
- Preferred port: `3000`
- URL path: `/`
- Ready when: `GET` `/api/health` returns `200`

### Target `test-app`: Test Preview

- Mode: `interactive`
- Data: `test`
- Runtimes: `nodejs`
- Run `Serve on the test database`: `node_modules/.bin/jskit` `browser-test-server` `{host}` `{port}` `{workers}`

#### Presentation

- Kind: `web`
- URL path: `/`
- Ready when: `GET` `/api/health` returns `200`

## Resource estimates

### Output `app`

- Startup typical MiB: `1024`
- Startup high MiB: `1536`
- Running typical MiB: `768`
- Running high MiB: `1536`

### Output `test-app`

- Startup typical MiB: `1024`
- Startup high MiB: `1536`
- Running typical MiB: `768`
- Running high MiB: `1536`

### Workspace setup

- Typical MiB: `1024`
- High MiB: `1536`

## Deployment

- Runtimes: `nodejs`
- Recreate on restore: `node_modules`
- Generated secrets: `AUTH_LOCAL_SESSION_SECRET`
- Ready when: `GET` `/api/health` returns `200`
- Prepare `Install dependencies`: `npm` `ci`
- Build `Build`: `npm` `run` `build`
- Serve `Start`: `env` `NODE_ENV=production` `npm` `start`

## Deslop

- For every affected JSKIT screen, read the Material 3 contract at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3`
  and execute its audit.
- Use JSKIT patterns, packages, resources, composables, screens, and placement
  seams instead of parallel framework plumbing.
- For affected JSKIT server code, apply the typed features guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features`
  and leave `npm run lint` without findings: collaborators required and typed,
  actions one line from `create<Name>Actions`, refusals with their own code,
  the environment from the caller, files and functions within the guide's
  size limits at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/typed-features#size-limits`.
- For affected JSKIT client code (Vue components, composables, client
  providers), apply the client features guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/client-features`,
  simple code first, and leave `npm run lint` without findings where the code
  is listed in `clientFeaturesConfig`: options and props typed and required,
  no probes, a fixed result shape, listeners released, no module state.
- Treat copied pattern source as app-owned and customizable. Adapt routes,
  placements, and infrastructure tests coherently; when replacing a foundation
  route, update its baseline browser coverage instead of deleting it.
- Consolidate repeated validation, pending/error state, API access, and page
  behavior at the shared resource or established JSKIT seam.
- Replace transient command-error alerts that shift page content with the
  established JSKIT action feedback/snackbar seam; preserve stable in-page
  resource-load errors, retry states, and field validation.
- Replace generic in-content spinners with Material skeletons that reserve the
  final layout, and verify that loading completion does not shift content.
  Keep a control's own loading line (`SelectField`'s, a field's or a table's
  `loading`): it is not a spinner. Find spinners by what renders
  (`v-progress-circular`, a button's `loading`), not by `loading` props.
- Remove pass-through wrappers and abandoned scaffold code only when doing so
  preserves routes, placements, baseline tests, and observable behavior.

## UI pass

- Read JSKIT's Material 3 rules at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3`
  and its UI pass method at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/ui-pass`
  completely, then follow the method for the resolved scope: the changes, a
  section, or the whole app.
- Navigation and Up are must-fix at every scope: plain
  `npx jskit check`, which `npm run verify` runs, fails on every `nav/*` rule.
- Run `npx jskit check m3` on the scope (the changed UI files, the section's
  directory, or no paths for the whole app) until it reports nothing, and
  `npx jskit check` until it passes.
- The checks cannot see layout, spacing or contrast; look at every screenshot
  for those. A flat or text-only screen is a finding the pass fixes as JSKIT's
  A finished screen at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3#a-finished-screen` says.

## Identity pass

- Read JSKIT's visual identity page at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/visual-identity`
  and its Material 3 rules at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3`
  completely. The identity lives where that page puts it: the seed and a
  named colour per content kind in `src/theme/index.js`, every content colour
  in `src/theme/palettes.js`, the cover and empty-state art in
  `src/components/art/`, the logo with `favicon.svg`, the startup shell in
  `index.html`, and sign-in in the auth surface's `AppBrand.vue`.
- Run `npx jskit check m3` until it reports nothing and `npx jskit check`
  until it passes, then take the screenshots as JSKIT's UI pass method shows.

## Quality pass

- Read JSKIT's quality pass page at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/quality-pass`
  completely: where loading, empty, error and refused states live in a JSKIT
  app, how each refusal carries its own code to `useJskitText()`'s
  `serverMessage()`, and how Playwright forces each state.
- Run the focused Vitest and Playwright tests of the affected screens;
  `npm run verify` is the whole run the pass asks the person about at its end.

## Data pass

- Read JSKIT's data pass page at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/data-pass`
  and its data access guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/data-access`
  completely: the table resource is each table's one owner, Knex migrations
  carry constraints and indexes, and `expectFlatQueries()` compares a path's
  queries at a few rows and at a realistic number on `TEST_DB_NAME`.
- Leave `npm run lint` (which reports narrowing in code) and `npx jskit check`
  without findings.

## Security pass

- Read JSKIT's security pass page at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/security-pass`
  completely: each route's `auth` and `permission`, a table resource's
  `ownership` and row policy scoping every handle call, `expectScoped()` for
  another workspace's rows, `rateLimit` and `config.auth.rateLimits`, the
  first account's setup code, and what staging and production require, such
  as `AUTH_LOCAL_SESSION_SECRET`.
- Try each refusal through `app.inject` on the test server; `npm run verify`
  is the whole run the pass asks the person about at its end.

## User experience pass

- Read JSKIT's user experience pass page at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/ux-pass`
  completely: main tasks as `shell.primary-nav` placements and each inner
  page's `jskit.parent`, `ShellPrimaryAction` for a list's New and a record's
  one filled next step, a new form's `initialValue` or `createModel`,
  `saveSuccess` for where Save lands, `CrudDeleteAction`'s confirmation, Undo
  in the snackbar, and the app's words through `useJskitText()`.
- Walk each main task in the host's managed Preview or a Playwright spec;
  `npm run verify` is the whole run the pass asks the person about at its end.

## Speed pass

- Read JSKIT's speed pass page at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/speed-pass`
  completely: a client provider exported by its own subpath keeps screens out
  of every page's first load, a list reads its related records with `include`
  and its selected values by `filter[id]` in one request, and
  `countRuntimeQueries()` separates a route's database time from the rest. The
  test suite's speed is the Test pass's.
- Compare the build's chunk sizes and each main route's time before and after,
  and leave `npx jskit check` passing; `npm run verify` is the whole run the
  pass asks the person about at its end.

## Test pass

- Read JSKIT's test pass page at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/test-pass`
  completely, and work through its checklist item by item: each item names the
  command or file that proves it.
- `jskit test --databases` gives each test file running at once its own copy
  of `TEST_DB_NAME`, restored from a stored snapshot, and fails a run whose
  databases allow fewer files than the budget; `jskit test` runs the files in
  parallel within the machine's test budget (`V64_TEST_CONCURRENCY`, else half
  the CPUs) and ends with its slowest files. A file that needs an empty scratch
  database of its own claims one with `createPackageTestKnex()`, a second copy
  of the snapshot with `claimTestDatabaseCopy()`, its own copy afresh mid-file
  with `resetTestDatabase()`, and a fixture every file only reads is made once
  in a `--test-global-setup` module. Under `jskit test`, test processes and the
  app servers the browser tests start refuse connections to anything but
  loopback, unix sockets and the configured database host, naming the host and
  the fix; a file that must reach out says why, in the form the page names.
- Playwright runs `browserTestWorkers()`, half that budget, at least one,
  through `browserTestConfig()`: the production build, built once and reused,
  and a server, port and seeded database for each worker. A managed host runs
  the suite on its declared test target, `jskit browser-test-server`, which
  names `PLAYWRIGHT_PORT` so each worker opens its own server's database.
- `jskit migration-history` is the one check that replays the full migration
  history, as `APP_ENV=test`; no test file replays it.
- Run `npx jskit check` first: its test rules' findings are the pass's first
  items, each saying exactly what to change, and every one passes at its end.
- Time one whole run of each part (`npm test`, `npm run test:client`,
  `npm run test:e2e`) before and after; `npm run verify` is the whole run the
  pass asks the person about at its end.

## UI masterclass pass

- The design system is Material 3. The order of authority: Google's official
  Material 3 guidelines at `https://m3.material.io/`, plus the Android
  Material 3 and material-web component docs where the site only renders in a
  browser; then JSKIT's Material 3 rules at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3`
  and its UI pass method at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/ui-pass`; then
  the project's own UI rules where they agree. Read them all completely before
  writing the rubric.
- The rubric's official values are Material 3's: dp sizes, the type roles
  (display, headline, title, body and label, each large, medium and small),
  the colour roles, the shape scale, the state layers, the window classes
  (compact under 600, medium 600–839, expanded 840–1199, large from 1200), the
  navigation per window class (navigation bar, rail, drawer: as JSKIT's shell
  places them), 48dp touch targets, and contrast of 4.5:1 for text and 3:1 for
  UI, in light and dark. Number its design-system checks `M3-01`….
- The design-system expert is a Material 3 expert who reads Google's guidance
  first, then JSKIT's; a finding cites the Material 3 page or JSKIT rule it
  breaks.
- The shell's shared parts are JSKIT's: `ShellLayout` with its navigation bar,
  rail and drawer, the top app bar with `ShellUpButton` (Up) and a page's
  `close`, `ShellPageActions` and its "More actions" overflow,
  `ShellPrimaryAction`, and snackbars through `ShellErrorHost`. Screens built
  from a CRUD screen set (list, create, view, edit) are the app's shared and
  generated screens. A limit in a JSKIT component is fixed at JSKIT, under
  "Outside this scope".
- Theming: brand colours and type only through `src/theme/index.js` (its seed,
  `icons` and `typography`), never `font-family`, an opacity-made colour or
  `!important` in app CSS. The type roles title-medium, title-small and the
  labels use a real 500 weight: if the font stack has none, self-host a font
  that does, with its licence, and name it first in `typography`. Every colour
  role is defined for light and dark, including `inverse-surface`,
  `inverse-on-surface`, `inverse-primary` for snackbars and tooltips; status
  and risk colours come from the container roles (`success-container` with
  `on-success-container`, and the same for warning, info and error), and a
  test checks their contrast in both schemes. One icon per meaning across the
  app, enforced by a test; the active navigation destination uses the filled
  icon (the `Filled` variant). Margins of 16dp on compact and 24dp from medium,
  breakpoints at the window classes read from `useShellWindowSizeClass()`,
  a 4/8 rhythm for spacing, and corners from the shape scale only.
- The rubric has a design-system check of its own for JSKIT's A finished screen
  at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3#a-finished-screen`:
  a flat or text-only screen, with no icons, no colour role carrying meaning
  or no focal point, is a finding however many rules it keeps.
- Navigation and Up are must-fix. After each step run
  `npx jskit check m3` on the step's UI files until it reports nothing and
  `npx jskit check` until it passes, with the focused tests of what changed.
- Take the screenshots as JSKIT's UI pass method does (`emulateMedia` for the
  colour scheme, the managed browser or a temporary Playwright spec kept out of
  the repository), at 390, 768, 1024 and 1280 wide, full page; the checks
  cannot see layout, spacing or contrast.
- `npm run verify` is the whole run the pass asks the person about at its end,
  with the browser tests that changed in it.

## Verification

- Verify `jskit check`: `npm` `run` `jskit:check`
- Verify `lint`: `npm` `run` `lint`
- Verify `node tests`: `npm` `test`
- Verify `client tests`: `npm` `run` `test:client`
- Verify `browser tests on the production build`: `npm` `run` `test:e2e`
