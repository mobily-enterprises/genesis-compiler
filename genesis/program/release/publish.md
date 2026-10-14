# Publish a Genesis package

Publishes reviewed repository source using credentials supplied by the operator's
environment, whether the command runs locally, in CI, or in a hosted project.

## Sources

- Main: `scripts/release-npm.mjs`
- `scripts/npm-publication.mjs`
- `package.json`
- `packages/genesis-stack/package.json`
- `README.md`

## Public contract

`npm run release:npm:publish -- <compiler|stack> [--dry-run]` selects either
`genesis-compiler` or `genesis-stack`. A dry run packs and checks the selected
source against the registry without publishing or requiring credentials.
Repository development dependencies must be installed. Real publication requires
`NPM_TOKEN`, a clean `main` checkout matching the actual `origin/main`, and
successful npm authentication. The operator prepares versions and verification
before publication and publishes a changed catalog before a changed compiler.

The command checks the exact version's published integrity before uploading.
A matching hash skips publication; a different hash triggers comparison of the
verified archive's file paths, bytes, links and permissions, ignoring tar
timestamps and compression. Changed contents under an existing version fail;
registry errors fail rather than imply absence. An absent version uploads the
same candidate tarball that was checked. Retrying the same committed release
skips matching published versions and needs no persistent release state.

Temporary candidate/downloaded tarballs and private npm configuration are removed
on success or failure. The command changes no package versions, runs no tests,
and stores no token in repository source. The registry is public npm.
