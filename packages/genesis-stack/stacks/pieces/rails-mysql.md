# Stack piece: rails-mysql

## Description

Rails MySQL connection, Active Record migration, and database environment conventions.

## Requires

- `rails`
- `mysql`

## Conflicts

- `rails-postgresql`
- `rails-sqlite`

## Environment defaults

- Default `DB_HOST`: `127.0.0.1`
- Default `DB_PORT`: `3306`
- Default `DB_DATABASE`: `rails`
- Default `DB_USERNAME`: `root`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "mysql",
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

- `rails new -d mysql` (adapter `mysql2`) or `-d trilogy` hard-codes database
  names. Make `config/database.yml` read the resource names: under `default`,
  `host: <%= ENV.fetch("DB_HOST", "127.0.0.1") %>`,
  `port: <%= ENV.fetch("DB_PORT", 3306) %>`,
  `username: <%= ENV["DB_USERNAME"] %>`, `password: <%= ENV["DB_PASSWORD"] %>`;
  and `database: <%= ENV["DB_DATABASE"] %>` for development and the
  production primary. Point `test` at
  `<%= ENV.fetch("TEST_DB_NAME", "<app>_test") %>`, never at the development
  or production database.
- Keep `encoding: utf8mb4`. `mysql2` compiles against the MySQL client
  library; `trilogy` (Rails 7.1+) is pure Ruby and avoids it. Do not switch an
  existing app's adapter without testing it.
- `bin/rails test` purges the test database whenever its schema is out of
  date by dropping and recreating it, so the user needs `CREATE` and `DROP`
  on that database name even when `TEST_DB_NAME` names it, and on the
  per-worker copies parallel tests create (`<name>-0`, `<name>-1`, ...), for
  example a grant on `<name>` and `<name>-%`, with each `_` and `%` in the
  name escaped as `\_` and `\%` (a grant reads an unescaped `_` as any one
  character and `%` as any characters, so `app_test` also reaches
  `app1test`).
- Rails 8 production declares separate `cache`, `queue` and `cable`
  databases. When only one database is supplied, follow the Solid Cache, Solid
  Queue and Solid Cable single-database instructions (their schemas become
  ordinary migrations and their `connects_to` settings are removed) instead of
  inventing extra database names.
- Use the inherited Rails migration and seed guidance. Keep connection,
  integration and payment records in this database through Active Record
  migrations and transactions; test uniqueness and concurrent updates on MySQL
  itself.
- Sanity checks with Rails and MySQL: the rails and mysql pieces' checks apply.

## Adoption

- Confirm the adapter, every environment's database, username, password, host
  and port expressions in `config/database.yml`, and whether `DATABASE_URL` is
  read, before declaring readiness or connecting. Align the project Resource
  bindings with the names the file actually reads.
