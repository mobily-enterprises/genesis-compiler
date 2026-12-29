---
name: genesis-ui-masterclass-pass
description: Rebuild a whole app's UI and UX to its design system's own standard (for example Material 3) through a UI masterclass pass, one run of its own carried through its every step in which two fresh expert agents review every screen, shared and generated screens first, at four widths in light and dark, round after round until both find zero problems. It is rare, long and costly. Use only when asked for a UI masterclass pass by name; never for a UI pass, automatically, after a plan, or in a Master pass that does not name it.
---

# Genesis UI masterclass pass

Make the app an absolute masterclass of its design system and immaculate UX.
Treat the current UI as a disaster zone. Fix absolutely everything, every
screen, including every screen that is generated or assembled from shared
parts, whatever content it is showing. Do it as one run of its own, carried
through its every step to completion, with no questions.

This is the UI pass's deep, expensive big brother: a whole-app rebuild of the
UI and UX to the design system's own standard. It is rare, long and costly, so
it runs only when a person asks for a UI masterclass pass by name: never
automatically, never after a plan or because implementation finished, and in a
Master pass only when its request names it. A request for a UI pass is the UI
pass, never this one.

Run Genesis operations as the "Run Genesis commands" section of
`.agents/skills/genesis-project/SKILL.md` says.
Follow the configured Collaboration approach for user-facing updates.

## Start

If the task already holds `GENESIS CONTEXT` whose task is
`ui-masterclass-pass`, follow it. Otherwise run the Genesis
`prompt --task ui-masterclass-pass` operation once: with no request for a bare
`UI masterclass pass`, `UI masterclass pass the whole app.` for the whole app,
or the user's exact request for a section, commits or their own changes.
Follow the printed prompt in this same turn.

The scope is the one `PASS RUN` states. Without that section:

- **The whole app (default).** Every screen of the project's own source: every
  route, every generated screen and each of its variants, the shell and
  navigation, in every state, width, colour scheme and permission level. Never
  generated build output, vendored or copied third-party UI, or dependency
  directories.
- **A section.** A named area: every screen in it, touched or not, and the
  shared parts those screens are built from.
- **The changes.** Your own changes or named commits: every screen they create
  or touch, and the shared parts they use.

When it is unclear, take the likeliest reading. Work through the scope as `PASS
LEDGER` says; it holds the whole procedure.

Never stop to ask: `PASS REPORT` says what to do instead. Report the pass's
state only from the Genesis `pass status` operation.

## The standard

The SELECTED STACK UI MASTERCLASS PASS GUIDANCE names the design system, where
its official guidelines live, their real values, the prefix of its numbered
checks, the parts of its app shell and the framework's own UI checks. Read
every document it names completely before writing the rubric.

Without Stack UI masterclass pass guidance, take the design system the project
already uses, its official guidelines and its UI framework's documentation, as
the UI pass does; do not invent a design system or values. Cite each value from
its source. With no design system at all, adopt the one the project's UI
framework is built for, and list it under "Decisions taken".

### The order of authority

1. The design system's official guidelines, with their real values: sizes,
   type roles, colour roles, the shape scale, state layers, the window or
   breakpoint classes and the navigation each one uses, touch target sizes and
   contrast ratios.
2. The UI framework's own design-system guidance: how the design system is
   built in this codebase.
3. The project's own UI rules only where they agree with 1 and 2. Check every
   project UI rule against the official guidance first; record each conflict
   and resolve it toward the official guidance.

### The rubric and the briefs

Write this down first as a rubric document: the order of authority, the
official values, numbered design-system checks (`DS-01`…, or the prefix the
Stack guidance names) and UX checks (`UX-01`…), what "zero findings" means,
and a table of project rules checked against the official guidance. Write an
expert-briefs document: the two expert personas and the output format. Read the
sanity checks guide's "Screens in use" and "The wait a person sees"
(`.agents/skills/genesis-project/references/sanity-checks.md`) first.

### BE BRAVE

Do not treat any screen's current layout, structure, components, order or flow
as intended; nobody necessarily wanted it that way. The goal is an amazing UI
and UX, not a tidier copy of what is there. For every screen, first picture the
best screen the design system allows for this person's job, then judge the
current one against that. Whole-layout changes (different structure or
components, fewer steps, merging, splitting, moving or removing content) are
findings and fixes like any other. Keep only behaviour, permissions, data and
customer/user configuration. Put this rule in the rubric and both briefs.

## The experts and the tick

- Every screen gets TWO fresh expert agents per round: a design-system expert
  (the official guidelines first) and a UX expert (the app's real users: steps,
  decisions, words, defaults, feedback, errors, empty and first-use states,
  forgiving actions, keyboard and accessible names, touch, permission levels,
  consistency with the same job elsewhere).
