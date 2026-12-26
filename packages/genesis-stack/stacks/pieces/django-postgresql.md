# Stack piece: django-postgresql

## Description

Django PostgreSQL database engine, driver, connection settings, migration, and test
database conventions. Database documentation:
https://docs.djangoproject.com/en/stable/ref/databases/

## Requires

- `django`
- `postgresql`

## Conflicts

- `django-mysql`
- `django-sqlite`

## Environment defaults

- Default `DB_HOST`: `127.0.0.1`
- Default `DB_PORT`: `5432`
- Default `DB_NAME`: `django`
- Default `DB_USER`: `postgres`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "postgresql",
  "environmentAlternatives": [
    {
      "bindings": {
        "database": "DB_NAME",
        "host": "DB_HOST",
        "password": "DB_PASSWORD",
        "port": "DB_PORT",
        "username": "DB_USER"
      },
      "allowEmpty": ["password"],
      "preferred": true
    },
    {
      "bindings": {
        "url": "DATABASE_URL"
      }
    }
  ],
  "optionalBindings": {
    "testDatabase": "TEST_DB_NAME"
  }
}
```

## Guidance

- Use `ENGINE: "django.db.backends.postgresql"` with the `psycopg` (version 3)
  driver; `psycopg[binary]` needs no build toolchain. Older apps on
  `psycopg2` keep it until a deliberate upgrade.
- Build `DATABASES["default"]` from `DB_NAME`, `DB_USER`, `DB_PASSWORD`,
  `DB_HOST` and `DB_PORT`, or parse `DATABASE_URL` with the app's existing
  parser (for example `dj-database-url`) when it is set. Keep one source of
  truth; do not merge partial values from both.
- The `DB_USER` default `postgres` and an empty password suit only a local
  throwaway development server. Staging and production supply their own
  `DB_USER` and a non-empty `DB_PASSWORD`: a least-privilege application user
  that owns only the app's own database, without `SUPERUSER`, `CREATEROLE`
  or `CREATEDB`.
- When `TEST_DB_NAME` is supplied, set `DATABASES["default"]["TEST"]["NAME"]`
  to it. With `--keepdb` Django reuses the existing database, so a serial run
  needs no permission to create one. `--parallel` clones it once per process
  (`<name>_1`, `<name>_2`, ...), and the proposed Verification runs it without
  `--keepdb`, which would reuse stale clones, so Django recreates the database
  each run: a parallel run, like any run without `TEST_DB_NAME`, needs a test
  role with `CREATEDB`.
- Keep schema changes in Django migrations; avoid raw SQL schema edits
  outside `RunSQL` operations committed with the app.
- Sanity checks with Django and PostgreSQL: the django and postgresql pieces'
  checks apply.

## Adoption

- Confirm the driver, the settings source of each connection value, any
  `DATABASE_URL` parser, `CONN_MAX_AGE`/pooling options and the test database
  name from the settings module before declaring readiness or connecting.
  Keep the project Resource contract aligned with names the application
  deliberately uses instead.
