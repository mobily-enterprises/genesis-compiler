# Preview identity command protocol

`genesis.preview-identity.command.v1` lets an application expose its ordinary
development sign-in and sign-out behavior to any preview host. It is language-
and framework-neutral: `tools/preview-identity` may be a native C/C++ binary, a
script, or another committed executable supported by the target's declared
runtimes.

Genesis only validates and reports the declaration. The preview host resolves
the command beneath the project root, rejects traversal and symlinks, supplies
the declared runtime and environment policy, enforces the declared timeout,
and controls the browser. The application owns user lookup and its normal
session cookies.

## Invocation

The host runs the exact declared argv with the project root as the working
directory. Standard input contains exactly one UTF-8 JSON object followed by a
newline and EOF. Standard output contains exactly one JSON object; diagnostic
logs belong on standard error. There is no streaming or multi-message framing.

The host supplies a fresh opaque `requestId`. A sign-in request is:

```json
{
  "protocol": "genesis.preview-identity.command.v1",
  "requestId": "opaque-request-id",
  "operation": "login-as",
  "subject": {
    "kind": "selector",
    "selector": {
      "type": "email",
      "value": "person@example.com"
    }
  },
  "target": {
    "href": "http://127.0.0.1:4100/home",
    "origin": "http://127.0.0.1:4100"
  }
}
```

`subject.selector.type` must be one of the identity types advertised by the
Launch declaration: `email`, `login`, or `user-id`. The application treats the
selector as an existing application identity; a preview host does not create
users, memberships, roles, or seed data.

Sign-out uses the same envelope with `operation` set to `logout` and omits
`subject`.

## Responses

Every protocol response repeats the exact `protocol` and `requestId` and exits
with status zero. A successful sign-in response is:

```json
{
  "protocol": "genesis.preview-identity.command.v1",
  "requestId": "opaque-request-id",
  "ok": true,
  "signedOut": false,
  "identity": {
    "displayName": "Person",
    "email": "person@example.com",
    "userId": "42"
  },
  "setCookie": [
    "app_session=opaque; Path=/; HttpOnly; SameSite=Lax"
  ]
}
```

`identity` contains at least one non-empty application identifier. Supported
descriptive fields are `displayName`, `email`, `login`, `userId`, and
`username`. `setCookie` contains the application's ordinary Set-Cookie header
values. Cookies must contain no CR/LF or `Domain` attribute; the host may reject
additional cookie names reserved by its own preview transport.

A successful logout sets `signedOut` to true, omits `identity`, and returns the
cookie expirations needed to clear the application's session. A structured
application rejection still exits zero and uses:

```json
{
  "protocol": "genesis.preview-identity.command.v1",
  "requestId": "opaque-request-id",
  "ok": false,
  "code": "user_not_found",
  "error": "User not found.",
  "statusCode": 404,
  "signedOut": true,
  "setCookie": []
}
```

`statusCode` is an integer from 400 through 599. A malformed request, command
crash, timeout, nonzero exit, invalid JSON, mismatched request ID, oversized
output, or invalid cookie is a command/transport failure rather than an
application rejection. Hosts should bound output to 512 KiB, at most 64
cookies, and at most 16 KiB per cookie.

## Environment and safety

The optional Enabled and Secret environment entries in the Launch declaration
are application-owned variable names, never values. A host that offers identity
switching supplies `true` through the enabled name and a fresh launch-scoped
secret through the secret name. The helper and any private application endpoint
it calls must remain disabled unless those values are present and valid.

The command is a development-preview control, not a production sign-in API.
Genesis does not store selectors, generate credentials, materialize environment
files, execute the helper, or decide which identities a host is allowed to
offer.
