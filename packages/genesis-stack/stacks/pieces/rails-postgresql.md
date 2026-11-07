# Stack piece: rails-postgresql

## Description

Rails PostgreSQL connection, Active Record migration, and database environment conventions.

## Requires

- `rails`
- `postgresql`

## Conflicts

- `rails-mysql`
- `rails-sqlite`

## Environment defaults

- Default `DB_HOST`: `127.0.0.1`
- Default `DB_PORT`: `5432`
- Default `DB_DATABASE`: `rails`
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
    }
  ],
  "optionalBindings": {
    "testDatabase": "TEST_DB_NAME"
  }
}
```

## Guidance

- `rails new -d postgresql` hard-codes database names and reads only a
  production password variable. Make `config/database.yml` read the resource
  names: under `default`, `host: <%= ENV.fetch("DB_HOST", "127.0.0.1") %>`,
  `port: <%= ENV.fetch("DB_PORT", 5432) %>`,
  `username: <%= ENV["DB_USERNAME"] %>`, `password: <%= ENV["DB_PASSWORD"] %>`;
  and `database: <%= ENV["DB_DATABASE"] %>` for development and the
  production primary. Point `test` at
  `<%= ENV.fetch("TEST_DB_NAME", "<app>_test") %>`, never at the development
  or production database.
- `bin/rails test` purges the test database whenever its schema is out of
  date by dropping and recreating it, so the role needs `CREATEDB` (and must
  own the database) even when `TEST_DB_NAME` names it.
- After loading fixtures, Rails checks their foreign keys
  (`verify_foreign_keys_for_fixtures`, on by default) by updating
  `pg_catalog.pg_constraint`, which only a superuser may do. With an ordinary
  `CREATEDB` role every fixture test fails with `permission denied for table
  pg_constraint`; set `config.active_record.verify_foreign_keys_for_fixtures =
  false` in `config/environments/test.rb` rather than granting superuser.
- Rails 8 production declares separate `cache`, `queue` and `cable`
  databases. When only one database is supplied, follow the Solid Cache, Solid
  Queue and Solid Cable single-database instructions (their schemas become
  ordinary migrations and their `connects_to` settings are removed) instead of
  inventing extra database names.
- The `pg` gem compiles against libpq unless the locked version ships a
  precompiled gem for the platform.
- Use the inherited Rails migration and seed guidance. Keep connection,
  integration and payment records in this database through Active Record
  migrations and transactions; test uniqueness and concurrent updates on
  PostgreSQL itself.
- Sanity checks with Rails and PostgreSQL: the rails and postgresql pieces'
  checks apply.

## Adoption

- Confirm the adapter, every environment's database, username, password, host
  and port expressions in `config/database.yml`, and whether `DATABASE_URL` is
  read, before declaring readiness or connecting. Align the project Resource
  bindings with the names the file actually reads.
