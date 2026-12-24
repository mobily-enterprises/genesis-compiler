# Stack components

Genesis core knows no framework, language, database, package manager, host, or
consumer operation. A Stack package is an ordinary npm package with one static
manifest pointer:

```json
{
  "name": "example-stack",
  "genesis": { "stackPieces": "stacks/pieces" }
}
```

Each piece is one Markdown file in that directory. Genesis reads the manifest
and Markdown only; it never imports or executes package code. Package names are
explicit, collisions fail, and selected packages are recorded in the project's
`## Stack packages` section.

Genesis reads a Stack package installed beside it before a copy the project
installs, so every project uses the running Genesis's own catalogue
(`genesis-stack`), whatever version of it the project's `package.json` lists. A
project's own `node_modules` supplies only a Stack package installed nowhere
beside Genesis. Genesis's own source repository, and `genesis-stack`'s, read
their own copies first.

## Piece format

A piece may use the Genesis-owned sections below:

````markdown
# Stack piece: example

## Description

Concise technology context.

## Requires

- `nodejs`

## Conflicts

- Nothing.

## Skill

- Package: `example-agent-docs`
- Path: `skills/example`

## Indexers

- `javascript`

## Resources

```json genesis-resource
{
  "id": "database",
  "kind": "postgresql",
  "environmentAlternatives": [
    {
      "bindings": {
        "database": "DB_NAME",
        "host": "DB_HOST",
        "password": "DB_PASSWORD",
        "port": "DB_PORT",
        "username": "DB_USER"
      },
      "allowEmpty": ["password"],
      "preferred": true
    },
    { "bindings": { "url": "DATABASE_URL" } }
  ]
}
```

## Environment defaults

- Default `DB_CLIENT`: `pg`

## Environment files

- Dotenv: `.env`

## Verification

- Verify `application`: `npm` `run` `verify`

## Guidance

- General project-work guidance.

## Adoption

- Existing-project import guidance.

## Post-change

- Optional work to perform once after a code-changing implementation turn.

## Deslop

- Technology-specific cleanup guidance.

## UI pass

- The design rules and per-scope method for a UI pass, usually a pointer to
  the technology's own guidance.

## Identity pass

- Where the theme, content colours, artwork, logo, loading screen and sign-in
  live in this technology, usually a pointer to its own guidance.

## Quality pass

- How this technology shows loading, empty, error and refused states and how
  to drive the software to see them.

## Data pass

- The data owner layer, query counter, migration mechanics and database
  differences of this technology.

## Security pass

- Where this technology decides access, scopes rows, limits repeated
  requests, keeps sessions and secrets, and switches to production.

## User experience pass

- Where this technology decides navigation, the next action, defaults, where a
  save lands, what can be undone and the words people read.

## Speed pass

- How this technology splits client code, batches requests and times its
  server, usually a pointer to its own guidance.

## Test pass

- The command, file or check that proves each item of the test pass in this
  technology: how its test runner runs files in parallel within the machine's
  test budget, prepares databases once from a snapshot, isolates each file and
  refuses outside connections, runs browser tests on the built app, replays the
  migration history as its own check, and which mechanical checks find the
  rest, usually a pointer to its own guidance.

## UI masterclass pass

- The design system a UI masterclass pass holds the app to: where its official
  guidelines live and their real values (sizes, type and colour roles, shapes,
  state layers, window classes and their navigation, touch targets, contrast),
  the prefix of the rubric's design-system checks, the shell's parts, the
  theming specifics and the framework's own UI checks.

## Consumer operation

```json example.consumer-operation.v1
{
  "version": 1,
  "data": "owned entirely by the consumer"
}
```
````

`Description`, `Guidance`, `Adoption`, `Post-change`, and each pass's section
(`Deslop`, `UI pass`, `Identity pass`, `Quality pass`, `Data pass`,
`Security pass`, `User experience pass`, `Speed pass`, `Review`, `Test pass`,
`UI masterclass pass`) are prose.
`Requires` and `Conflicts` define component selection. `Skill` names one
complete authoritative Agent Skill directory. `Indexers` selects installed
structural adapters.
`Resources`, `Environment defaults`, `Environment files`, and `Verification`
use the small Genesis grammars documented below. Every other `##` section is an
opaque extension. These component sections are initial proposals. They do not
remain a hidden runtime layer beneath the project.

## Genesis-owned declarations

