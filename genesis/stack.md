# Stack

## Components

- `nodejs` from `builtin:nodejs` at `sha256:f325722f2c8cc87a4afe378cd1e43e08abfedbe338808863b14731db00f9d109`

## Execution environments

### Project

#### `vibe64-host`

- Kind: `plugin-host`.
- Components: `nodejs`.
- Loads the package through Vibe64's package-descriptor boundary.

## Commands

### Project

- Prepare `dependencies`: `npm` `ci` `--ignore-scripts`
- Verify `complete regression suite`: `npm` `test`
