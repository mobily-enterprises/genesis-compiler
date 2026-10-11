# Inspect an explicitly trusted shared worktree

Hosts can use Genesis in an authorized worktree whose files belong to another
Unix identity without disabling Git's ownership check for unrelated work.

## Sources

- `src/index.js`
- Main: `src/index/process.js`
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

Discovery preserves Git's command, arguments, exit status, signal, and bounded
stdout/stderr diagnostics. Other command failures retain their original code;
only Git's explicit non-worktree failure becomes `GIT_REPOSITORY_REQUIRED`.
The diagnostic stage distinguishes resolving the caller's project directory,
running the Git probe, and resolving the returned worktree. Missing project
paths report `GIT_PROJECT_ROOT_UNAVAILABLE`; inaccessible reported roots use
`GIT_WORKTREE_PATH_UNAVAILABLE`, and invalid or unrelated roots use
`GIT_WORKTREE_PATH_INVALID`. Directory-name whitespace remains significant.
