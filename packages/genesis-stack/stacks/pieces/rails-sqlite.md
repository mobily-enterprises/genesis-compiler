# Stack piece: rails-sqlite

## Description

Rails SQLite connection, Active Record migration, and database filename conventions.

## Requires

- `rails`
- `sqlite`

## Conflicts

- `rails-mysql`
- `rails-postgresql`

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

- `rails new` (SQLite is the default) writes repository-relative files under
  `storage/`, and Rails 8.1 leaves the production files unset. Make the
  development and production primary read the supplied filename with the
  generated name as fallback, for example
  `database: <%= ENV.fetch("DB_DATABASE", "storage/development.sqlite3") %>`.
  A bare `ENV.fetch("DB_DATABASE")` raises while `database.yml` loads and
  breaks generators and asset builds that run without the variable. Keep `test`
  on its own file such as `storage/test.sqlite3`.
- Rails 8 production also declares `cache`, `queue` and `cable` SQLite
  databases. Keep them next to the primary file, for example
  `<%= File.join(File.dirname(ENV.fetch("DB_DATABASE", "storage/production.sqlite3")), "production_cache.sqlite3") %>`,
  so they persist with it; never leave them in a disposable release directory.
- Do not replace a supplied filename with a repository-relative default or
  delete an existing file. `bin/rails db:prepare` creates a missing file and
  its schema and migrates an existing one.
- The `sqlite3` gem normally installs a precompiled native gem; a source build
  needs the SQLite headers. Use the inherited Rails migration and seed
  guidance, and run a path's two-writer test, where it needs one, on SQLite
  itself.
- Sanity checks with Rails and SQLite: the rails and sqlite pieces' checks
  apply.

## Adoption

- Read `config/database.yml` for every environment's filename, including the
  Rails 8 cache, queue and cable files, and preserve existing data: snapshot
  it before moving to a supplied filename. Do not switch an existing app to an
  empty database.
