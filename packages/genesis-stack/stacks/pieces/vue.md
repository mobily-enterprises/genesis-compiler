# Stack piece: vue

## Description

Vue component, reactive state, resource hydration, routing, and screen-state
conventions. Authoritative framework documentation: https://vuejs.org/

## Requires

- `nodejs`

## Guidance

- Read the authoritative Vue documentation index at `https://vuejs.org/` and
  match the installed Vue major version. For Vue 3, read only the Guide pages
  needed by the change from `https://vuejs.org/guide/` and the exact API entries
  needed from `https://vuejs.org/api/`. For Vue 2 or migration work, follow the
  official version or migration link from the documentation index. Preserve the
  project's established Options API or Composition API style and do not turn a
  focused change into a framework migration or broad ecosystem survey.

- For application integrations, render the selected configuration and safe
  status supplied by the app backend; `integrations.json` is not a browser secret
  store. Never bundle provider API keys, client secrets or refresh tokens in
  Vue or public build-time environment values. Provider-designated public tokens
  may be exposed only for their documented purpose.
- Keep administrator setup and per-user connection flows distinct. Use native
  app routes for consent, checkout and customer portals; the backend authorizes
  the subject and verifies webhooks. A successful browser redirect is not proof
  of payment. Preserve drafts, focus, pending/error states and selected accounts
  across responsive changes; use the project's established resource composables.
- Start the Vite development server on the supplied address with
  `--host <host> --port <port> --strictPort`. Behind a proxy that rewrites Host
  to loopback, keep Vite's default `allowedHosts` and HMR client settings; the
  HMR client connects through the page's own origin. Do not set
  `allowedHosts: true` or hard-code `server.hmr.host`, `clientPort` or `origin`
  unless that proxy requires it.

### Reactive state hydration

- Cached query/resource data and route state may already exist when a component is created. Never rely on a default lazy `watch()` to initialize writable UI state.
- Prefer a computed source of truth. When local writable state is necessary, initialize it synchronously and use `{ immediate: true }` for watchers that hydrate or validate from resource data, query results, props, or `route.query`.
- Keep genuinely change-only watchers non-immediate.
- Persist user-selected filters and screen context in the URL when they must survive navigation.
- Test stateful screens by navigating away and back with a warm query cache, including browser back/forward navigation.

## Adoption

- Identify the real client entrypoint, router, build tool, development command,
  production build output, API proxy/origin contract, and environment-file
  conventions.
- Record existing unit and browser-test commands plus their base-URL, storage
  state, and managed-browser assumptions. Do not install a browser or replace a
  working host-managed browser contract during adoption.
- Attribute a Vue build/dev server's memory to its actual Node output target.
  Vue selection does not create a second service or another memory charge.
  Review any host-owned Resource estimates in the project's existing complete
  section; this piece does not propose a competing section alongside a framework.
