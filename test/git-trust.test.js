import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, realpath, readFile, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { withTrustedGitRepository } from '../src/index.js';
import { runGitText } from '../src/index/process.js';
import { testProject } from './helpers.js';

const foreignOwner = { env: { GIT_TEST_ASSUME_DIFFERENT_OWNER: '1' } };
const topLevel = (root) => runGitText(root, ['rev-parse', '--show-toplevel'], foreignOwner);
const exec = promisify(execFile);

test('explicit trust permits only the selected shared worktree without changing repository configuration', async (t) => {
  const root = await testProject(t);
  const other = await testProject(t);
  const configBefore = await readFile(path.join(root, '.git/config'), 'utf8');
  await assert.rejects(topLevel(root), /git failed/u);
  await assert.rejects(topLevel(other), /git failed/u);
  await withTrustedGitRepository(root, async () => {
    assert.equal(await topLevel(root), await realpath(root));
    assert.equal(await runGitText(root, ['config', '--get', 'core.hooksPath'], foreignOwner), '/dev/null');
    assert.equal(await runGitText(root, ['config', '--get', 'core.fsmonitor'], foreignOwner), 'false');
    const nested = path.join(root, 'nested');
    await mkdir(nested);
    assert.equal(await topLevel(nested), await realpath(root));
    await assert.rejects(topLevel(other), /git failed/u);
    await withTrustedGitRepository(other, async () => {
      assert.equal(await topLevel(other), await realpath(other));
      await assert.rejects(topLevel(root), /git failed/u);
    });
    assert.equal(await topLevel(root), await realpath(root));
  });
  await assert.rejects(topLevel(root), /git failed/u);
  assert.equal(await readFile(path.join(root, '.git/config'), 'utf8'), configBefore);
});

test('public inspections distinguish untrusted ownership and read the declared Stack with explicit host trust', { skip: process.platform === 'win32' }, async (t) => {
  const root = await testProject(t, { stack: ['jskit-mysql'] });
  const { stdout } = await exec('which', ['git']);
  const realGit = stdout.trim();
  const bin = path.join(root, 'test-bin');
  await mkdir(bin);
  const wrapper = path.join(bin, 'git');
  await writeFile(wrapper, `#!/bin/sh\nexport GIT_TEST_ASSUME_DIFFERENT_OWNER=1\nexec '${realGit.replaceAll("'", "'\\''")}' "$@"\n`);
  await chmod(wrapper, 0o755);
  const compiler = new URL('../src/index.js', import.meta.url).href;
  await exec(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { inspectEnvironment, inspectStackSection, withTrustedGitRepository } from ${JSON.stringify(compiler)};
    const projectRoot = ${JSON.stringify(root)};
    await assert.rejects(inspectEnvironment({ projectRoot }), { code: 'GIT_REPOSITORY_UNTRUSTED' });
    await withTrustedGitRepository(projectRoot, async () => {
      const result = await inspectEnvironment({ projectRoot });
      assert.equal(result.resources[0].resource.kind, 'mysql');
      const section = await inspectStackSection({ projectRoot, name: 'Workspace setup' });
      assert.equal(section.status, 'ready');
    });
    await assert.rejects(inspectEnvironment({ projectRoot }), { code: 'GIT_REPOSITORY_UNTRUSTED' });
  `], { env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
});

test('concurrent repository trust scopes do not leak into each other or survive a failure', async (t) => {
  const left = await testProject(t);
  const right = await testProject(t);
  await Promise.all([[left, right], [right, left]].map(([root, other]) => (
    withTrustedGitRepository(root, async () => {
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(await topLevel(root), await realpath(root));
      await assert.rejects(topLevel(other), /git failed/u);
    })
  )));
  await assert.rejects(withTrustedGitRepository(left, async () => { throw new Error('operation failed'); }), /operation failed/u);
  await assert.rejects(topLevel(left), /git failed/u);
});

test('repository trust canonicalizes symlinks and rejects implicit or wildcard trust', async (t) => {
  const root = await testProject(t);
  const container = await testProject(t);
  const link = path.join(container, 'selected');
  await symlink(root, link, 'dir');
  assert.equal(await withTrustedGitRepository(link, () => topLevel(root)), await realpath(root));
  for (const invalid of ['', '.', '*', `${root}/*`]) {
    await assert.rejects(withTrustedGitRepository(invalid, () => assert.fail('must not execute')), /explicit absolute worktree path/u);
  }
});
