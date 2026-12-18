import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { inspectChanges } from '../src/index.js';
import { runCliInProcess, testProject } from './helpers.js';

const exec = promisify(execFile);
const git = (root, args) => exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
const commitAll = async (root) => {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Snapshot']);
  return (await git(root, ['rev-parse', 'HEAD'])).stdout.trim();
};
const lines = (count, label) => Array.from({ length: count }, (_, index) => `${label} ${index + 1}`).join('\n') + '\n';

// 18 Dec 2026: a pass rerun since its own commit read every file the changes touched, so after a broad pass it cost a
// whole-app run. It now reads the changed ranges Genesis lists, each with its context, and covers the whole app only
// when the changes reach half the project's source lines.
test('inspect changes lists each changed range with its context, and falls back to the whole app at half the source', async (t) => {
  const root = await testProject(t, { files: {
    'src/big.js': lines(300, 'line'),
    'src/small.js': lines(20, 'small'),
    'src/gone.js': 'gone\n',
    'src/naïve.js': lines(5, 'naive'),
    'test/big.test.js': lines(10, 'check'),
  } });
  const stack = path.join(root, 'genesis/stack.md');
  await writeFile(stack, `${await readFile(stack, 'utf8')}\n## Test locations\n\n- \`test/\`\n`);
  const base = await commitAll(root);

  // Three separate edits in a large file, a deletion-only edit, a removed file, a lockfile and a declared test file.
  const big = (await readFile(path.join(root, 'src/big.js'), 'utf8')).split('\n');
  big[49] = 'changed 50';
  big[149] = 'changed 150';
  big[249] = 'changed 250';
  await writeFile(path.join(root, 'src/big.js'), big.join('\n'));
  const small = (await readFile(path.join(root, 'src/small.js'), 'utf8')).split('\n');
  small.splice(4, 1);
  await writeFile(path.join(root, 'src/small.js'), small.join('\n'));
  await git(root, ['rm', '-q', 'src/gone.js']);
  // Git quotes a path with characters outside ASCII unless told not to; such a file is still in the inventory.
  await writeFile(path.join(root, 'src/naïve.js'), lines(5, 'naive').replace('naive 3', 'changed 3'));
  await writeFile(path.join(root, 'package-lock.json'), '{}\n');
  await writeFile(path.join(root, 'test/big.test.js'), lines(11, 'check'));
  await commitAll(root);

  const changes = await inspectChanges({ projectRoot: root, since: base, pass: 'review' });
  assert.deepEqual(changes.files, [
    { path: 'src/big.js', ranges: [{ start: 40, end: 60 }, { start: 140, end: 160 }, { start: 240, end: 260 }], changedLines: 3 },
    { path: 'src/naïve.js', ranges: [{ start: 1, end: 5 }], changedLines: 1 },
    { path: 'src/small.js', ranges: [{ start: 1, end: 15 }], changedLines: 1 },
  ]);
  assert.deepEqual(changes.deleted, ['src/gone.js']);
  assert.equal(changes.since, base);
  assert.equal(changes.threshold, 0.5);
  assert.equal(changes.fallback, false);
  assert.equal(changes.changedLines, 5);
  // Without the review, the declared test file is source the run reads.
  assert.ok((await inspectChanges({ projectRoot: root, since: base })).files.some(({ path: file }) => file === 'test/big.test.js'));

  const plain = await runCliInProcess(['inspect', 'changes', '--since', base, '--pass', 'review', '--project-root', root]);
  assert.equal(plain.code, 0, plain.stderr);
  assert.match(plain.stdout, /^src\/big\.js:40-60\nsrc\/big\.js:140-160\nsrc\/big\.js:240-260\nsrc\/naïve\.js:1-5\nsrc\/small\.js:1-15\nshare: [\d.]+% of [\d,]+ source lines \(whole app at 50%\)\n$/u);
  const json = JSON.parse((await runCliInProcess(['inspect', 'changes', '--since', base, '--project-root', root, '--json'])).stdout);
  assert.equal(json.inspection, 'changes');

  // Rewriting half the source or more makes the run cover the whole app.
  const sinceSmall = (await git(root, ['rev-parse', 'HEAD'])).stdout.trim();
  await writeFile(path.join(root, 'src/big.js'), lines(300, 'rewritten'));
  await commitAll(root);
  assert.equal((await inspectChanges({ projectRoot: root, since: sinceSmall })).fallback, true);

  await assert.rejects(inspectChanges({ projectRoot: root, since: 'deadbeef' }), { code: 'CHANGES_COMMIT_INVALID' });
  const missing = await runCliInProcess(['inspect', 'changes', '--project-root', root]);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /requires --since <commit>/u);
});
