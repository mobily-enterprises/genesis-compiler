# Stack piece: python

## Description

Python package, module, callable, dependency, and test conventions.

## Requires

- Nothing.

## Indexers

- `python`

## Guidance

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing Python package/CLI, JSON parsing and environment configuration with native HTTP/provider libraries. Preserve the project’s synchronous or asynchronous lifecycle, request timeouts, raw webhook bytes and database transaction owner.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.
- The proposed host-owned `## Connected development` section names `pip` as the
  default package type, and that alone is complete: Vibe64 puts each connected
  `pip` dependency in effect in the session and proves it, and Save moves the
  project's manifest and lockfile to its version once that is published. Declare
  a Sources file and Prepare/Verify entries only for what Vibe64 does not do: a
  composition the project assembles (Verify required) or a `custom` connection's
  script.
- Vibe64's pip treatment: each connected checkout is installed editable into the
  project's `.venv` in one resolution with an untracked
  `requirements.connected.txt` (the tracked requirements without the connected
  pins), so `requirements.txt` stays unchanged and edits are live. Run the
  application and its tests with that `.venv`'s Python.
- Publishing a library to PyPI: the host-owned `## Packaging` section declares
  the package (`python-dist` packer, `Runtimes: python`, its `dist` Output,
  `Version from: pyproject.toml`) only when a publishing target is added; the
  host builds the sdist and wheel from the saved commit and owns tags,
  credentials and uploads. The build runs in a clean copy where `build` is
  not installed, and managed Pythons refuse a bare `pip install` (PEP 668), so
  a plain `python3 -m build` fails. The package installs its own throwaway
  tools: Prepare `python3 -m venv .build-tools`, Prepare
  `.build-tools/bin/python -m pip install --quiet build`, Build
  `.build-tools/bin/python -m build`; add `.build-tools/` to `.gitignore`. Keep a PEP 621
  `[project]` table with a static `version`, `readme`, `license` and
  `requires-python` so `twine check --strict` passes; versions use PEP 440
  (`1.5.0rc1`). Never commit `dist/`, tokens or `.pypirc`. A project with a
  dynamic version (setuptools-scm, hatch-vcs) declares
  `Version from: external`.
- Running a web process: bind the supplied listen host and port, trust forwarded
  headers only from a loopback proxy, and read secrets from the environment.
  For Django select `django`; its piece owns the framework traps. Flask uses
  Werkzeug's `ProxyFix`; Uvicorn uses `--proxy-headers --forwarded-allow-ips
  127.0.0.1`. Before running a second copy, apply the "Running on more than
  one server" section of the sanity checks guide below. Before deploying,
  apply the guide's "Environments" section.
- Sanity checks with Python. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with Python's
  own tools: pytest runs tests one at a time, and the `pytest-xdist` plugin's
  `-n auto` runs one worker per CPU, so give each worker its own database and
  temporary directory. `--durations=10` lists the slowest tests. For Django,
  its piece names the test runner's flags.

## Connected development

- Default package type: `pip`

## Deslop

- Preserve established package boundaries, public imports, typing style,
  dependency injection, and synchronous or asynchronous execution conventions.
- Keep single-consumer helpers private and close to their caller. Consolidate
  repeated validation, serialization, resource lifetime, and error translation
  only at one clear existing seam.
- Remove pass-through modules, speculative base classes, and utility wrappers
  that merely rename standard Python or framework operations.
