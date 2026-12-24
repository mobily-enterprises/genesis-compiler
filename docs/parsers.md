# Language parsers

Genesis installs extra language parsers automatically the first time it indexes
matching source. JavaScript, TypeScript and TSX use its built-in core parser.
No project dependency or lockfile is changed.

```sh
genesis parsers list
genesis parsers install python cpp
genesis parsers install --all
genesis parsers verify --all
```

These commands work outside a Git repository and support `--json`. Downloads
and verification progress go to stderr. The language names come from `parsers
list`; C and C++ are separate parsers (`c` and `cpp`), and shell uses `bash`.

Use `--directory /absolute/path` or `GENESIS_PARSER_ROOT` to choose a cache.
Otherwise Genesis uses `$XDG_CACHE_HOME/genesis/parsers`, falling back to
`~/.cache/genesis/parsers`. Installations are pinned by language, package version,
OS and CPU. npm must be available for installation. Genesis uses the public npm
registry, disables package lifecycle scripts, verifies each native parser, and
retains only its current-platform binary and loader. Prebuilt native support is
required; Genesis does not compile a missing parser on the user's machine.

For a prepared host or release artifact:

```sh
genesis parsers install --all --directory /absolute/release/parsers
genesis parsers verify --all --directory /absolute/release/parsers
export GENESIS_PARSER_ROOT=/absolute/release/parsers
export GENESIS_PARSER_AUTO_INSTALL=0
```

The cache can be relocated on the same OS/CPU. Verify it again at its destination
before activation. Missing or broken parsers fail verification; indexing reports
an actionable diagnostic. A damaged installed version is never replaced by
verification or first-use indexing; an explicit `genesis parsers install
<language>` stages and verifies a fresh copy, then moves the damaged one aside
to `<platform>.damaged-<time>-<pid>` in the same version folder, kept for
inspection, and reports where.
Successful installations are reusable offline and require no runtime writes.

The library exports `listParsers`, `installParsers`, `verifyParsers`, and
`parserEnvironment`. The first three accept `directory`; install/verify accept
`languages` or `all` and an abort `signal`. Install accepts `onProgress`.
`parserEnvironment({ directory, autoInstall, environment })` returns the two
normalized environment values for a host and its commands. Preparing or verifying
all parsers uses short-lived children; native indexing runs in a finite child and releases parser memory on exit.
