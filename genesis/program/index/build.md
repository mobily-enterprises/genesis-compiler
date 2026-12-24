# Build the codebase indexes

Creates one detailed physical view and one simpler explanatory view so agents
and hosts share the same navigation data.

## Sources

- `src/index/subsystems.js`
- `src/index/architecture.js`
- `src/index/architecture-observations.js`
- `src/index/stack-ui-discovery.js`
- `src/index/stack-package-discovery.js`
- `src/index/code-indexers/npm-packages.js`
- `src/index/call-web.js`
- `src/index/extraction-cache.js`
- `src/index/entry-points.js`

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/code-index.js`
- `src/index/city-documents.js`
- `src/index/code-indexers/ast-grep.js`
- `src/index/code-indexers/parsers.js`
- `src/index/code-indexers/worker.js`
- `src/index/program.js`
- `src/index/stack-piece.js`
- `src/index/stack-city-presentation.js`

## Public contract

Source-only indexing preserves previously inspected UI observations only when
the complete source/Stack identity still matches and their source/package
evidence validates. Changed or invalid observations require a fresh consumer
inspection and yield an explicit stale diagnostic; they never silently join
another revision. Explicit observations remain strict inputs.
An embedding consumer may supply an async `observations(facts)` callback to
inspect the freshly extracted architecture before publication. Source parsing
runs once; the returned document is joined to that same scan. Source, Stack,
subsystem and package identities are rechecked after inspection, and cancellation
or invalid evidence retains the previous artifact. The callback owns its finite
execution and emits no Genesis-specific UI rules.

`indexCodebase()` and `genesis index [function-or-path...]` inspect only
Git-visible source, using parsers selected through the current Stack for symbol and dependency observations. Paths matched by a component's City regions Ignore globs or by the project's own `City exclusions` stay out of every City, including its entry points. Architecture retains an inventory and directory ownership for files outside the selected parser coverage.
They write deterministic `.genesis/machine-city.json` and
`.genesis/program-city.json` projections and may return filtered function
matches immediately.
These replaceable JSON artifacts use compact serialization to reduce read and
parse cost. They are local working-tree projections, ignored by Git rather than
committed. Their schema, facts and default identity serialization are unchanged.
A project that still tracks either City, such as one that committed them before
`genesis init` began ignoring them, gets one `CITY_FILES_TRACKED` diagnostic in
the result and the architecture's diagnostics, naming the exact fix: the
`.gitignore` lines for any City its patterns do not match, then
`git rm --cached` of the tracked copies and a commit. Indexing still writes the
Cities.

`indexCodebase({ callWeb: true })` and `genesis index --call-web` also write
`.genesis/call-web.json` (`genesis.call-web.v1`), a compact function-level call
web for the same snapshot. Genesis writes it only where the path is ignored
and Git does not track it; otherwise it reports `CALL_WEB_NOT_IGNORED` with the
exact fix ("Add `/.genesis/call-web.json` to .gitignore" when the ignore line
is missing, then or alone "`git rm --cached -- .genesis/call-web.json` and
commit" when it is tracked) and the `functions`/`calls` capabilities stay
`unconfigured`. It is written atomically just before Machine
City, under the same source-change check, and Machine City's
`architecture.callWeb` summary names its path, content `identity`, the
`sourceIdentity` (the architecture `sourceHash`), counts and per-adapter
coverage. Without the option `callWeb` is `null`, or the previous summary when
the source and Stack are unchanged. `readCallWeb({ projectRoot })` returns the
document only when its bytes match Machine City's identity, and
`validateCallWeb(document, { files })` checks indexes, ranges, certainty rules
and file hashes.

The generic call baseline is language syntax only. The finite worker extracts
every function site (named, anonymous, arrow, lambda, closure, method and each
file's `module` code, id `fn:<path>#module`; others `fn:<path>#<line>:<column>`,
starting after decorators and attributes) and every call site with its callee
text, name, receiver and caller, for the eleven parser languages (shell: defined
functions only). Resolution recomputes each run, first match wins: an imported
name whose resolved file declares exactly one such top-level function (following
relative re-exports a few hops; includes bind the included file, and an included
C/C++ header also its same-named source); a namespace import receiver; a
`this`/`self`/`$this` method of the enclosing class; one same-file function; 2–16
functions of that name in imported files (ambiguous); otherwise unresolved. A
literal, package-import or builtin receiver, a package-bound name, or a builtin
global/member name the project does not declare is omitted as provably external.
Generic calls are never `exact`. `super`/`parent`/`base` receivers stay
unresolved, and so do Go calls into the same package's other files or through
the project's own module path: the rules know no Go package scope. Each file keeps at most 2,000 calls (`CALLS_TRUNCATED`, `calls`
`partial`).

