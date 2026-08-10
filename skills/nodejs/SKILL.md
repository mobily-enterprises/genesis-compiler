---
name: nodejs
description: Build, extend, troubleshoot, package, and verify Node.js command-line tools and libraries. Use for projects whose public behavior is exposed through package.json bin entries or exports, including JavaScript modules, dependency changes, tests, packaging, and Node runtime diagnostics.
---

# Node.js packages

## Inspect the package

- Read the root `package.json`, lockfile, runtime-version files, and existing
  source and tests before changing anything.
- Preserve the selected package manager, module system, supported Node range,
  formatting, and repository layout unless the task explicitly changes them.
- Treat `exports` and `bin` as public package contracts. Treat `scripts` as
  lifecycle commands, not as substitutes for public exports or executables.

## Implement the public contract

- Expose a library through explicit `package.json#exports` entries and export
  only the requested symbols from those entrypoints.
- Expose a command through an exact, single-token `package.json#bin` key. Make
  its target executable, keep its stdout and stderr intentional, and set a
  meaningful exit status on failure.
- Keep support modules private unless consumers genuinely need a stable import.
  Follow the package's existing ESM or CommonJS convention consistently.
- Use Node built-ins before adding a dependency. When a dependency is needed,
  add it with the selected package manager so the manifest and lockfile agree.

## Verify the result

- Run the package's declared checks in their intended order: formatting or
  linting, tests, type checks, and build where present.
- Smoke-test every changed export from a consumer-shaped import and every
  changed command through its registered executable name or bin target.
- Inspect the packed file set with the package manager when publication shape
  matters. Confirm that required entrypoints are included and private or local
  files are not exposed accidentally.
- Report the exact commands run and any check that could not be performed.
