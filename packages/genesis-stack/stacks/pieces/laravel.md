# Stack piece: laravel

## Description

Laravel application, Artisan, Composer, Vite, HTTP, and framework lifecycle
conventions. Authoritative framework documentation: https://laravel.com/docs/

## Requires

- `php`
- `nodejs`

## Guidance

- Use the Laravel version selected by the application and follow its matching
  official documentation. Preserve Laravel's application container, service
  providers, Eloquent models, validation, authorization, queues, events, and
  Artisan conventions instead of adding parallel framework plumbing.
- Treat `.env.example` as names and safe examples only. Keep actual `.env`
  values and secrets outside Git.
- Use Laravel's built-in `/up` health route unless the application deliberately
  changes it and updates its project Outputs contract.
- `APP_KEY` is required. Generate it once with
  `php artisan key:generate --show` and supply it through the environment
  facility as a secret. Never commit it, and never run `key:generate` without
  `--show` against a generated or shared environment file. Rotating it
  invalidates sessions and encrypted data.
- The proposed Workspace setup runs
  `php artisan migrate --force --no-interaction` after Composer installation.
  Setup never uses `migrate:fresh`; development sets `APP_ENV=development`
  (see "Environments with Laravel").
- A production deployment runs, in order:
  `composer install --no-dev --optimize-autoloader --no-interaction`,
  `npm ci` and `npm run build`, optionally `php artisan config:cache` and
  `php artisan route:cache`, then `php artisan migrate --force --no-interaction`,
  then serves the application on the listen address the host supplies.
  Readiness is `/up`; `vendor` and `node_modules` are recreated rather than
  restored. The proposed host-owned `## Deployment` section follows that order
  and serves through `php artisan serve` on the supplied `HOST` and `PORT`,
  PHP's single-process built-in server. Replace its Serve step with the
  application's production server (for example Octane or FrankenPHP) when real
  traffic needs one.
- Behind a local reverse proxy, trust only its loopback address (Laravel 11+:
  `$middleware->trustProxies(at: ['127.0.0.1', '::1'])` in
  `bootstrap/app.php`; older versions: `TrustProxies::$proxies`) so `url()`,
  `asset()` and redirects use the forwarded scheme, host and port. Set
  `APP_URL` for console-generated URLs. A stale `public/hot` makes `@vite`
  point at a stopped development server: delete it when `npm run dev` is not
  running.

- When application integrations are requested or `integrations.json` exists,
  read the application-owned file and the selected provider's supplied static
  schema, credential instructions, callback requirements and operation contract.
  Reuse those declarations rather than translating them into a second settings
  authority. Request missing contract material; do not guess fields or install
  JavaScript packages to interpret it. Configure only requested providers.
- Read Env-backed credentials through Laravel's configuration facilities and
  keep actual values outside source and browser responses. Implement provider
  calls, OAuth callbacks, persisted connections, token refresh and revocation
  using native PHP libraries and application services. Shared administrator
  accounts and app-user accounts need separate policies and storage scopes.
- For Stripe/Paddle payments, `extensions.payments` supplies the portable plan
  and environment declaration. Follow the supplied payment semantics and
  operation examples with native SDKs, migrations, transactions, signed raw-body
  webhook verification and idempotent reconciliation. The application owns
  billable subjects, entitlements, credits and provider mappings; neither
  Genesis nor the editor is a payment runtime. Static guidance does not prove
  a working payment implementation.
- Implement any requested integration-setup command as an app-owned Artisan
  command matching its supplied JSON input/output contract. A local administrator
  command and customer HTTP routes have different authority: use policies for
  the selected subject, derive customer actors from authenticated sessions and
  never accept an administrator flag from JSON. Keep commands usable from an
  ordinary CLI outside the editor. Verify with native tests and controlled
  provider fixtures; no Node or JSKIT runtime is required for integrations.
- The proposed host-owned `## Connected development` section names `composer` as
  the default package type; because Laravel requires `php` and `nodejs`, it
  supersedes their proposals, and that alone is complete: Vibe64 puts each
  connected `composer` dependency in effect in the session and proves it, and
  Save moves the project's manifest and lockfile to its version once that is
  published. Declare a Sources file and Prepare/Verify entries only for what
  Vibe64 does not do: a composition the project assembles (Verify required) or a
  `custom` connection's script. An npm front-end repository can set an explicit
  `npm` type for its connection.
- Vibe64's Composer treatment: an untracked `composer.connected.json` and its
  lock add a first symlinked `path` repository for each connected checkout, so
  `vendor/<package>` links to it while `composer.json` and `composer.lock` stay
  unchanged. Do not track the derived manifest or lock.