Resources describe required external inputs as alternatives of environment
variable names. Genesis can report which names are absent, but never reads a
service, provisions infrastructure, or returns a supplied value. Selection
materializes the composed proposal into the project's `## Resources` section.
When the project already has that section, a component the selection newly
adds appends its resources after the project's own declarations, which stay
exactly as written. A resource id the project already declares with the same
kind keeps the project's declaration; with another kind the selection fails
with `STACK_RESOURCE_CONFLICT`, naming both, and writes nothing. Components
already selected never add their resources again, so a project that replaced
or removed one keeps that decision. The `stack add` result lists what it wrote
as `addedResources` (component, id, kind and environment alternatives), and
`genesis stack list` gives each piece's `resourceDeclarations` in the same
shape, so a host can offer a resource kind and name its Env names before
selecting anything.

Environment defaults are public, non-secret constants. Component proposals
compose by variable name; identical values collapse and conflicting values
fail. Selection writes the result into the project's `## Environment defaults`
section. Explicit process values always win. Conventional host, port, driver,
database, or username values may be proposed; passwords, tokens, and other
secrets must not be invented.

Environment files describe safe project-relative dotenv projection paths.
Genesis returns only the format and path. It does not materialize the file,
choose which values belong there, or store secrets. Component paths compose
during selection and are then written as the project declaration.

Verification contains exact argv tokens:

```markdown
## Verification

- Verify `tests`: `npm` `test`
- Verify `build`: `npm` `run` `build`
```

Genesis is the consumer of this section. `genesis verify` runs the declared
commands directly without a shell after generic resource preflight and records
the exact successful code, Stack, and command hashes. Selection writes proposed
commands into the project Verification section; only that project section is
executed afterward. Once the project has a Verification section, selection
never changes it: the preparation prompt lists each Verify line the selected
components propose whose command the section does not run, and the agent adds
those true of the application. Pieces may share a label: when two selected components
propose different commands under one label, selection writes each as
`<component> <label>` (express and django both propose `application`, so the
project gets `express application` and `django application`). The project's
own section names each command once, because `verify` reports progress by
label; a label it declares twice is refused with `STACK_VERIFICATION_INVALID`.

## Opaque extensions

Any other `##` heading is consumer-owned data. Genesis validates only the
section name and composition. It does not parse the body, infer its purpose,
validate a private schema, map runtimes, execute commands, or prove success.

Proposal composition is intentionally small:

1. An existing project section remains authoritative and is never overwritten.
2. A component's proposal supersedes the proposals of selected components it
   requires, directly or transitively. Laravel's proposal therefore replaces
   the PHP and Node proposals for the same heading.
3. Without a project section, exactly one remaining proposal is copied
   unchanged.
4. Several remaining proposals from unrelated components are a project
   decision. `genesis stack add` still succeeds, materializes every other
   section, leaves that heading unwritten, and returns a
   `STACK_SECTION_AMBIGUOUS` diagnostic whose details list each competing
   source and its exact lines. Its preparation prompt quotes the proposals and
   asks the agent to author one complete project section first. Until that
   section exists, current-format reads keep working and leave the heading
   outside the effective Stack; `genesis check` and project inspection report
   the same message as the warning `STACK_SECTION_DECISION_PENDING`, and check
   requires attention. This also covers a later catalogue release that makes
   already-selected components compete. Genesis never merges the bodies or
   guesses a winner.

After selection every effective opaque section is project-owned. The component
catalog may improve later without silently changing the application's setup,
launch, deployment, packaging, signing, migration, or any other operation.

Call `inspectStackSection({ name, projectRoot })` or:

```bash
genesis inspect section 'Consumer operation' --json
```

The result uses `genesis.stack-section.v1` and contains the exact lines,
content, source, section hash, Stack hash, and generic composition diagnostics.
The named consumer then owns all interpretation and action. This boundary works
equally for web applications, libraries, command-line tools, native programs,
firmware, desktop software, and future systems Genesis has never seen.

The library can inspect a source snapshot without Git metadata with
`inspectStackSection({ name, projectRoot: absoluteDirectory, rootMode: "directory" })`.
It uses the exact directory and the same Stack parser without repository
discovery. Default library and CLI inspection continue to use the enclosing
Git repository and its trust checks. Invalid modes or directory roots fail;
there is no automatic fallback.

When a consumer needs several related declarations, use
`inspectStackSections({ names: ['First operation', 'Second operation'], projectRoot })`.
It returns an array of the same `genesis.stack-section.v1` results in the requested
order, using one repository discovery and one fresh Stack read. All results have
the same Stack hash. The names array must be nonempty and contain no duplicates.
The explicit directory mode is also supported; no cross-call cache is retained.