Call sites are cached like the rest of per-file extraction (below), under
`<git-common-dir>/genesis-cache/call-sites/`. Before an `observations`
callback only their presence is checked; they are read afterwards, when the
call web is built, so a host's inspector never runs beside them. An entry that
became unreadable in between is extracted again.

Inspector documents may add optional `functions`, `calls` and `entryPoints`
collections with matching capability keys, plus `operationUses[].fromFunctionId`,
`operationUses[].keyCertainty` (resolved uses only), and
`entryOperations[].controllerFunctionId`/`actionId`; all stay within
`genesis.architecture-observations.v1`. An operation use needs a page/component
parent, a caller function, or both. `exact` calls need one resolved target from
`checker`, `di-binding`, `route-action`, `self` or `argument-flow`; `probable`
calls one target or 2–16 ambiguous ones; `unresolved` calls none; evidence lies
inside the caller.
Merging keeps identical functions once, keeps the earlier inspector on a
conflicting definition (`FUNCTION_CONFLICT`), and leaves documents without these
collections unchanged. In the call web, an inspector that declares any function
in a file replaces the generic functions and calls originating there; calls into
that file re-join by id, then by name within three lines, else become
unresolved. A connected operation use with a caller and a controller function
becomes a bridge, `exact` only when the inspector evaluated its key exactly.

