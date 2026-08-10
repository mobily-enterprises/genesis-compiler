import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { initializeBlueprint } from '../src/index.js';
import { parseBlueprintSource } from '../src/index/blueprint.js';

const executeFile = promisify(execFile);
const BLUEPRINT_SOURCE = '# Blueprint\n\n';

test('Blueprint accepts one titled free-form current product description', () => {
  const source = `# Blueprint

A public catalogue for books.

## Access

Everyone may browse it.
`;
  const parsed = parseBlueprintSource(source, { requireDescription: true });
  assert.equal(parsed.path, 'genesis/blueprint.md');
  assert.equal(parsed.description, 'A public catalogue for books.\n\n## Access\n\nEveryone may browse it.');
  assert.throws(
    () => parseBlueprintSource('# Blueprint\n\n', { requireDescription: true }),
    (error) => error.code === 'BLUEPRINT_INVALID',
  );
  assert.throws(
    () => parseBlueprintSource('# Product\n\nA catalogue.\n'),
    (error) => error.code === 'BLUEPRINT_INVALID',
  );
});

async function unbornProject(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-blueprint-init-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await executeFile('git', ['init', '--quiet'], { cwd: root });
  return root;
}

test('Blueprint initialization previews and atomically creates only the exact skeleton in an unborn repository', async (t) => {
  const root = await unbornProject(t);
  const preview = await initializeBlueprint({ projectRoot: root, write: false });
  assert.deepEqual(preview, {
    status: 'updated',
    mode: 'INITIALIZE_BLUEPRINT',
    summary: 'Would create genesis/blueprint.md.',
    applied: false,
    blueprintPath: 'genesis/blueprint.md',
    changedFiles: ['genesis/blueprint.md'],
    guidance: 'Describe the complete current product after the title; Program authoring is a separate next step.',
  });
  await assert.rejects(
    fs.access(path.join(root, 'genesis/blueprint.md')),
    (error) => error.code === 'ENOENT',
  );

  const events = [];
  const created = await initializeBlueprint({
    onEvent: (event) => events.push(event),
    projectRoot: root,
  });
  assert.equal(created.status, 'updated');
  assert.equal(created.applied, true);
  assert.equal(await fs.readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'), BLUEPRINT_SOURCE);
  assert.equal((await fs.stat(path.join(root, 'genesis/blueprint.md'))).mode & 0o777, 0o644);
  assert.deepEqual(events.map(({ type, code, details }) => ({ type, code, details })), [{
    type: 'genesis.blueprint',
    code: 'BLUEPRINT_INITIALIZED',
    details: { path: 'genesis/blueprint.md' },
  }]);

  assert.deepEqual((await fs.readdir(root)).sort(), ['.git', 'genesis']);
  assert.deepEqual(await fs.readdir(path.join(root, 'genesis')), ['blueprint.md']);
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

  const repeated = await initializeBlueprint({ projectRoot: root });
  assert.equal(repeated.status, 'unchanged');
  assert.equal(repeated.applied, false);
  assert.deepEqual(repeated.changedFiles, []);
});

test('Blueprint initialization never overwrites an existing file, directory, or symbolic path', async (t) => {
  for (const kind of ['file', 'directory', 'symlink']) {
    const root = await unbornProject(t);
    await fs.mkdir(path.join(root, 'genesis'), { recursive: true });
    const blueprintPath = path.join(root, 'genesis/blueprint.md');
    if (kind === 'file') {
      await fs.writeFile(blueprintPath, '# Blueprint\n\nKeep me.\n');
    } else if (kind === 'directory') {
      await fs.mkdir(blueprintPath);
    } else {
      await fs.writeFile(path.join(root, 'outside.md'), 'Keep the target.\n');
      await fs.symlink('../outside.md', blueprintPath);
    }

    await assert.rejects(
      initializeBlueprint({ projectRoot: root }),
      (error) => error.code === 'BLUEPRINT_ALREADY_EXISTS'
        && error.details?.path === 'genesis/blueprint.md',
      kind,
    );
    const info = await fs.lstat(blueprintPath);
    assert.equal(
      kind === 'file' ? info.isFile() : kind === 'directory' ? info.isDirectory() : info.isSymbolicLink(),
      true,
      kind,
    );
    if (kind === 'file') {
      assert.equal(
        await fs.readFile(blueprintPath, 'utf8'),
        '# Blueprint\n\nKeep me.\n',
      );
    }
  }
});
