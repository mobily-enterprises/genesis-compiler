import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { listScreenshots, pruneScreenshots, screenshotPath } from '../src/index.js';
import { runCliInProcess, testProject } from './helpers.js';

const exec = promisify(execFile);
const git = (root, args) => exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
const commitAll = async (root) => {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Snapshot']);
  return (await git(root, ['rev-parse', '--short', 'HEAD'])).stdout.trim();
};
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

// 21 Dec 2026: passes took the same screenshots again on every run, and kept pictures of work since changed as if they
// showed it. A kept screenshot is named after the commit it shows, valid only while HEAD is that commit and the tree is clean.
test('a kept screenshot names its commit, is refused for uncommitted work, and goes stale at the next commit', async (t) => {
  const root = await testProject(t, { files: { 'src/app.js': 'export const app = 1;\n' } });
  const shot = { projectRoot: root, screen: 'sign-in', width: 390, theme: 'dark' };
  // Uncommitted work has no screenshot kept: it is refused before any part is used.
  await assert.rejects(screenshotPath(shot), { code: 'SHOTS_DIRTY', message: /commit first.*pass's own folder/su });
  const first = await commitAll(root);

  const taken = await screenshotPath(shot);
  assert.equal(taken.commit, first);
  assert.equal(taken.name, `${first}__sign-in__default__390__dark__guest.png`);
  assert.equal(path.basename(taken.path), taken.name);
  for (const bad of [{ screen: 'Sign In' }, { state: 'a_b' }, { role: '' }, { width: 0 }, { width: '12px' }, { theme: 'blue' }]) {
    const part = Object.keys(bad)[0];
    await assert.rejects(screenshotPath({ ...shot, ...bad }), { code: 'SHOTS_INVALID', message: new RegExp(`'s ${part} `, 'u') }, part);
  }

  // A picture written at the returned path is valid; a file not named by the pattern is stale.
  await writeFile(taken.path, PNG);
  await writeFile(path.join(path.dirname(taken.path), 'notes.png'), PNG);
  const listed = await listScreenshots({ projectRoot: root });
  assert.deepEqual(listed, { commit: first, clean: true, stale: ['notes.png'], valid: [{ name: taken.name, path: taken.path,
    screen: 'sign-in', state: 'default', width: 390, theme: 'dark', role: 'guest' }] });

  // After a new commit it is stale: prune removes it and keeps the one taken at the new HEAD.
  await writeFile(path.join(root, 'src/app.js'), 'export const app = 2;\n');
  assert.deepEqual((await listScreenshots({ projectRoot: root })).valid, [], 'nothing is valid with a dirty tree');
  const second = await commitAll(root);
  const current = await screenshotPath({ ...shot, state: 'error', role: 'admin', width: '1280', theme: 'light' });
  assert.equal(current.name, `${second}__sign-in__error__1280__light__admin.png`);
  await writeFile(current.path, PNG);
  assert.deepEqual(await pruneScreenshots({ projectRoot: root }), { removed: ['notes.png', taken.name].sort() });
  assert.deepEqual((await listScreenshots({ projectRoot: root })).valid.map(({ name }) => name), [current.name]);
  // A pass that starts editing before it prunes keeps the pictures of HEAD a pass before it left: they are not valid
  // while the tree is dirty, but become valid again once the work is committed or put back.
  await writeFile(path.join(root, 'src/app.js'), 'export const app = 3;\n');
  assert.deepEqual(await pruneScreenshots({ projectRoot: root }), { removed: [] });
  await writeFile(path.join(root, 'src/app.js'), 'export const app = 2;\n');

  // The command line: path prints the path, list --json gives the result, a wrong shape is refused.
  const cliPath = await runCliInProcess(['shots', 'path', '--screen', 'home', '--width', '768', '--theme', 'light', '--project-root', root]);
  assert.equal(cliPath.stdout.trim(), path.join(path.dirname(current.path), `${second}__home__default__768__light__guest.png`), cliPath.stderr);
  const cliList = JSON.parse((await runCliInProcess(['shots', 'list', '--json', '--project-root', root])).stdout);
  assert.deepEqual(cliList.valid.map(({ name }) => name), [current.name]);
  assert.match((await runCliInProcess(['shots', 'remove', '--project-root', root])).stderr, /CLI_SHOTS_ACTION_REQUIRED/u);

  assert.deepEqual(await pruneScreenshots({ projectRoot: root, all: true }), { removed: [current.name] });
  assert.deepEqual(await listScreenshots({ projectRoot: root }), { commit: second, clean: true, valid: [], stale: [] });
});
