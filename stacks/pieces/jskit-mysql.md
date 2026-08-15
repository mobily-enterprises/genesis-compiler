# Stack piece: jskit-mysql

## Description

JSKIT MySQL runtime, live-schema CRUD generation, and persistence conventions.

## Requires

- `jskit`
- `mysql`

## Conflicts

- `jskit-postgresql`

## Environment defaults

- Default `DB_CLIENT`: `mysql2`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "mysql",
  "environmentAlternatives": [
    {
      "required": ["DATABASE_URL"]
    },
    {
      "required": ["DB_HOST", "DB_PORT", "DB_NAME", "DB_USER", "DB_PASSWORD"],
      "allowEmpty": ["DB_PASSWORD"]
    }
  ]
}
```

## Deslop

- Use the installed JSKIT database runtime and generated resource/repository
  seams; do not add a second client, connection factory, CRUD transport, or
  file-persistence fallback.
- Keep environment normalization, transactions, row mapping, and database
  error translation at one established persistence boundary.
- Never compete with or rewrite a generator-owned baseline migration. Preserve
  retained migration history and data semantics.
