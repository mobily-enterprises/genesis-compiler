# Stack piece: jskit-redis

## Description

JSKIT realtime's shared Redis for an app running as more than one process.

## Requires

- `jskit`
- `redis`

## Resources

```json genesis-resource
{
  "id": "redis",
  "kind": "redis",
  "environmentAlternatives": [
    {
      "bindings": {
        "url": "REALTIME_REDIS_URL"
      },
      "preferred": true
    }
  ]
}
```

## Adoption

- Confirm that the application delivers live updates through
  `@jskit-ai/realtime` and gives it Redis only through `REALTIME_REDIS_URL`;
  add a project Resource contract when the existing application legitimately
  differs.
- Identify any other Redis use in the application (caches, locks, queues) and
  whether it shares this server and keeps its keys apart.

## Guidance

- `@jskit-ai/realtime` delivers an event only to the browsers connected to the
  process that published it, unless every process names the same Redis in
  `REALTIME_REDIS_URL`. Read JSKIT's realtime guide at
  `https://mobily-enterprises.github.io/jskit-ai/guide/app-extras/realtime#single-process-and-redis`
  and, for what else several copies of the app need,
  `https://mobily-enterprises.github.io/jskit-ai/guide/app-setup/more-than-one-server#live-updates`.
  Install `@jskit-ai/realtime` only when the product needs server-to-client
  events or live query refresh; without it the app has no use for this Redis.
- The environment supplies `REALTIME_REDIS_URL`; never write its value into a
  file in Git. Set `REDIS_NAMESPACE` only when other applications share the
  same Redis, to keep this app's channels apart.
- JSKIT's realtime connects over WebSocket only
  (`https://mobily-enterprises.github.io/jskit-ai/guide/app-extras/realtime#websocket-only`):
  it fixes Socket.IO's transports to WebSocket and refuses polling, so each
  browser's connection is one WebSocket and the load balancer needs no sticky
  sessions for it, only to pass WebSocket upgrades on `/socket.io`.
- Refresh hints stay best effort with Redis: it adds no event journal or
  replay, so a client reads again from the server when it reconnects.
- Sanity checks with JSKIT and Redis: the jskit and redis pieces' checks
  apply.

## Deslop

- Use `@jskit-ai/realtime`'s own Redis connection; do not add a second Redis
  client, publisher or subscription loop for the same events.
