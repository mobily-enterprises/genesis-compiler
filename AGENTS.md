# Genesis Agent Notes

Genesis is a public, portable project companion. Its own Blueprint, Stack and
Program are in `genesis/`; this file adds only how to work in this repository.

## Git and releases

- Work on a branch from `origin/main`, in small commits whose messages say what
  changes and why. Never force push, rewrite pushed history or skip hooks; push
  only when the person asks.
- `genesis-compiler` (this repository) and `genesis-stack`
  (`packages/genesis-stack`) are published only by the person, as part of the
  platform release: the release commit on main, then the person runs the
  Publish workflow (`.github/workflows/publish.yml`, npm trusted publishing,
  no token) once Verify has passed on it. Never bump their versions, tag or
  run `npm publish`.
- Genesis is public: name no private repository, host, customer or product other
  than the public ones its guidance already names.

## Tests

- `npm test` (`test/run.js`) runs every test file in one parallel pool: the
  root suite (`test/`) and `genesis-stack`'s (`packages/genesis-stack/test/`),
  so Verify and the Stack's Verification cover both. `npm test -- <file>...`
  runs only the files named, either suite's. It runs as many files at once as
  the machine's test budget allows (`V64_TEST_CONCURRENCY`, else half the
  CPUs), bounds each test at 60 s and ends with the slowest tests.
- Run them where the person's setup says, on their test hosts when they have
  them. The whole suite runs once, at the end, with the person's OK; during the
  work, run the files that cover the change.

## Skills, prompts and the baseline

- `skills/` is the source of every project's managed Agent Skill copies. A
  change there reaches every project at the next release: projects ignore the
  copies, and `genesis skills sync` or the next session start regenerates them.
  A project that still tracks them fails `genesis check` until it syncs; say so
  in the commit when a change needs projects to act.
- This repository ignores its own managed copies in `.agents/skills` (with
  `.claude/skills` links) like every project: regenerate them with
  `npm exec --no -- genesis skills sync`, never by hand, and never commit them.
- `profiles/engineering/baseline.md` stays within the character cap
  `test/engineering.test.js` sets; details belong in the sanity checks guide
  (`skills/genesis-project/references/sanity-checks.md`).
- The invocation rule lives once, in `skills/genesis-project/SKILL.md` "Run
  Genesis commands"; other skills point at it.
