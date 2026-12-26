# Stack piece: django-mysql

## Description

Django MySQL database engine, driver, connection settings, migration, and test
database conventions. Database documentation:
https://docs.djangoproject.com/en/stable/ref/databases/

## Requires

- `django`
- `mysql`

## Conflicts

- `django-postgresql`
- `django-sqlite`

## Environment defaults

- Default `DB_HOST`: `127.0.0.1`
- Default `DB_PORT`: `3306`
- Default `DB_NAME`: `django`
- Default `DB_USER`: `root`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "mysql",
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

- Use `ENGINE: "django.db.backends.mysql"` with the `mysqlclient` driver.
  It compiles against the MySQL or MariaDB client library and needs its
  headers, `pkg-config` and a C compiler when no binary wheel matches; the
  database server itself is not enough.
- Build `DATABASES["default"]` from `DB_NAME`, `DB_USER`, `DB_PASSWORD`,
  `DB_HOST` and `DB_PORT`, or parse `DATABASE_URL` with the app's existing
  parser (for example `dj-database-url`) when it is set. Keep one source of
  truth; do not merge partial values from both.
- The `DB_USER` default `root` and an empty password suit only a local
  throwaway development server. Staging and production supply their own
  `DB_USER` and a non-empty `DB_PASSWORD`: a least-privilege application user
  granted only on the app's own database, `<db>`.* where `<db>` is `DB_NAME`
  with each `_` and `%` escaped as `\_` and `\%` (a grant reads an unescaped
  `_` as any one character and `%` as any characters), never `root` or a
  global grant.
- Set `OPTIONS: {"charset": "utf8mb4", "init_command": "SET sql_mode='STRICT_TRANS_TABLES'"}`
  so text is stored losslessly and invalid values fail instead of being
  truncated.
- When `TEST_DB_NAME` is supplied, set `DATABASES["default"]["TEST"]["NAME"]`
  to it. With `--keepdb` Django reuses the existing database, so a serial run
  needs no permission to create one. `--parallel` clones it once per process
  (`<name>_1`, `<name>_2`, ...), and the proposed Verification runs it without
  `--keepdb`, which would reuse stale clones, so Django recreates the database
  each run: a parallel run needs `CREATE` and `DROP` on `<name>` and those
  names (a grant on `<name>` and `<name>\_%`, with each `_` and `%` in the
  name escaped as `\_` and `\%` too, since a grant reads an unescaped `_` as
  any one character and `%` as any characters), and Django copies each clone with the `mysqldump` and
  `mysql` clients, which must be installed where the tests run. Without
  `TEST_DB_NAME`, the user needs permission to create `test_<NAME>` and its
  clones.
- Sanity checks with Django and MySQL: the django and mysql pieces' checks
  apply.

## Adoption

- Confirm the driver, the settings source of each connection value, any
  `DATABASE_URL` parser, `OPTIONS` and the test database name from the
  settings module before declaring readiness or connecting. Keep the project
  Resource contract aligned with names the application deliberately uses
  instead.
