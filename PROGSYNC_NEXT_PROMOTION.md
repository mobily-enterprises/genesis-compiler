# ProgSync Next promotion

## Provenance

- Vibe64 base: `0ab44e2f2b277fce8f9369b10e4f80777a5ad6a7`
- Branch: `progsync-next`
- Isolated worktree:
  `/home/merc/Development/current/vibe64-progsync-next`
- Repaired V2 source:
  `/home/merc/Development/current/progsync-deslop-v2-2026-07-23` at
  `54666de033eda4f3053299f6483075c8ddd2be80`
- V2 implementation repair: `4122bec`
- Promotion and hardening commit:
  `7a089c93` (`progsync: promote and harden repaired v2`)
- Promotion report commit:
  `docs: record progsync-next promotion` (the commit containing this file)

The package was promoted from an archive of the exact V2 commit, not from
uncommitted experiment files. It includes the package source, executable,
runtime prompts, schema, package metadata and descriptor, and authoritative
`program/` tree. Experiment reports and prompts, Git metadata, `.program`
projections, dependencies, and temporary output were excluded. The 55 public
black-box tests were copied unchanged from
`/home/merc/Development/current/progsync/test` before the regressions below
were added.

The authoritative Program files, prompts, schema, executable, package
metadata, and descriptor are byte-identical to repaired V2. The hardening
changes are implementation details and do not change Program meaning.

## Hardening fixes

### Candidate-controlled Git configuration

Candidate Git metadata now lives in a separate parent-owned temporary
directory selected through `GIT_DIR` and `GIT_WORK_TREE`. Git commands run by
the orchestrator after the runner returns therefore never discover or load a
runner-created workspace `.git/config`, filter attributes, clean/smudge
commands, or diff command paths. Candidate workspace and Git metadata are both
removed on completion.

The regression installs hostile clean, smudge, and diff commands in the
candidate workspace's `.git` directory and proves that synchronization
completes without executing them.

### Stable `NO_CHANGE` checkpointing

`NO_CHANGE` checkpointing now requires the exact discovered or intentionally
installed pair snapshot. It validates that pair, verifies the pair did not
change during validation or retained-context assembly, checks the dependency
hash, and records only the validated stable snapshot.

The regression changes a structurally valid implementation after mode
discovery and proves the change is rejected as concurrent instead of becoming
accepted state.

### Lock ownership across PID reuse

On Linux, lock records now identify a process by boot ID and `/proc` start
ticks as well as host and PID. A live recycled PID whose identity differs from
the recorded owner no longer keeps an abandoned lock. Lock heartbeats first
verify token, host, PID, and process identity; ownership assertions do the
same. Stale-lock rename displacement rechecks the exact owner claim and
heartbeat timestamp before deleting the displaced directory, restoring it
when ownership changed.

Live matching owners remain exclusive. Dead local owners retain the short
grace period. Remote owners and local records whose process identity is
malformed or unavailable retain the heartbeat-age fallback. Token-safe
release behavior remains unchanged.

The regression writes an old lock record with the current live PID but a
different valid process identity and proves that synchronization recovers it.

## Verification

- Repaired V2 before hardening: **55/55** unchanged public tests passed.
- Promoted and hardened package: **58/58** tests passed (the original 55 plus
  three public regressions).
- Public module surface: exactly
  `buildProgramProjection`, `checkProgram`, `parseProgram`,
  `readProgramAuthorPrompt`, `statusFile`, `syncChanged`, and
  `synchronizeFile`.
- CLI module surface: exactly `runCli`.
- Program check: five files, status `ok`, zero diagnostics, no removed
  projections; a second pass found every projection current. Generated
  `.program` output was removed afterward.
- JavaScript syntax checks, JSON parsing, and `git diff --check` passed.
- Vibe64 package boundary verification passed all 19 package contracts.
- JSKIT verification passed lint after removing one inherited unused V2 local,
  then reached the root server suite.

The complete JSKIT verification is not green on this base commit: five
unrelated `launchPreviewProxy` identity-exchange tests (test numbers 197-201)
fail. Those tests do not import or exercise ProgSync, and no files outside
`packages/progsync` are changed on this branch:

- `launch preview proxy delegates identity exchange to the app-owned command`
- `launch preview identity control requires preview authorization and a valid scoped grant`
- `launch preview identity failure leaves the browser signed out with the exact app error`
- `launch preview Guest exchange forwards native logout cookies`
- `separate preview browsers can exchange different identities without shared proxy state`

## Remaining limitations

- Strong process-start identity currently uses Linux `/proc`. On platforms
  where that identity is unavailable, lock safety uses token verification and
  the existing five-minute heartbeat fallback rather than trusting a live PID.
- The unrelated root verification failures above should be resolved or
  independently waived before this branch is merged broadly.
- This branch has not been merged, pushed, deployed, or used to modify the
  original Vibe64 checkout.
