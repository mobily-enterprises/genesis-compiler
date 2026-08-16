# Stack piece: vue

## Description

Vue component, reactive state, resource hydration, routing, and screen-state conventions.

## Requires

- `nodejs`

## Guidance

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
