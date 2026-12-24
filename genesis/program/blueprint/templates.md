# Apply an application starter

People can select a configured starter for an empty or bootstrap-only Git project.

## Sources

- `src/index/template-catalog.js`
- `src/index/template-source.js`
- Main: `src/index/template-project.js`
- `src/index/project-inspection.js`
- `src/index/claude-hooks.js`
- `test/templates.test.js`
- `test/template-source.test.js`
- `docs/templates.md`
- `packages/genesis-stack/genesis.templates.json`

## Public contract

The official JSKIT catalogue offers Basic app, App with no users, but a database, App with users,
and Accounts hub, each a folder of seed-jskit's `main`: Basic retains the `jskit/public` identity and
the `public` folder, Database selects the `database` folder without authentication, Accounts the `accounts`
folder and Accounts hub the `accounts-hub` folder. Reading a folder needs genesis-compiler 1.10.49 or newer: an
older one copies every starter's folder. genesis-stack stays a static catalog with no dependencies, so the host that
installs both moves them together (Vibe64 pins both).
Each is a complete application source with ready tests, rather than a pack.
After them, Django, Rails, Spring Boot, Express and Next.js each offer one
Basic app from the `basic` branch of their `vibe64-dev/seed-<technology>`
repository.

`listTemplates` retains namespace-qualified choices from explicitly configured
catalogues, each Stack package's read beside the running Genesis first, so the
official catalogue is the running Genesis's own whatever a project installs. `applyTemplate` resolves one choice to a branch commit, prepares it
in an isolated directory and checks the destination again before applying it.
Its scratch repositories live inside the destination's Git-local template lock
directory, so every Git command runs inside the destination repository (hosts
may refuse Git elsewhere) and the scratch is removed with the lock. Git's automatic
maintenance and gc are off for every command in a scratch repository, so no detached
process is left writing in a folder being removed.
Only empty or known-bootstrap projects qualify. The operation preserves Git
history and authored project preferences, applies source under a project lock,
and rolls back files written by a failed copy. It runs no application commands.
The empty bootstrap subsystem map does not replace the starter's authored map.
A nonempty destination map is preserved; incompatibility with the imported Program
rejects the import before any destination files change.
A starter Stack that predates a section its components now propose receives
that current proposal, as migration would, so the new project starts complete
rather than with pending proposals.

A template may name a `folder` of its branch (`TEMPLATE_FOLDER` in `template-source.js`, checked again by
`parseTemplateCatalog`): `readGitSnapshot` then reads, checks, limits and copies only that folder's files, at paths without
it, so one repository and branch can hold several starters (11 Dec 2026: seed-jskit's four starters move from four
branches to four folders of `main`, so one connected copy reaches them all). A folder with no files on the branch is
refused (`TEMPLATE_TREE_INVALID`), and the applied source names the folder.
Source snapshots reject unsafe paths, private environment files, installed
dependencies and arbitrary links. Exact generated Claude discovery links to
the corresponding canonical `.agents/skills` directory are omitted from the
snapshot and regenerated during initialization. Existing generated links are
preserved and included in the destination-change check. Their contents are
never read through the link; any other link target is rejected.
