# Assurance model

Genesis reports only facts it can establish mechanically:

1. Blueprint, Stack, and Program files satisfy their small structural formats.
2. Program operations live in conceptual subsystem directories and cite real
   source files. Optional helper maps are not mechanically certified.
3. Stack-declared environment inputs are present and non-placeholder. This does
   not prove that an external service is reachable; a verification command must
   establish that when it matters.
4. Named verification commands exited successfully against one exact code and
   Stack identity.

Prompt text, Program prose, and agent output are not assurance evidence.
Genesis does not claim that product intent and code have converged, that Program
is complete or semantically current, or that passing checks prove the whole
product correct.

Git remains the review and recovery boundary. The host running the generated
prompt owns the agent and its interaction.
