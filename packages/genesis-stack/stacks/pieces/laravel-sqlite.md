# Stack piece: laravel-sqlite

## Description

Laravel SQLite connection, migration, and database filename conventions.

## Requires

- `laravel`
- `sqlite`

## Conflicts

- `laravel-mysql`
- `laravel-postgresql`

## Environment defaults

- Default `DB_CONNECTION`: `sqlite`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "sqlite",
  "environmentAlternatives": [
    {
      "bindings": {
        "database": "DB_DATABASE"
      },
      "preferred": true
    }
  ]
}
```

## Guidance

- Confirm `config/database.php` uses `DB_DATABASE` for the SQLite filename and
  `DB_CONNECTION` for the driver. Keep the project Resource contract aligned
  with any application-specific names. Laravel expects an absolute filename;
  preserve a host-supplied value. For standalone setup, create the selected file
  only if absent and configure its absolute path before migration.
- Verify the selected PHP runtime includes `pdo_sqlite`. Use the application's
  migrations and seeders, and declare their exact commands in the project setup
  and deployment contracts. Repeated setup must preserve records, the migration
  ledger, and the existing application key; do not use `migrate:fresh` or
  regenerate keys as routine preparation.
- Consult the installed Laravel version's SQLite configuration documentation at
  `https://laravel.com/docs/database#sqlite-configuration`.

## Adoption

- Read the database configuration and existing environment before declaring
  readiness. Preserve any existing SQLite data when adopting managed storage.
  Verify migrations on the configured file and keep test connections separate.
