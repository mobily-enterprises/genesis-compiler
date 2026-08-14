# Stack piece: jskit

## Description

JSKIT application creation, package generators, Vue surfaces, managed files,
and runtime composition.

## Requires

- `nodejs`

## Skill

- Package: `@jskit-ai/agent-docs`
- Path: `skills/jskit`

## Deslop

- Use JSKIT generators, packages, resources, composables, screens, and
  placement seams instead of parallel framework plumbing.
- Never delete or rename a path recorded as managed in `.jskit/lock.json` while
  its package remains installed. Adapt app-owned managed files in place.
- Consolidate repeated validation, pending/error state, API access, and page
  behavior at the generated shared resource or established JSKIT seam.
- Remove pass-through wrappers and abandoned scaffold code only when doing so
  preserves managed paths, routes, placements, and observable behavior.

## Commands

- Verify `application`: `npm` `run` `verify`