- Experts change no files. Each gets: the rubric and briefs, the screen's
  routes and purpose, screenshots of every state at 390 / 768 / 1024 / 1280 px
  in light AND dark, the screen's source, and in later rounds every earlier
  round's findings plus a short "what changed" note.
- One finding per line:
  `<rubric id> · <screenshot> · <exact place> · what is wrong · the concrete fix (file)`,
  ending `FINDINGS: <count>`. Nothing is too small. Problems that belong to a
  shared part reviewed elsewhere, known framework limitations, agreed
  deferrals and problems in one item's own configuration go under their own
  uncounted headings.
- Experts must open EVERY screenshot, retry any that fails, and list any they
  still could not open (a round with unopened screenshots is incomplete). Give
  each expert few enough screens to see them all; split large or generated
  screens across several expert pairs.
- The experts judge visual quality as well as compliance. A screen that
  follows every rule but looks flat, lifeless or text-only is a finding: one
  neutral surface everywhere, no icons, no colour role carrying hierarchy,
  identity or state, no focal point, or plainer than a well-made app on the
  same design system. The Stack's UI guidance says how its design system
  carries these. Put this rule in the rubric, as a check of its own, and in
  both briefs.
- A screen gets its tick only when BOTH fresh experts find ZERO problems. Fix
  every fix-now finding between rounds and list each leftover as `PASS LEDGER`
  says, uncounted in later rounds, then run a brand-new pair. Repeat until zero.

Where the host cannot start fresh agents, the pass cannot give its tick: say so
in the report, and put it in `later.md`.

## The checklist (one run)

This pass's checklist is the file
`git rev-parse --git-path genesis/passes/ui-masterclass-pass.md` names,
outside the project's tracked files, with no second copy in a host's plan. Its
working files always stay in the folder
`git rev-parse --git-path genesis/passes/ui-masterclass-pass` names, never in
the repository's tracked files: the rubric, the briefs, every expert's output
and the screenshots.

- **Ground rules and set-up:** write the rubric and briefs; build the full
  screen inventory (every route, every generated screen and its variants, the
  states, widths, colour schemes and permission levels each must be seen in);
  create realistic development data everywhere it is needed (through the app's
  own API, clearly marked, removed at the end).
