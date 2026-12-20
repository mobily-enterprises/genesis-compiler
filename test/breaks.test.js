import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { applyBreak, breakStatus, revertBreak, runWithBreak } from '../src/index.js';
import { runCliInProcess, testProject } from './helpers.js';

const SOURCE = 'export function allowed(user) {\n  return user.isOwner;\n}\n\nexport const other = 1;\n';

// 20 Dec 2026: deliberate breaks in a Master pass went wrong three times: a whole-file "revert" wrote an old copy over
// another agent's newer edits, a revert aborted on a duplicate match and left the break applied, and a stop left a
// break in the tree. A break now swaps one exact text, is registered, and is reverted by that swap alone.
test('a deliberate break swaps one exact text, is registered, and is reverted by that swap alone', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const file = path.join(root, 'src/access.js');
  const swap = { id: 'owner-check', file: 'src/access.js', find: 'return user.isOwner;', replace: 'return true;' };

  await applyBreak({ projectRoot: root, pass: 'security-pass', ...swap });
  assert.match(await readFile(file, 'utf8'), /return true;/u);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied.map(({ id, pass }) => [id, pass]), [['owner-check', 'security-pass']]);
  // Another agent's edit elsewhere in the same file survives the revert: no whole-file restore.
  await writeFile(file, (await readFile(file, 'utf8')).replace('other = 1', 'other = 2'));
  await revertBreak({ projectRoot: root, id: 'owner-check' });
  assert.equal(await readFile(file, 'utf8'), SOURCE.replace('other = 1', 'other = 2'));
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);

  // A find text that is not there exactly once, or a replace text already there, writes nothing.
  const before = await readFile(file, 'utf8');
  for (const bad of [{ find: 'missing text' }, { find: 'export' }, { replace: 'export function' }]) {
    await assert.rejects(applyBreak({ projectRoot: root, pass: 'security-pass', ...swap, ...bad }), { code: 'BREAK_MATCH' }, JSON.stringify(bad));
  }
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);

  // A revert whose break text was edited away refuses and changes nothing.
  await applyBreak({ projectRoot: root, pass: 'security-pass', ...swap });
  await writeFile(file, (await readFile(file, 'utf8')).replace('return true;', 'return false;'));
  const edited = await readFile(file, 'utf8');
  await assert.rejects(revertBreak({ projectRoot: root, id: 'owner-check' }), { code: 'BREAK_REVERT_MATCH' });
  assert.equal(await readFile(file, 'utf8'), edited);
  // Another pass cannot break anything while this pass holds the lock.
  await assert.rejects(applyBreak({ projectRoot: root, pass: 'data-pass', id: 'other', file: 'src/access.js', find: 'other = 2', replace: 'other = 3' }), { code: 'BREAK_LOCKED' });
  await writeFile(file, edited.replace('return false;', 'return true;'));
  await revertBreak({ projectRoot: root, id: 'owner-check' });
  assert.equal(await readFile(file, 'utf8'), before);

  // A break recorded but never written (stopped between the two) only loses its record.
  await applyBreak({ projectRoot: root, pass: 'security-pass', ...swap });
  await writeFile(file, before);
  await revertBreak({ projectRoot: root, id: 'owner-check' });
  assert.equal(await readFile(file, 'utf8'), before);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);

  // The command line refuses a wrong shape or a break that is not one JSON object, naming the form.
  assert.match((await runCliInProcess(['break', 'apply', 'security-pass', '--project-root', root])).stderr, /CLI_BREAK_ACTION_REQUIRED/u);
  assert.match((await runCliInProcess(['break', 'apply', 'security-pass', 'not json', '--project-root', root])).stderr, /BREAK_INVALID/u);
});

// 20 Dec 2026 (review): the break lock was created but never checked, so breaks made at once by a pass's helper agents
// read the same register and each wrote it back without the other's entry, leaving a break applied that no record named.
test('breaks made and reverted at once by several agents all stay recorded and all go back', async (t) => {
  const lines = ['one', 'two', 'three', 'four', 'five', 'six'];
  const original = lines.map((word) => `export const ${word} = true;\n`).join('');
  const root = await testProject(t, { files: { 'src/flags.js': original } });
  const file = path.join(root, 'src/flags.js');
  await Promise.all(lines.map((word) => applyBreak({ projectRoot: root, pass: 'test-pass', id: word, file: 'src/flags.js',
    find: `${word} = true`, replace: `${word} = false` })));
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied.map(({ id }) => id).sort(), [...lines].sort());
  assert.equal(await readFile(file, 'utf8'), original.replaceAll('true', 'false'));
  await Promise.all(lines.map((id) => revertBreak({ projectRoot: root, id })));
  assert.equal(await readFile(file, 'utf8'), original);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);
});

test('break run reverts after its command, whether it fails or is terminated, and passes its exit status on', async (t) => {
  const root = await testProject(t, { files: { 'src/access.js': SOURCE } });
  const file = path.join(root, 'src/access.js');
  const swap = { id: 'owner-check', file: 'src/access.js', find: 'return user.isOwner;', replace: 'return true;' };
  // The command sees the break, then fails: the break is reverted and the status passes through.
  const status = await runWithBreak({ projectRoot: root, pass: 'test-pass', ...swap,
    command: [process.execPath, '-e', `process.exit(require('fs').readFileSync(${JSON.stringify(file)}, 'utf8').includes('return true;') ? 7 : 0)`] });
  assert.equal(status, 7);
  assert.equal(await readFile(file, 'utf8'), SOURCE);
  // The command is terminated: the break is still reverted.
  assert.equal(await runWithBreak({ projectRoot: root, pass: 'test-pass', ...swap, command: [process.execPath, '-e', 'process.kill(process.pid, "SIGTERM")'] }), 1);
  assert.equal(await readFile(file, 'utf8'), SOURCE);
  assert.deepEqual((await breakStatus({ projectRoot: root })).applied, []);

  // The command line: run passes the command's output and status on, status lists nothing afterwards.
  const cli = await runCliInProcess(['break', 'run', 'test-pass', JSON.stringify(swap), '--project-root', root, '--', process.execPath, '-e',
    'process.stdout.write("ran with the break"); process.exit(5)']);
  assert.equal(cli.code, 5, cli.stderr);
  assert.match(cli.stdout, /ran with the break/u);
  assert.equal(await readFile(file, 'utf8'), SOURCE);
  assert.match((await runCliInProcess(['break', 'status', '--project-root', root])).stdout, /No break applied\./u);

  // `break run` itself is terminated: it passes the signal to its command and still reverts before it exits.
  const killsItsRunner = `process.kill(process.ppid, 'SIGTERM'); setTimeout(() => {}, 3000);`;
  const genesis = new URL('../bin/genesis.js', import.meta.url).pathname;
  const run = await promisify(execFile)(process.execPath, [genesis, 'break', 'run', 'test-pass', JSON.stringify(swap), '--project-root', root,
    '--', process.execPath, '-e', killsItsRunner], { timeout: 20_000 }).catch((error) => error);
  assert.equal(run.code, 1, run.stderr);
  assert.equal(await readFile(file, 'utf8'), SOURCE);
});
