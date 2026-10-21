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
- The proposed host-owned `## Connected development` section names `pip` as
  the default package type. It does not declare repositories or executable
  preparation. When connected development is needed, preserve that default in
  the complete project-owned section and declare the application's real Sources
  file and Prepare/Verify commands. An explicit `custom` connection uses its
  project-defined script instead of `pip` treatment. Do not invent a working
  recipe from the component name.
- A proven pip treatment: install into an untracked virtual environment in one
  resolution, `pip install -r <requirements> -e <source root>...` (or uv's
  `uv pip install --python .venv/bin/python ...`), so each editable checkout
  satisfies the application's own requirement. Verify that each package's
  PEP 610 `direct_url.json` is editable with the source root's `file:` URL and
  that its modules import from there. Do not use `uv sync`, which needs tracked
  `[tool.uv.sources]` and lockfile changes.
- Running a web process: bind the supplied listen host and port, trust forwarded
  headers only from a loopback proxy, and read secrets from the environment.
  Django: set `ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS` for the served origin
  (`ALLOWED_HOSTS` also lists the loopback host the proxy connects to),
  `SECURE_PROXY_SSL_HEADER` and `USE_X_FORWARDED_HOST` only behind that trusted
  proxy, and read `SECRET_KEY` from the environment. Flask uses Werkzeug's
  `ProxyFix`; Uvicorn uses `--proxy-headers --forwarded-allow-ips 127.0.0.1`.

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
