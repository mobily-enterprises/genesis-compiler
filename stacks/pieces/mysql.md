# Stack piece: mysql

## Description

MySQL prerequisites, migration ownership, persistence boundaries, and safe verification.

## Requires

- Nothing.

## Capabilities

- `technology:mysql`
- `capability:relational-database`

## Environment

- Declare the host, port, database, account, and credential input names used by
  the selected MySQL integration. Never place connection values or secrets in
  stack, Program, source, fixtures, or committed configuration.
- A real MySQL server, database, and account are external runtime prerequisites
  unless the project explicitly owns a disposable local test service.

## Deslop

- Keep connection configuration, transaction ownership, and database error
  translation at one established persistence boundary.
- Use the selected integration's query, migration, and lifecycle facilities;
  do not add parallel connection factories or hand-built schema management.
- Consolidate repeated row mapping only when the result has one unambiguous
  owner, and keep SQL or query-builder code close to that owner.
- Preserve existing migration history and data semantics. Deslop must not
  rewrite retained migrations or treat destructive schema changes as cleanup.
