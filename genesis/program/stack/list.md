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
- `stacks/pieces/python.md`
- `stacks/pieces/java.md`
- `stacks/pieces/csharp.md`
- `stacks/pieces/cpp.md`
- `stacks/pieces/php.md`
- `stacks/pieces/go.md`
- `stacks/pieces/rust.md`
- `stacks/pieces/ruby.md`
- `stacks/pieces/kotlin.md`
- `stacks/pieces/shell.md`

## Public contract

`listStackPieces()` returns each installed component's id, description,
dependencies, conflicts, optional Agent Skill directory, and declared
resources, structural indexers, and optional launch target ids. The CLI renders
the same catalog through `genesis stack list`.

## Implementation map

- `readBuiltinStackCatalog()` — loads and validates every bundled component.
- `parseStackPieceSource()` — interprets the concise component Markdown format.
