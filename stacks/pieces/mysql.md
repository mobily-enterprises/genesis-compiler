# Stack piece: mysql

## Description

MySQL prerequisites, migration ownership, persistence boundaries, and safe verification.

## Requires

- Nothing.

## Environment

- Declare the host, port, database, account, and credential input names used by
  the selected MySQL integration. Never place connection values or secrets in
  stack, Program, source, fixtures, or committed configuration.
- A real MySQL server, database, and account are external runtime prerequisites
  unless the project explicitly owns a disposable local test service.

## Seeding

- Use the selected framework or database integration to install the driver,
  connection configuration, and migration workflow. MySQL alone does not
  prescribe application file locations or environment-variable names.
- Do not mutate a production or otherwise unowned database while proving a new
  application. Use an explicitly disposable database when a live connection is
  required.
- Record migration and schema commands as operational facts when they require a
  supplied service. Do not list them as automatic preparation or verification
  commands unless their database prerequisite is actually provided.

## Development

- Treat schema and migration history as precious retained project state.
  Generated migration files remain owned by the selected database lifecycle
  rather than receiving synthetic Program counterparts.
- Public Program describes meaningful persistence behavior, data flow,
  constraints, effects, and failures. Driver calls, SQL-builder mechanics,
  connection pooling, and transaction implementation remain managed
  implementation unless deliberately exposed.
- Database verification that requires a live server runs only with declared,
  supplied environment inputs. Offline compilation must not silently contact
  or mutate a database.
