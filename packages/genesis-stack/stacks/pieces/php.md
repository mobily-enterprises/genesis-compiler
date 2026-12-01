# Stack piece: php

## Description

PHP package, namespace, callable, dependency, and test conventions.

## Requires

- Nothing.

## Indexers

- `php`

## Guidance

- For requested application integrations, read `integrations.json` and the
  supplied static provider schema, credential/callback instructions and operation
  contract. Configure only selected providers. Keep this file authoritative and
  credentials behind Env references; request missing contract material instead
  of guessing fields. Provider registrations, connections and billing state
  belong to the application, not Genesis or its editor.
- Use the existing PHP entry point, JSON decoding and server configuration with native Composer HTTP/provider packages. In a framework, use its configuration and authorization facilities; preserve raw webhook bytes and its database transaction owner.
- Keep local administrator commands separate from authenticated app-user
  routes and scope access to the app, environment and billable user/workspace.
  Distributed clients must not embed shared secret credentials: use an app-owned
  backend or a provider-supported public-client flow. For payments, consume the
  supplied `extensions.payments` semantics and verify signatures, deduplication,
  entitlement transitions and transactional credits using controlled fixtures.
  Native implementation remains required; guidance is not a working connector.
- The proposed host-owned `## Connected development` section names `composer` as
  the default package type, and that alone is complete: Vibe64 puts each
  connected `composer` dependency in effect in the session and proves it, and
  Save moves the project's manifest and lockfile to its version once that is
  published. Declare a Sources file and Prepare/Verify entries only for what
  Vibe64 does not do: a composition the project assembles (Verify required) or a
  `custom` connection's script.
- Vibe64's Composer treatment: an untracked `composer.connected.json` and its
  lock add a first symlinked `path` repository for each connected checkout, so
  `vendor/<package>` links to it while `composer.json` and `composer.lock` stay
  unchanged. Do not track the derived manifest or lock.
- Running a web process: bind the supplied listen host and port, trust forwarded
  headers only from a loopback proxy, and read secrets from the environment. The
  built-in server is `php -S <host>:<port> -t public` for development only.
  Before running a second copy, apply the "Running on more than one server"
  section of the sanity checks guide below. PHP's own sessions default to
  `session.save_handler = files`, one server's disk: keep them in the database
  or in Redis through phpredis's `redis` save handler. Before deploying, apply
  the guide's "Environments" section.
- Sanity checks with PHP. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` with PHP's own
  tools: PHPUnit runs tests in one process, and `brianium/paratest` runs them in
  parallel. Keep `--stop-on-failure` for diagnosis runs. For Laravel, its piece
  names the framework's switches.

## Connected development

- Default package type: `composer`

## Deslop

- Preserve established namespaces, package boundaries, public interfaces,
  framework lifecycle, dependency injection, and Composer conventions.
- Keep private and protected helpers close to their owning class. Consolidate
  repeated request, validation, mapping, and persistence behavior at the
  existing application seam rather than adding generic utility layers.
- Remove abandoned service wrappers, duplicated facades, and aliases that do
  not protect a real compatibility boundary.
