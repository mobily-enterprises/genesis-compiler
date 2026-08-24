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

- Resource `database` kind `postgresql`: `DATABASE_URL` OR `DB_HOST` + `DB_NAME`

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

## Consumer operation

```json example.consumer-operation.v1
{
  "version": 1,
  "data": "owned entirely by the consumer"
}
```
````

`Description`, `Guidance`, `Adoption`, `Post-change`, and `Deslop` are prose.
`Requires` and `Conflicts` define component selection. `Skill` names one
complete authoritative Agent Skill directory. `Indexers` selects installed
structural adapters.
`Resources`, `Environment defaults`, `Environment files`, and `Verification`
use the small Genesis grammars documented below. Every other `##` section is an
opaque extension.

## Genesis-owned declarations

Resources describe required external inputs as alternatives of environment
variable names. Genesis can report which names are absent, but never reads a
service, provisions infrastructure, or returns a supplied value. A project
`## Resources` section replaces all component resource defaults.

Environment defaults are public, non-secret constants. Component defaults
compose by variable name; identical values collapse and conflicting values
fail. A project `## Environment defaults` section replaces component defaults.
Explicit process values always win.

Environment files describe safe project-relative dotenv projection paths.
Genesis returns only the format and path. It does not materialize the file,
choose which values belong there, or store secrets. A project declaration
replaces component declarations; otherwise paths compose.

Verification contains exact argv tokens:

```markdown
## Verification

- Verify `tests`: `npm` `test`
- Verify `build`: `npm` `run` `build`
```

Genesis is the consumer of this section. `genesis verify` runs the declared
commands directly without a shell after generic resource preflight and records
the exact successful code, Stack, and command hashes. A project Verification
section replaces component defaults.

## Opaque extensions

Any other `##` heading is consumer-owned data. Genesis validates only the
section name and composition. It does not parse the body, infer its purpose,
validate a private schema, map runtimes, execute commands, or prove success.

Composition is intentionally small:

1. A project section replaces component declarations with the same name.
2. Without a project section, one component declaration is returned unchanged.
3. Competing component declarations produce `STACK_SECTION_AMBIGUOUS`; Genesis
   never merges their bodies.

Call `inspectStackSection({ name, projectRoot })` or:

```bash
genesis inspect section 'Consumer operation' --json
```

The result uses `genesis.stack-section.v1` and contains the exact lines,
content, source, section hash, Stack hash, and generic composition diagnostics.
The named consumer then owns all interpretation and action. This boundary works
equally for web applications, libraries, command-line tools, native programs,
firmware, desktop software, and future systems Genesis has never seen.

## Selection and identity

`genesis stack add` records selected packages and component dependency closure
without discarding project declarations. Stack identity includes component ids,
resources, environment declarations, Verification commands, City presentation,
and every opaque extension body. Changing any executable or consumer-owned
contract therefore stales prior Genesis verification evidence even though
Genesis does not interpret the extension.

Prose and Agent Skill contents are instructions rather than verification
evidence. Changes to Description, Guidance, Adoption, Post-change, Deslop, or
the installed Skill do not rewrite what an already-run command proved.

`City regions` and `Indexers` control only the derived structural maps. Indexers
identify language adapters. City regions can exclude test/spec paths and group
indexed files into deterministic regions and campuses. Both projections are
navigation data, not proof of complete runtime behavior.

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
Post-change, and Deslop. They cannot mutate selection, resources, environment
declarations, Verification, Agent Skill ownership, indexers, or opaque consumer
sections.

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

`inspectEnvironment()` uses `genesis.environment.v1` and never returns supplied
values. `inspectStackSection()` uses `genesis.stack-section.v1` and never
interprets the section. There is no generic Genesis API that executes an opaque
operation.
