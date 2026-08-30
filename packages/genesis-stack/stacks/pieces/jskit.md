# Stack piece: jskit

## Description

AI-first JSKIT runtime capabilities, tested source patterns, Vue surfaces, and
application-owned composition. Authoritative framework documentation:
https://mobily-enterprises.github.io/jskit-ai/

## Requires

- `nodejs`

## Guidance

- Read the authoritative JSKIT framework guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/` and select the narrow
  relevant source pattern from
  `https://mobily-enterprises.github.io/jskit-ai/patterns/` before implementing.
- Before creating or modifying JSKIT Vue/Vuetify UI, read the Material 3
  contract at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3`
  completely.
- Implement Material 3 through JSKIT patterns, shared screens, shell and
  placement seams, app-owned theme configuration, and supported Vuetify APIs.
- Use geometry-preserving Material skeletons for all user-visible loading;
  never use a generic spinner or circular progress indicator, or let content
  jump when data arrives. Actions use stable disabled/pending labels.
- Keep resource-load and field errors in context, but route transient
  user-command failures through JSKIT's shared non-layout-shifting action
  feedback/snackbar path.

## Adoption

- Read the authoritative existing-application migration guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/app-setup/existing-application-migration`
  completely before editing Stack or assessing readiness.
- Inventory the coordinated `@jskit-ai/*` package graph, application-owned
  composition, package-owned migrations, explicit repositories/features/named
  actions, and current client resources without running a broad package update.
- Compare the real package scripts with JSKIT's current Workspace setup,
  Launch, verification, and consumer-owned Deployment proposal. Genesis keeps
  that extra section opaque; the deployment consumer validates it. Older source
  needs a complete project-owned override until a separately approved port
  supplies the current commands.
- Inspect existing setup and database preparation for both migration discovery
  and an app-owned idempotent seed. Never infer `db:prepare` from the selected
  component when the script or preparation file does not exist.
- When authenticated Preview exists, preserve the app-owned Preview identity
  command, selectors, protocol, environment names, runtime, and timeout in the
  project's Launch declaration. A host-saved identity name/value is not a
  substitute for this application contract.
- Treat generator descriptors, receipts, sync commands, legacy service
  locators, and retired tool manifests as migration evidence only. Translate
  live facts into current source/Stack and report remaining port work; do not
  add compatibility readers or claim adoption performed the port.

## Workspace setup

- Prepare `Install dependencies` with `nodejs` when `package.json` exists: `npm` `install`
- Prepare `Prepare database` with `nodejs` if `scripts/prepare-database.js` exists: `npm` `run` `db:prepare`

## Environment files

- Dotenv `.env`

## City regions

- Ignore `**/test/**`
- Ignore `**/tests/**`
- Ignore `**/__tests__/**`
- Ignore `**/*.test.*`
- Ignore `**/*.spec.*`
- Match `packages` as `Packages`: `packages/**`
- Match `source` as `Source`: `src/**`
- Fallback `everything-else` as `Everything else`

## Outputs

### Target `app`: Run app

- Default.
- Mode: `interactive`
- Runtimes: `nodejs`
- Run `Develop`: `npm` `run` `develop`

#### Presentation

- Kind: `web`
- Preferred port: `3000`
- URL path: `/`
- Ready when: `GET` `/api/health` returns `200`

## Deployment

- Runtimes: `nodejs`
- Recreate on restore: `node_modules`
- Ready when: `GET` `/api/health` returns `200`
- Prepare `Install dependencies`: `npm` `ci`
- Build `Build`: `npm` `run` `build`
- Migrate `Prepare database`: `npm` `run` `db:prepare`
- Serve `Start`: `npm` `start`

## Deslop

- For every affected JSKIT screen, read the Material 3 contract at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3`
  and execute its audit.
- Use JSKIT patterns, packages, resources, composables, screens, and placement
  seams instead of parallel framework plumbing.
- Treat copied pattern source as app-owned and customizable. Adapt routes,
  placements, and infrastructure tests coherently; when replacing a foundation
  route, update its baseline browser coverage instead of deleting it.
- Consolidate repeated validation, pending/error state, API access, and page
  behavior at the shared resource or established JSKIT seam.
- Replace transient command-error alerts that shift page content with the
  established JSKIT action feedback/snackbar seam; preserve stable in-page
  resource-load errors, retry states, and field validation.
- Replace generic in-content spinners with Material skeletons that reserve the
  final layout, and verify that loading completion does not shift content.
- Remove pass-through wrappers and abandoned scaffold code only when doing so
  preserves routes, placements, baseline tests, and observable behavior.

## Verification

- Verify `application`: `npm` `run` `verify`
