# Stack piece: jskit-mysql

## Description

JSKIT MySQL runtime setup, environment contracts, CRUD generation, and database lifecycle.

## Requires

- `jskit`
- `mysql`

## Capabilities

- `capability:mysql-persistence`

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

## Deslop

- Use the installed JSKIT MySQL integration as the single owner of connection,
  migration, repository, and resource-lifecycle plumbing.
- Do not duplicate environment normalization, database clients, transaction
  wrappers, CRUD mapping, or error translation across Program-owned modules.
- Prefer the native generator and established repository or service seams over
  hand-written parallel persistence layers.
- Preserve migration history, database contracts, and disposable harness
  ownership exactly; they are not implementation cleanup opportunities.

## Boundary harness

### `component`

```json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "jskit-mysql@1",
  "role": "resource",
  "invocationKinds": ["browser"],
  "lifecycle": {
    "disposable": true,
    "start": null,
    "setup": [],
    "reset": [],
    "cleanup": []
  },
  "resources": [
    {
      "kind": "mysql-schema",
      "id": "database",
      "strategy": "mysql-schema@1",
      "connection": {
        "hostEnvironment": "DB_HOST",
        "portEnvironment": "DB_PORT",
        "databaseEnvironment": "DB_NAME",
        "userEnvironment": "DB_USER",
        "passwordEnvironment": "DB_PASSWORD",
        "callerDatabaseDisposable": false
      },
      "schemaName": "genesis_{{runId}}",
      "migrate": {
        "argv": ["npm", "run", "db:migrate"],
        "environment": {
          "inherit": ["DB_HOST", "DB_MIGRATIONS_DIR", "DB_PASSWORD", "DB_PORT", "DB_USER"],
          "set": { "DB_CLIENT": "mysql2", "DB_NAME": "{{schema}}" }
        },
        "idempotent": true
      }
    }
  ],
  "inventory": { "strategy": "resource-participant@1", "nativeSurfaces": [] }
}
```

### `service`

```json genesis-boundary-harness
{
  "schemaVersion": 1,
  "adapter": "jskit-mysql@1",
  "role": "resource",
  "invocationKinds": ["http"],
  "lifecycle": {
    "disposable": true,
    "start": null,
    "setup": [],
    "reset": [],
    "cleanup": []
  },
  "resources": [
    {
      "kind": "mysql-schema",
      "id": "database",
      "strategy": "mysql-schema@1",
      "connection": {
        "hostEnvironment": "DB_HOST",
        "portEnvironment": "DB_PORT",
        "databaseEnvironment": "DB_NAME",
        "userEnvironment": "DB_USER",
        "passwordEnvironment": "DB_PASSWORD",
        "callerDatabaseDisposable": false
      },
      "schemaName": "genesis_{{runId}}",
      "migrate": {
        "argv": ["npm", "run", "db:migrate"],
        "environment": {
          "inherit": ["DB_HOST", "DB_MIGRATIONS_DIR", "DB_PASSWORD", "DB_PORT", "DB_USER"],
          "set": { "DB_CLIENT": "mysql2", "DB_NAME": "{{schema}}" }
        },
        "idempotent": true
      }
    }
  ],
  "inventory": { "strategy": "resource-participant@1", "nativeSurfaces": [] }
}
```
