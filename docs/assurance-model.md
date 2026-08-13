# Assurance model

Genesis reports four different things without conflating them:

1. **Observed:** exact Git-visible file identities and process exit statuses.
2. **Model-assessed:** implementation, Deslop, and explanatory Program results.
3. **Behaviorally exercised:** a named Stack Verify command exited successfully.
4. **Human-reviewed:** the ordinary Git diff was accepted and committed by a person.

`current` means recorded identities match. `passed` names one command. Neither
means the entire product is correct, exhaustively explained, or semantically
converged. Program is deliberately lossy and may be wrong. The code and tests
remain the implementation evidence; Git remains the review boundary.

A failed explanatory Program refresh is a warning after code and declared
verification have completed. It preserves a resumable Program phase but does
not reject the implementation. Only construction, verification, or a Program
attempt that changed files outside `genesis/program/` blocks the workflow.
