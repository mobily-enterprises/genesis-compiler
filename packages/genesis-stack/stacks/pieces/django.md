# Stack piece: django

## Description

Django web application, settings, migrations, management commands, static
files, test runner, and production serving conventions. Identified by
`manage.py` beside a settings module, with `django` in `requirements.txt` or
`pyproject.toml`. Authoritative framework documentation:
https://docs.djangoproject.com/

## Requires

- `python`

## Guidance

- Use the Django version the application pins and follow the matching
  official documentation. Preserve Django's apps, models, forms, class-based
  or function views, middleware, signals, admin and management commands
  instead of adding parallel framework plumbing.
- The development server binds the supplied loopback host and port:
  `manage.py runserver {host}:{port}`. Never bind `0.0.0.0` to make a proxy
  work.
- Behind a loopback development reverse proxy that rewrites `Host` and sends
  `X-Forwarded-Host`, `X-Forwarded-Proto` and `X-Forwarded-Port`, set
  `USE_X_FORWARDED_HOST = True`, `USE_X_FORWARDED_PORT = True` and
  `SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")`. This is
  safe only because the server is reachable solely through that proxy; keep
  the bind on loopback. Absolute URLs, redirects and `request.is_secure()`
  then use the browser-facing origin. Without `SECURE_PROXY_SSL_HEADER`, an
  HTTPS browser origin makes every form POST fail Django's CSRF origin check.
- Read `ALLOWED_HOSTS` from a comma-separated `DJANGO_ALLOWED_HOSTS`.
  Development lists the browser-facing host there (or `.parent.domain` for its
  subdomains), production its public host names. Every environment keeps
  `127.0.0.1` and `localhost` beside its own hosts, so the loopback readiness
  probe is admitted: the list replaces the default, and the probe sends
  `Host: 127.0.0.1:<port>`, which Django otherwise answers with
  `DisallowedHost`. When it is unset, default to `["127.0.0.1", "localhost"]`,
  never `["*"]`, even while `DEBUG` is on: host validation is Django's
  DNS-rebinding protection, and a debug server on loopback is what rebinding
  targets.
- Read `CSRF_TRUSTED_ORIGINS` from a comma-separated
  `DJANGO_CSRF_TRUSTED_ORIGINS`. It is usually unnecessary once the
  forwarded host and protocol are trusted, because Django then compares the
  `Origin` header with the browser-facing origin. Never trust loopback or
  wildcard origins to make a failing form POST pass; fix the proxy trust
  instead.
- Read `DEBUG` from `DJANGO_DEBUG` (`1` enables it) and default it off. Set
  it in the development environment only.
- `XFrameOptionsMiddleware` answers `X-Frame-Options: DENY`, so a development
  tool that shows the application inside a frame stays blank. When that is
  needed, remove the middleware only while `DEBUG` is on; production keeps it.
- Read `SECRET_KEY` from `DJANGO_SECRET_KEY` and fail when it is missing.
  Replace the insecure key `startproject` writes into settings. Generate each
  environment's value with
  `python -c 'from django.core.management.utils import get_random_secret_key as k; print(k())'`
  and supply it through that environment's secret facility; never commit it
  or write it into a generated dotenv file. Development and production use
  different keys. Every `manage.py` command imports settings, so supply the
  development key before workspace setup runs `migrate`.
- Setup and deployment run `manage.py migrate --noinput`. `makemigrations` is
  authoring: run it after model changes and commit the generated files. Never
  use `flush`, `migrate --fake`, `reset_db`, or delete or rewrite applied
  migrations as routine preparation.
- Seed reference data and development users through idempotent management
  commands (`get_or_create`/`update_or_create`, `set_password`) or data
  migrations. `createsuperuser --noinput` fails once the user exists, so it
  is a one-off command, never a repeated setup step: seed the development
  administrator and a non-administrator in one app-owned command that reads
  their passwords from the environment (for example
  `DJANGO_SUPERUSER_PASSWORD`) and run it after `migrate` in the project's
  setup. Never hard-code production credentials.
- Static files: set `STATIC_ROOT`, run `collectstatic --noinput` in
  deployment, and add `whitenoise.middleware.WhiteNoiseMiddleware` directly
  after `SecurityMiddleware`; `runserver` serves static files only while
  `DEBUG` is on. Keep `STATIC_ROOT` and media uploads out of Git.
- Tests: `manage.py test` creates `test_<NAME>` and needs permission to
  create databases; the database integration says how a supplied test
  database replaces it. Never point tests at the development or production
  database.
  Suites that create users spend most of their time hashing passwords: set
  `PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]` only
  in a test settings module or under `if sys.argv[1:2] == ["test"]:`; never
  outside tests.
