import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { setPassFiles, tickPassFiles } from '../src/index/pass-files.js';
import {
  appendLedger, appendStep, headCommit, passStatus, readLedger, readTicks, runFolder, writeJson,
} from '../src/index/pass-state.js';
import { git, passProject, refused } from './pass-helpers.js';

// An open deslop run over the whole project, as start leaves it: its ledger, its started marker, then run.json.
async function started(root, stateDir, ledger = [
  { path: 'src/a.js', state: 'unread', info: '' },
  { path: 'src/b.js', state: 'unread', info: '' },
  { path: 'package-lock.json', state: 'left-out', info: 'lockfile' },
]) {
  const folder = runFolder(stateDir, 'deslop');
  await mkdir(folder, { recursive: true });
  await appendLedger(folder, ledger);
  await appendStep(folder, 'started', 'agent', {});
  await writeJson(path.join(folder, 'run.json'), {
    schema: 'genesis.pass.v1', runId: 'deslop-20261226T000000Z', pass: 'deslop', title: 'Deslop',
    scope: { kind: 'whole' }, startCommit: await headCommit(root), startedAt: new Date().toISOString(),
    request: 'Deslop the whole app.', queueId: null,
  });
  return folder;
}

test('ticks: a path off the ledger is refused, the first tick counts, and the last settled line writes read', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  await started(root, stateDir);
  await assert.rejects(tickPassFiles({ ...at, files: ['src/none.js'] }), refused('PASS_NOT_IN_LEDGER'));
  const first = await tickPassFiles({ ...at, files: ['src/a.js'] });
  assert.deepEqual(first.ticked, ['src/a.js']);
  const again = await tickPassFiles({ ...at, files: ['src/a.js'], by: 'host:test' });
  assert.deepEqual(again, { ticked: [], already: ['src/a.js'], unread: 2 - 1 });
  assert.equal((await passStatus(at)).step.name, 'Read every file');

  // Left out by the agent, the file waits for a person, so the read step does not hold.
  await setPassFiles({ ...at, action: 'leave-out', files: ['src/b.js'], reason: 'a fixture', by: 'agent' });
  let status = await passStatus(at);
  assert.deepEqual(status.ledger.waiting, [{ path: 'src/b.js', reason: 'a fixture' }]);
  assert.equal(status.step.n, 2);
  await setPassFiles({ ...at, action: 'leave-out', files: ['src/b.js'], reason: 'a fixture', by: 'person' });
  status = await passStatus(at);
  assert.deepEqual(status.step, { n: 3, of: 6, name: 'Fix each finding' });
  assert.ok(status.steps.some(({ step }) => step === 'read'));

  // A file added afterwards is read again before the step holds.
  await setPassFiles({ ...at, action: 'add', files: ['package-lock.json'], by: 'agent' });
  assert.equal((await passStatus(at)).step.n, 2);
});

test('a tick records the file as Git hashes it now, and the first tick wins', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  const folder = await started(root, stateDir);
  await writeFile(path.join(root, 'src/b.js'), 'export const b = 3;\n');
  const ticked = await tickPassFiles({ ...at, files: ['./src/a.js', 'src/b.js'], by: 'person', now: new Date('2026-12-26T01:02:03Z') });
  assert.deepEqual(ticked, { ticked: ['src/a.js', 'src/b.js'], already: [], unread: 0 });
  await tickPassFiles({ ...at, files: ['src/a.js'], by: 'agent' });
  const ticks = await readTicks(folder);
  assert.deepEqual(ticks.get('src/a.js'), {
    at: '2026-12-26T01:02:03.000Z', by: 'person', blob: await git(root, ['hash-object', '--', 'src/a.js']),
  });
  assert.equal(ticks.get('src/b.js').blob, await git(root, ['hash-object', '--', 'src/b.js']));
  // The repeat wrote nothing.
  assert.equal((await readFile(path.join(folder, 'ticks.tsv'), 'utf8')).trim().split('\n').length, 2);
});