Every index lists `architecture.entryPoints` (`capabilities.entryPoints`):
manifest commands (npm `bin`, pyproject scripts, Cargo binaries, gemspec
executables, composer `bin`), language `main` functions, C# top-level
`Program.cs`, executable shebang files, the declared package API (npm entry
exports, a pyproject package's `__init__.py`, Rust `src/lib.rs`, exported Go
functions outside `main`; otherwise public functions outside commands and tests;
never a Rust function restricted to its crate or a parent module, such as
`pub(crate)`),
Program operations, test files by language convention, and pages, components,
routes, actions and jobs derived from inspector observations. A page entry is
titled by its first registration identity (a web page's URL path), else by the
page title. Each list stops at
20,000 entries, 5,000 of them tests (`ENTRY_POINTS_TRUNCATED`). The discovery is
heuristic, so `capabilities.entryPoints` is `partial` unless the inspectors
declared `entryPoints: 'complete'` (every merged document, as for any optional
coverage) and no cap cut the list.
`functionIds` are filled only from a call web.

`validateCityDocument(city, kind)` is the single validator for both document
formats, next to the code that writes them. Hosts reading a saved City use it,
so a field change here and its validation change together.

Machine City contains physical directories and files, size weights, public and
internal functions or methods, signatures, language, source/test role, and
extractor provenance. Its `schemaVersion` 3 saves each file once, among its
architecture's `files`, and each function and declaration once, among its
architecture's `symbols`. Version 1 also listed the functions in top-level
`functions` and `symbols`, nearly doubling the file, and versions 1 and 2 also
listed the indexed files as top-level `buildings`. The build still returns the
flat function and declaration lists, which function queries, `context`, entry
points and the call web use, and readers accept every version. Program City contains conceptual subsystem districts,
public Program-operation buildings, informational helper maps, and links to
cited implementation files.
The files are derived navigation data: warnings are reported without blocking
ordinary work, and neither projection claims complete runtime behavior,
semantic correctness, or actual duplication.

Indexing uses finite children, one at a time, for the files whose extraction
is not cached, in batches of at most 2,000 files or 16 MiB of source (a larger
file alone), each with its own time and output limit. A failed batch is one
`CODE_INDEXER_FAILED` diagnostic naming its files; cached results and the
other batches are kept, and nothing of it is cached. Each child registers the
required languages once (as required by ast-grep), returns extracted facts and
exits, releasing native parser memory; while it
runs, it collects garbage after every 512 Ki characters of parsed source so
released syntax trees do not accumulate. Per-file functions, symbols,
dependencies and parse diagnostics are cached under
`<git-common-dir>/genesis-cache/extractions/` by extractor identity (the
extractor code, its pinned grammars and the Node.js version), language, grammar
variant and content hash, so worktrees of one repository share them and Git
never lists them. Only outcomes that follow from the content are cached,
skipping a source over 4 MiB (`CODE_INDEX_FILE_TOO_LARGE`) or one that is not
valid UTF-8 (`CODE_INDEX_SOURCE_NOT_UTF8`) included: a failed read, a source
that changed during indexing, an unavailable parser or a failed parse is tried
again. Unreadable
entries are extracted again; a written build, at most once a day (the
`genesis-cache/pruned` marker), deletes the entries of both caches its snapshot
does not use and older than 14 days, whether or not it built the call web. Machine City is serialized in
parts beside its destination and compared there, so neither version is held
whole in memory. The parent prepares missing parsers without loading them. A missing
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
and atomically publish a complete version; failed staging is removed. A damaged
installed version is replaced only by explicit installation, which reports where
it moved the damaged copy (beside the fresh one, as `<platform>.damaged-…`);
verification and first-use preparation report it and leave it in place.

The cache defaults to `$XDG_CACHE_HOME/genesis/parsers` or
`~/.cache/genesis/parsers`. `--directory` or `GENESIS_PARSER_ROOT` selects an
absolute portable cache root. `GENESIS_PARSER_AUTO_INSTALL=0` prohibits automatic
downloads while retaining explicit operator installation. `parserEnvironment()`
normalizes these settings for hosts and their child processes. Neither parser
management nor indexing edits project package manifests or lockfiles.

## Implementation map

- `astGrepCodeIndexers` — supplies one shared Tree-sitter-backed engine with small language definitions.
- `machineCity()` — combines selected extractor contributions into the detailed physical projection.
- `stackIndexers()` — lists the structural indexers the selected Stack's components choose, which a prompt names without building the index.
- `programCity()` — projects validated explanatory modules without re-extracting functions.
- `validateCityDocument()` — checks a Machine or Program City document's schema, fields and internal references.
- `functionMatches()` — searches the canonical Machine City function inventory.
- `extractionCandidates()` — lists the files and grammar variants the indexing worker extracts, which key their cached extractions.
- `buildCallWeb()` — resolves cached call sites for one snapshot and applies inspector precedence.
- `discoverEntryPoints()` — lists language, manifest, Program and inspector entry points.

Subsystem identities, responsibilities, Program membership, and table associations
come from `genesis/subsystems.md`. Missing or inconsistent mappings are reported;
Program directories never supply inferred ownership. Relevant context and
maintenance prompts carry this authored map alongside Program.


Machine's additive `architecture` field has schema `genesis.architecture.v2`.
It retains complete callable declaration ranges in one-based UTF-16 editor
columns (end exclusive), non-callable public declarations where supported,
and syntax-based source dependency references. Same-line Vue script blocks keep
distinct callable identities using their actual full-file column positions.
Literal relative imports are
resolved only against known files. A configured package inspector can resolve
bare imports to declared package boundaries; alias and build-context references
otherwise remain unresolved. Source dependencies are distinct from runtime call direction.
A version 2 symbol keeps only its own facts: its file has its path, language
and extractor, its `start` is its `line` and `column` unless the declaration
starts elsewhere, and it has a range exactly when it has an `end`. Version 1
also stored the path, language, extractor, `rangeAvailable` and every `start`;
`validateArchitectureFacts()` reads both.
Symbol and dependency coverage is partial and must be presented as such.
Framework inspectors may supply optional `imports` observations with hashed source
ranges, resolved target files and imported names. Genesis joins those names to
public declarations in the resolved file, retaining `importedNames` and
`importedSymbolIds` in neutral dependency facts. The inspector owns aliases and
framework resolution; the renderer owns neither. A namespace import does not
promote every file export into an individually observed interface. Type-only
imports retain their classification. Existing inspectors without this optional
collection remain valid and explicitly unconfigured for import observations.
Explicit type-only dependencies carry a boolean `typeOnly` fact independently
of import/re-export kind. TypeScript statement-level and all-type named clauses,
plus import expressions in explicit type contexts, supply that fact from syntax;
mixed value clauses and side-effect imports remain value dependencies. This does
not infer erased imports from compiler settings or execution behavior. The
validator accepts older facts without the optional classification.
JavaScript exported class members retain their visibility; variables and helper
functions nested inside a method or callable remain internal, including compiled
public package entries. Access and static flags come from actual modifier nodes;
words in comments or method bodies do not change those flags. Python's file-level
module node is not a method container: top-level declarations remain functions,
while class methods retain their container. Static module `__all__` lists and
tuples, including literal `+=` extensions, govern public functions, classes and
values. Dynamic or conditional exports produce a partial-coverage diagnostic
and retain naming-based visibility without claiming the runtime export set.
Named Ruby modules remain containers.
Public declarations include language-owned fields/properties/constants as well
as callables: Java/C# interface members retain implicit visibility, PHP constants
and properties, Go grouped declarations, Kotlin properties and Ruby constants.
Anonymous JavaScript default functions/classes and exported class fields retain
their public identities; callable fields keep their complete field declaration.
Nested declarations stay internal, including local values whose names are capitalized.
C/C++ prototypes and variables retain their actual declarations; attributed
static functions and anonymous namespaces remain internal. Go declaration spans
include their keyword, Python class spans include decorators, and Rust item spans
include attached attributes. Rust public scopes retain `visibilityScope` rather
than treating `pub(crate)` as an unrestricted external API. Extraction does not
evaluate build configuration, conditional compilation or macros.
Package entry parsing reuses already indexed project files with the same hash;
only finite external entries need additional parsing, and their extractions
share the project's extraction cache, so an unchanged installation is not
parsed again and its entries are kept by the same pruning. JavaScript's syntax owner
records named re-export identities/aliases and direct default declarations;
Vue's implicit component records its default export identity. The npm owner
follows relative named/default/wildcard re-exports only within the already
indexed project inventory, retaining original source file/hash/name/range.
Aliases preserve their exposed name, wildcard exports omit default, cycles are
bounded and ambiguous names remain unresolved. Namespace and dynamic surfaces
retain partial coverage. External package entries remain opaque: their imports
and re-exports are never traversed into internals or transitive packages.

An authored subsystem has exactly one project-relative directory root. A valid
`genesis/subsystems.md` is the canonical source-owner list; Stack and package
roots never split it. The longest declared root owns each indexed source file
exactly once, and uncovered source fails with `SUBSYSTEM_SOURCE_UNOWNED`.
An unadopted project without a map can expose explicitly marked inventory groups;
these do not replace the authored map after adoption. Mixed UI/Engine directories
remain one owner. Every nonempty Program requires the map and exactly one owner
per module. Sources may cite another owner's libraries without transferring
ownership. Native architecture includes the Program status, diagnostics, identity
and owned modules so viewers reuse authored descriptions and exact source links.

`validateArchitectureObservations(document, { files, packages })` validates the neutral
`genesis.architecture-observations.v1` contract. `connectArchitectureObservations`
adds exact file owners and controller connections; the compiler executes no
framework inspector. `indexCodebase({ observations })` accepts a supplied finite
observation document. Page/screen/scene definitions, their actual registrations,
component definitions/uses, receiving operations and originating operation uses
carry hashed input evidence, ranges and resolution. Protocol, scope and operation
identity are mandatory; HTTP additionally requires its method. Duplicate receiving
keys are ambiguous. A component import alone never supplies an operation use.

Package-backed component definitions carry a known package ID, public import path
and imported symbol instead of a project file. Their evidence is the actual
project import/use. `packageIdentity` binds those observations to the same package
snapshot; an interface change during inspection rejects the join. Shared external
components keep their package owner and do not duplicate project source ownership.
Containment cycles, duplicate IDs, dangling references, external paths, impossible
ranges and mismatched input hashes fail validation. Unsupported/unconfigured
capabilities stay explicit. `validateArchitectureFacts` validates the combined
snapshot and recomputes controller joins before a host presents them.

Indexing compares source hashes and Stack identity again before publication. A
changed input or invalid observations retains the previous valid artifact and
requires an explicit retry. Snapshot identity includes inventory, Stack, authored
boundaries and supplied observations. Historical artifact filenames and original
native function/Program fields remain intact; clients of older artifacts must
show unavailable new capabilities until refresh.

Optional Stack `Package discovery` declarations select opaque adapter IDs,
explicit project manifests and dependency directories relative to those manifests.
The npm language adapter reads direct dependencies, dev/peer/optional declarations
and installed package metadata. It reads only targets declared by `exports`, or
legacy `main`/`types`; it never follows their imports or scans transitive packages.
Wildcard exports remain patterns. Existing JavaScript extraction supplies available
public symbols for a finite list of public entries with a deliberate opt-in to
its original dependency-directory exclusion. All other indexing keeps that exclusion.
External entries are rechecked before publication; unsupported, linked, missing
or runtime-only symbols retain explicit coverage. Public symbols are nested in
package entry interfaces and never join the project file/symbol inventory.
Project-owned `file:` packages and packages declared by a containing workspace
manifest reuse one inspectable directory owner. Workspace declarations apply to
consumers inside their scope.
Owned public entries outside the indexed source inventory (including Stack-excluded
and Git-ignored files) retain their declared import paths with unsupported symbol
coverage and an unavailable-interface diagnostic. Package inspection does not
reintroduce their symbols or bypass source exclusions; indexed entries and opaque
external interfaces retain their existing inspection rules.
Workspace matching accepts array and `workspaces.packages` declarations, braces,
exclusions and later explicit inclusion using npm's glob matcher. It uses the
finite source inventory and works on the declared Node 22 minimum; dependency
directories are never traversed to discover workspaces. npm installations resolve
through project-bounded ancestor `node_modules` directories; multiple declarations of one physical
installation share a single opaque directory boundary and retain each declaration
as current project evidence. Custom Stack package roots keep their exact location.
Vue single-file components expose their implicit default component as a public
whole-declaration interface, including script-setup and template-only components.
