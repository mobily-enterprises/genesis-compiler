# Genesis

Genesis is a codebase companion. It turns product intent into controlled AI
work, preserves continuity, runs concrete checks, and tells you what is known
and what still relies on review.

It deliberately does **not** claim that English and code have universally
converged, that every line has a semantic owner, or that a Machine is correct.

## The workflow

```text
Prompt → Blueprint → local code (assisted by existing Program)
                    → Deslop → verification → refreshed Program
```

- `genesis/blueprint.md` is a short, non-technical description of the product.
- `genesis/stack.md` selects technology guidance, prerequisites, and checks.
- The codebase is the real implementation.
- `genesis/program/` is a maintained, deliberately simplified explanation of
  meaningful source boundaries. It helps people and later coding turns reason
  about the code; it is not a proof.
- Git is the review and recovery system. Genesis edits the current worktree.

There are no private candidates, proposal installations, ownership manifests,
generated projections, or `--write` approval ceremony in the normal workflow.

## Start a project

Genesis requires Node.js 22 or newer, Git, and an installed authenticated
`codex` command.

```bash
cd my-project
git init                         # if this is not already a Git repository
genesis blueprint init
genesis stack add nodejs         # or jskit jskit-mysql
vi genesis/blueprint.md
genesis realize
```

`genesis realize` works directly in the current directory:

1. Evaluate prerequisites declared by the selected Stack components.
2. Build or update the product with Codex.
3. Deslop the affected code.
4. Run the Stack's declared `Verify` commands.
5. Refresh the explanatory Program from the code that now exists.
6. Save `.genesis/companion.json`, a small record of exact file identities and
   checks that passed.

Review the ordinary `git diff`. Commit it when satisfied or use Git to restore
anything you do not want.

## Program and subsystems

Program mirrors meaningful source files:

```text
src/billing/invoices.js
genesis/program/src/billing/invoices.js.md
```

The source directory is the subsystem. In the example, the module belongs to
`src/billing`. A Program module describes meaningful exported or registered
operations, routes, components, commands, durable data contracts, and effects.
It hides file-local helpers, one-boundary utilities, pass-through wrappers,
framework glue, generated metadata, tests, fixtures, and migrations.

This convention is language-independent. `app/Billing/X.php`, a Python module,
a Go source file, and a Vue component all map the same way.

To explain an existing project without building it:

```bash
genesis blueprint init
genesis stack add nodejs
genesis program
```

`genesis program` reads the current code and writes only `genesis/program/`.

## Stack

List and select built-in components:

```bash
genesis stack list
genesis stack add jskit jskit-mysql
```

`stack add` records only component ids plus dependency closure:

```markdown
# Stack

## Components
- `nodejs`
- `jskit`
- `mysql`
- `jskit-mysql`
```

Technology facts stay in the component, not Genesis core. A component may
declare:

- exact technology guidance and a reusable skill;
- Deslop advice;
- alternative sets of required environment names;
- default verification commands.

The generic controller merely evaluates those declarations. For example,
`jskit-mysql` declares that it accepts `DATABASE_URL` or the ordinary `DB_*`
set. Missing values stop immediately before a model turn. Genesis core has no
hard-coded MySQL, JSKIT, Vue, or Laravel logic.

Knowledge locations are declared by the component as a package plus relative
Skill/reference paths. Adding another technology does not require a core code
change. The complete small authoring format is in
[`docs/stack-components.md`](docs/stack-components.md).

A project may replace component verification commands with `## Commands`:

```markdown
## Commands

- Verify `tests`: `npm` `test`
- Verify `build`: `npm` `run` `build`
```

Only `Verify` commands run as controller phases. Dependency installation and
generator commands belong to the build turn because they are construction.

## Failure and continuation

Genesis never deletes local work after a failure.

Results have three deliberately narrow meanings:

- `completed`: code, declared verification, and Program refresh completed.
- `completed-with-warning`: code and declared verification completed, but the
  explanatory Program refresh did not. The implementation is not rejected.
- `blocked`: construction or declared verification genuinely could not
  complete.

`.genesis/run.json` is ignored local continuation state. It stores only:

- Blueprint/Stack identity;
- current phase;
- last diagnostic;
- affected files;
- Codex thread id for each model phase;
- passed verification records.

Run `genesis realize` again after fixing the problem. With unchanged Blueprint
and Stack, it resumes the failed phase in the same worktree and asks Codex to
resume the same thread. If that thread cannot resume, Genesis starts a fresh
thread in the preserved worktree. If Blueprint or Stack changed, it starts at
build with fresh phase threads but still leaves local files alone.

A failed Program refresh remains as the saved `program` phase. Retry it with
`genesis program` or `genesis realize`; it never turns verified implementation
work into a blocked result. A Program-phase attempt that changes implementation
or authority files is different: verification no longer describes the local
tree, so Genesis reports that boundary violation as blocked.

```bash
genesis realize --abort
```

Abort deletes only `.genesis/run.json`. It does not revert source. There is at
most one saved run, so failed attempts cannot accumulate. If verification
fails, the saved phase returns to build so the existing build thread can repair
the actual command failure on the next `genesis realize`.

## Steering

The primary interface is stdin. While a model phase is active, type guidance
and press Enter:

```text
Use the framework's CRUD generator; do not hand-build the API.
```

From another process in the same project:

```bash
genesis sway "Keep the title optional."
genesis interrupt
```

The per-project control socket targets only that project's current exact turn.
A late request fails instead of leaking into the next phase. Reasoning summaries
appear as bullets in human output and as attributed events with `--jsonl`.

## Reuse an app-server or idle thread

Standalone mode simply runs:

```text
codex app-server --listen stdio://
```

from the project with the inherited environment. No outer sandbox, runtime
reconstruction, or installation-layout probing is involved.

An addressable existing app-server can be reused without starting another
server:

```bash
genesis realize --codex-app-server unix://
```

An exact idle existing thread may seed the first phase:

```bash
genesis realize \
  --codex-app-server unix:// \
  --codex-session 019f...
```

Genesis uses a short-lived proxy connection to the shared server. It closes
the proxy, not the host-owned server. An actively running outer thread cannot
also run a second re-entrant turn; use an idle thread or a dedicated inner
thread.

## Commands

```text
genesis blueprint init
genesis stack list
genesis stack add <piece...>
genesis realize
genesis realize --abort
genesis program
genesis check
genesis sway <guidance...>
genesis interrupt
```

- `check` is read-only. `current` means exact saved file identities still
  match; it does not mean the product is correct.
- `--json` returns one result. `--jsonl` streams events and the final result.
- `--project-root` overrides the default current directory.

## What evidence means

- A passing Verify command proves only that exact command and its assertions
  passed in that environment.
- A current companion state proves only that the Blueprint, Stack, Program,
  and Git-visible code still have the recorded identities.
- Program is a model-maintained explanation. Review it.
- Deslop is model judgment constrained to the local codebase. Review its diff.
- Product correctness remains a human and executable-testing judgment.

That is the whole promise: useful continuity, direct changes, concrete checks,
and an honest explanation—without pretending hashes or prose prove software.
