# Migrate Genesis project files

Advances recognized Genesis project material to the format understood by the
running tool without confusing migration with new-project initialization.

## Sources

- `src/index.js`
- `src/cli.js`
- `src/cli-commands.js`
- Main: `src/index/migration.js`
- `src/index/project-format.js`
- `src/index/init.js`
- `src/index/check.js`
- `src/index/collaboration.js`
- `src/index/pass-record.js`

## Public contract

`genesis/version` contains one non-negative project-file format epoch rather
than the Genesis package release number.

`migrate()` and `genesis migrate` advance an unversioned or older recognized
Genesis project format to the current supported format. Migration is
deterministic and forward-only: each installed step validates the legacy
material before advancing its marker, and Genesis never downgrades a project
created by a newer version. A project with no Genesis material uses
initialization instead; an invalid format or unsupported migration fails with a
concrete diagnostic and does not claim the target version.

Migration also converts an older pass record once (`convertPassRecord()`),
which every reader refuses with `PASS_RECORD_CONVERSION_REQUIRED` until then:
`genesis/passes-added.json` is merged into `genesis/passes.json` and deleted,
and an entry with no commit gets the commit that carries it, or is dropped
when none does.

The format 1 to format 2 step snapshots the previously effective Resources,
Environment defaults, Environment files, Verification, and opaque consumer
operations into `genesis/stack.md`. Existing project sections remain
authoritative. After this one-time materialization, current project reads no
longer inherit operational contracts from a changing component catalog.
Competing proposals from unrelated components do not fail migration: as with
`genesis stack add`, the heading stays unwritten and migration returns the
`STACK_SECTION_AMBIGUOUS` diagnostic plus the preparation prompt's
"Project decisions required" content. Ordinary reads keep working and report
the heading as a pending decision, `STACK_SECTION_DECISION_PENDING`, until the
project authors that section; migration's own result carries only the
`STACK_SECTION_AMBIGUOUS` diagnostic for it.

The format 2 to format 3 step adds the default portable Collaboration
declaration. Existing valid authored Collaboration source is preserved. A
current-format project requires the declaration instead of silently applying a
permanent compatibility default.

After advancing the format, migration performs the ordinary initialization
sync, refreshes both derived City projections, and returns a fresh structural
check alongside the starting version, target version, current format projection,
and changed-file list. This creates newly required managed files and updates
Genesis-owned skills and hooks while preserving authored material.
Repeating migration on a current project converges without another format
change.
It does not reconcile new catalog proposals for that current format. A missing
project-owned contract still fails inspection; the explicit `genesis stack add`
operation for an already-selected component materializes it while preserving
authored sections and returning their preparation guidance.

Before every non-help CLI invocation in a Git project, Genesis compares the
project marker with the format supported by that CLI. A mismatch produces a
human-readable warning; successful JSON operations carry the same condition as
a structured warning, while blocked JSON operations return it as their error.
Operations that interpret project files stop until the mismatch is resolved,
while checking and migration remain available so people and hosts can determine
and perform the required action.

## Implementation map

- `inspectProjectFormatAtRoot()` — classifies new, unversioned, older, current, newer, and invalid projects.
- `projectFormatDiagnostic()` — supplies stable mismatch codes and corrective guidance.
- `migrateProject()` — validates and applies installed forward steps, then reuses initialization synchronization.
- `materializeProjectStackContracts()` — records format 1 component operations as format 2 project contracts.
- `materializeDefaultCollaboration()` — records the format 3 collaboration declaration when it is absent.
- `runCli()` — emits mismatch warnings and gates format-dependent commands.
