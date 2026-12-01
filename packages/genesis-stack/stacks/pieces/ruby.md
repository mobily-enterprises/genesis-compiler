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
  the default package type, and that alone is complete: Vibe64 puts each
  connected `bundler` dependency in effect in the session and proves it, and
  Save moves the project's manifest and lockfile to its version once that is
  published. Declare a Sources file and Prepare/Verify entries only for what
  Vibe64 does not do: a composition the project assembles (Verify required) or a
  `custom` connection's script.
- Vibe64's Bundler treatment: an untracked `Gemfile.connected` switches each
  connected gem to its checkout with `path:` and is selected with `bundle config
  set --local gemfile`; `Gemfile` and `Gemfile.lock` stay unchanged. Launch
  through `bundle exec`: a plain `require "bundler/setup"` launch ignores that
  setting.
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
