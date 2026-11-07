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
- Verify the selected PHP runtime includes `pdo_sqlite`. Use Laravel's
  application-owned migrations and seeders. The laravel piece's proposed setup
  runs `php artisan migrate`; production deployment runs
  `php artisan migrate --force` in its migration step. Never use routine
  `migrate:fresh`. `migrate --no-interaction` creates a missing SQLite file at
  the configured absolute path. Repeated setup must preserve records, the
  migration ledger, and the application key supplied through the environment
  (see laravel); do not regenerate keys as routine preparation.
- Consult the installed Laravel version's SQLite configuration documentation at
  `https://laravel.com/docs/database#sqlite-configuration`.
- Sanity checks with Laravel and SQLite: the laravel and sqlite pieces' checks
  apply. Run `php artisan schema:dump` for the SQLite testing connection as
  well, so test preparation loads the dumped schema instead of replaying every
  migration.

## Adoption

- Read the database configuration and existing environment before declaring
  readiness. Preserve any existing SQLite data when adopting managed storage.
  Verify migrations on the configured file and keep test connections separate.
