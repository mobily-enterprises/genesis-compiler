# UI pass

A UI pass is an explicit, behavior-preserving operation that makes a project's
UI exact to the design rules its selected Stack supplies. It runs at one of
three scopes: the invoking agent's own task changes (the default), a named
section, or the whole app. It never runs merely because another agent turn
finished, unless a host's automatic UI pass asks for it.

## Ownership

Genesis owns the portable operation: the `ui-pass` prompt task, the
`genesis-ui-pass` core Agent Skill, how a scope is resolved, and the
behavior-preserving boundary. Selected Stack components own the design rules
and the method for each scope through their `UI pass` prose, normally a pointer
to the technology's own guidance (JSKIT's Material 3 rules and UI pass method,
for example) rather than a copy of it. Without Stack UI pass guidance, the agent
follows the project's established design system.

A host may offer the operation, for example as an automatic UI pass after a
plan completes or an explicit "UI pass" with a chosen scope. It passes the scope
as request text and never reimplements the pass. To decide whether to offer it,
the host reads `inspectPromptTasks()`: the `ui-pass` entry's `stackGuidance` is
true only when a selected component contributes `UI pass` prose. A host does
not infer UI technology from component ids.

## Scope

- With no stated scope, the pass covers the agent's own changes for the current
  task, committed or uncommitted, established as for Deslop. An explicit commit,
  first-parent count or range takes precedence.
- A named section (`UI pass the Suppliers section`) covers every screen in that
  area, touched or not.
- `UI pass the whole app deeply.`, the UI pass over the whole app, covers every
  screen of the project's own source, the shell and navigation, never
  generated, vendored or dependency files, read file by file with a checklist.
  It and the run since the last completed one are the UI pass's own runs, the
  only ones recorded, and each commits its work as it goes; see
  [Passes](passes.md).
- A dirty worktree is allowed; the result of any other scope is ordinary
  uncommitted work.

## Contract

The pass changes how the UI looks and is laid out, never what the product does.
A defect, missing behavior or test gap found within the scope is fixed as a
separate fix with its own test. Rules that
the Stack guidance marks as must-fix, such as JSKIT's navigation rules, are
fixed at every scope. Framework defects are reported at their owner instead of
being compensated in application code. A screen that follows every rule but
looks flat, lifeless or text-only (one neutral surface, no icons, no colour role
carrying meaning, no focal point) is a finding the pass fixes. The agent runs
the conformance checks
the Stack guidance names, takes screenshots at 390, 768 and 1280 pixels wide in
light and dark, looks at them, and reports what it changed and proved.

```bash
genesis prompt --task ui-pass
genesis prompt --task ui-pass "UI pass the last commit"
genesis prompt --task ui-pass "UI pass the Suppliers section"
genesis prompt --task ui-pass "UI pass the whole app"
```

## The UI masterclass pass

The [UI masterclass pass](ui-masterclass-pass.md) is the UI pass's deep,
expensive big brother: a whole-app rebuild of the UI and UX to the design
system's own standard, reviewed by two fresh experts per screen until both find
nothing. It is a pass of its own that runs only when a person asks for it by
name. A request for a UI pass, of any scope or depth, is always the UI pass, and
a host's automatic UI pass after a plan never runs it.
