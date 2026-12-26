---
name: genesis-ui-pass
description: Make a project's UI exact to its selected Stack's UI guidance (for example Material 3) through a behavior-preserving UI pass over the agent's own task changes, explicitly selected commits, a named section, or the whole app. Use when asked for a UI pass, to make screens follow the design system exactly, or when a host runs its automatic UI pass after a plan.
---

# Genesis UI pass

Make the selected UI exact to the project's design rules without changing what
the product does. A UI pass is explicit: never run it merely because
implementation finished, unless the host's automatic UI pass asked for it.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says, resolving the invocation once,
before the first one.

Follow the configured Collaboration approach for user-facing updates, including
its technical depth and response length. Report concrete progress,
findings, or blockers; do not announce that you are following guidance.

## Load the effective project instructions once

A UI pass request may arrive as a complete Genesis-generated prompt or as a
direct request such as `UI pass` or `UI pass the Suppliers section`.

If the current task already contains `GENESIS CONTEXT` whose task is
`ui-pass`, continue with it directly. Do not generate another prompt.

Otherwise, before resolving scope, run the Genesis `prompt --task ui-pass`
operation once using the invocation rule above. For a bare `UI pass` request,
pass no request argument. When the user names commits or a section, pass that
exact request as one safely quoted argument. When the user asks for the UI pass
of the whole app, pass the pass's request,
`UI pass the whole app.`, exactly; Genesis then adds the pass's
`PASS RUN` and `PASS LEDGER` sections. Treat the printed
prompt as the instructions for this same turn; do not dispatch it to another
agent and do not generate it again. This step composes the selected Stack's UI
pass guidance and any project customization with the portable contract below.

## Resolve the scope

Inspect `git status --short` and the staged and unstaged diffs before editing.
A dirty worktree is allowed. Preserve the existing index and unrelated work; do
not stage, stash, commit, or discard changes as a prerequisite.

When the prompt has a `PASS RUN` section, the request is one of the pass's own
runs (the whole app, or the changes since a commit, judged against the whole
app: since its last completed run, since the last completed Master pass, or
since a commit the request names) or a run over the changes since a base commit
the request names, and its scope is the one that section states, whatever the
defaults below say. Each of the pass's own runs also has a `PASS LEDGER`
section; follow it with "Pass ledger" below.

- **The changes (default).** With no stated scope, select only your own changes
  for the current task, including preceding turns: staged, unstaged, untracked
  and already-committed task changes, identified from task and edit history and
  confirmed against the current source. Neither the dirty diff, the latest
  commit, nor a Git author proves ownership. An explicit commit, first-parent
  count, or range takes precedence, with the same meaning as for Deslop ("the
  last commit" is `HEAD` against its first parent; "the last N commits" is the
  net change across them). In scope: every screen, component and style those
  changes created or edited, and the screens that render them. If you made no
  UI changes, report that there is nothing to pass.
- **A section.** A named area (a module, a route subtree, a set of screens, or
  a shared component family): every screen in it, touched or not.
- **The whole app.** The UI pass's run over it, `UI pass the whole app.`:
  every screen of the project's own source, the shell and navigation included,
  whoever changed it and whenever. It never includes generated output, vendored
  or copied third-party UI, or dependency directories.

If the scope is ambiguous, ask which changes or which section.

## Apply the UI pass contract

The SELECTED STACK UI PASS GUIDANCE is the design authority: read every
document it names completely before editing, and follow its method for the
resolved scope. Without Stack UI pass guidance, follow the project's own
established design system and the official documentation of its UI framework;
do not invent a new one.

- **Behavior stays as it is.** Change how the UI looks and is laid out, never
  what it does: no feature, field, action, permission, validation, data or
  copy change beyond what the design rules require. A defect, missing behavior,
  contract mismatch or test gap you notice within the scope is fixed as a
  separate fix with its own test, reported as a fix. Rules the Stack guidance
  marks as must-fix (such as navigation rules) are fixed at every scope, never
  only reported.
- **Fix at the owner.** When the framework itself blocks an exact result,
  report the exact framework change under "Outside this scope" instead of
  compensating with app CSS, `!important`, or a copied framework file.
- **Finished, not only compliant.** A screen that follows every rule but looks
  flat, lifeless or text-only is a finding, fixed like any other: one neutral
  surface everywhere, no icons, no colour role carrying hierarchy, identity or
  state, no focal point, or plainer than a well-made app on the same design
  system. Judge every screenshot for visual quality as well as compliance;
  the Stack's UI guidance says how its design system carries these (Material
  3, for example, with its container colour roles, icons and type roles).
- **Prove it.** Run the conformance checks the Stack guidance names on the
  scope until they pass. Take screenshots of every affected screen
  at the shared screenshot widths and themes the SCREENSHOTS section names,
  each in the app's screen list, and open every one `shots changed` lists:
  after the pass for the changes, and before and after for a section or the
  whole app. Keep them out of the repository's tracked files and delete
  temporary test files. Close every browser you start. Run the focused tests
  of the affected screens.
- **Count what renders.** When you count or report what is left (spinners,
  borders, colours), count what the screen draws, not the props or attributes
  that might draw it, because the same prop can draw different things: a
  `loading` on a field may draw that control's own thin progress line, the
  built-in loading signal that should stay when possible, while on a button it
  may draw an ad-hoc spinner. Check what a component renders before reporting
  it.
- **Quote the rule.** Before saying a choice was kept or made because the
  project's rules require it, quote the rule and say where it lives; a rule you
  cannot quote is no reason. When two rules seem to conflict, quote both and
  ask the person which holds, recommending one, instead of quietly choosing
  one.
- **Edits.** You may edit UI source, styles and tests whose markup changed;
  every behavior assertion stays. Do not edit `.genesis/`, Git metadata,
  dependency directories, generated build output, retained migration history,
  or external resources. Update an affected Program citation only when a move
  makes it stale.

Leave the pass as ordinary uncommitted work for review and a later normal
commit. Never amend or rewrite the selected commits. Summarize the resolved
scope and any commit identities, what changed, files changed, the checks and
screenshots actually taken (with their paths), and what lies outside this
scope. End the report with one line: how many test runs the pass made, their
total time and its longest single run.

The pass records itself only with its own last step: it ends with its report,
and it is finished once the Genesis `pass finish` operation records it, when
every step its `PASS LEDGER` names holds; a run without that section is never
recorded. The whole suite runs once, at the end, only with the person's OK, as
`PASS REPORT` says; until the end, run focused checks only. Work as the
engineering approach's "Your own test loop" says: fix in groups, run the narrow
files that cover each group once, then lint and the tests covering the pass's
changes in one run, and leave the full run to the pass's end.

## Pass ledger

When the prompt has a `PASS LEDGER` section, follow it: it says what the pass
reads, what counts as read, the ledger, evidence, commits and report for every
pass. This pass adds to the checklist these items:

- every screen (page, view, dialog or panel) and every shared interface
  component, each checked against the Stack's design rules, with a screenshot
  after any change;
- the cross-subsystem item: the same control, layout or pattern built or
  styled differently on different screens.
