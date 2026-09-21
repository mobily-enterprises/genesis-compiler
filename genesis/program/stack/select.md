# Select Stack components

Records the technology guidance and checks that apply to the current project.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/index/stack.js`
- `src/index/stack-project-contracts.js`
- `src/index/stack-composition.js`
- `src/index/stack-environment-defaults.js`
- `src/index/stack-piece.js`
- `src/index/stack-section.js`
- `src/index/stack-verification.js`
- `src/index/agent-skills.js`
- `src/index/code-index.js`

## Public contract

`addStack()` selects requested components and their dependency closure in
`genesis/stack.md` without discarding project-owned operation sections or
matching customization files. Resources, Environment defaults, Environment
files, Verification, and opaque consumer sections declared by components are
catalog proposals: selection composes each missing proposal once and writes it
into the project Stack. Existing project sections remain authoritative and are
identified for review rather than overwritten.
Unknown, cyclic, or conflicting selections fail with a concrete diagnostic. The
CLI exposes the operation as `genesis stack add`. A matching
`genesis/stack/<component>.md` may add to or override only the selected
component's Description, Guidance, Adoption, Post-change, and Deslop prose.
Effective Guidance, Adoption, Post-change, and Deslop prose composes
dependency-first in deterministic selected Stack order. Every contributing
component retains its complete prose beneath a component heading; Genesis does
not blend, summarize, or semantically deduplicate those instructions. Declared
component conflicts fail mechanically, while prose remains ordinary
instructional text rather than a claim that contradictions were detected.
Post-change prose applies to the original implementation turn and does not
change verification identity. Selection also synchronizes the complete
authoritative Agent Skill directories declared by selected pieces; unmanaged
and locally customized project skills are preserved. Selection also refreshes
both derived City files so newly selected structural indexers become available
immediately. A changed selection also returns one preparation prompt containing
every exact project contract. The current agent must make source and commands
satisfy those headings or replace a complete section with evidenced reality in
the same task. Repeating a complete selection returns no preparation prompt.

The naked CLI may resolve the explicitly installed first-party catalog before
the first selection. Selection still records the owning package and remains a
project mutation: agent guidance asks for confirmation before applying a
technology named in conversation. Once confirmed, the selected context, the
materialized project contracts, and any component-declared skill—not the
component id alone—govern dependency setup and project operations.
Current-format reads reject missing materialized contracts so a catalog update
cannot silently substitute new operational behavior.

## Implementation map

- `resolveStackPieces()` — computes dependency closure and detects conflicts.
- `materializeStackProjectContracts()` — composes missing catalog proposals beneath existing project decisions.
- `renderStackPreparationPrompt()` — returns the one-time heading-by-heading continuation for a changed selection.
- `parseStackVerificationLines()` — validates shell-free Genesis Verification data.
- `composeStackEnvironmentDefaults()` — composes public integration constants and rejects conflicts.
- `composeStackSections()` — transports arbitrary consumer sections with project replacement and generic ambiguity diagnostics.
- `parseStackPieceCustomizationSource()` — reads the bounded Add and Override Markdown sections.
- `readStack()` — resolves the stored selection and project-owned contracts plus effective prose without runtime fallback to catalog operations.
- `syncProjectSkills()` — updates only the selected skill copies Genesis owns.
- `buildProjectIndex()` — applies the selected indexer set to the derived City projections.

The optional catalogue's JSKIT and Laravel Guidance directs integration work to
application configuration and provider-owned instructions. JSKIT points to its
ordinary package documentation; Laravel uses supplied static contracts through
native framework facilities. This is selected prose, not compiler behavior or
proof that a project has implemented any provider.

All catalogue pieces now describe their integration role: native runtimes own
commands and provider behavior, Vue owns safe presentation, and database pieces
own persistence guidance. Framework/database combinations inherit the matching
framework and database guidance. SQLite guidance describes file persistence and
consistent backups; Laravel's SQLite integration declares the database filename
separately from its driver selector. Genesis transports these declarations
without provisioning files or executing migrations. No provider runtime or dependency is selected
merely by composing this conditional prose.