## Selection and identity

`genesis stack add` records selected packages and component dependency closure,
materializes every missing operation proposal, and preserves existing project
declarations, adding only a newly selected component's resources to an
existing `## Resources`. It then returns one preparation prompt containing every exact
project contract heading and body. The current agent must make the source and
commands satisfy those contracts or replace a complete section with evidenced
reality. Repeating an already-complete selection is quiet.

Stack identity includes component ids, project-owned resources, environment
declarations, Verification commands, City presentation, and every opaque
extension body. Changing any executable or consumer-owned contract therefore
stales prior Genesis verification evidence even though Genesis does not
interpret the extension.

Prose and Agent Skill contents are instructions rather than verification
evidence. Changes to Description, Guidance, Adoption, Post-change, Deslop, or
the installed Skill do not rewrite what an already-run command proved.

`City regions` and `Indexers` control only the derived structural maps. Indexers
identify language adapters. City regions can exclude test/spec paths and group
indexed files into deterministic regions and campuses. A project adds its own
exclusions, such as example fixtures, in a `## City exclusions` section of
`genesis/stack.md` with the same ``- Ignore `glob` `` lines (or `- Nothing.`);
they add to the component exclusions. Both projections are navigation data, not
proof of complete runtime behavior.

## Project customization

A selected component may have one prose-only customization at
`genesis/stack/<id>.md`:

```markdown
# Stack customization: example

## Add

### Guidance

- Additional project guidance.

### Post-change

- Additional project-specific post-change work.

## Override

### Deslop

- Replacement cleanup guidance.
```

Customizations may add or override only Description, Guidance, Adoption,
Post-change, and the pass sections (Deslop, UI pass, Identity pass, Quality
pass, Data pass, Security pass, User experience pass, Speed pass, Review, Test
pass and UI masterclass pass),
the list `genesis --help` shows under Project customization. They cannot mutate selection, resources,
environment declarations, Verification, Agent Skill ownership, indexers, or
opaque consumer sections. A malformed customization is refused with a message
naming its file and what to change.

## Public inspection

Hosts may inspect Genesis-owned environment declarations separately:

```js
import { inspectEnvironment, inspectStackSection } from 'genesis-compiler';

const environment = await inspectEnvironment({ projectRoot });
const operation = await inspectStackSection({
  name: 'Consumer operation',
  projectRoot,
});
```

`inspectEnvironment()` uses `genesis.environment.v2` and never returns supplied
values. `inspectStackSection()` uses `genesis.stack-section.v1` and never
interprets the section. There is no generic Genesis API that executes an opaque
operation.

## Project format migration

Project format 2 removes runtime inheritance of operation declarations from
the catalog. `genesis migrate` upgrades format 1 projects by composing the
previously effective declarations once and writing them into
`genesis/stack.md`. Existing project sections win exactly as they did before.
Competing proposals that no requirement resolves do not fail the migration:
it completes, leaves that heading unwritten, and returns the same
`STACK_SECTION_AMBIGUOUS` diagnostic and decision prompt as `genesis stack add`.
Current-format reads reject a selected component whose required contract was
not materialized, so a tool upgrade cannot quietly substitute a new proposal.

`genesis migrate` does not materialize newly added catalog proposals when the
project already uses the current format. Reconcile those explicitly with the
existing `genesis stack add` operation for an already-selected component. For
example, if `nodejs` is selected and the missing heading is
`## Connected development`, run `genesis stack add nodejs` and review its
preparation prompt. This adds the Node `npm` default without choosing connected
repositories or installing dependencies. Every package-ecosystem language piece
proposes its own default the same way (PHP `composer`, Python `pip`, Ruby
`bundler`, Go `gomod`, Rust `cargo`, Java `maven`, Kotlin `gradle`, C#
`nuget`); Laravel proposes `composer`, superseding the PHP and Node proposals it
requires. C/C++ and shell propose none. When several unrelated languages are
selected, the add reports the competing defaults and the project authors one
`## Connected development` section choosing its default. Existing complete
project sections remain authoritative; reconcile any proposed operation against
the real source.

A catalog release that adds an operation proposal does not break existing
projects. Current-format reads leave a proposed section the project lacks
pending and outside the effective Stack; `genesis check` and read-only project
inspection report it as `STACK_SECTION_PROPOSALS_PENDING` with the adoption
command. The project adopts it explicitly by re-running `genesis stack add` for
a selected component, or authors its own section. Do not repair project
contracts through opening, status reads or another lazy write path.
