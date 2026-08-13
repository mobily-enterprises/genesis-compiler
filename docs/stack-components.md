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

`Requires` forms dependency closure. Optional `Conflicts` uses the same list
format. `Knowledge` paths are relative either to Genesis or to the declared npm
package; selected knowledge is loaded only for build. `Resources` declares
generic alternative environment-name sets that core checks before a build
turn. `allowEmpty` may name a required variable whose empty string is valid.
`Commands` accepts only argument-safe `Verify` entries and runs after Deslop.

A project selects component ids in `genesis/stack.md` and may replace component
Verify defaults with its own `## Commands`. Adding Laravel, Python, PostgreSQL,
or another integration is therefore data and guidance, not a controller
special case.
