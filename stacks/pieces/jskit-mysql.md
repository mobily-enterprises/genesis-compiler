# Stack piece: jskit-mysql

## Description

JSKIT MySQL runtime setup, environment contracts, CRUD generation, and persistence ownership.

## Requires

- `jskit`
- `mysql`

## Execution environments

### `server`

- Kind: `server`.
- Components: `mysql`, `jskit-mysql`.
- Uses the JSKIT MySQL runtime from server-owned persistence packages.

### `command-line`

- Kind: `command-line`.
- Components: `mysql`, `jskit-mysql`.
- Runs migration and schema lifecycle commands against an explicitly supplied
  MySQL service.

## Environment

- `DB_CLIENT` selects the database dialect and is `mysql2` for the MySQL
  runtime.
- `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` are the native
  JSKIT database-runtime connection inputs.
- `DB_MIGRATIONS_DIR` may select the Knex migration directory; generated
  applications normally retain `migrations`.
- Project-specific aliases such as deployment-facing `DATABASE_*` names belong
  in the Project contribution and must be normalized at one shared boundary
  when more than one independent Program primary consumes them.

## Seeding

- Add the JSKIT MySQL database runtime through the native JSKIT package
  lifecycle rather than installing packages and constructing configuration by
  hand.
- Supply explicit disposable connection options when the generator or
  verification workflow requires them. Never copy those values into retained
  stack or source.
- Inspect `.jskit/lock.json`, `knexfile.js`, migration scripts, generated
  package dependencies, and environment declarations after installation.
- Database migration is an operational step when the target server is an
  external prerequisite. It is not automatic Genesis preparation merely
  because the generated package exposes a migration script.

## Development

### Genesis structure

- `knexfile.js` is a Program primary when Knex invokes it directly. Runtime
  providers and single-consumer connection helpers remain private to their
  owning JSKIT package or command.
- A database-environment normalization operation becomes a shared Program
  primary only when two independent primaries, such as the application command
  and the Knex tool boundary, call it directly.
- JSKIT-managed migration files and database lifecycle state are retained
  artifacts. Persistence behavior belongs in the owning resource package's
  Program, while Knex, driver, query-builder, and pooling mechanics remain
  implementation.
- Use the JSKIT CRUD generator family for persisted resources when its required
  authentication, account, tenancy, and route policies agree with the
  application requirements. When they do not, use documented JSKIT package and
  database-runtime interfaces without imitating generator-managed output, and
  record the incompatibility in Project guidance. Extend compatible generated
  resource families through their native field and migration workflows.
