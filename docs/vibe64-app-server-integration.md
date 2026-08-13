# Deferred Vibe64 integration

Vibe64 remains untouched until Genesis proves reliable as a standalone
companion. A future host needs only Genesis's existing shared runner boundary:

- give Genesis a dedicated uninitialized six-method connection to Vibe64's
  existing Codex app-server;
- optionally seed one exact idle thread for the first phase;
- render attributed reasoning events;
- write newline-delimited user corrections to Genesis stdin or call the active
  handle's `steer`/`interrupt` methods;
- let Genesis close its connection, never Vibe64's server.

The reverted prototype is recorded in Vibe64 commits `becaaa0d` and
`0cf76b93`. Do not restore it blindly. No Vibe64 code is active in this release.
