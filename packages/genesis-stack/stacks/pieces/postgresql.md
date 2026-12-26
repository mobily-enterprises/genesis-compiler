# Stack piece: postgresql

## Description

PostgreSQL persistence and migration conventions.

## Requires

- Nothing.

## Guidance

- For application integrations and payments, `integrations.json` remains the
  configuration authority; postgresql stores app-owned connections, provider mappings,
  event receipts, subscriptions and credit records only when the app needs them.
  Keep provider secrets under the application's secret-storage policy.
- Scope records and uniqueness constraints by application, merchant/environment
  and billable subject. Use the existing migration ledger and explicit database
  transactions for event deduplication, credit grants/debits and reconciliation.
  Prove atomicity and concurrent access with this database before claiming it;
  a SQLite fixture does not establish postgresql locking behavior.
- Provider calls, signature verification and authorization belong to the app's
  runtime. Database configuration alone does not implement a provider, and the
  editor does not acquire ownership of application billing records.
- Sanity checks with PostgreSQL. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` at the server:
  read `EXPLAIN` and the statement size of access-policy SQL, keep
  schema-metadata reads (`information_schema`, `pg_catalog`) off request
  paths, and have each test run drop the databases it created. A database per
  test worker can be copied from one prepared database with
  `CREATE DATABASE <name> TEMPLATE <prepared>`, which needs no other session
  connected to the template.
- With more than one copy of the app, each copy opens its own connection pool:
  keep the pools of all copies together under the server's `max_connections`.
  A job that must run once can hold a `pg_try_advisory_lock` while it runs.
- The framework pieces' database defaults (`postgres`, an empty password) suit only a
  local throwaway development server. Staging and production connect as a
  least-privilege application user with a non-empty password, granted only on
  its own database and schema, never `postgres` or another superuser.

## Adoption

- Identify the application's accepted connection alternatives, client/driver,
  migration directories and ledger, transaction ownership, search-path/schema
  assumptions, and the exact preparation command without connecting to or
  mutating a database.
- Distinguish fresh-schema creation from existing-database upgrade. Record how
  package/application migrations are ordered and how a retained ledger prevents
  historical migrations from rerunning.
- Identify app-owned seed behavior and whether it is deterministic and
  idempotent. A migration-only command is not a complete seed contract.

## Deslop

- Keep connection configuration, transaction ownership, and database error
  translation at one persistence boundary.
- Use the selected integration's client and migration lifecycle instead of
  adding parallel connection factories or schema-management code.
- Preserve migration history and data semantics. Deslop is not permission for
  destructive schema changes.
