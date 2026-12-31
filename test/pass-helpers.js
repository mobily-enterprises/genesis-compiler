import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { testProject } from './helpers.js';

const exec = promisify(execFile);

// Git in `root`, with `env` added to the environment (a commit's GIT_COMMITTER_DATE, say).
export const git = async (root, args, env = {}) => (await exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root, env: { ...process.env, ...env } })).stdout.trim();

export async function commitAll(root, message) {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '--allow-empty', '-m', message]);
  return git(root, ['rev-parse', 'HEAD']);
}

/**
 * A committed Genesis project holding `files`, a lockfile and Genesis's own files, with a pass state folder of its own:
 * `at` is the options every pass operation takes.
 */
export async function passProject(t, files = { 'src/a.js': 'export const a = 1;\n', 'src/b.js': 'export const b = 2;\n' }, options = {}) {
  const root = await testProject(t, { stack: [], ...options });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  await git(root, ['config', 'user.name', 'Genesis Test']);
  await git(root, ['config', 'user.email', 'genesis@example.test']);
  for (const [file, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
  await writeFile(path.join(root, 'package-lock.json'), '{}\n');
  await commitAll(root, 'A project');
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'genesis-pass-state-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  return { root, stateDir, at: { projectRoot: root, stateDir } };
}

/** An assert.rejects matcher for a refusal with `code`. */
export const refused = (code) => (error) => {
  assert.equal(error.code, code, error.message);
  assert.equal(error.refused, true, `${code} is a refusal`);
  return true;
};

/**
 * Vibe64's Save, as Genesis meets it: HEAD's tree as one new commit on a new saved version of `since` (same tree, new
 * parent and id), and HEAD moved to it, so every commit after `since` leaves HEAD's history. The new commit's id.
 */
export async function save(root, since) {
  const saved = await git(root, ['commit-tree', `${since}^{tree}`, '-p', since, '-m', 'The saved version']);
  const commit = await git(root, ['commit-tree', 'HEAD^{tree}', '-p', saved, '-m', 'Save']);
  await git(root, ['reset', '-q', '--soft', commit]);
  return commit;
}
