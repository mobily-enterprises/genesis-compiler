# Stack piece: jskit-postgresql

## Description

JSKIT PostgreSQL runtime, live-schema CRUD generation, and persistence conventions.

## Requires

- `jskit`
- `postgresql`

## Conflicts

- `jskit-mysql`

## Environment defaults

- Default `DB_CLIENT`: `pg`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "postgresql",
  "environmentAlternatives": [
    {
      "bindings": {
        "database": "DB_NAME",
        "host": "DB_HOST",
        "password": "DB_PASSWORD",
        "port": "DB_PORT",
        "username": "DB_USER"
      },
      "allowEmpty": ["password"],
      "preferred": true
    },
    {
      "bindings": {
        "url": "DATABASE_URL"
      }
    }
  ],
  "optionalBindings": {
    "browserTestDatabase": "BROWSER_TEST_DB_NAME",
    "testDatabase": "TEST_DB_NAME"
  },
  "fixedBindings": ["browserTestDatabase", "testDatabase"]
}
```

## Adoption

- Confirm that the application's effective PostgreSQL environment alternatives
  and driver match this Resource declaration; add a project Resource contract
  when the existing application legitimately differs.
- Verify from source that the database preparation path discovers every
  package-owned migration, preserves the existing ledger, orders cross-package
  constraints safely, and invokes an app-owned idempotent seed. Do not execute
  it during adoption.
- A project Resource contract that replaces this one keeps `testDatabase`
  bound to exactly `TEST_DB_NAME` and `browserTestDatabase` to exactly
  `BROWSER_TEST_DB_NAME`: JSKIT's test runs read those names only, so a
  binding to another name leaves the tests without their databases, and
  `genesis check` names it.

## Guidance

- Use the application-owned JSKIT database preparation command only after the
  app implements it. Record that exact command as a `Prepare database` step of
  the project's Workspace setup, which a staging host leaves out, and as the
  Deployment's `Migrate` step, when database preparation is part of those
  operations; do not copy a command that the application does not provide.

- Apply the inherited JSKIT integration guidance to `integrations.json`.
  Keep connection/payment records in the app's selected database through its
  existing migration and transaction owner. Test scoped uniqueness, duplicate
  webhooks and concurrent credit debits on this driver before claiming database
  correctness; provider calls and app authorization remain outside the database.
- Sanity checks with JSKIT and PostgreSQL: the jskit and postgresql pieces'
  checks apply.
- The full-history migration check is `jskit migration-history`, this piece's
  Verification entry and the last section of `npm run verify`. Test runs
  restore a stored snapshot and never replay the migrations, so it is what
  proves that every migration still builds, from empty on PostgreSQL, the schema
  the tests run on; it fails, naming what differs, when a migration builds
  something else on each replay. Selecting this piece writes the entry only
  into a project without a Verification section: when the project's
  Verification lacks it, add
  `` - Verify `migration history`: `node_modules/.bin/jskit` `migration-history` ``
  as its last entry and as the last section of `npm run verify`. An older
  `@jskit-ai/jskit-catalog` without the command prints its usage and fails:
  run `npm run jskit:update`.

## Verification

- Verify `migration history`: `node_modules/.bin/jskit` `migration-history`

## Deslop

- Use the installed JSKIT database runtime and generated resource/repository
  seams; do not add a second client, connection factory, CRUD transport, or
  file-persistence fallback.
- Keep environment normalization, transactions, row mapping, and database
  error translation at one established persistence boundary.
- Never compete with or rewrite a generator-owned baseline migration. Preserve
  retained migration history and data semantics.

## Data pass

- Apply the PostgreSQL part of JSKIT's data pass page at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/data-pass#postgresql`:
  concurrent index builds in a migration without a transaction, constraints
  added `NOT VALID` and validated afterwards on large tables, and
  `EXPLAIN (ANALYZE, BUFFERS)` on the test database at realistic size.
