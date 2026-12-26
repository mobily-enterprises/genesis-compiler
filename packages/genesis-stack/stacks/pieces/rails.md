# Stack piece: rails

## Description

Ruby on Rails application, Bundler, Active Record, Action Pack, assets, and
framework lifecycle conventions. Identified by `Gemfile.lock` listing `rails`,
`bin/rails`, `config/application.rb`, and `config/database.yml`.
Authoritative framework documentation: https://guides.rubyonrails.org/

## Requires

- `ruby`

## Guidance

- Use the Rails version locked in `Gemfile.lock` and its matching guides and
  API documentation. Preserve Rails conventions (MVC, Active Record, concerns,
  jobs, mailers, generators, `bin/rails` tasks) instead of adding parallel
  framework plumbing.
- The development server binds the supplied host and port:
  `bin/rails server -b <host> -p <port>`. Without `-p` Rails reads `PORT`;
  it never reads `HOST` (only `BINDING`, and production defaults to
  `0.0.0.0`), so pass `-b` explicitly. A server reachable only on loopback
  is what makes trusting proxy headers safe.
- Behind a loopback development reverse proxy that rewrites `Host` and sends
  `X-Forwarded-Host`, `X-Forwarded-Proto` and `X-Forwarded-Port`, Rails derives
  `request.host`, `request.base_url` and generated URLs from those headers
  natively (loopback is a trusted proxy by default). Do not hard-code
  `default_url_options` hosts for development.
- Host authorization then sees the browser-facing host and answers "Blocked
  hosts". In development, list that host (or `.parent.domain`) in
  `RAILS_DEVELOPMENT_HOSTS`, or add it with `config.hosts <<` in
  `config/environments/development.rb`; never `config.hosts.clear`. Host
  authorization is Rails's DNS-rebinding protection, and a loopback
  development server (with `web-console`) is what rebinding targets, so
  binding only loopback is no reason to clear the list. In production set `config.hosts` explicitly from the environment and exclude the
  health route:
  `config.host_authorization = { exclude: ->(request) { request.path == "/up" } }`.
- CSRF compares the `Origin` header with `request.base_url`. Some development
  proxies rewrite a same-origin `Origin` to the upstream loopback address while
  forwarding the browser host; form posts then fail with "HTTP Origin header
  ... didn't match request.base_url". Only in that case, and only in
  `development.rb`, set
  `config.action_controller.forgery_protection_origin_check = false`; the
  authenticity token still protects forms. Action Cable compares origins the
  same way: allow the observed development origin in
  `config.action_cable.allowed_request_origins` rather than disabling its
  forgery protection.
- Rails sends `X-Frame-Options: SAMEORIGIN`, so a host that shows development
  pages inside a frame on another origin gets a blank frame. Only in
  `development.rb`, drop it with
  `config.action_dispatch.default_headers.delete("X-Frame-Options")`;
  production keeps the header.
- Secrets: development uses `tmp/local_secret.txt`. Production needs
  `SECRET_KEY_BASE` (generate with `bin/rails secret`) or `RAILS_MASTER_KEY`
  for `config/credentials.yml.enc`, supplied through the deployment
  environment, never committed. `assets:precompile` in production also aborts
  without it; a build that must not see the real secret can use
  `SECRET_KEY_BASE_DUMMY=1`. When an
  imported app lacks `config/master.key`, never run `bin/rails credentials:edit`
  or delete the encrypted file to "fix" it: that destroys the existing values.
  Ask for the key or move the needed values to environment variables.
- `bin/rails db:prepare` creates the database, loads the schema and runs
  `db/seeds.rb` when it is new, and migrates it otherwise, so repeated setup is
  safe. It seeds only a database without a `schema_migrations` table: one that
  already has it (a development server's pending-migration check creates it on
  the first request) is only migrated, so setup also runs `bin/rails db:seed`.
  Seeds must therefore be idempotent (`find_or_create_by!`) and guard
  development-only records with `Rails.env.development?`. In development every
  request, including `/up`, fails with a pending-migration error until
  `db:prepare` has run against the supplied database. Commit generated
  migrations and `db/schema.rb`; never run `db:reset`, `db:setup`,
  `db:schema:load`, `db:drop` or edit an applied migration as routine setup.
