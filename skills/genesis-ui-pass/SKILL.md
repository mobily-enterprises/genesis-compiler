---
name: genesis-ui-pass
description: Make a project's UI exact to its selected Stack's UI guidance (for example Material 3) through a behavior-preserving UI pass over the agent's own task changes, explicitly selected commits, a named section, or the whole app. Use when asked for a UI pass, to make screens follow the design system exactly, or when a host runs its automatic UI pass after a plan.
---

# Genesis UI pass

Make the UI exact to the project's design rules without changing what the
product does. Run it only when asked, or when the host runs its automatic UI
pass after a plan.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is `ui-pass`, follow
it. Otherwise run the Genesis `prompt --task ui-pass` operation once: with no
request for a bare `UI pass`, `UI pass the whole app.` for the whole app, or
the user's exact request for commits or a section. Follow the printed prompt
in this same turn.

The scope is the one `PASS RUN` states. Without that section:

- **The changes (default).** Your own changes for the current task, preceding
  turns included, committed or not, known from your task and edit history (not
  from the diff or a Git author); or explicit commits as for Deslop. In scope:
  every screen, component and style they touch, and the screens that render
  them. With no UI changes, report that there is nothing to pass.
- **A section.** Every screen in a named area, touched or not.
- **The whole app.** Every screen of the project's own source, shell and
  navigation included; never generated output, vendored UI or dependencies.

When it is unclear, take the likeliest reading. Keep unrelated uncommitted work
and the index as they are.

Work through the scope as `PASS LEDGER` says; it holds the whole procedure.
With a `PASS RUN` section, commit as you go and record each fix as a finding;
without one, leave the changes uncommitted for review.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

## The design authority

The SELECTED STACK UI PASS GUIDANCE is the design authority: read every
document it names in full before editing, and follow its method. Without it,
follow the project's established design system and its UI framework's official
documentation; do not invent one.

## What to fix

- **Behavior stays as it is.** Change how the UI looks and is laid out, never
  what it does. A defect, missing behavior,
  contract mismatch or test gap you notice within the scope is fixed as a
  separate fix with its own test, reported as a fix. Rules the Stack guidance
  marks as must-fix (such as navigation rules) are fixed at every scope.
- **Finished, not only compliant.** A screen that follows every rule but looks
  flat, lifeless or text-only is a finding, fixed like any other: one neutral
  surface everywhere, no icons, no colour role carrying hierarchy, identity or
  state, no focal point, or plainer than a well-made app on the same design
  system. Judge every screenshot for visual quality as well as compliance;
  the Stack's UI guidance says how its design system carries these.
- **Count what renders.** When you count or report what is left (spinners,
  borders, colours), count what the screen draws, not the props or attributes
  that might draw it: a `loading` prop may draw a field's own progress line on
  one control and an ad-hoc spinner on another.
- **Quote the rule.** Before saying a choice was kept or made because the
  project's rules require it, quote the rule and where it lives. When two rules
  seem to conflict, quote both, follow the one you recommend, and list the
  choice under "Decisions taken".

## Check it

Run the conformance checks the Stack guidance names until they pass. Take
screenshots of every affected screen
at the shared screenshot widths and themes the SCREENSHOTS section names, each
in the app's screen list, and open every one `shots changed` lists: after the
pass for your changes, before and after for a section or the whole app.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: a control with no visible focus, or text below the design system's
  contrast.
- Fix now: a dialog whose actions fall off screen at a phone width.
- Leftover: a spacing a few pixels off the design system's scale, unnoticed in
  use.

## Boundaries

- **Fix at the owner.** When the framework blocks an exact result, report the
  change it needs under "Outside this scope" instead of compensating with app
  CSS, `!important` or a copied framework file.
- Every behavior assertion stays. Never amend or rewrite the selected commits.
  Update a Program citation only when a move makes it stale. Do not edit
  `.genesis/`, Git metadata, dependency folders, generated output, retained
  migrations or external resources.

## Report

The scope and any commit identities, what changed, the checks and screenshots
with their paths, and what lies outside this scope.

## Checklist items

Add to the `PASS LEDGER` checklist:

- every screen (page, view, dialog or panel) and every shared interface
  component, each checked against the Stack's design rules, with a screenshot
  after any change;
- the cross-subsystem item: the same control, layout or pattern built or
  styled differently on different screens.
