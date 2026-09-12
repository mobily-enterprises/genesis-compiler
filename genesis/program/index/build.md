# Build the codebase indexes

Creates one detailed physical view and one simpler explanatory view so agents
and hosts share the same navigation data.

## Sources

- `src/index/subsystems.js`

- `src/index.js`
- `src/cli.js`
- `src/index/code-index.js`
- `src/index/code-indexers/ast-grep.js`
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

## Implementation map

- `astGrepCodeIndexers` — supplies one shared Tree-sitter-backed engine with small language definitions.
- `machineCity()` — combines selected extractor contributions into the detailed physical projection.
- `programCity()` — projects validated explanatory modules without re-extracting functions.
- `functionMatches()` — searches the canonical Machine City function inventory.

Subsystem identities, responsibilities, Program membership, and table associations
come from `genesis/subsystems.md`. Missing or inconsistent mappings are reported;
Program directories never supply inferred ownership. Relevant context and
maintenance prompts carry this authored map alongside Program.
