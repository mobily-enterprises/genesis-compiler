import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { initializeSeed } from '../src/index.js';

const executeFile = promisify(execFile);
const SEED_SOURCE = '# Seed\n\n## Provided\n';

async function unbornProject(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-seed-init-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await executeFile('git', ['init', '--quiet'], { cwd: root });
  return root;
}

test('seed init previews and atomically creates only the exact skeleton in an unborn repository', async (t) => {
  const root = await unbornProject(t);
  const preview = await initializeSeed({ projectRoot: root, write: false });
  assert.deepEqual(preview, {
    status: 'updated',
    mode: 'INITIALIZE_SEED',
    summary: 'Would create genesis/seed.md.',
    applied: false,
    seedPath: 'genesis/seed.md',
    changedFiles: ['genesis/seed.md'],
    guidance: 'Describe the product request under ## Provided; Program authoring is a separate next step.',
  });
  await assert.rejects(
    fs.access(path.join(root, 'genesis/seed.md')),
    (error) => error.code === 'ENOENT',
  );

  const events = [];
  const created = await initializeSeed({
    onEvent: (event) => events.push(event),
    projectRoot: root,
  });
  assert.equal(created.status, 'updated');
  assert.equal(created.applied, true);
  assert.equal(await fs.readFile(path.join(root, 'genesis/seed.md'), 'utf8'), SEED_SOURCE);
  assert.equal((await fs.stat(path.join(root, 'genesis/seed.md'))).mode & 0o777, 0o644);
  assert.deepEqual(events.map(({ type, code, details }) => ({ type, code, details })), [{
    type: 'genesis.seed',
    code: 'SEED_INITIALIZED',
    details: { path: 'genesis/seed.md' },
  }]);

  assert.deepEqual((await fs.readdir(root)).sort(), ['.git', 'genesis']);
  assert.deepEqual(await fs.readdir(path.join(root, 'genesis')), ['seed.md']);
  await assert.rejects(
    fs.access(path.join(root, '.genesis')),
    (error) => error.code === 'ENOENT',
  );
  await assert.rejects(
    fs.access(path.join(root, '.git/genesis/state')),
    (error) => error.code === 'ENOENT',
  );
  await assert.rejects(
    executeFile('git', [
      'rev-parse',
      '--verify',
      '--quiet',
      'refs/worktree/genesis/state',
    ], { cwd: root }),
    (error) => error.code === 1,
  );

  const repeated = await initializeSeed({ projectRoot: root });
  assert.equal(repeated.status, 'unchanged');
  assert.equal(repeated.applied, false);
  assert.deepEqual(repeated.changedFiles, []);
});

test('seed init never overwrites an existing file, directory, or symbolic path', async (t) => {
  for (const kind of ['file', 'directory', 'symlink']) {
    const root = await unbornProject(t);
    await fs.mkdir(path.join(root, 'genesis'), { recursive: true });
    const seedPath = path.join(root, 'genesis/seed.md');
    if (kind === 'file') {
      await fs.writeFile(seedPath, '# Seed\n\n## Provided\n\nKeep me.\n');
    } else if (kind === 'directory') {
      await fs.mkdir(seedPath);
    } else {
      await fs.writeFile(path.join(root, 'outside.md'), 'Keep the target.\n');
      await fs.symlink('../outside.md', seedPath);
    }

    await assert.rejects(
      initializeSeed({ projectRoot: root }),
      (error) => error.code === 'SEED_ALREADY_EXISTS'
        && error.details?.path === 'genesis/seed.md',
      kind,
    );
    const info = await fs.lstat(seedPath);
    assert.equal(
      kind === 'file' ? info.isFile() : kind === 'directory' ? info.isDirectory() : info.isSymbolicLink(),
      true,
      kind,
    );
    if (kind === 'file') {
      assert.equal(
        await fs.readFile(seedPath, 'utf8'),
        '# Seed\n\n## Provided\n\nKeep me.\n',
      );
    }
  }
});
