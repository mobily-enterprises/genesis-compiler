import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { readGitFile, readGitSnapshot } from '../src/index/template-source.js';
// Loaded for its Git isolation: this file's own Git commands read none of the machine's configuration.
import './helpers.js';

const exec = promisify(execFile);

async function scratch(t, prefix) {
  const root = await mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

// Every source is refused before Git runs or a scratch folder is made, so none of these reaches a network.
test('a template source must be an HTTPS repository or a local absolute path, with a branch and plain folder', async (t) => {
  const scratchRoot = await scratch(t, 'genesis-template-source-refusals-');
  const local = path.join(scratchRoot, 'absent');
  const repository = 'A template repository is required.';
  const https = 'Template sources must be HTTPS repositories or explicit local absolute paths.';
  const branch = 'A template branch is required.';
  const folder = 'A template folder is a relative path of plain names.';
  const cases = [
    [{ repository: undefined, branch: 'main' }, repository],
    [{ repository: '', branch: 'main' }, repository],
    [{ repository: '--upload-pack=touch', branch: 'main' }, repository],
    [{ repository: 'http://example.test/seed.git', branch: 'main' }, https],
    [{ repository: 'ssh://example.test/seed.git', branch: 'main' }, https],
    [{ repository: 'git@example.test:seed.git', branch: 'main' }, https],
    [{ repository: 'https://user:secret@example.test/seed.git', branch: 'main' }, https],
    [{ repository: 'https://user@example.test/seed.git', branch: 'main' }, https],
    [{ repository: 'https://example.test/seed.git?ref=main', branch: 'main' }, https],
    [{ repository: 'https://example.test/seed.git#main', branch: 'main' }, https],
    [{ repository: 'relative/seed', branch: 'main' }, https],
    [{ repository: local, branch: undefined }, branch],
    [{ repository: local, branch: '' }, branch],
    [{ repository: local, branch: '--all' }, branch],
    [{ repository: local, branch: 'main', folder: '../a' }, folder],
    [{ repository: local, branch: 'main', folder: '.git' }, folder],
    [{ repository: local, branch: 'main', folder: 'a/' }, folder],
    [{ repository: local, branch: 'main', folder: 7 }, folder],
  ];
  const outcomes = [];
  for (const [source] of cases) {
    outcomes.push(await readGitSnapshot({ ...source, scratchRoot }).then(
      () => 'accepted',
      (error) => `${error.code}: ${error.message}`,
    ));
  }
  assert.deepEqual(outcomes, cases.map(([, message]) => `TEMPLATE_SOURCE_INVALID: ${message}`));
  // readGitFile checks its source the same way.
  await assert.rejects(readGitFile({ repository: 'http://example.test/seed.git', branch: 'main', file: 'a', scratchRoot }), {
    code: 'TEMPLATE_SOURCE_INVALID', message: https,
  });
  assert.deepEqual(await readdir(scratchRoot), []);
});

test('reading one file of a branch returns an ordinary file, null for none, and refuses any other entry', async (t) => {
  const repository = await scratch(t, 'genesis-template-source-repository-');
  const scratchRoot = await scratch(t, 'genesis-template-source-scratch-');
  await exec('git', ['init', '--quiet', '--initial-branch=seed'], { cwd: repository });
  await writeFile(path.join(repository, 'catalog.json'), '{"templates":[]}\n');
  await writeFile(path.join(repository, 'run.sh'), 'echo run\n');
  await chmod(path.join(repository, 'run.sh'), 0o755);
  await mkdir(path.join(repository, 'folder'));
  await writeFile(path.join(repository, 'folder/inside.json'), '{}\n');
  await symlink('catalog.json', path.join(repository, 'linked.json'));
  await exec('git', ['add', '-A'], { cwd: repository });
  await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--quiet', '-m', 'Seed'], { cwd: repository });
  const read = (file, options = {}) => readGitFile({ repository, branch: 'seed', file, scratchRoot, ...options }).then(
    (contents) => (contents === null ? null : contents.toString('utf8')),
    (error) => `${error.code}: ${error.message}`,
  );

  assert.deepEqual({
    ordinary: await read('catalog.json'),
    executable: await read('run.sh'),
    nested: await read('folder/inside.json'),
    absent: await read('absent.json'),
    folder: await read('folder'),
    link: await read('linked.json'),
    limit: await read('catalog.json', { maxBytes: 17 }),
    over: await read('catalog.json', { maxBytes: 16 }),
  }, {
    ordinary: '{"templates":[]}\n',
    executable: 'echo run\n',
    nested: '{}\n',
    absent: null,
    folder: 'TEMPLATE_TREE_INVALID: folder is not an ordinary file on branch seed.',
    link: 'TEMPLATE_TREE_INVALID: linked.json is not an ordinary file on branch seed.',
    limit: '{"templates":[]}\n',
    over: 'TEMPLATE_TREE_TOO_LARGE: catalog.json exceeds 16 bytes.',
  });
  // Each read removes its scratch repository, whatever it found.
  assert.deepEqual(await readdir(scratchRoot), []);
});
