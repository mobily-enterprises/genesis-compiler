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

## Knowledge

- Package: `@example/agent-docs`
- Skill: `skills/example/SKILL.md`
- Reference: `skills/example/references/build.md`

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
dependency closure. Optional `Conflicts` uses the same list
format. `Knowledge` paths are relative either to Genesis or to the declared npm
package; selected knowledge is included in work prompts. `Resources` declares
generic alternative environment-name sets reported by prompt generation and
checked before verification. `allowEmpty` may name a required variable whose
empty string is valid. `Deslop` enriches both explicitly requested cleanup and
the single automatic Codex cleanup continuation. With no selected component,
only Genesis's default cleanup instructions apply. `Commands` accepts only
argument-safe `Verify` entries and runs only through `genesis verify`.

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
dependencies, conflicts, knowledge paths, resources, or commands.

A project may select component ids in `genesis/stack.md` and may replace component
Verify defaults with its own `## Commands`. Adding Laravel, Python, PostgreSQL,
or another integration is therefore data and guidance, not a controller
special case.