- Sanity checks with Laravel. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with Laravel's
  own tools:
  - Outside production, make Eloquent strict in `AppServiceProvider::boot()`:
    `Model::shouldBeStrict(! app()->isProduction());`. Strict mode is off by
    default; it makes a lazy load, a silently discarded attribute and a
    missing attribute fail instead of passing in silence. A lazy load then
    throws `LazyLoadingViolationException`: fix the read with `with()` or
    `load()`.
  - `Model::automaticallyEagerLoadRelationships()` batches lazy loads behind
    the code's back. It hides an N+1 instead of exposing it, so it never
    replaces counting a list's queries at a few rows and at a realistic number.
  - `expectsDatabaseQueryCount()` asserts an exact number. Use it to compare a
    small size with a realistic one, never as a fixed ceiling.
  - `get()` and `all()` return every row. `paginate()` returns one page, with
    `total` and `next_page_url` in its JSON, and never stands for every row.
    Batches iterate with `chunkById()` or `lazyById()`.
  - Narrow in the query builder (`where`, local scopes, `whereHas`,
    `exists()`, `count()`), never with a Collection's `filter()`, `where()` or
    `first()` on fetched rows: `$post->comments()->where(...)` is a query,
    while `$post->comments->where(...)` loads every comment and filters in PHP.
  - Laravel runs tests one at a time in one process. Add `brianium/paratest`
    as a development dependency and run `php artisan test --parallel`: each
    process gets its own `<database>_test_<token>` database, which Laravel
    creates, so the database user needs permission to create databases, and
    `ParallelTesting::token()` names per-process ports and directories. The
    proposed Verification runs plain `php artisan test` only because a new app
    lacks paratest: once it is installed, the project's Verification runs
    `php artisan test --parallel` too. After a run, read
    `php artisan test --profile` (the ten slowest tests). Keep
    `--stop-on-failure` for diagnosis runs.
  - Feature tests use `RefreshDatabase`, which migrates only when the schema is
    stale and wraps each test in a transaction. Keep preparation from replaying
    the whole history: run `php artisan schema:dump`, for the testing
    connection too, and commit `database/schema/`. `WithCachedConfig` loads
    configuration once per run.
  - Tests never use `.env`'s database: `phpunit.xml` and `.env.testing` name a
    test database for `APP_ENV=testing`.
  - Keep `config/app.php`'s fail-closed `APP_DEBUG` default (`false`), and
    never deploy `APP_DEBUG=true`.
  - Authorization runs only where it is called: `Gate::authorize`, the `can`
    middleware or `$user->can`. Policy discovery only finds the policy class.
    Test each action with a user who must be refused.
  - The starter kits throttle sign-in. A hand-written sign-in adds a rate
    limiter and a test that expects 429.
- Test time limits with Laravel. Apply the "Tests: time limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with the php
  piece's PHPUnit limits, which `php artisan test` runs with, and
  `php artisan test --profile`, which lists the ten slowest tests.
  `php artisan dusk` runs PHPUnit with `phpunit.dusk.xml` (or
  `phpunit.dusk.xml.dist`), writing a stub of its own when neither exists, so
  `phpunit.xml`'s limits never reach Dusk tests: commit a `phpunit.dusk.xml`
  that sets `enforceTimeLimit`, `defaultTimeLimit` and `failOnRisky` too.
  Dusk's `waitFor` gives up after 5 seconds by default. A Dusk test builds
  its records with model factories, never through the screens, and starts
  signed in with `$browser->loginAs($user)`, which skips the sign-in screen and
  keeps the session for the file's other tests; only the sign-in screen's own
  test fills its form. Dusk tests use `DatabaseTruncation`, which migrates
  once and then truncates, rather than `DatabaseMigrations`, which rebuilds the
  tables for each test, and never `RefreshDatabase`, whose transaction does not
  reach the browser's requests.
- Running on more than one server with Laravel. Apply the "Running on more
  than one server" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with Laravel's
  drivers. Files: `FILESYSTEM_DISK=s3` with `AWS_ACCESS_KEY_ID`,
  `AWS_SECRET_ACCESS_KEY`, `AWS_DEFAULT_REGION`, `AWS_BUCKET` and, outside AWS,
  `AWS_ENDPOINT` (it needs `league/flysystem-aws-s3-v3`), since the `local`
  disk writes under `storage/app`. `QUEUE_CONNECTION`, `CACHE_STORE` and
  `SESSION_DRIVER` use `redis` or `database`, never `file` or `array`: rate
  limiting and the scheduler's locks live in the cache. Reverb reaches every
  server with `REVERB_SCALING_ENABLED=true` and one shared Redis. Each server
  runs `schedule:run` every minute, so each task is marked `->onOneServer()`;
  several servers migrating at once use `migrate --isolated`. `/up` shows only
  that the app booted: add database checks through the `DiagnosingHealth`
  event.
