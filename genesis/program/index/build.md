# Build the codebase indexes

Creates one detailed physical view and one simpler explanatory view so agents
and hosts share the same navigation data.

## Sources

- `src/index/subsystems.js`

- `src/index.js`
- `src/cli.js`
- `src/index/code-index.js`
- `src/index/code-indexers/ast-grep.js`
- `src/index/code-indexers/parsers.js`
- `src/index/code-indexers/worker.js`
- `src/index/program.js`
- `src/index/stack-piece.js`

## Public contract

`indexCodebase()` and `genesis index [function-or-path...]` inspect only
Git-visible source supported by indexers selected through the current Stack.
They write deterministic `.genesis/machine-city.json` and
`.genesis/program-city.json` projections and may return filtered function
matches immediately.

Machine City contains physical directories and files, size weights, public and
internal functions or methods, signatures, language, source/test role, and
extractor provenance. Program City contains conceptual subsystem districts,
public Program-operation buildings, informational helper maps, and links to
cited implementation files.
The files are derived navigation data: warnings are reported without blocking
ordinary work, and neither projection claims complete runtime behavior,
semantic correctness, or actual duplication.

Indexing uses one finite child per request. It registers the required languages
once (as required by ast-grep), returns extracted facts and exits, releasing
native parser memory. The parent prepares missing parsers without loading them. A missing
parser uses Genesis's pinned parser installation operation, outside the project.
Installation failure produces a language/file diagnostic; cancellation aborts
the command. JavaScript, TypeScript and TSX use the core parser. A selected Stack
with no matching source does not trigger a download.

`genesis parsers list`, `genesis parsers install <language...> | --all`, and
`genesis parsers verify <language...> | --all` also work outside a Git project.
`listParsers()`, `installParsers()`, and `verifyParsers()` expose the same operations
to hosts. Install and verify smoke-test the native parser in a child process.
Preparation keeps the host-platform binary and removes generated build source
and other-platform binaries from the cache. Concurrent installers stage privately
and atomically publish a complete version; failed staging is removed.

The cache defaults to `$XDG_CACHE_HOME/genesis/parsers` or
`~/.cache/genesis/parsers`. `--directory` or `GENESIS_PARSER_ROOT` selects an
absolute portable cache root. `GENESIS_PARSER_AUTO_INSTALL=0` prohibits automatic
downloads while retaining explicit operator installation. `parserEnvironment()`
normalizes these settings for hosts and their child processes. Neither parser
management nor indexing edits project package manifests or lockfiles.

## Implementation map

- `astGrepCodeIndexers` — supplies one shared Tree-sitter-backed engine with small language definitions.
- `machineCity()` — combines selected extractor contributions into the detailed physical projection.
- `programCity()` — projects validated explanatory modules without re-extracting functions.
- `functionMatches()` — searches the canonical Machine City function inventory.

Subsystem identities, responsibilities, Program membership, and table associations
come from `genesis/subsystems.md`. Missing or inconsistent mappings are reported;
Program directories never supply inferred ownership. Relevant context and
maintenance prompts carry this authored map alongside Program.
