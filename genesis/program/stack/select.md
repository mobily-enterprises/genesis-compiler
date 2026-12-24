# Select Stack components

Records the technology guidance and checks that apply to the current project.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/stack.js`
- `src/index/stack-ui-discovery.js`
- `src/index/stack-city-presentation.js`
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
identified for review rather than overwritten. An existing `## Verification`
stays the project's own, its order and labels included; the preparation prompt
lists each Verify line the selected components propose whose command it does
not run under any label, for the agent to add where it is true of the
application. Resources has one addition for
the components a selection newly adds: their resources join an existing
`## Resources` section after the project's own declarations, which stay byte
for byte (a section declaring nothing, empty or `- Nothing.`, becomes the
added declarations). A resource whose id the project already declares with the
same kind keeps the project's declaration and leaves the section for review;
one the project declares with another kind refuses the whole selection with
`STACK_RESOURCE_CONFLICT`, naming both declarations and the fix, before
anything is written. A Stack without `## Resources` receives the selected
components' resources by the same rule, so selecting two components together
writes what selecting them one after the other writes. Components already selected never add their resources
again, so a project that replaced or removed one keeps its decision, and
repeating a selection changes nothing. The result's `addedResources` lists
every resource the selection wrote into `## Resources`, each with its
component, id, kind and environment alternatives as written; the summary names
them, and the preparation prompt names those added to an existing section.
A component's opaque proposal
supersedes those of selected components it transitively requires. Proposals
from unrelated components that still compete are not a selection failure: the
heading stays unwritten, the result carries a `STACK_SECTION_AMBIGUOUS`
diagnostic listing each source and its exact lines, and the preparation prompt
first asks the agent to author one complete project section choosing between
the quoted proposals. Until the project decides, current-format reads keep
working, list the heading in the Stack's `unresolvedSections` outside its
effective sections, and `check()` and project inspection report it as the
warning `STACK_SECTION_DECISION_PENDING` with the same message; migration, like
selection, reports the hard `STACK_SECTION_AMBIGUOUS`.
Unknown, cyclic, or conflicting selections fail with a concrete diagnostic. The
CLI exposes the operation as `genesis stack add`. The project is the Git
worktree around `projectRoot`, or with `rootMode: "directory"`
(`--root-mode directory`) that folder itself, as for every project operation:
a selection run from a subdirectory writes the project's own Stack, and one in a
nested project rebuilds only that project's City files. A matching
`genesis/stack/<component>.md` may add to or override only the selected
component's Description, Guidance, Adoption, Post-change, and pass prose, the
fields `STACK_CUSTOMIZATION_FIELD_NAMES` lists and `genesis --help` shows. A
malformed one is refused with `STACK_PIECE_INVALID`, its message naming the
file, what to change, and `genesis --help`.
Effective Guidance, Adoption, Post-change, and pass prose composes
dependency-first in deterministic selected Stack order. Every contributing
component retains its complete prose beneath a component heading; Genesis does
not blend, summarize, or semantically deduplicate those instructions. Declared
component conflicts fail mechanically, while prose remains ordinary
instructional text rather than a claim that contradictions were detected.
Post-change prose applies to the original implementation turn and does not
change verification identity. Selection also synchronizes the complete
authoritative Agent Skill directories declared by selected pieces; skills the
manifest does not record are preserved, and a managed copy that differs is
replaced. Selection also refreshes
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
A section a later catalog release proposes is never adopted by an ordinary
read: current-format reads leave it pending and outside the effective Stack, and
`check()` and project inspection report it as `STACK_SECTION_PROPOSALS_PENDING`
until the project re-runs `genesis stack add` or authors the section. A catalog
update therefore neither breaks reading the Stack nor silently substitutes new
operational behavior; Environment defaults the selected components now propose
with conflicting values stay such a pending proposal, which adopting refuses.
A project `## Verification` of `- Nothing.`, like an empty one, declares no
commands, as in every other contract section. Piece Verification parses without
refusing a label another piece shares: selection writes a label that two
selected components use for different commands as `<component> <label>`, and
identical commands once. Only the project's own section must name each command
once, since `verify` reports progress by label; reads and selection refuse a
label it declares twice with `STACK_VERIFICATION_INVALID`.

## Implementation map

- `resolveStackPieces()` — computes dependency closure and detects conflicts.
- `materializeStackProjectContracts()` — composes missing catalog proposals beneath existing project decisions, and appends newly selected components' resources to an existing Resources section.
- `projectOwnedStackContracts()` — reads only project-owned contracts and lists unadopted proposals as pending.
- `renderStackPreparationPrompt()` — returns the one-time heading-by-heading continuation for a changed selection.
- `parseStackVerificationLines()` — validates shell-free Genesis Verification data.
- `composeStackEnvironmentDefaults()` — composes public integration constants and rejects conflicts.
- `composeStackSections()` — transports arbitrary consumer sections with project replacement, requirement precedence, and generic ambiguity diagnostics.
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


Optional `UI discovery` declarations identify opaque adapter and surface IDs,
registered versus filesystem mode, and canonical page/component/registration
inputs. Registered mode requires registration inputs; filesystem mode requires
page roots. A directory is a search input, not proof of a page. Unknown adapter
availability does not invalidate syntax. Composition uses the same project-owned
contract precedence as other sections, including explicitly configured Nothing.
Genesis neither imports the adapter nor assumes URLs, JavaScript or a router.
The consumer-owned `Architecture inspection` section remains opaque.

Optional `Package discovery` declarations identify generic adapter IDs, one or
more explicit manifests, and a dependency directory relative to each manifest.
`- Nothing.` declares no packages; absence remains unconfigured. Paths stay
canonical and within the project, with a distinct dependency directory. npm's
technology guidance proposes `package.json` and `node_modules`; these do not
become implicit runtime discovery or a new required contract for older projects.
Unknown adapter IDs retain unavailable coverage instead of assuming npm.

An optional project-owned `City exclusions` section lists ``- Ignore `glob` ``
entries in the City regions Ignore grammar, or `- Nothing.`. It removes paths no
selected component can know about, such as example fixtures, and adds them to
the component exclusions; it never replaces them. Each glob must be canonical,
project-relative, distinct and use only `*` and `**`; anything else fails the
Stack read with `STACK_INVALID`. The globs join Stack identity.
