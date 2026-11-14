# Stack piece: ruby

## Description

Ruby module, class, callable, dependency, lifecycle, and test conventions.

## Requires

- Nothing.

## Indexers

- `ruby`

## Guidance

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing Ruby command/service, JSON parsing and environment configuration with native Bundler HTTP/provider libraries. Preserve framework request authorization, raw webhook bytes and its transaction/job lifecycle.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.
- The proposed host-owned `## Connected development` section names `bundler` as
  the default package type. It does not declare repositories or
  executable preparation. When connected development is needed, preserve that
  default in the complete project-owned section and declare the application's
  real Sources file and Prepare/Verify commands. An explicit `custom` connection
  uses its project-defined script instead of `bundler` treatment. Do not invent
  a working recipe from the component name.
- A proven Bundler treatment: Prepare writes an untracked `Gemfile.connected`
  that switches each connected gem to `path: <source root>` and then
  `eval_gemfile`s the tracked Gemfile, seeds `Gemfile.connected.lock` from
  `Gemfile.lock`, and selects it with `bundle config set --local gemfile
  Gemfile.connected`. The tracked `Gemfile` and `Gemfile.lock` stay unchanged.
  Launch through `bundle exec` or export `BUNDLE_GEMFILE`: a plain
  `require "bundler/setup"` launch ignores that setting. `local.<gem>` covers
  only git sources. Verify that each spec loads from its source root.
- Running a web process: bind the supplied listen host and port, trust forwarded
  headers only from a loopback proxy, and read secrets from the environment.
  For Rails select `rails`; its piece owns the framework traps. Before running
  a second copy, apply the "Running on more than one server" section of the
  sanity checks guide below. Before deploying, apply the guide's
  "Environments" section.
- Sanity checks with Ruby. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with the
  project's own test runner, as its official documentation describes it: run
  test files in parallel with a database and temporary directory each, and
  read the slowest tests after each run. For Rails, its piece names the
  framework's switches.

## Connected development

- Default package type: `bundler`

## Deslop

- Preserve established modules, public entry points, dependency boundaries,
  lifecycle callbacks, and Bundler and test conventions.
- Keep private methods with their owning class or module. Consolidate repeated
  coercion, validation, persistence, and error handling at an existing seam.
- Remove forwarding objects, metaprogramming, concerns, and service layers that
  obscure a direct operation without protecting a real shared boundary.
