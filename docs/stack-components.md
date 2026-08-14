# Stack components

Genesis core knows no framework, language, database, package manager, or
environment-variable name. A built-in component is one Markdown file at
`stacks/pieces/<id>.md`.

````markdown
# Stack piece: example

## Description

What this component contributes.

## Requires

- `nodejs`

## Skill

- Package: `@example/agent-docs`
- Path: `skills/example`

## Indexers

- `javascript`

## Resources

```json genesis-resource
{
  "id": "service",
  "environmentAlternatives": [
    { "required": ["SERVICE_URL"] },
    { "required": ["SERVICE_HOST", "SERVICE_PORT"] }
  ]
}
```

## Deslop

- Concise technology-specific cleanup guidance.

## Commands

- Verify `tests`: `npm` `test`

## Launch

```json genesis-launch
{
  "version": 1,
  "targets": [
    {
      "id": "app",
      "label": "Run app",
      "default": true,
      "workdir": ".",
      "preferredPort": 3000,
      "urlPath": "/",
      "runtimeRequirements": ["nodejs"],
      "steps": [
        { "label": "Build", "argv": ["npm", "run", "build"] },
        {
          "label": "Start",
          "argv": ["npm", "run", "server", "--", "--host", "{host}", "--port", "{port}"],
          "role": "server"
        }
      ]
    }
  ]
}
```
````

`Description` and `Requires` are the only required sections. `Requires` forms
dependency closure. Optional `Conflicts` uses the same list format. `Skill`
selects one complete [Agent Skills](https://agentskills.io) directory, either
from Genesis or from the declared npm package. Its `SKILL.md`, `references/`,
`scripts/`, `assets/`, and `agents/` metadata are copied together to
`.agents/skills/<skill-name>/`; the agent loads them progressively instead of
Genesis expanding every manual into every prompt. `Resources` declares generic
alternative environment-name sets reported by prompt generation and checked
before verification. `allowEmpty` may name a required variable whose empty
string is valid. `Deslop` enriches both explicit cleanup and the automatic
Codex cleanup continuation. With no selected component, only the
`genesis-deslop` skill applies. `Commands` accepts only argument-safe `Verify`
entries and runs only through `genesis verify`.

`Launch` is an optional declarative recipe for hosts that need to offer a
preview without guessing how this technology starts. It is data, not process
ownership: Genesis validates and reports it but does not select a runtime,
reserve a port, start a process, decide readiness, or control a browser. Each
step is an `argv` array, avoiding shell-program strings. A target has exactly
one final `server` step; earlier steps default to `prepare`. `workdir` is a
canonical project-relative directory, `preferredPort` is only a hint from 1024
through 65535, and `urlPath` is an application path rather than a URL. The only
substitutions are `{host}` and `{port}`, supplied by the host.

`runtimeRequirements` contains opaque technology ids. A host explicitly maps
the ids it supports to its own pinned runtime packs; for example, it may map
`nodejs` to its Node 26 pack. Genesis never chooses versions, expands
dependencies such as `composer`, or treats an unknown id as something similar.
Declare each independently required runtime. Built-in pieces need not provide a
Launch recipe, and Genesis does not invent one when they do not.

`Indexers` selects installed structural adapters for the derived Machine City.
The shared ast-grep engine owns traversal, bounds, diagnostics, JSON, and
queries; each adapter owns only language extensions, callable syntax, names,
containers, signatures, and public/internal visibility. Several Stack pieces
may contribute indexers, and duplicates are collapsed. Index output is
navigation data, not proof that every dynamic callable or framework edge was
discovered.

Do not create a Genesis-owned generic skill merely because a component is
named `nodejs`, `php`, or another common technology. Official, user, and host
skills with those names must coexist normally. Use `## Skill` only for an
authoritative directory this Stack component selects; put Genesis-specific
cleanup additions in `## Deslop`.

A selected component may have one project customization at
`genesis/stack/<id>.md`:

```markdown
# Stack customization: example

## Add

### Description

Additional project context.

### Deslop

- Additional cleanup guidance.

## Override

### Description

Replacement component description.

### Deslop

- Replacement cleanup guidance.
```

Each field is optional. `Override` replaces only that installed field; `Add`
then follows the installed or overridden value. These files cannot alter
dependencies, conflicts, Agent Skill source, indexers, resources, or commands.

A project may select component ids in `genesis/stack.md`, replace component
Verify defaults with its own `## Commands`, and replace every component Launch
target with one project `## Launch` contract. With no project Launch section,
selected component targets compose; duplicate ids or multiple defaults are
rejected rather than guessed. `genesis stack add` preserves an existing project
Launch section. Adding another language, framework, database, or integration is
therefore an isolated Stack/indexer contribution rather than a prompt or
controller special case.

Hosts read the normalized contract from the package root:

```js
import { inspectLaunch } from 'genesis-compiler';

const launch = await inspectLaunch({ projectRoot, environment });
```

The result has `status` (`ready`, `blocked`, or `unconfigured`), `stackHash`,
selected `components`, distinct `runtimeRequirements`, declared `resources`,
normalized `targets`, and resource `diagnostics`. Each target reports its
`source`, `available`, and `disabledReason`. Environment values are inspected
but never returned. Here, `available` means only that the Stack's declared
resource inputs are present: the host must still reject runtime requirements it
cannot map. `unconfigured` means there are no targets, `blocked` means declared
resource inputs are missing, and `ready` means neither condition applies. The
caller still owns exact runtimes, port allocation, process lifecycle, readiness
and proxy policy, browser binaries, Git, and credentials.
