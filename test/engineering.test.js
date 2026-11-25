import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {
  inspectEngineering,
  listEngineeringProfiles,
  setEngineeringProfile,
} from '../src/index.js';
import { parseEngineeringSource } from '../src/index/engineering.js';
import { testProject } from './helpers.js';

test('engineering catalog exposes versioned profiles and one universal gate', async () => {
  const profiles = await listEngineeringProfiles();

  assert.deepEqual(profiles.map(({ id }) => id), [
    'focused.v1',
    'durable.v1',
    'high-assurance.v1',
  ]);
  assert.match(profiles[0].description, /Small, direct changes/u);
  assert.match(profiles[2].guidance, /threat model/u);
  const baseline = await readFile(new URL('../profiles/engineering/baseline.md', import.meta.url), 'utf8');
  assert.ok(baseline.length <= 6656,
    'every session guide carries the baseline under its 36,000-character cap beside the host; details belong in the sanity checks guide');
});

test('engineering selection preserves project requirements and is idempotent', async (t) => {
  const root = await testProject(t);
  await writeFile(path.join(root, 'genesis/engineering.md'), `# Engineering approach

## Profile

- \`focused.v1\`

## Project requirements

- Support offline field work.
`);

  const selected = await setEngineeringProfile({ projectRoot: root, profile: 'durable.v1' });
  const repeated = await setEngineeringProfile({ projectRoot: root, profile: 'durable.v1' });
  const source = await readFile(path.join(root, 'genesis/engineering.md'), 'utf8');
  const inspection = await inspectEngineering({ projectRoot: root });

  assert.equal(selected.status, 'updated');
  assert.deepEqual(selected.changedFiles, ['genesis/engineering.md']);
  assert.equal(repeated.status, 'unchanged');
  assert.match(source, /- `durable\.v1`/u);
  assert.match(source, /Support offline field work/u);
  assert.equal(inspection.contract, 'genesis.engineering.v1');
  assert.equal(inspection.profile.id, 'durable.v1');
  assert.match(inspection.guidance, /smallest targeted change/u);
  assert.match(inspection.guidance, /current longevity or operational requirement/u);
  assert.match(inspection.guidance, /count a list's, batch's or write's queries or storage calls at a few rows and at a realistic number/u);
  assert.match(inspection.guidance, /they are not targets, and code is never bent to reach a number/u);
  assert.match(inspection.guidance, /rather than by replaying migrations/u);
  assert.match(inspection.guidance, /files run in parallel within the machine's test budget/u);
  assert.match(inspection.guidance, /edit a generated file instead of its source/u);
  assert.match(inspection.guidance, /stop a process by name or pattern \(`pkill`, `killall`, `kill \$\(pgrep \.\.\.\)`\) instead of the pid you started/u);
  assert.match(inspection.guidance, /\.agents\/skills\/genesis-project\/references\/sanity-checks\.md/u);
  assert.match(inspection.guidance, /Before changing code, list what it does/u);
  assert.match(inspection.guidance, /A failing test is a defect to explain/u);
  assert.match(inspection.guidance, /A final run is one run of the whole suite on the tree that is pushed/u);
  // A failure is never waved through as pre-existing or environmental, and the whole suite waits for the person's OK.
  assert.match(inspection.guidance, /never noise, a "pre-existing" baseline or "environmental"/u);
  assert.match(inspection.guidance, /A missing tool or an environment's refusal is a defect to fix too: report it, naming what is missing\./u);
  assert.match(inspection.guidance, /only with the person's explicit OK, asked at the end, once the work is complete and its focused checks pass/u);
  assert.match(inspection.guidance, /never detached \(`nohup`, `setsid`, a background service\) to outlive it/u);
  assert.match(inspection.guidance, /send one input that breaks each/u);
  assert.match(inspection.guidance, /Never, whatever the context: cap a read its callers treat as complete, or narrow a broad or capped read in code;/u);
  assert.match(inspection.guidance, /A read asks the store for exactly the rows the code uses: filters, sorting, limits, existence checks and counts go in the query, and pickers and lookups search on the server\./u);
  assert.doesNotMatch(inspection.guidance, /fails above a fixed query or time budget/u);
  assert.match(inspection.guidance, /A time limit catches a hang; it does not fix slowness/u);
  assert.match(inspection.guidance, /Support offline field work/u);
});

test('missing engineering file safely defaults to focused without writing', async (t) => {
  const root = await testProject(t);
  await rm(path.join(root, 'genesis/engineering.md'));

  const inspection = await inspectEngineering({ projectRoot: root });

  assert.equal(inspection.status, 'defaulted');
  assert.equal(inspection.profile.id, 'focused.v1');
  await assert.rejects(readFile(path.join(root, 'genesis/engineering.md'), 'utf8'));
});

test('engineering grammar rejects ambiguous or unknown selections', async (t) => {
  assert.throws(
    () => parseEngineeringSource('# Engineering approach\n\n## Profile\n\nfocused.v1\n\n## Project requirements\n\n- Nothing.\n'),
    (error) => error.code === 'ENGINEERING_INVALID',
  );
  const root = await testProject(t);
  const before = await readFile(path.join(root, 'genesis/engineering.md'), 'utf8');
  await assert.rejects(
    setEngineeringProfile({ projectRoot: root, profile: 'enterprise.v1' }),
    (error) => error.code === 'ENGINEERING_PROFILE_UNKNOWN',
  );
  assert.equal(await readFile(path.join(root, 'genesis/engineering.md'), 'utf8'), before);
});
