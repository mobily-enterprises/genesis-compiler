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
- Sanity checks with Vue. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with Vue's and
  Vite's own tools:
  - Vitest runs test files in parallel (`fileParallelism` defaults to `true`).
    Never set `fileParallelism: false` to hide a collision between files.
  - Change a screen's props, slots, route and loaded data and see what it
    shows follow. In development, Vue warns about recursive updates; a
    production build has no such check, so repeat the changes there and look
    for a frozen tab or blank region. Count the DOM nodes a long list renders
    with realistic data.
  - A picker, lookup or autocomplete over stored records sends the typed search
    to the server and shows what it returns, never a loaded list filtered in a
    `computed`. Vuetify's `v-autocomplete` filters only the items it holds:
    give it `no-filter` and load its items on `update:search`.

### Reactive state hydration

- Cached query/resource data and route state may already exist when a component is created. Never rely on a default lazy `watch()` to initialize writable UI state.
- Prefer a computed source of truth. When local writable state is necessary, initialize it synchronously and use `{ immediate: true }` for watchers that hydrate or validate from resource data, query results, props, or `route.query`.
- Keep genuinely change-only watchers non-immediate.
- Persist user-selected filters and screen context in the URL when they must survive navigation.
- Test stateful screens by navigating away and back with a warm query cache, including browser back/forward navigation.

## UI pass

- In a JSKIT application the `jskit` component's UI pass guidance governs.
- For a Vue application on Vuetify, follow JSKIT's Material 3 rules at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3`
  and the scopes of its UI pass method at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/ui-pass`, as far
  as they apply outside JSKIT: the Material 3 foundation, exact sizes, colour,
  a finished screen, lists, records and forms, adaptive layout, and one Up
  arrow without history-based back links.
  JSKIT's shell, navigation and `jskit check` apply only to JSKIT applications.
  A flat or text-only screen is a finding the pass fixes as JSKIT's A finished
  screen at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3#a-finished-screen` says.
- With another component library, keep that library and the project's design
  system, and apply the same scopes and evidence.

## UI masterclass pass

- In a JSKIT application the `jskit` component's UI masterclass pass guidance
  governs.
- For a Vue application on Vuetify, the design system is Material 3. The order
  of authority: Google's official Material 3 guidelines at
  `https://m3.material.io/`, plus the Android Material 3 and material-web
  component docs where the site only renders in a browser; then JSKIT's
  Material 3 rules at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3`,
  as far as they apply outside JSKIT, and Vuetify's own documentation for how
  it builds them; then the project's own UI rules where they agree. JSKIT's
  shell, navigation and `jskit check` apply only to JSKIT applications.
- The rubric's official values are Material 3's: dp sizes, the type roles,
  the colour roles, the shape scale, the state layers, the window classes
  (compact under 600, medium 600–839, expanded 840–1199, large from 1200), the
  navigation per window class (navigation bar, rail, drawer), 48dp touch
  targets, and contrast of 4.5:1 for text and 3:1 for UI, in light and dark.
  Number its design-system checks `M3-01`…. The design-system expert is a
  Material 3 expert who reads Google's guidance first. One check is JSKIT's A
  finished screen at
  `https://mobily-enterprises.github.io/jskit-ai/guide/framework/material-3#a-finished-screen`:
  a flat or text-only screen is a finding however many rules it keeps.
- Theming: brand colours and type only through the Vuetify theme, never
  `font-family`, an opacity-made colour or `!important` in app CSS. Labels and
  the smaller titles use a real 500 weight: if the font stack has none,
  self-host a font that does, with its licence, and put it first. Every colour
  role is defined for light and dark, including `inverse-surface`,
  `inverse-on-surface`, `inverse-primary` for snackbars and tooltips; status
  and risk colours come from the container roles, and a test checks their
  contrast in both schemes. One icon per meaning, enforced by a test; the
  active navigation destination uses the filled icon. Margins of 16dp on
  compact and 24dp from medium, breakpoints at the window classes, a 4/8
  rhythm for spacing, and corners from the shape scale only.
- With another component library, keep that library and its design system:
  the rubric takes that design system's official guidelines and their real
  values, with a check prefix of its own, and the same method and evidence.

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
