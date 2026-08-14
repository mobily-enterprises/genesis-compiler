# Stack piece: jskit

## Description

JSKIT application creation, package generators, Vue surfaces, app-owned
generated files, and runtime composition.

## Requires

- `nodejs`

## Skill

- Package: `@jskit-ai/agent-docs`
- Path: `skills/jskit`

## Workspace setup

- Prepare `Install dependencies` with `nodejs`: `npm` `install`

## Launch

### Target `app`: Run app

- Default.
- Preferred port: `3000`
- URL path: `/`
- Runtimes: `nodejs`
- Prepare `Build`: `npm` `run` `build`
- Serve `Start`: `npm` `start`

## Deslop

- Use JSKIT generators, packages, resources, composables, screens, and
  placement seams instead of parallel framework plumbing.
- Treat generated output as app-owned and customizable. Adapt routes,
  placements, and infrastructure tests coherently; when replacing a starter
  route, update its baseline browser coverage instead of deleting it.
- Consolidate repeated validation, pending/error state, API access, and page
  behavior at the generated shared resource or established JSKIT seam.
- Remove pass-through wrappers and abandoned scaffold code only when doing so
  preserves routes, placements, baseline tests, and observable behavior.

## Commands

- Verify `application`: `npm` `run` `verify`
