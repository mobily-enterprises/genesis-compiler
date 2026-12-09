# Stack piece: shell

## Description

Shell script function, process, environment, portability, and test conventions.

## Requires

- Nothing.

## Indexers

- `shell`

## Guidance

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing shell command with a real JSON parser and the application’s native integration command or supported provider CLI. Preserve quoting, exit status and bounded execution; never eval configuration or parse JSON with text substitution. Delegate OAuth/webhook servers and transactional billing to the application runtime rather than inventing them in shell.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.
- This component has no package-ecosystem default and proposes no
  `## Connected development` section. A connection it consumes should use an
  explicit `custom` type with a project-defined script. When a project selects
  several languages, its own complete `## Connected development` section
  chooses the one default.
- Sanity checks with shell. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` to test and
  preparation scripts: a script reports failure through its exit status, a
  preparation step that fails stops the run instead of letting the tests run
  on, and each script's own time and output size are read after a run.
- Test time limits with shell. Apply the "Tests: time limits" section of
  `.agents/skills/genesis-project/references/sanity-checks.md` to the scripts
  that run tests and prepare for them: each command that can hang runs under
  coreutils `timeout <duration>`, which sends TERM past it
  (`--kill-after=<duration>` adds KILL for one that ignores TERM). It exits
  with 124 when the command ran out of time, or 137 when KILL was sent; the
  script reports either as a timeout, naming the command.

## Deslop

- Preserve the script's supported shell, command-line contract, environment
  semantics, quoting rules, exit statuses, and process ownership.
- Keep private functions close to their callers. Consolidate repeated argument
  parsing, validation, cleanup, and command execution only at a clear script or
  sourced-library boundary.
- Remove needless command wrappers, subshells, pipelines, aliases, and dynamic
  evaluation that obscure a direct, safely quoted operation.
