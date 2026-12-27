# Subsystems

## `index` Project contracts and inspection

Owns portable project contracts, explanatory Program, context and prompt composition, structural indexing (including entry points and the call web), Stack selection, parser preparation, integrations and verification.

It also owns the passes: the pass listing and the requests Genesis writes for each run, the prompts that carry a run's scope and its ledger guidance, the committed pass record (`genesis/passes.json`, and `genesis/passes-added.json` for the passes added since Genesis 1.10.21) and where a pass's run since its last one starts, the Master pass's order and section, the run log and status folded from its events, the changed ranges a run since a commit reads, deliberate breaks made in a copy of the tree, and the shared screenshots of the passes that take them, all kept in Git's own directory except the record files. The command line (`cli`) only presents these operations, and the workflow skills (`skills`) tell an agent how to run them.

### Source
- Directory `src/index`

### Program
- `genesis/program/blueprint/adopt.md`
- `genesis/program/blueprint/initialize.md`
- `genesis/program/blueprint/migrate.md`
- `genesis/program/blueprint/templates.md`
- `genesis/program/codex/discovery.md`
- `genesis/program/collaboration/approach.md`
- `genesis/program/context/load.md`
- `genesis/program/engineering/approach.md`
- `genesis/program/index/build.md`
- `genesis/program/inspection/check.md`
- `genesis/program/inspection/process-starter.md`
- `genesis/program/inspection/shared-worktree.md`
- `genesis/program/inspection/subsystems.md`
- `genesis/program/passes/run.md`
- `genesis/program/prompts/compose-session-context.md`
- `genesis/program/prompts/generate.md`
- `genesis/program/skills/manage.md`
- `genesis/program/stack/inspect-environment-files.md`
- `genesis/program/stack/inspect-opaque-section.md`
- `genesis/program/stack/list.md`
- `genesis/program/stack/select.md`
- `genesis/program/verification/verify.md`

### Data owned
- Nothing.

### Data used
- Nothing.

## `cli` Command line

Presents Genesis operations through its command-line and library entry points (`src/cli.js`, `src/cli-commands.js` and `src/index.js`); the `bin/genesis.js` launcher that calls them sits in the project root's `bin/`, owned by `project`.

### Source
- Directory `src`

### Program
- Nothing.

### Data owned
- Nothing.

### Data used
- Nothing.

## `stack` Stack catalog

Provides technology-owned composition, discovery, guidance and consumer operation proposals.

### Source
- Directory `packages/genesis-stack`

### Program
- Nothing.

### Data owned
- Nothing.

### Data used
- Nothing.

## `skills` Workflow guidance

Provides the workflow Agent Skills Genesis installs in every project: the project skill (with its sanity checks guide) and the Program skill for ordinary work and explanation, and one skill for each pass (review, Deslop, the test, security, data, speed, quality, user experience, UI, visual identity and UI masterclass passes) and for the Master pass. Each pass skill adds only its lens to the shared pass guidance the `index` subsystem renders into prompts; the copies a project uses are generated from these sources by skills sync, never edited in place.

### Source
- Directory `skills`

### Program
- Nothing.

### Data owned
- Nothing.

### Data used
- Nothing.

## `project` Project support

Owns root package configuration and development/support content not assigned to a nested owner: the prompt templates under `prompts/` that the `index` subsystem renders, the engineering profiles, the documentation, the Codex and OpenCode plugins, the `bin/` launcher, the test suite under `test/` with its fixtures and its runner (`test/run.js`), the release workflows and the changelog.

### Source
- Directory `.`

### Program
- `genesis/program/release/publish.md`

### Data owned
- Nothing.

### Data used
- Nothing.
