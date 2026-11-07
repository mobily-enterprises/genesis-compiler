# Stack piece: django-sqlite

## Description

Django SQLite database file, migration, and test database conventions.
Database documentation:
https://docs.djangoproject.com/en/stable/ref/databases/#sqlite-notes

## Requires

- `django`
- `sqlite`

## Conflicts

- `django-postgresql`
- `django-mysql`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "sqlite",
  "environmentAlternatives": [
    {
      "bindings": {
        "database": "DB_NAME"
      },
      "preferred": true
    }
  ]
}
```

## Guidance

- Use `ENGINE: "django.db.backends.sqlite3"` and read `NAME` from `DB_NAME`.
  Preserve an absolute filename supplied by the environment. Only a
  standalone checkout without `DB_NAME` falls back to a path such as
  `BASE_DIR / "db.sqlite3"`, which stays out of Git.
- Repeated setup must preserve the file, its records and the migration
  ledger: run `migrate --noinput`, never delete or recreate the file as
  routine preparation.
- Tests use an in-memory database unless `DATABASES["default"]["TEST"]["NAME"]`
  names a file; never point it at the development file.
- SQLite allows one writer at a time. Keep Gunicorn to a small worker count
  and short transactions, and consider `"OPTIONS": {"transaction_mode": "IMMEDIATE"}`
  with a `timeout` when concurrent writes report "database is locked".
- Sanity checks with Django and SQLite: the django and sqlite pieces' checks
  apply.

## Adoption

- Read the settings module's `DATABASES` before declaring readiness and keep
  any existing database file and its data when adopting supplied storage.
  Verify migrations against the configured file and keep tests separate.
