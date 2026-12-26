import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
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

// A repository whose branch `seed` holds catalog.json and whatever `write` adds, in one commit.
async function seedRepository(t, write = async () => {}) {
  const repository = await scratch(t, 'genesis-template-source-repository-');
  await exec('git', ['init', '--quiet', '--initial-branch=seed'], { cwd: repository });
  await writeFile(path.join(repository, 'catalog.json'), '{"templates":[]}\n');
  await write(repository);
  await exec('git', ['add', '-A'], { cwd: repository });
  await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--quiet', '-m', 'Seed'], { cwd: repository });
  return repository;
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
  const repository = await seedRepository(t, async (root) => {
    await writeFile(path.join(root, 'run.sh'), 'echo run\n');
    await chmod(path.join(root, 'run.sh'), 0o755);
    await mkdir(path.join(root, 'folder'));
    await writeFile(path.join(root, 'folder/inside.json'), '{}\n');
    await symlink('catalog.json', path.join(root, 'linked.json'));
  });
  const scratchRoot = await scratch(t, 'genesis-template-source-scratch-');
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

// 24 Dec 2026 (test pass): the fetch into the scratch repository started Git's automatic maintenance, which detaches
// and was left running in a folder Genesis then removes. A git on PATH that traces each command records the processes
// every Git call there starts, whatever runGit leaves out of their environment.
test('reading a branch starts no automatic Git maintenance in the scratch repository it removes', { skip: process.platform === 'win32' && 'the recording git is a shell script' }, async (t) => {
  const repository = await seedRepository(t);
  const scratchRoot = await scratch(t, 'genesis-template-source-scratch-');
  const bin = await scratch(t, 'genesis-template-source-bin-');
  const realGit = (await exec('sh', ['-c', 'command -v git'])).stdout.trim();
  const trace = path.join(bin, 'trace.json');
  const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
  await writeFile(path.join(bin, 'git'), `#!/bin/sh\nGIT_TRACE2_EVENT=${quote(trace)} exec ${quote(realGit)} "$@"\n`);
  await chmod(path.join(bin, 'git'), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${saved}`;
  try {
    assert.equal((await readGitFile({ repository, branch: 'seed', file: 'catalog.json', scratchRoot })).toString('utf8'), '{"templates":[]}\n');
    assert.equal((await readGitSnapshot({ repository, branch: 'seed', scratchRoot })).files.length, 1);
  } finally {
    process.env.PATH = saved;
  }
  const events = (await readFile(trace, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(events.some(({ event, argv }) => event === 'start' && argv.includes('fetch')), 'the recording git ran the fetches');
  const started = events.filter(({ event }) => event === 'child_start').map(({ argv }) => argv.join(' '));
  assert.deepEqual(started.filter((command) => /\b(?:maintenance|gc)\b/u.test(command)), []);
});

// Runs a Git command in `cwd` with `input` on its standard input, and returns its trimmed output.
function gitWithInput(cwd, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim())));
    child.stdin.end(input);
  });
}

// A bare repository with one branch per path, each a commit whose tree holds that one file, built straight from Git
// objects so that names Git's own index refuses can be committed.
async function branchesOfPaths(t, paths) {
  const repository = await scratch(t, 'genesis-template-source-paths-');
  await exec('git', ['init', '--quiet', '--bare'], { cwd: repository });
  const blob = await gitWithInput(repository, ['hash-object', '-w', '--stdin'], 'planted\n');
  for (const [index, file] of paths.entries()) {
    const parts = file.split('/');
    let entry = `100644 blob ${blob}\t${parts.pop()}\n`;
    while (parts.length) entry = `040000 tree ${await gitWithInput(repository, ['mktree'], entry)}\t${parts.pop()}\n`;
    const tree = await gitWithInput(repository, ['mktree'], entry);
    const commit = (await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit-tree', tree, '-m', file], { cwd: repository })).stdout.trim();
    await exec('git', ['update-ref', `refs/heads/path${index}`, commit], { cwd: repository });
  }
  return repository;
}

// 26 Dec 2026 (security pass): only a part lowercasing to `.git` was refused, while macOS (HFS+ ignores some code points)
// and Windows (NTFS ignores trailing dots and spaces, and reads `git~1` and `.git::$INDEX_ALLOCATION` as `.git`) open
// other names as the project's own `.git`, so a starter could plant hooks there. Git refuses the same names.
test('a starter path that a file system opens as .git, . or .. is refused, whatever its spelling', async (t) => {
  const refused = [
    '.git‌/hooks/post-checkout', '﻿.Git/hooks/pre-commit', '.g‎it/config', '.GIT./x', '.git /x', '.git. . /x',
    'git~1/x', 'GIT~1/hooks/post-checkout', '.git::$INDEX_ALLOCATION/x', 'nested/.Git ./x', 'a/.. /x', 'a/.../x',
  ];
  const accepted = ['.github/x', '.gitignore', 'git~2/x', 'git~1x/x', '.git-hooks/x', 'notes.git/x'];
  const repository = await branchesOfPaths(t, [...refused, ...accepted]);
  const scratchRoot = await scratch(t, 'genesis-template-source-scratch-');
  const outcomes = [];
  for (const index of [...refused, ...accepted].keys()) {
    outcomes.push(await readGitSnapshot({ repository, branch: `path${index}`, scratchRoot }).then(
      ({ files }) => files.map(({ path: name }) => name).join(),
      (error) => `${error.code}: ${error.message}`,
    ));
  }
  assert.deepEqual(outcomes, [
    ...refused.map((name) => `TEMPLATE_TREE_INVALID: Template contains an unsupported path or file: ${name}.`),
    ...accepted,
  ]);
  assert.deepEqual(await readdir(scratchRoot), []);
});
