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

A project may select component ids in `genesis/stack.md` and may replace
component Verify defaults with its own `## Commands`. Adding another language,
framework, database, or integration is therefore an isolated Stack/indexer
contribution rather than a prompt or controller special case.
