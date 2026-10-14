# Publish a Genesis package

Publishes reviewed repository source using credentials supplied by the operator's
environment, whether the command runs locally, in CI, or in a hosted project.

## Sources

- Main: `scripts/release-npm.mjs`
- `package.json`
- `packages/genesis-stack/package.json`
- `README.md`

## Public contract

`npm run release:npm:publish -- <compiler|stack> [--dry-run]` selects either
`genesis-compiler` or `genesis-stack`. A dry run packages the selected source
without publishing or requiring credentials. Real publication requires
`NPM_TOKEN`, a clean `main` checkout matching the actual `origin/main`, and
successful npm authentication. The operator prepares versions and verification
before publication and publishes a changed catalog before a changed compiler.

The command uses a temporary private npm configuration and removes it on success
or failure. It changes no package versions, runs no tests, and stores no token in
repository source. The selected registry is the public npm registry.