- Production serves with Gunicorn through an app-owned `gunicorn.conf.py`
  (read from the working directory by default) containing
  `wsgi_app = "<project>.wsgi"` and
  `bind = f"{os.environ.get('HOST', '127.0.0.1')}:{os.environ.get('PORT', '8000')}"`.
  Start it as `.venv/bin/python -m gunicorn`, never `.venv/bin/gunicorn`: a
  virtual environment's console scripts name its interpreter by the
  environment's absolute path, so they fail once the app runs from another
  folder than the one it was built in. Add `gunicorn` and `whitenoise` to the
  requirements. Keep `DEBUG` off,
  enable `SESSION_COOKIE_SECURE` and `CSRF_COOKIE_SECURE` behind HTTPS, and
  review `manage.py check --deploy`. It rejects the console email backend that
  recent `startproject` templates configure (`MAILERS` or `EMAIL_BACKEND`), so
  select the production email backend and its credentials from the
  environment. When `SECURE_SSL_REDIRECT` is on, exempt the
  readiness path so a plain loopback probe is not redirected; entries are
  regexes matched against the path without its leading slash, so use
  `SECURE_REDIRECT_EXEMPT = [r"^healthz$"]`. An exempt path is served over
  plain HTTP, so exempt only the health view; never exempt the admin login or
  any other sign-in page.
- The proposed readiness path is `/healthz`: the app adds a
  `path("healthz", ...)` view that answers `200` without authentication,
  sessions or database writes (no trailing slash, so `APPEND_SLASH` does not
  redirect it). An app with a health view at another path updates its Outputs
  and Deployment readiness and the exemption to it.
- The proposals install from `requirements.txt` into `.venv`. Poetry, uv or
  other `pyproject.toml` workflows replace the install lines in the project's
  sections with that tool's equivalent.
- Select `django-postgresql`, `django-mysql` or `django-sqlite` for the
  database settings; it owns the engine and environment names.
- Sanity checks with Django. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with Django's
  own tools:
  - Related rows load only when asked: `select_related()` for foreign keys and
    one-to-one relations, `prefetch_related()` for many.
  - On Django 6.1+, a queryset or manager chooses its fetch mode with
    `fetch_mode()`; no project-wide setting is documented. Make the managers
    that lists read use `models.FETCH_RAISE` under tests, so a lazy fetch
    raises there. The production mode is the app's choice: `FETCH_ONE` (the
    default) or `FETCH_PEERS`, which batches a lazy fetch across the loaded
    rows.
  - `assertNumQueries` asserts a given number. Use it to compare a few rows
    with a realistic number, never as a fixed ceiling.
  - Narrow on the queryset (`filter()`, `exclude()`, `exists()`, `count()`, a
    slice taken before it is evaluated), never in Python: a comprehension or
    loop over fetched rows, `len()` or `if queryset:` loads every row.
  - Django runs tests one at a time unless asked: run
    `manage.py test --parallel auto`, which clones the test database once per
    process, so the database user needs permission to create databases. Add
    `--durations 10` (Python 3.12+) to list the slowest tests, `--timing` for
    database setup time and `--shuffle` to prove order independence. Keep
    `--failfast` for diagnosis runs.
  - Tests build the database by running migrations. `--keepdb` keeps the
    test database between runs and migrates it, but reuses each per-process
    clone as it was first copied, without the migrations added since, so the
    proposed Verification, which runs `--parallel`, leaves it out; keep it for
    serial diagnosis runs. `"TEST": {"MIGRATE": False}` builds the database
    from the models instead, skipping data migrations, so the full migration
    run stays as its own check. `TestCase` wraps each test in a transaction.
  - `startproject` writes `DEBUG = True`; this piece reads `DJANGO_DEBUG` and
    defaults it off. `SECURE_HSTS_SECONDS` defaults to `0`, so HSTS is off until
    set.
