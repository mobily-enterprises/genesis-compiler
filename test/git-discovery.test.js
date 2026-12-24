import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { gitContext } from '../src/index/git.js';
import { initGitRepository } from './helpers.js';

const exec = promisify(execFile);
const gitModule = new URL('../src/index/git.js', import.meta.url).href;

// Resolved, as Git and gitContext resolve it: a host's temporary folder may sit behind a link.
async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'genesis-discovery-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function discoverWithGit(t, source) {
  const root = await fixture(t);
  const bin = path.join(root, 'bin');
  await mkdir(bin);
  if (source !== null) {
    await writeFile(path.join(bin, 'git'), `#!${process.execPath}\n${source}\n`);
    await chmod(path.join(bin, 'git'), 0o755);
  }
  const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', `
    import { gitContext } from ${JSON.stringify(gitModule)};
    try { console.log(JSON.stringify(await gitContext(${JSON.stringify(root)}))); }
    catch (error) { console.log(JSON.stringify({ code: error.code, message: error.message, details: error.details })); }
  `], { env: { ...process.env, PATH: bin } });
  return { root, result: JSON.parse(stdout) };
}

test('discovery preserves executable launch failures and the failing stage', async (t) => {
  const { result } = await discoverWithGit(t, null);
  assert.equal(result.code, 'GIT_EXEC_FAILED');
  assert.equal(result.details.cause, 'ENOENT');
  assert.equal(result.details.status, null);
  assert.equal(result.details.command, 'git');
  assert.deepEqual(result.details.args.slice(-2), ['rev-parse', '--show-toplevel']);
  assert.equal(result.details.stage, 'discover-worktree');
});

test('discovery preserves a managed-wrapper deadline and arbitrary Git failures', async (t) => {
  for (const [status, stderr] of [
    [1, 'host_agent_control_unavailable: managed Git request timed out\n'],
    [128, 'fatal: bad config line 1 in file .git/config\n'],
  ]) {
    const { result } = await discoverWithGit(t, `process.stdout.write('partial output'); process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = ${status};`);
    assert.equal(result.code, 'GIT_EXEC_FAILED');
    assert.equal(result.details.status, status);
    assert.equal(result.details.stderr, stderr);
    assert.equal(result.details.stdout, 'partial output');
    assert.equal(result.details.stage, 'discover-worktree');
    assert.doesNotMatch(result.message, /not inside a Git worktree/u);
  }
});

test('only a genuine non-worktree diagnostic is classified as repository required', async (t) => {
  const root = await fixture(t);
  await assert.rejects(gitContext(root), (error) => {
    assert.equal(error.code, 'GIT_REPOSITORY_REQUIRED');
    assert.equal(error.details.status, 128);
    assert.match(error.details.stderr, /not a git repository/u);
    assert.equal(error.details.stage, 'discover-worktree');
    return true;
  });
});

test('ownership rejection retains the actual Git diagnostic', async (t) => {
  const stderr = "fatal: detected dubious ownership in repository at '/work/shared'\n";
  const { result } = await discoverWithGit(t, `process.stderr.write(${JSON.stringify(stderr)}); process.exitCode = 128;`);
  assert.equal(result.code, 'GIT_REPOSITORY_UNTRUSTED');
  assert.equal(result.details.stderr, stderr);
  assert.equal(result.details.status, 128);
});

test('project and reported-worktree resolution failures have separate diagnostics', async (t) => {
  const root = await fixture(t);
  await assert.rejects(gitContext(path.join(root, 'missing')), (error) => {
    assert.equal(error.code, 'GIT_PROJECT_ROOT_UNAVAILABLE');
    assert.equal(error.details.stage, 'resolve-project-root');
    assert.equal(error.details.cause, 'ENOENT');
    return true;
  });
  const missing = path.join(root, 'missing-worktree');
  const { result } = await discoverWithGit(t, `process.stdout.write(${JSON.stringify(missing + '\n')});`);
  assert.equal(result.code, 'GIT_WORKTREE_PATH_UNAVAILABLE');
  assert.equal(result.details.stage, 'resolve-worktree');
  assert.equal(result.details.reportedRoot, missing);
  assert.equal(result.details.cause, 'ENOENT');
});

test('empty, relative, and unrelated reported roots cannot resolve to a valid project by accident', async (t) => {
  const unrelated = await fixture(t);
  for (const reported of ['', '.\n', unrelated + '\n']) {
    const { result } = await discoverWithGit(t, `process.stdout.write(${JSON.stringify(reported)});`);
    assert.equal(result.code, 'GIT_WORKTREE_PATH_INVALID');
    assert.equal(result.details.stage, 'resolve-worktree');
  }
});

test('real worktree discovery preserves trailing whitespace and embedded newlines in directory names', async (t) => {
  const container = await fixture(t);
  for (const name of ['work\ntree \t\n', 'worktree\r']) {
    const root = path.join(container, name);
    await mkdir(root);
    await initGitRepository(root);
    assert.deepEqual(await gitContext(root), { workingDirectory: root, repositoryRoot: root });
  }
});
