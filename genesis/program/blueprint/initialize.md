# Initialize Blueprint

Creates the project's non-technical product-intent document without replacing
intent that a person has already written.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/blueprint-install.js`
- `src/index/blueprint.js`

## Public contract

`initializeBlueprint()` creates `genesis/blueprint.md` with an empty Blueprint
when it is absent. It reports no change when the empty skeleton already exists
and refuses to overwrite a non-empty Blueprint.

## Implementation map

- `initializeBlueprintFile()` — owns the create-without-overwrite file operation.
- `parseBlueprintSource()` — defines the small Blueprint structure used later.
