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
- `stacks/pieces/vue.md`

## Public contract

`listStackPieces()` returns each installed component's id, description,
optional Guidance, dependencies, conflicts, optional Agent Skill directory, and
declared resources, structural indexers, optional Workspace setup steps, and
optional environment-file declarations and launch target ids. The CLI renders the same catalog through
`genesis stack list`. The built-in `vue` piece depends on `nodejs`, contributes
supplemental reactive hydration guidance, and does not own or replace a generic
`vue` Agent Skill. The concrete `jskit` piece provides workspace installation
and application Launch recipes; generic `nodejs` and `php` provide neither.

## Implementation map

- `readBuiltinStackCatalog()` — loads and validates every bundled component.
- `parseStackPieceSource()` — interprets the concise component Markdown format.
- `parseStackEnvironmentFileLines()` — validates optional host projection declarations.
- `parseStackWorkspaceSetupLines()` — validates optional human-readable preparation recipes.