- **Shared parts first,** because every screen is built from them: the app
  shell (its navigation for each window class, the top app bar, Up and close,
  page actions and overflow, and its transient messages, such as snackbars;
  the Stack guidance names the design system's own parts), any shared or
  generated screens (list/register, create, detail, edit), and the shared
  building blocks (loading, empty and error states, form fields, lists and
  tables, detail layouts, settings frames, dialogs).
- **Then every bespoke page,** grouped by section.
- **Then every variant** a shared or generated screen produces, checked with
  its own real content (problems in one variant's own configuration are fixed
  in that variant's own item).
- **Closing:** a consistency sweep across the whole app, the "Decisions taken"
  list presented, development data removed.

## Shared and generated screens

Where many screens come from shared parts (a screen generator, a schema-driven
engine, shared templates or components), most of the work belongs in those
shared parts, and they must be a masterclass whatever content they draw. Review
them with real data from many variants (split the variants into groups, each
with its own expert pair). Something fine for one variant but broken for
another is a finding. Fix the shared part once, for everyone: no special-case
branches for individual variants in shared code; anything genuinely different
per variant becomes a declaration in that variant's own configuration, read
generically; never a second way of doing a job. Fix in parallel streams that
each own their files (layout frame, form fields, lists, detail content…), then
merge them in one place, keeping every stream's intended behaviour and removing
any duplicate helpers or components the parallel work created.

## Theming and visual rules

The Stack guidance gives the design system's own values for each of these.

- Brand colours and type only through the theme tokens; no font-family,
  opacity-made colours or `!important` in app CSS.
- If the font stack has no real weight for a type role the design system uses,
  self-host a font that does (with its licence) and put it first.
- Every colour role defined for light and dark, including the inverse roles
  for snackbars and tooltips; status and risk colours from the design system's
  container roles, or their equivalent, that work in dark mode; contrast
  checked by a test.
- One icon per meaning across the app (test-enforced); the active navigation
  destination marked as the design system says.
- Margins, breakpoints, the spacing rhythm and shapes from the design system's
  own scales only.
- Lists and tables never scroll sideways: fitted tables that fold low-priority
  columns, lists on narrow containers.

## How it is executed

- **Screenshots:** a capture routine in a real browser that loads each screen
  once per colour scheme, checks the theme matches, checks the page has content
  (retry; never accept a blank shot), and takes full-page shots at
  390/768/1024/1280. If there is one browser, captures queue one after another
  and nothing else uses it meanwhile. Take each screen's pictures when its
  review starts, not all up front. Use the host's managed browser where it has
  one, and close every browser you start. The expert shots at four widths stay
  in this pass's own folder, as the SCREENSHOTS section allows; the shared
  screenshots, at the widths and themes that section names, are taken, viewed
  and handed over with `shots handover` as it says.
- **Discrete steps:** work in steps that each finish one screen or a small
  group of screens (expert rounds, fixes, focused checks), then commit. The app
  may be half-converted between steps but never broken, so the person can say
  "finish your current step and have a break" at any time and nothing is left
  hanging.
- **Parallel:** parallelise as much as possible: many screen-sized steps at
  once, each in its own git worktree sharing the installed dependencies (never
  reinstall per worktree; remove the worktree when its work lands). Each step
  lands and is committed on its own as soon as it is done. Never shrink steps
  to tiny nibbles. Genesis pass operations (`pass`, `shots`) run only in the main
  worktree, where the coordinator works: a linked worktree has pass folders of
  its own, so they would read another ledger and other screenshots.
- **Proof per step:** lint on the changed files, the framework's own UI/design
  checks, and the focused unit, component and database tests for what changed;
  every fix proven by a test that fails without it; never weaken or skip a
  test. Browser end-to-end tests that change run with the focused tests at
  the pass's end. No separate whole-app smoke checks and no whole-suite runs:
  the whole suite runs only when the person asks.
- **Failing tests:** a failing test found along the way is a defect: explain
  it and fix it (in the product, or in the test when this pass changed the
  behaviour it checked on purpose), even if it predates this work.
- **Other streams:** after every commit, tell any other active work streams so
  they can update; when they commit, update before building on their work.
- **Helpers:** Use the strongest model for every helper, the experts included;
  don't limit quota.
- **Questions:** asking for this pass is the person saying to pick the
  recommendation, so ask no questions: take the recommended option, record
  every choice with its time and reason in the "Decisions taken" list kept in
  the checklist, and present it at the end. Flag anything that changes
  behaviour (for example a new notification) clearly in that list.
- **Progress:** keep the checklist's progress notes current (done, running, each
  commit, each decision), so the work can continue after any interruption.
- **These rules last:** put these working rules in long-term memory, where the
  host keeps one, and in the project's agent instructions file (such as
  `AGENTS.md`), as one short section naming this pass, this skill and where
  its checklist is, saying the rules hold while the pass runs. The closing step
  removes them.

## Fix now or leftover

A fix-now finding is serious and a leftover is minor polish, as `PASS LEDGER`
draws the line. For this pass:

- Fix now: a screen whose primary action is hidden below the fold at 390 px.
- Fix now: a dark theme where a status colour no longer tells the states
  apart.
- Leftover: a helper text's wording that could follow the design system's
  voice more closely.

## Boundaries

- **The look and the path change, the product doesn't.** Keep behaviour,
  permissions, data and customer/user configuration; a missing feature or a
  product rule that makes a job long goes under "Outside this scope" with the
  recommended answer, recorded in the ledger. Never remove a permission check,
  a validation or the confirmation of an irreversible action to save a step.
- **Fix at the owner.** When the framework or the design system's own
  components block an exact result, report the exact framework change under
  "Outside this scope" instead of compensating with app CSS, `!important`, or
  a copied framework file.
- **Quote the rule.** Before saying a choice was kept or made because a rule
  requires it, quote the rule and say where it lives; a rule you cannot quote
  is no reason.
- Edit UI source, styles, messages and tests in scope; every behavior
  assertion stays, and an assertion of old markup, wording or an old step
  changes with it. Never amend or rewrite selected commits. Do not edit
  `.genesis/`, Git metadata, dependency folders, generated output, retained
  migrations or external resources. When a screen's observable steps change,
  keep the Blueprint, the Program and the usage documentation in step.

## Report

The scope, the rubric and briefs, the screen inventory with each screen's tick
(the round it reached zero and both experts' outputs), what changed and why,
the test proving each fix and its failing run, the screenshots taken, every
commit, the checks run, and what lies outside this scope.

## Checklist items

Add to the `PASS LEDGER` checklist, which is this pass's checklist file above:

- every screen in the inventory, each in every state, width, colour scheme and
  permission level it must be seen in, ticked only with the round in which both
  fresh experts found zero, their two outputs kept;
- every shared part and every variant of a shared or generated screen, ticked
  the same way;
- the cross-subsystem item: the consistency sweep, the same job done the same
  way and the same thing named the same everywhere, across every section.
