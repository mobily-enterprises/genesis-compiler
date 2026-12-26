# UI masterclass pass

The UI masterclass pass is the UI pass's deep, expensive big brother: a
whole-app rebuild of the UI and UX to the design system's own standard, run as
the pass's own run, through its every step to completion. Every screen, including every screen generated or
assembled from shared parts, whatever content it shows, is reviewed by two
fresh expert agents, round after round, until both find nothing. It is rare,
long and costly, so it runs only when a person asks for it by name.

## Only when named

- Its listing recommends it `on-request`, with the hint "only when a person
  asks for it by name: it is rare, long and costly". A host never suggests or
  schedules it; it offers it for a person to ask for.
- It offers no run over a base (`sinceBase` is null), and Genesis refuses its
  base requests with `PASS_REQUEST_INVALID`, so no host runs it after a plan or
  because implementation finished.
- A Master pass that names no passes leaves it out, and its `MASTER PASS`
  section says so; the listing gives it as the Master pass's `onlyWhenNamed`.
  A Master pass that names it, for example
  `Master pass (UI masterclass, deslop) the whole app.`, runs it as its own
  run, just before the UI pass, which then checks what it built.
- A request for a UI pass, of any scope or depth, is always the UI pass.

The flag is `onlyWhenNamed` on its entry in `src/index/passes.js`; the visual
identity pass has it too, and any pass added later with it behaves the same
way.

## Runs and scope

Like every pass it has the whole run, `UI masterclass pass the whole app.`,
and the run since its last completed one, both recorded in
`genesis/passes-added.json`. A request can narrow it to a section
(`UI masterclass pass the Orders section`), the agent's own changes or explicit
commits; a narrowed run is the task, never recorded as the pass. It commits its
own work as it goes, one screen or small group of screens per step, as every
pass's run does, and ends with its report: it is recorded once the person, or
the host on their behalf, declares it finished.

```bash
genesis prompt --task ui-masterclass-pass
genesis prompt --task ui-masterclass-pass "UI masterclass pass the Orders section"
genesis prompt --task master-pass "Master pass (UI masterclass, deslop) the whole app."
```

## Ownership

Genesis owns the portable method, which fits any design system: the workflow
skill `genesis-ui-masterclass-pass` and the prompt
`prompts/ui-masterclass-pass.txt`. It holds:

- the order of authority: the design system's official guidelines with their
  real values, then the UI framework's own design-system guidance, then the
  project's own UI rules only where they agree, each conflict recorded and
  resolved toward the official guidance;
- the rubric (numbered design-system and UX checks, what zero findings means,
  the project's rules checked against the official guidance) and the two
  expert briefs, written first; BE BRAVE: no current layout, structure or flow
  is taken as intended, and only behaviour, permissions, data and
  customer/user configuration are kept;
- the experts and the tick: two fresh experts per screen per round, a
  design-system expert and a UX expert, who change no files, open every
  screenshot of its own captures (390, 768, 1024 and 1280 wide, light and
  dark, kept in its pass folder; its handover set is the shared 390, 768 and
  1280 the screenshot rules take), write one finding
  per line as
  `<rubric id> · <screenshot> · <exact place> · what is wrong · the concrete fix (file)`
  and end with `FINDINGS: <count>`; they judge visual quality as well as
  compliance, so a screen that keeps every rule but looks flat, lifeless or
  text-only is a finding, a rubric check of its own; a screen's tick is a
  brand-new pair finding zero;
- one run: set-up, shared parts first (the shell, shared and generated
  screens, shared building blocks), then bespoke pages, then every variant,
  then a closing consistency sweep, the decision ledger and removing the
  development data; shared parts fixed once, for everyone, with differences
  declared in each variant's own configuration. Its checklist is a file in
  Git's own directory, with no second copy in a host's plan, and its ledger,
  findings and steps stay in the pass's own state (see [The pass
  procedure](passes.md#the-pass-procedure)). Its working files (the
  rubric, the briefs, the experts' outputs and the screenshots) always stay in
  the folder beside that file;
- the theming and visual rules every design system shares, and how it is
  executed: a screenshot routine, discrete committed steps that never leave the
  app broken, parallel worktrees sharing dependencies, proof per step with
  every fix's test seen to fail first, failing tests treated as defects, other
  streams told after every commit, the strongest model for every helper with no
  quota limit, no questions unless absolutely necessary with a decision ledger,
  progress notes, and the working rules kept in long-term memory and in the
  project's agent instructions file while the pass runs.

A selected Stack component supplies the design system itself under its
`## UI masterclass pass` section, composed into the prompt as
`SELECTED STACK UI MASTERCLASS PASS GUIDANCE`, the way the UI pass takes its
rules from the Stack: the official guidelines and where they live, their real
values, the prefix of the rubric's design-system checks, the shell's parts,
the theming specifics and the framework's own UI checks. The `jskit` component
gives Material 3's (Google's guidelines at `https://m3.material.io/` first,
then JSKIT's Material 3 rules and UI pass method, its window classes, 48dp
targets, contrast ratios, `M3-01`… checks, theme tokens and `jskit check`);
the `vue` component gives the same Material 3 values for a Vue application on
Vuetify outside JSKIT, and for another component library keeps that library's
own design system. Without Stack guidance, the agent takes the design system
the project already uses and that design system's official guidelines, as the
UI pass does, and asks which to adopt when there is none. A project may add to
or override the Stack's prose in `genesis/stack/<component>.md`.
