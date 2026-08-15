# Stack piece: postgresql

## Description

PostgreSQL persistence and migration conventions.

## Requires

- Nothing.

## Deslop

- Keep connection configuration, transaction ownership, and database error
  translation at one persistence boundary.
- Use the selected integration's client and migration lifecycle instead of
  adding parallel connection factories or schema-management code.
- Preserve migration history and data semantics. Deslop is not permission for
  destructive schema changes.
