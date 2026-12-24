# Stack piece: sqlite

## Description

SQLite file-backed persistence, migrations, and backup conventions.

## Requires

- Nothing.

## Guidance

- For application integrations and payments, `integrations.json` remains the
  configuration authority; SQLite stores app-owned connections, provider mappings,
  event receipts, subscriptions and credit records only when the app needs them.
  Keep provider secrets under the application's secret-storage policy.
- Provider calls, signature verification and authorization belong to the app's
  runtime. Database configuration alone does not implement a provider, and the
  editor does not acquire ownership of application billing records.
- Use the application's existing SQLite driver and migration owner. Declare a
  persistent database filename through the `database` resource semantic and
  the environment name the application actually reads. A driver selector such
  as `DB_CONNECTION=sqlite` is configuration, not a database filename.
- When no framework database component declares that resource (an Express,
  Next.js or plain Node.js app, for example), the project Stack declares it
  under `## Resources` as one fenced `json genesis-resource` block, such as
  `{"id": "database", "kind": "sqlite", "environmentAlternatives": [{"bindings": {"database": "DB_DATABASE"}, "preferred": true}]}`.
  The application opens the filename in that variable; a gitignored
  repository-relative file is only a fallback for a checkout without it.
- Keep durable database files outside disposable build and release directories.
  A host may supply a persistent filename; do not replace that value with a
  repository-relative default or recreate an existing database during setup.
- Use transactions, foreign-key enforcement, and bounded busy handling. Run a
  path's two-writer test, where it needs one, on SQLite itself; a different
  engine does not establish SQLite's locking behavior.
- Use SQLite's online backup API or `VACUUM INTO` for a consistent backup of a
  running database, including committed WAL data. Do not copy only the main file
  while writers are active. Validate backups and prove restoration before
  removing the original. See `https://www.sqlite.org/backup.html`.
- Keep test databases separate from development and production. In-memory
  databases are useful for tests but are not persistent application resources.
- An app whose data lives in SQLite runs on one server: the database is a file
  on that server's disk, SQLite's own guidance
  (`https://www.sqlite.org/whentouse.html`) points many clients over a network
  to a client/server database, and network filesystems make its locking
  unreliable. Tell the person plainly; a second server first needs the data in
  a server database such as PostgreSQL or MySQL.
- Sanity checks with SQLite. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with one
  database file per test worker, prepared once per run rather than migrated
  per file.

## Adoption

- Identify the configured database filename, driver, migration ledger, journal
  mode, and any existing data before changing configuration. Preserve a verified
  snapshot before moving data to a host-managed filename. Do not silently switch
  an existing application to an empty database.
- Distinguish fresh creation from migrations of retained data. Record app-owned
  migration and optional seed commands without resetting the database.

## Deslop

- Keep the database filename, connection settings (foreign keys, journal mode,
  busy timeout), transaction ownership, and database error translation at one
  persistence boundary.
- Use the selected integration's driver and migration lifecycle instead of
  adding parallel connection openers or schema-management code.
- Preserve migration history and data semantics. Deslop is not permission for
  destructive schema changes.
