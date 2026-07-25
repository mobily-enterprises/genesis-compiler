# Stack piece: nodejs

## Description

Node.js runtime, package lifecycle, module-boundary, and verification guidance.

## Requires

- Nothing.

## Environment

- Node.js itself imposes no application-specific runtime inputs. Declare actual
  application environment names without values, and keep secrets external.

## Seeding

- Use the project-selected package manager and commit its lockfile as the
  reproducible dependency authority.
- Declare the supported Node.js runtime range and module system in
  `package.json`. Do not infer CommonJS or ECMAScript modules independently in
  different files.
- Prefer a selected framework's native scaffolder over hand-writing an
  imitation. When no applicable scaffolder exists, create the minimum package
  and executable or library boundary directly.
- A clean checkout must be preparable using only retained project files and
  declared environment inputs.

## Development

- Treat package exports and executable commands as externally meaningful
  boundaries. A JavaScript export used only by one production module or by
  tests remains private implementation unless the project deliberately exposes
  it.
- Supported executable configuration loaded directly by Node.js, a package
  manager, or a build or test tool is a Program primary even when ordinary
  source does not import it.
- Keep `package.json`, the package-manager lockfile, declarative JSON, static
  assets, generated declarations, caches, dependency directories, coverage,
  and build output outside target-bound Program.
- Node.js tests are retained verification. A test import never makes a private
  helper part of Program.
