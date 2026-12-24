# Publish a Genesis package

Declares what the release of `genesis-compiler` and `genesis-stack` needs from
this repository. Genesis owns no release command or release tool dependency: the
person makes a release commit on `main` with the JSKIT release tool, then runs
the Publish workflow (`.github/workflows/publish.yml`) once Verify has passed.

## Sources

- Main: `package.json`
- `packages/genesis-stack/package.json`
- `plugins/genesis/.codex-plugin/plugin.json`
- `README.md`

## Public contract

The root package is `genesis-compiler`; `packages/genesis-stack` is reached
through the root's `file:` development dependency, so the external release
finds and orders both packages (catalog first) without other configuration.
The `file:` specifier is never rewritten to a version.

The root `package.json` `jskitRelease.versionFiles` declares the packaged Codex
plugin manifest, whose `version` must equal the compiler version; the release
updates it with the compiler version and refuses to publish a mismatch.
`test/codex-plugin.test.js` checks the same equality.

A package whose packed contents differ from its current npm version receives a
patch increment; unchanged packages are not republished. The person commits the
version changes to `main` as the release commit (`jskit-release prepare`); the
Publish workflow (`.github/workflows/publish.yml`), run by the person from
`main` once Verify (`.github/workflows/verify.yml`) has passed on that commit,
publishes only the versions npm lacks through npm trusted publishing and commits
and pushes nothing. It runs no tests of its own: Verify's `npm test` already ran
both packages' tests (`test/` and `packages/genesis-stack/test/`) on that
commit. No npm token exists in the repository or the workflow.
