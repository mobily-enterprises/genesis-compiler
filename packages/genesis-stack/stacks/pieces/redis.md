# Stack piece: redis

## Description

Redis-compatible server conventions for live updates and short-lived shared state.

## Requires

- Nothing.

## Guidance

- For application integrations and payments, `integrations.json` remains the
  configuration authority. Provider connections, event receipts, subscriptions
  and credit records belong in the application's database, where its
  transactions deduplicate events; Redis may cache what the app reads from
  them, with a time to live. Keep provider secrets under the application's
  secret-storage policy.
- Use Redis for what several processes of one application share for a short
  time: a publish/subscribe backplane for live updates, caches, rate-limit
  counters, locks that expire, and the queues a framework provides. It is not
  the application's record of truth: data that must survive a restart or a
  flush belongs in the application's database, and whatever Redis holds can be
  rebuilt from there or lost without harm.
- Connect through one address, normally a `redis://` or `rediss://` URL in an
  environment variable the application reads, with any credentials inside it.
  The URL is a secret: keep it out of Git, logs and public client config.
- When no framework component declares the Redis resource, the project Stack
  declares it under `## Resources` as one fenced `json genesis-resource` block
  naming the variable the application actually reads, such as
  `{"id": "redis", "kind": "redis", "environmentAlternatives": [{"bindings": {"url": "REDIS_URL"}, "preferred": true}]}`.
- Give every key the application writes a prefix of its own and a time to
  live, unless the code that wrote it also deletes it: several applications
  and test runs may share one server.
- Expect the connection to drop. The client reconnects, and code using Redis
  retries or does without it rather than failing the request that happened to
  need it. Close the connections when the process shuts down.
- Sanity checks with Redis. Apply the checks in
  `.agents/skills/genesis-project/references/sanity-checks.md` at the server:
  never run `KEYS` or another command that walks every key on a request path
  (use `SCAN` away from requests, or an index the code keeps), check that the
  number of keys stays bounded by their time to live, and have each test run
  use its own key prefix or database number and remove what it wrote, never
  flushing a server it shares.

## Adoption

- Identify where the application connects to Redis, the variable it reads,
  what it keeps there and for how long, and whether anything it keeps is
  found nowhere else.
- Identify how the application behaves without Redis: some need it only when
  they run as more than one process.

## Deslop

- Keep one Redis client per purpose, or the framework's own, at one boundary;
  do not add a second connection factory or a hand-made pool.
- Keep key names and their time to live in one place.