- Test time limits with Django. Apply the "Tests: time limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with Django's
  tools and the python piece's:
  - `manage.py test` has no time limit: `--durations 10` lists the slowest
    tests and `--timing` the database setup, and only the whole command's
    bound (the host's check, or coreutils `timeout`) stops a hang. For a
    per-test limit, run the same `TestCase` classes with pytest and
    `pytest-django`, where the python piece's `pytest-timeout` settings apply.
  - A browser test on `StaticLiveServerTestCase`, with Playwright or Selenium,
    is a `TransactionTestCase`, which empties the tables after each test, so
    it builds its records with the ORM in `setUp()`, never through the
    screens (`setUpTestData()` belongs to `TestCase`). It starts signed in:
    `self.client.force_login(user)` skips the sign-in form and the password
    hasher, and the browser takes the test client's session cookie
    (`settings.SESSION_COOKIE_NAME`): Playwright's `context.add_cookies()`
    needs each cookie's `url`, or its `domain` and `path`, and Selenium's
    `driver.add_cookie()` works only once a page from the live server is
    loaded. Django's own Selenium example fills the sign-in form, which only
    the sign-in screen's own test should do.
- Running on more than one server with Django. Apply the "Running on more than
  one server" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` with Django's
  tools. Media files go through django-storages
  (`STORAGES["default"]["BACKEND"] = "storages.backends.s3.S3Storage"`, with
  `AWS_STORAGE_BUCKET_NAME`, `AWS_S3_REGION_NAME`, `AWS_S3_ENDPOINT_URL`
  outside AWS, and keys read from the environment). `CACHES` uses a shared
  backend such as `django.core.cache.backends.redis.RedisCache`: the default
  `LocMemCache` is private to each process, and cache-based rate limits with
  it. Channels uses `channels_redis.core.RedisChannelLayer`, never the
  in-memory layer. Sessions stay in the database (the default) or a shared
  cache. Celery beat runs once for the whole app, since a second beat sends
  every task twice. `migrate` runs once, as the Deployment's Migrate step.
- Environments with Django. Apply the "Environments" section of
  `.agents/skills/genesis-project/references/sanity-checks.md`: settings read
  `APP_ENV` once and refuse a missing or unknown name, and `DJANGO_DEBUG`
  outside development. Split settings modules stay (a staging module
  importing the production one), chosen from `APP_ENV` rather than by a
  `DJANGO_SETTINGS_MODULE` per environment, which `manage.py`, `wsgi.py` and
  `asgi.py` silently default with `setdefault`. Test runs name themselves
  `test` where settings already detect them (a test settings module or
  `sys.argv[1:2] == ["test"]`), over the shell's. Development keeps the console
  email backend; staging's backend subclasses the production one and, in
  `send_messages()`, sends each message only to the test address unless the
  host sets `STAGING_REACHES_REAL_PEOPLE=true`, its word that real people use
  that staging copy.

## Adoption

- Inspect `manage.py`, the settings module (single file or split
  base/development/production modules), `DJANGO_SETTINGS_MODULE`,
  `requirements*.txt` or `pyproject.toml` and its lock file, `wsgi.py`/`asgi.py`,
  `INSTALLED_APPS`, `MIDDLEWARE`, `DATABASES`, and existing environment names
  before changing project contracts. Preserve the pinned Django major.
- Record the real install, migrate, seed, test, static and serving commands.
  Replace any proposed line that does not match (ASGI servers such as
  Uvicorn or Daphne, a different settings module, another readiness path)
  before claiming readiness.
- When the app has no health view, add the `/healthz` view the Guidance
  describes before claiming readiness: the proposed Outputs and Deployment
  wait on it.
- Confirm how settings read the secret key, debug flag, allowed hosts, CSRF
  origins and proxy headers; move committed values into the environment
  without changing their meaning.
- Select the matching Django database piece when the app uses PostgreSQL,
  MySQL or SQLite.

## Workspace setup

- Prepare `Create virtual environment` with `python` when `manage.py` exists: `python3` `-m` `venv` `.venv`
- Prepare `Install Python dependencies` from `requirements*.txt` `requirements` with `python` if `requirements.txt` exists: `.venv/bin/python` `-m` `pip` `install` `-r` `requirements.txt`
- Prepare database `Apply migrations` with `python` when `manage.py` exists: `.venv/bin/python` `manage.py` `migrate` `--noinput`

## Outputs

### Target `app`: Run Django app

- Default.
- Mode: `interactive`
- Runtimes: `python`
- Run `Develop`: `.venv/bin/python` `manage.py` `runserver` `{host}:{port}`

#### Presentation

- Kind: `web`
- Preferred port: `8000`
- URL path: `/`
- Ready when: `GET` `/healthz` returns `200`

## Verification

- Verify `application`: `.venv/bin/python` `manage.py` `test` `--noinput` `--parallel` `auto`

## Deployment

- Runtimes: `python`
- Recreate on restore: `.venv`
- Ready when: `GET` `/healthz` returns `200`
- Prepare `Create virtual environment`: `python3` `-m` `venv` `.venv`
- Prepare `Install dependencies`: `.venv/bin/python` `-m` `pip` `install` `-r` `requirements.txt`
- Build `Collect static files`: `.venv/bin/python` `manage.py` `collectstatic` `--noinput`
- Migrate `Apply migrations`: `.venv/bin/python` `manage.py` `migrate` `--noinput`
- Serve `Start`: `.venv/bin/python` `-m` `gunicorn`

## Deslop

- Preserve Django's apps, models, managers, querysets, forms, views,
  middleware, signals, admin registrations and management commands as the
  owners of their behavior.
- Keep validation in forms, serializers or model `clean` methods and
  authorization in views, permissions or decorators. Remove service layers,
  repositories or helper modules only when they merely rename ORM or framework
  operations.
- Preserve migration history; cleanup is not permission to squash, rewrite or
  delete applied migrations or change model behavior.
