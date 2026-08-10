import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  createCandidate,
  inspectCandidateWrites,
  removeCandidate,
} from '../src/index/candidate.js';

async function fixture(t) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-candidate-public-'));
  const projectRoot = path.join(parent, 'project');
  const persistentDirectory = path.join(parent, 'private-candidate');
  await fs.mkdir(path.join(projectRoot, 'src'), { recursive: true });
  await fs.mkdir(path.join(projectRoot, '.genesis/ownership'), { recursive: true });
  await fs.writeFile(path.join(projectRoot, 'src/input.js'), 'export const value = 1;\n');
  await fs.writeFile(
    path.join(projectRoot, '.genesis/ownership/input.json'),
    '{"schemaVersion":3}\n',
  );
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  return { persistentDirectory, projectRoot };
}

test('a persistent candidate is reused only while every copied input is exact', async (t) => {
  const { persistentDirectory, projectRoot } = await fixture(t);
  const inputs = ['src/input.js'];
  const first = await createCandidate(
    projectRoot,
    { operation: 'input-identity' },
    inputs,
    { persistentDirectory },
  );
  assert.equal(first.reused, false);
  await fs.writeFile(path.join(first.workspaceRoot, 'src/private-progress.js'), 'private\n');

  const same = await createCandidate(
    projectRoot,
    { operation: 'input-identity' },
    inputs,
    { persistentDirectory },
  );
  assert.equal(same.reused, true);
  assert.equal(
    await fs.readFile(path.join(same.workspaceRoot, 'src/private-progress.js'), 'utf8'),
    'private\n',
  );

  await fs.writeFile(path.join(projectRoot, 'src/input.js'), 'export const value = 2;\n');
  const refreshed = await createCandidate(
    projectRoot,
    { operation: 'input-identity' },
    inputs,
    { persistentDirectory },
  );
  assert.equal(refreshed.reused, false);
  assert.equal(
    await fs.readFile(path.join(refreshed.workspaceRoot, 'src/input.js'), 'utf8'),
    'export const value = 2;\n',
  );
  await assert.rejects(
    fs.access(path.join(refreshed.workspaceRoot, 'src/private-progress.js')),
    /ENOENT/u,
  );
  await removeCandidate(refreshed);
});

test('controller-generated Machine bindings never enter model write accounting', async (t) => {
  const { projectRoot } = await fixture(t);
  const candidate = await createCandidate(
    projectRoot,
    { operation: 'generated-binding' },
    ['src/input.js', '.genesis/ownership/input.json'],
  );
  t.after(() => removeCandidate(candidate));
  await fs.writeFile(
    path.join(candidate.workspaceRoot, '.genesis/ownership/input.json'),
    '{"schemaVersion":5}\n',
  );
  await fs.writeFile(path.join(candidate.workspaceRoot, 'src/input.js'), 'export const value = 3;\n');

  const writes = await inspectCandidateWrites(candidate, ['src/input.js'], []);
  assert.deepEqual(writes.changed, ['src/input.js']);
  assert.deepEqual(writes.discardedGenerated, ['.genesis/ownership/input.json']);
  assert.equal(
    await fs.readFile(
      path.join(candidate.workspaceRoot, '.genesis/ownership/input.json'),
      'utf8',
    ),
    '{"schemaVersion":3}\n',
  );
});