- Environments with Laravel. Apply the "Environments" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` through
  Laravel's own `APP_ENV`. Development is `development`, not Laravel's
  conventional `local`, so every stack reads the same names: check
  `app()->environment('development')`, never `isLocal()`, and change
  local-only tooling registered under `environment('local')` (Telescope's
  published provider, for example) to that check; adopting an app renames its
  `local`. Tests keep Laravel's own `testing`, because its test helpers depend
  on it (`runningUnitTests()`, which lets feature tests post without a CSRF
  token, answers only for `testing`): `phpunit.xml` sets
  `<env name="APP_ENV" value="testing" force="true"/>`, since without `force`
  a shell's `APP_ENV` wins, and Laravel then loads `.env.testing`. A service
  provider refuses to boot, naming the fix, on a missing or unknown name: any
  but `development`, `testing`, `staging` and `production`. It reads
  `config('app.declared_env')`, which `config/app.php` sets to
  `env('APP_ENV')` without a fallback so it survives `config:cache`, because
  `app.env` falls back to `production` and would start an unnamed app as
  production. Deployed environments, staging included, set
  `APP_DEBUG=false`. Development keeps `MAIL_MAILER=log`;
  staging calls `Mail::alwaysTo(...)` with its test address from a service
  provider's `boot` when `$this->app->environment('staging')`, which also
  drops cc and bcc, so mail goes only to the test address unless the host sets
  `STAGING_REACHES_REAL_PEOPLE=true`, its word that real people use that
  staging copy.

## Adoption

- Inspect `composer.lock`, `composer.json`, `artisan`, `bootstrap/app.php`,
  `package.json`, and the application's real environment names before changing
  its project contracts. Preserve its Laravel major version and frontend tool.
- Record actual Composer and frontend installation, test, build, development,
  queue, scheduler, migration, and production operations. Do not assume the
  catalog proposal matches an older application.
- When the app uses MySQL, PostgreSQL or SQLite, select the matching Laravel database
  integration so its conventional environment names become explicit.

## Environment files

- Dotenv `.env`

## Workspace setup

- Prepare `Install PHP dependencies` from `composer.json` `composer.lock` with `php` when `composer.json` exists: `composer` `install` `--no-interaction`
- Prepare database `Migrate database` from `database/migrations` `config/database.php` `composer.lock` with `php` when `artisan` exists: `php` `artisan` `migrate` `--force` `--no-interaction`
- Prepare `Install frontend dependencies` from `package.json` `package-lock.json` `.npmrc` with `nodejs` when `package.json` exists: `npm` `install`
- Prepare `Build frontend assets` with `nodejs` when `package.json` exists: `npm` `run` `build`

## Outputs

### Target `app`: Run Laravel app

- Default.
- Mode: `interactive`
- Runtimes: `php`
- Run `Develop`: `php` `artisan` `serve` `--host` `{host}` `--port` `{port}`

#### Presentation

- Kind: `web`
- Preferred port: `8000`
- URL path: `/`
- Ready when: `GET` `/up` returns `200`

## Verification

- Verify `application`: `php` `artisan` `test`

## Deployment

- Runtimes: `php` `nodejs`
- Recreate on restore: `vendor` `node_modules`
- Ready when: `GET` `/up` returns `200`
- Prepare `Install PHP dependencies`: `composer` `install` `--no-dev` `--optimize-autoloader` `--no-interaction`
- Prepare `Install frontend dependencies`: `npm` `ci`
- Build `Build frontend assets`: `npm` `run` `build`
- Migrate `Migrate database`: `php` `artisan` `migrate` `--force` `--no-interaction`
- Serve `Serve`: `sh` `-c` `exec php artisan serve --host="$HOST" --port="$PORT"`

## Connected development

- Default package type: `composer`

## Deslop

- Preserve Laravel's container, providers, middleware, policies, requests,
  resources, jobs, events, Eloquent relationships, and Artisan ownership.
- Keep validation and authorization at established Laravel boundaries. Remove
  facades, helpers, repositories, or service wrappers only when they duplicate
  framework behavior without protecting a real application seam.
- Preserve migration history and model/database behavior; cleanup is not
  permission for destructive schema changes or mass-assignment drift.