- `DATABASE_URL` overrides the connection of every environment, including
  `test`. Keep it unset where tests run, and point `test` in
  `config/database.yml` at its own disposable database (the database
  integration's test database binding when it is supplied), never at the
  development or production database. `bin/rails test` recreates the test
  schema.
- Mode is set per environment: `RAILS_ENV=production` belongs in the staging
  and production environments and their commands, never in a project-wide
  default.
- Assets: never commit `public/assets`; a stale local `public/assets` shadows
  development changes. Propshaft/Sprockets serve sources in development;
  `tailwindcss-rails`, `cssbundling-rails` and `jsbundling-rails` need their
  build or watcher (`bin/dev` runs them from `Procfile.dev`). When the Develop
  command becomes `bin/dev`, confirm its web process still binds loopback and
  the supplied `PORT`. Rails before 7.1 needs `RAILS_SERVE_STATIC_FILES=1` in
  production without a front web server.
- Native gems need a C toolchain and headers: `psych` needs libyaml, `pg`
  needs libpq, `mysql2` needs the MySQL client library, `sqlite3` usually ships
  a precompiled gem. Dependency installation therefore also uses `cpp`.
  `trilogy` avoids the MySQL client library. A `Gemfile.lock` resolved only on
  another platform needs `bundle lock --add-platform x86_64-linux` (or the
  deployment platform) before frozen deployment installs. `rails new` also
  adds `image_processing`, which needs the libvips library for Active Storage
  variants: provide libvips where variants are used, or remove the gem.
- Install gems into the project's `vendor/bundle` (the proposed Prepare sets
  `bundle config set --local path vendor/bundle`), as deployment does: the
  Ruby installation's own gem directory is often read-only (a system or
  packaged Ruby), and `bundle install` then fails with
  `Bundler::PermissionError`. Keep `/vendor/bundle` and `/.bundle` in
  `.gitignore`.
- Production: `bin/rails server -e production` reads `PORT` but not `HOST`;
  pass the supplied host with `-b`, as the proposed Serve does. Rails 7.1+
  generates `force_ssl` and Rails 8 also `assume_ssl`; with `force_ssl` but no
  `assume_ssl`, exclude `/up` from the redirect:
  `config.ssl_options = { redirect: { exclude: ->(request) { request.path == "/up" } } }`.
  Rails 8 runs Solid Queue jobs inside Puma only with `SOLID_QUEUE_IN_PUMA=1`
  in the production environment; otherwise run `bin/jobs` as its own process.
- Keep the `/up` health route (`rails/health#show`, Rails 7.1+) unauthenticated.
  Older apps add an equivalent route and update the Outputs and Deployment
  readiness.
- Login: Rails 8 `bin/rails generate authentication`, Devise or the app's own
  `has_secure_password`. Controllers generated after authentication require a
  signed-in user, so their tests sign in first (`sign_in_as(users(:one))` from
  the generated session test helper). Seed one administrator (an `admin` boolean or role)
  and one ordinary user idempotently in `db/seeds.rb` for development only,
  with passwords from the environment; never seed production credentials.
- The JavaScript dependency step assumes npm. A `yarn.lock` or `bun.lockb`
  means that line uses the matching tool; importmap apps have no
  `package.json` and skip it. The proposed Deployment assumes importmap: with
  `jsbundling-rails`, `cssbundling-rails` or another `package.json` build, add
  `nodejs` to its Runtimes and a Prepare `npm ci` step before
  `assets:precompile`.
- Sanity checks with Rails. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with Rails's
  own tools:
  - In `config/environments/development.rb` and `test.rb`, set
    `config.active_record.strict_loading_by_default = true` (it defaults to
    `false`), or `config.active_record.strict_loading_mode = :n_plus_one_only`
    for N+1 loads only. A violation raises by default. The Bullet gem is an
    opt-in alternative.
  - `assert_queries_count` asserts an exact count. Use it to compare a few rows
    with a realistic number, never as a fixed ceiling.
  - `Model.all` has no `LIMIT`; batches iterate with `find_each`, 1,000 rows at
    a time.
  - Narrow on the relation (`where`, scopes, `limit`, `exists?`, `count`),
    never on loaded records: `length` and the block forms of `select`, `find`
    and `any?` load every record and work in Ruby.
  - Keep the generated `parallelize(workers: :number_of_processors)` in
    `test/test_helper.rb`. Rails parallelizes from 50 tests up and creates a
    database for each worker, so the database user needs permission to create
    databases; never drop to one worker to hide a collision.
  - Keep `db/schema.rb` (or `structure.sql`) committed: tests load it instead of
    migrating (`maintain_test_schema` defaults to `true`), and each test runs
    in a transaction.
  - Never edit a migration that has run anywhere; add a new one.
  - Keep the authentication generator's `rate_limit to: 10, within: 3.minutes`
    on sign-in and test the refusal. Default security headers are on; the
    Content Security Policy initializer is the app's to configure.
