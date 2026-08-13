# List Stack components

Lists the technology-guidance components bundled with the installed Genesis
package.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/stack-catalog.js`
- `src/index/stack-piece.js`
- `stacks/pieces/nodejs.md`
- `stacks/pieces/mysql.md`
- `stacks/pieces/jskit.md`
- `stacks/pieces/jskit-mysql.md`

## Public contract

`listStackPieces()` returns each installed component's id, description,
dependencies, conflicts, optional knowledge entrypoint, and declared resources.
The CLI renders the same catalog through `genesis stack list`.

## Implementation map

- `readBuiltinStackCatalog()` — loads and validates every bundled component.
- `parseStackPieceSource()` — interprets the concise component Markdown format.
