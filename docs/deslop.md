# Deslop

Deslop is an explicit, behavior-preserving cleanup operation over the agent's
own task changes or an explicitly selected scope. It never runs merely because
another agent turn finished.

## Ownership

Genesis owns the portable definition of Deslop, the Git scope it receives, and
the prompt and skill material that make the operation available in any
Genesis-enriched repository. A host may offer the operation at a
useful moment. A bare request uses the existing agent's task context; an offer
for a saved commit passes that exact scope. The host does not reimplement
Deslop semantics, and Genesis does not infer edit ownership from Git authors.

Selected Stack components may enrich Deslop with technology-specific cleanup
guidance. Their contributions compose on top of the Genesis contract: they may
make the review more precise for the selected technologies, but they cannot
weaken its behavior-preserving boundary, expand its Git scope, or turn cleanup
into another implementation pass.

## Scope

- `deslop` targets only changes made by the invoking agent for the current
  task, including preceding turns, staged and unstaged edits, new untracked
  files, and already-committed task changes.
- The agent establishes ownership from task and edit history and confirms it
  against current source and diffs. The entire dirty diff, latest commit, and
  Git author identity are not substitutes for that history.
- If ownership is unclear, the agent asks which changes to clean up. If it has
  made no changes for the task, it reports nothing to deslop instead of
  silently selecting somebody else's work or the latest commit.
- `deslop the last commit` targets `HEAD` against its first parent.
- `deslop the last N commits` targets the net surviving change across the last
  N first-parent commits.
- An explicit commit or commit range targets exactly that committed scope and
  takes precedence over the default, regardless of authorship. A root commit
  uses Git's root-diff form.
- `Deslop the whole app.`, the Deslop pass's own request, targets the project's
  own source in every subsystem, whoever changed it; generated output, build
  artifacts, vendored or copied third-party code, dependency directories and
  lockfiles are never part of it. `Deslop the whole app deeply.` covers the same
  scope item by item with a checklist. The pass's other run, the changes since its
  last completed run, starts from those changes and judges them against the
  whole app. Only these runs are the Deslop pass and are recorded; see
  [Passes](passes.md).
- A dirty worktree is allowed. Deslop preserves existing staging and unrelated
  work, including edits in the same files, without stashing or committing as a
  prerequisite. If an overlap cannot be separated safely, it asks about that
  overlap instead of treating all uncommitted work as a blocker.

Deslop reads the selected changes, the current source, its direct call
sites, relevant tests, and the affected Genesis Program and Stack guidance. Its
cleanups may reorganize behavior already present in that scope, never change
it. A defect, missing behavior, contract mismatch or test gap it finds is fixed
as a separate fix with its own test, seen to fail first, never folded into a
cleanup.

When an agent receives a direct request such as `Deslop`, the installed
`genesis-deslop` skill generates the canonical `deslop` prompt once and follows
it in the same turn. A host or person may instead provide that generated prompt
directly. The one-time generation step resolves and composes the selected
Stack's `Deslop` prose and project customizations; a prompt already carrying
Genesis Deslop context is never generated again.

The cleanup result is ordinary uncommitted work. It is reviewed and committed
normally; Deslop never amends or silently rewrites the selected commits.

## Host integration

After a successful save, a host may offer Deslop for the exact commit it just
created. Accepting the offer starts a visible ordinary agent turn with the
Genesis Deslop prompt for that commit. Declining has no persistent state and
does not affect future explicit Deslop requests.

## Implementation ledger

Manual provider validation is a deliberate hold point. Complete the
implementation and automated checks, then call the user before creating or
running any validation conversation. Do not autonomously start Codex or GLM
4.7. The joint validation begins with a naked Genesis + JSKIT project and then
works outward through the hosted flow.

- [x] Remove automatic Genesis authorization and follow-up-turn coordination.
- [x] Replace automatic cleanup language with the explicit behavior-preserving
      Deslop contract.
- [x] Make migration remove obsolete Genesis-owned hooks while preserving
      unrelated user hooks.
- [x] Expose exact-scope Deslop prompting through the public Genesis package.
- [x] Make ordinary host follow-ups remain ordinary user prompts.
- [x] Offer exact-commit Deslop after a successful host save.
- [x] Replace obsolete tests and explanatory material in both repositories.
- [x] Give Codex and OpenCode the same Genesis operating guide for new sessions
      and after compaction, without a transcript message or synthetic turn.
- [x] Let standalone and host-launched OpenCode load the same ordinary project plugin.
- [x] Materialize Stack operation proposals into durable project-owned
      contracts and return one heading-by-heading preparation prompt.
