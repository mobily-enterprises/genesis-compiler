# Inspect an explicitly trusted shared worktree

Hosts can use Genesis in an authorized worktree whose files belong to another
Unix identity without disabling Git's ownership check for unrelated work.

## Sources

- `src/index.js`
- `src/index/process.js`
- `src/index/git.js`

## Public contract

`withTrustedGitRepository(absoluteWorktreeRoot, operation)` resolves one exact
existing worktree path and grants it to Genesis Git subprocesses in the
operation's async context. The caller must already have authorized that root.
Implicit and wildcard paths are rejected. Concurrent scopes are isolated;
nested scopes replace the trust grant and restore their caller's grant on
return or failure. No repository ownership, permissions, or Git configuration
is changed. This is explicit Git trust, not a filesystem sandbox.

Without a grant, Git ownership checks remain authoritative. An ownership
rejection reports `GIT_REPOSITORY_UNTRUSTED`, separately from a missing worktree.
