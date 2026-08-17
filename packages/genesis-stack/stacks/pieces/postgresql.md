# Stack piece: postgresql

## Description

PostgreSQL persistence and migration conventions.

## Requires

- Nothing.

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
