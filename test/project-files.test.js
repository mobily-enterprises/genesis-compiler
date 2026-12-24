import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { classifyProjectKind, gitVisibleFileIdentities, visiblePaths } from '../src/index/project-files.js';
import { initGitRepository } from './helpers.js';

const exec = promisify(execFile);

test('project kind ignores Genesis setup and dependency files but detects implementation', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-project-kind-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);

  const setupFiles = {
    '.agents/skills/genesis-project/SKILL.md': '# Skill\n',
    '.codex/hooks.json': '{}\n',
    '.genesis/machine-city.json': '{}\n',
    '.opencode/plugins/genesis-project-guidance.js': 'export const plugin = true;\n',
    'genesis/blueprint.md': '# Blueprint\n',
    'node_modules/example/index.js': 'export const dependency = true;\n',
  };
  for (const [file, source] of Object.entries(setupFiles)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), source);
  }

  assert.equal(await classifyProjectKind({ projectRoot: root }), 'new');
  assert.equal(await classifyProjectKind({
    projectRoot: root,
    stackComponents: [{ id: 'nodejs' }],
  }), 'new');

  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/records.custom'), 'existing project content\n');
  assert.equal(await classifyProjectKind({ projectRoot: root }), 'existing');
});

async function repository(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-file-identities-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);
  const git = (...args) => exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
  return { root, git };
}

// Verification evidence names the code by these identities: one that changed on staging or committing would read
// verified code as stale, and one Git does not record (a mode, a link's target) would miss a change.
test('file identities are Git\'s own for plain, executable and linked files, untracked, staged and committed', { skip: process.platform === 'win32' && 'executable modes and symbolic links' }, async (t) => {
  const { root, git } = await repository(t);
  await writeFile(path.join(root, 'plain.txt'), 'plain\n');
  await writeFile(path.join(root, 'run.sh'), '#!/bin/sh\n');
  await chmod(path.join(root, 'run.sh'), 0o755);
  await symlink('plain.txt', path.join(root, 'link'));

  // Untracked, each file is hashed as Git would store it; staged and committed, Git's index answers the same.
  const untracked = await gitVisibleFileIdentities(root);
  assert.deepEqual([...untracked.keys()], ['link', 'plain.txt', 'run.sh']);
  await git('add', '-A');
  const { stdout } = await git('ls-files', '-s');
  const expected = new Map(stdout.trim().split('\n').map((line) => {
    const [mode, oid, , file] = line.split(/\s+/u);
    return [file, { oid, mode: Number.parseInt(mode, 8) }];
  }));
  assert.deepEqual([...expected.values()].map(({ mode }) => mode), [0o120000, 0o100644, 0o100755]);
  assert.deepEqual(untracked, expected);
  assert.deepEqual(await gitVisibleFileIdentities(root), expected);
  await git('commit', '-qm', 'Start');
  assert.deepEqual(await gitVisibleFileIdentities(root), expected);
});

test('a tracked file deleted from the working tree is neither a visible path nor an identity', async (t) => {
  const { root, git } = await repository(t);
  await writeFile(path.join(root, 'kept.txt'), 'kept\n');
  await writeFile(path.join(root, 'gone.txt'), 'gone\n');
  await git('add', '-A');
  await git('commit', '-qm', 'Start');
  await rm(path.join(root, 'gone.txt'));
  const identities = await gitVisibleFileIdentities(root).then((found) => [...found.keys()], (error) => error.code);
  assert.deepEqual([await visiblePaths(root), identities], [['kept.txt'], ['kept.txt']]);
});