test('ticks refuse a path outside the project, a left-out one and an unknown by, writing nothing', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  const folder = await started(root, stateDir);
  await assert.rejects(tickPassFiles({ ...at, files: ['src/a.js', '../x.js'] }), refused('PASS_PATH_INVALID'));
  await assert.rejects(tickPassFiles({ ...at, files: ['src/../src/a.js'] }), refused('PASS_PATH_INVALID'));
  await assert.rejects(tickPassFiles({ ...at, files: [path.join(root, 'src/a.js')] }), refused('PASS_PATH_INVALID'));
  const leftOut = await tickPassFiles({ ...at, files: ['src/a.js', 'package-lock.json'] }).catch((error) => error);
  assert.equal(leftOut.code, 'PASS_LEFT_OUT');
  assert.match(leftOut.message, /package-lock\.json/u);
  assert.match(leftOut.message, /genesis pass add/u);
  const offLedger = await tickPassFiles({ ...at, files: ['src/a.js', 'src/none.js'] }).catch((error) => error);
  assert.equal(offLedger.code, 'PASS_NOT_IN_LEDGER');
  assert.match(offLedger.message, /src\/none\.js.*genesis pass add/su);
  await assert.rejects(tickPassFiles({ ...at, files: ['src/a.js'], by: 'robot' }), refused('PASS_BY_INVALID'));
  assert.equal((await readTicks(folder)).size, 0);
});

test('a tick, add or leave-out is refused when the run folder is a link, writing nothing where it points', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  const folder = await started(root, stateDir);
  // The run moved elsewhere whole, a link to it left in its place, as an agent writing the state folder could.
  const outside = await mkdtemp(path.join(os.tmpdir(), 'genesis-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const moved = path.join(outside, 'run');
  await rename(folder, moved);
  await symlink(moved, folder);
  const files = async () => Object.fromEntries(await Promise.all((await readdir(moved)).sort()
    .map(async (name) => [name, await readFile(path.join(moved, name), 'utf8')])));
  const before = await files();
  await assert.rejects(tickPassFiles({ ...at, files: ['src/a.js'] }), refused('PASS_STATE_INVALID'));
  await assert.rejects(setPassFiles({ ...at, action: 'add', files: ['package-lock.json'] }), refused('PASS_STATE_INVALID'));
  await assert.rejects(setPassFiles({ ...at, action: 'leave-out', files: ['src/b.js'], reason: 'x', by: 'person' }), refused('PASS_STATE_INVALID'));
  assert.deepEqual(await files(), before);
});

test('leave-out needs a reason and keeps a ticked file read; add refuses a link, a missing file and an empty one', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  const folder = await started(root, stateDir);
  await assert.rejects(setPassFiles({ ...at, action: 'leave-out', files: ['src/a.js'] }), refused('PASS_REASON_REQUIRED'));
  await assert.rejects(setPassFiles({ ...at, action: 'leave-out', files: ['src/none.js'], reason: 'x' }), refused('PASS_NOT_IN_LEDGER'));
  await tickPassFiles({ ...at, files: ['src/a.js'] });
  assert.deepEqual(
    await setPassFiles({ ...at, action: 'leave-out', files: ['src/a.js', 'src/b.js'], reason: 'generated', by: 'person' }),
    { leftOut: ['src/b.js'], waiting: [], already: ['src/a.js'], unread: 0 },
  );
  assert.equal((await readLedger(folder)).get('src/a.js').state, 'unread');

  await symlink('a.js', path.join(root, 'src/link.js'));
  await mkdir(path.join(root, 'real'));
  await writeFile(path.join(root, 'real/c.js'), 'export const c = 1;\n');
  await symlink('real', path.join(root, 'via'));
  await writeFile(path.join(root, 'src/empty.js'), '');
  for (const file of ['src/link.js', 'via/c.js', 'src/missing.js', 'src/empty.js', 'src']) {
    await assert.rejects(setPassFiles({ ...at, action: 'add', files: [file] }), refused('PASS_NOT_A_FILE'), file);
  }
  await assert.rejects(setPassFiles({ ...at, action: 'add', files: ['../x.js'] }), refused('PASS_PATH_INVALID'));
  const ledger = await readFile(path.join(folder, 'ledger.tsv'), 'utf8');

  assert.deepEqual(
    await setPassFiles({ ...at, action: 'add', files: ['real/c.js', 'src/a.js', 'src/b.js'] }),
    { added: ['real/c.js', 'src/b.js'], already: ['src/a.js'], unread: 2 },
  );
  const after = await readLedger(folder);
  assert.deepEqual(after.get('real/c.js'), { state: 'unread', info: 'added by agent' });
  assert.deepEqual(after.get('src/b.js'), { state: 'unread', info: 'added by agent' });
  assert.equal((await readFile(path.join(folder, 'ledger.tsv'), 'utf8')).startsWith(ledger), true);
});