- [x] Migrate format 1 projects by snapshotting their previously effective
      operations before removing catalog fallback.
- [x] Add conventional Laravel database contracts without invented secrets and
      remove nonexistent database preparation from database-free JSKIT
      foundations.
- [ ] Run automated Genesis and host verification and review final diffs.
- [x] Stop and call the user before joint Codex and GLM 4.7 flow validation.

## Manual validation findings

- [ ] Strengthen the new-project product-intent gate. A bare confirmation such
      as `yes` confirms only the Stack selection; it is not a product
      description and must not authorize scaffolding. When Blueprint is empty,
      ask what the product does, who it serves, and what its first useful
      outcome is before choosing a foundation or creating source. In the first
      naked JSKIT comparison, Codex proceeded toward a minimal foundation after
      Stack confirmation alone. OpenCode paused, but asked about shell shape and
      application name rather than the product domain. Framework-shape choices
      must follow product intent instead of substituting for it.
- [ ] Make the JSKIT local-auth route carry its complete environment contract.
      In the OpenCode trial, the app selected database-backed local auth and
      wired working login, but omitted `AUTH_LOCAL_SESSION_SECRET` from both
      `.env.example` and `genesis/stack.md`. JSKIT currently generates a
      persisted development secret when the variable is absent but rejects
      production startup without it. Before reporting local auth or deployment
      ready, guidance must name this requirement, declare it in the project
      environment contract, and either generate a private ignored development
      value or ask how it will be supplied; no secret value belongs in
      committed source or Stack.
- [ ] Put the new-project research discipline in the actual session guidance,
      not only in the optional generated start prompt. Naked Codex and OpenCode
      sessions can proceed without running `genesis prompt --task start`, so
      startup and post-compaction guidance must make product intent a hard gate,
      treat technology guidance as a router rather than a reading list, select
      one route, and read only its next required pattern before editing source.
      Do not survey alternative foundations, clone framework repositories,
      inspect package internals, or launch research subagents unless a concrete
      failure requires one exact investigation. Codex spent roughly twenty
      minutes surveying JSKIT without creating application source; OpenCode
      entered an 84-step, roughly thirty-two-minute research loop and spawned a
      research agent before implementing the requested capability.
- [ ] Connect the existing generic Stack-skill mechanism to JSKIT. The JSKIT
      Stack piece used in the trial declared no authoritative Agent Skill, so
      both generated projects contained only Genesis workflow skills and the
      agents were sent to broad web documentation. Selecting JSKIT should
      install its official compact routing skill through the same Stack-owned
      mechanism available to any technology. The skill should own starter-route
      selection and progressively loaded references; Genesis must not hard-code
      JSKIT routes or inject every route body into session context.
- [ ] Preserve unanswered product decisions instead of inferring them from a
      partial reply. Codex asked for both a database choice and an authentication
      choice, then treated the reply `mysql` as also selecting local
      email/password authentication. OpenCode wired login but silently made the
      `home` surface public and protected only the `account` surface instead of
      asking whether login was mandatory for the application. A reply answers
      only the choice it identifies; the agent must ask every remaining
      material product or access-policy question before selecting packages or
      describing the product as decided.
- [ ] Run resource preflight when a route first requires an external resource.
      After MySQL was selected, neither trial proactively closed the declared
      database environment contract; missing credentials surfaced only after
      further user steering and failed local access. The agent should present
      the exact missing environment names, use supplied or host-managed values,
      and preserve useful source while blocked. It must neither invent values
      nor report the database-backed route usable before its required resource
      can be exercised.
- [ ] Preserve ownership of unrelated local processes. During the OpenCode
      trial, the agent killed an existing `gen1_opencode` development server to
      take port 3000 for the new project. Initial application validation must
      identify whether a listener belongs to the current task and choose an
      available port or ask the user when it does not; it must never terminate
      an unowned process merely to satisfy a preferred-port proposal.

The first correction is deliberately prompt-only and awaits a repeated naked
provider comparison before these findings are closed. Genesis now asks what is
being built, who or what uses or invokes it, and the first observable useful
outcome before research or source creation; treats partial answers literally;
routes implementation through one smallest technology path; forbids broad
survey research without a concrete failure; and requires an evidence-based
completion report. Existing JSKIT and C/C++ Stack guidance supplies concise
technology-specific lane examples without adding routing state or another
workflow. Acceptance requires both providers to remain in discovery until
product intent is complete, choose one relevant lane, avoid unrelated research,
and state required inputs and unproven behavior honestly.