- Test time limits with Rails. Apply the "Tests: time limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with Rails's
  test runner and the ruby piece's notes: Minitest has no per-test limit, so
  the whole command keeps a bound of its own, and `bin/rails test --profile`
  lists the ten slowest tests, where `bin/rails test -h` lists the option. A
  project on RSpec uses the ruby piece's hook. System tests read the fixtures
  that `fixtures :all` loads for every test class, or build records with
  Active Record in `setup`, never through the screens. They start signed in
  through the authentication library's test helper where it has one
  (Devise's `sign_in`, from `Devise::Test::IntegrationHelpers`), and only the
  sign-in screen's own test fills its form.
- Running on more than one server with Rails. Apply the "Running on more than
  one server" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with Rails's
  tools. Active Storage uses S3 (`gem "aws-sdk-s3"`, a `service: S3` entry in
  `config/storage.yml`, `config.active_storage.service = :amazon` in
  `production.rb`), since new apps store uploads on the `:local` disk. Action
  Cable uses the `redis` or Solid Cable adapter, never `async`, which is for
  development. `config.cache_store` is shared (Solid Cache or Redis), because
  `rate_limit` counts in it. Solid Queue's recurring tasks are enqueued once
  even with several schedulers, through a unique index. Cookie sessions need
  the same `SECRET_KEY_BASE` on every copy.
- Environments with Rails. Apply the "Environments" section of
  `.agents/skills/genesis-project/references/sanity-checks.md`. The proposed
  Deployment runs `RAILS_ENV=production` on staging and production alike, so
  `APP_ENV` names the environment: code and gem settings that tell the two
  apart read it, never `Rails.env`; staging takes its keys from its own
  settings, not production's credentials, and registers an Action Mailer
  interceptor (the Rails Action Mailer guide's `SandboxEmailInterceptor`)
  that sends to the test address unless the host sets
  `STAGING_REACHES_REAL_PEOPLE=true`, its word that real people use that
  staging copy. Tests keep Rails's own `test`:
  `test/test_helper.rb` (or `spec/rails_helper.rb`) sets
  `ENV["APP_ENV"] = "test"` beside its `RAILS_ENV`, over the shell's. The
  Rails guides instead make staging an environment of its own,
  `config/environments/staging.rb` (which can `require_relative "production"`)
  run with `RAILS_ENV=staging`; choosing that moves `RAILS_ENV` from the
  Deployment into each environment's settings and needs a `staging` entry in
  `database.yml` and the Gemfile's `:production` gems in `:staging` too.

## Adoption

- Read `Gemfile`, `Gemfile.lock` (Rails and Ruby versions, database adapter
  gem, asset and JavaScript tooling), `config/database.yml`,
  `config/environments/*.rb`, `config/puma.rb`, `Procfile.dev`/`bin/dev`,
  `config/routes.rb` (health route) and whether `config/master.key` or
  `config/credentials/*.key` exist before changing project contracts.
- Replace each proposed setup, Outputs, Verification and Deployment line that
  does not match the app: RSpec apps verify with `bundle` `exec` `rspec`;
  API-only apps have no `assets:precompile`; a different health route changes
  both readiness lines; a different JavaScript package manager changes the
  install step.
- Select the matching database integration (`rails-postgresql`,
  `rails-mysql` or `rails-sqlite`) and align `config/database.yml` with its
  environment names. Preserve existing data and the credentials file.

## Workspace setup

- Prepare `Keep gems inside the project` with `ruby` when `Gemfile` exists: `bundle` `config` `set` `--local` `path` `vendor/bundle`
- Prepare `Install Ruby dependencies` from `Gemfile` `Gemfile.lock` with `ruby` `cpp` when `Gemfile` exists: `bundle` `install`
- Prepare `Install JavaScript dependencies` from `package.json` `package-lock.json` `.npmrc` with `nodejs` if `package.json` exists: `npm` `install`
- Prepare database `Prepare database` from `db` `config/database.yml` `Gemfile.lock` with `ruby` when `bin/rails` exists: `bin/rails` `db:prepare`
- Prepare database `Seed development data` from `db` with `ruby` when `bin/rails` exists: `bin/rails` `db:seed`

## Outputs

### Target `app`: Run Rails app

- Default.
- Mode: `interactive`
- Runtimes: `ruby`
- Run `Develop`: `bin/rails` `server` `-b` `{host}` `-p` `{port}`

#### Presentation

- Kind: `web`
- Preferred port: `3000`
- URL path: `/`
- Ready when: `GET` `/up` returns `200`

## Verification

- Verify `application`: `bin/rails` `test`

## Deployment

- Runtimes: `ruby` `cpp`
- Recreate on restore: `vendor/bundle` `node_modules` `tmp` `log`
- Ready when: `GET` `/up` returns `200`
- Prepare `Use deployment bundle`: `bundle` `config` `set` `--local` `deployment` `true`
- Prepare `Exclude development gems`: `bundle` `config` `set` `--local` `without` `development test`
- Prepare `Install Ruby dependencies`: `bundle` `install`
- Build `Precompile assets`: `bin/rails` `assets:precompile` `RAILS_ENV=production`
- Migrate `Prepare database`: `bin/rails` `db:prepare` `RAILS_ENV=production`
- Serve `Start`: `sh` `-c` `exec bin/rails server -e production -b "$HOST" -p "$PORT"`

## Deslop

- Preserve Rails conventions: models, concerns, controllers, callbacks,
  validations, strong parameters, jobs, mailers and routes stay where Rails
  expects them.
- Remove service objects, decorators or wrappers that only forward to Active
  Record or Action Pack without protecting a real application seam.
- Preserve migration history, `db/schema.rb`, credentials and seed
  idempotence; cleanup is not permission for destructive schema changes.
