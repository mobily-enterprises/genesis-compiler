# Stack piece: laravel-postgresql

## Description

Laravel PostgreSQL connection, migration, Eloquent, and database environment conventions.

## Requires

- `laravel`
- `postgresql`

## Conflicts

- `laravel-mysql`
- `laravel-sqlite`

## Environment defaults

- Default `DB_CONNECTION`: `pgsql`
- Default `DB_HOST`: `127.0.0.1`
- Default `DB_PORT`: `5432`
- Default `DB_DATABASE`: `laravel`
- Default `DB_USERNAME`: `postgres`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "postgresql",
  "environmentAlternatives": [
    {
      "bindings": {
        "database": "DB_DATABASE",
        "host": "DB_HOST",
        "password": "DB_PASSWORD",
        "port": "DB_PORT",
        "username": "DB_USERNAME"
      },
      "allowEmpty": ["password"],
      "preferred": true
    },
    {
      "bindings": {
        "url": "DB_URL"
      }
    }
  ]
}
```

## Guidance

- Use Laravel's application-owned migrations and seeders. The laravel piece's
  proposed setup runs `php artisan migrate`; production deployment runs
  `php artisan migrate --force` in its migration step. Never use routine
  `migrate:fresh`.
- Keep the project Resource contract aligned with `config/database.php` if the
  application deliberately changes Laravel's conventional environment names.

- Apply the inherited Laravel integration guidance to `integrations.json`.
  Keep connection/payment records in the app's selected database through its
  existing migration and transaction owner. Test scoped uniqueness, duplicate
  webhooks and concurrent credit debits on this driver before claiming database
  correctness; provider calls and app authorization remain outside the database.
- Sanity checks with Laravel and PostgreSQL: the laravel and postgresql
  pieces' checks apply. Run `php artisan schema:dump` for the PostgreSQL
  testing connection as well, so test preparation loads the dumped schema
  instead of replaying every migration.

## Adoption

- Confirm the selected connection, URL alternative, individual `DB_*` names,
  migrations, seeders, and production migration ownership from source before
  declaring readiness or connecting to the database.
