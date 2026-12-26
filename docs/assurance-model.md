# Assurance model

Genesis reports only facts it can establish mechanically:

1. Blueprint, Engineering approach, Stack, and Program files satisfy their
   small structural formats, and the selected engineering profile exists in
   the installed versioned catalog.
2. Each Program operation has one declared directory-bound subsystem owner and
   cites real source files. It names exactly one main source in that subsystem;
   supporting citations may cross subsystem boundaries. Optional helper maps
   and the quality of the chosen reading anchor are not mechanically certified.
3. Stack-declared environment inputs are present and non-placeholder. This does
   not prove that an external service is reachable; a verification command must
   establish that when it matters.
4. Named verification commands exited successfully against one exact code and
   Stack identity.
5. Selected project Agent Skills have valid standard metadata and exist at the
   expected paths. Genesis preserves skills its manifest does not record rather
   than claiming ownership of them; the managed copies are ignored and
   regenerated, like `node_modules`, so their state proves nothing about a
   commit.
6. Machine City records what selected structural parsers observed, and Program
   City projects the Program modules and source citations that exist. Neither
   proves semantic equivalence, complete dynamic dispatch, or true duplication.

Prompt text, engineering guidance, Stack Description/Guidance/Adoption/Post-change/Deslop prose,
Program prose, Agent Skill content, and agent output are not assurance evidence. Genesis does not claim
that product intent and code have converged, that Program is complete or
semantically current, or that passing checks prove the whole product correct.

Verification evidence (`.genesis/verification.json`) is a local record of the
last `genesis verify` in that worktree, not an attestation: anyone who can write
the worktree can write a matching record without running anything. A host that
needs proof that the checks passed runs `genesis verify` itself, or keeps its
own record of the run, as the pass procedure's verified step does with `--by
host:<name>` and a state folder the agent cannot write.

Git remains the review and recovery boundary. The host running the generated
prompt owns the agent and its interaction.

## Filesystem ownership

Genesis does not copy package-file ownership or broad source modes into a
project. It creates ordinary project files with mode `0666`, directories and
executable skill files with mode `0777`, and lets the invoking process umask
and the destination directory's inherited ACL establish the effective mode and
group. Atomic replacements are created beside their destination so they inherit
the same filesystem policy before becoming visible.

This keeps ordinary single-user projects conventional while allowing a managed
host to require shared-group writes and no access for other users. The host is
responsible for establishing and verifying that umask, setgid directory, ACL,
and cross-identity contract before Genesis or an agent starts.

A host may explicitly grant `withTrustedGitRepository()` one canonical,
absolute worktree root it has already authorized. Genesis carries that exact
`safe.directory` only in its Git subprocess arguments within the operation's
async context. It does not trust all repositories, inherit another concurrent
operation's grant, or modify Git configuration or ownership. Ordinary calls
retain Git's ownership protection. Trust is not a filesystem sandbox and does
not authorize the callback itself; selecting and authorizing the root remains
the host's responsibility.
