import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { startPass } from '../src/index/pass-start.js';
import { passStatus } from '../src/index/pass-state.js';
import { commitAll, git, passProject, refused } from './pass-helpers.js';

const lines = (count, changed = null) => Array.from({ length: count }, (_, index) => `export const v${index + 1} = ${index + 1 === changed ? 'changed' : index + 1};\n`).join('');
const reasons = (started) => Object.fromEntries(started.ledger.leftOut.map(({ path: file, reason }) => [file, reason]));

test('pass start lists the own source, leaves out by rule, and refuses a second run, a dirty tree and an unknown pass', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  await assert.rejects(startPass({ ...at, pass: 'nonsense', scope: 'whole' }), refused('PASS_UNKNOWN'));
  const noRecord = await startPass({ ...at, pass: 'deslop', scope: 'since-last' }).catch((caught) => caught);
  assert.ok(refused('PASS_NO_RECORD')(noRecord));
  assert.match(noRecord.message, /--whole/u);
  await writeFile(path.join(root, 'src/a.js'), 'export const a = 3;\n');
  await assert.rejects(startPass({ ...at, pass: 'deslop', scope: 'whole' }), refused('PASS_DIRTY'));
  await git(root, ['checkout', '--', 'src/a.js']);

  const now = new Date('2026-12-26T05:50:45.123Z');
  const started = await startPass({ ...at, pass: 'deslop', scope: 'whole', now });
  assert.equal(started.run.schema, 'genesis.pass.v1');
  assert.equal(started.run.runId, 'deslop-20261226T055045Z');
  assert.equal(started.run.title, 'Deslop');
  assert.equal(started.run.request, 'Deslop the whole app.');
  assert.deepEqual(started.run.scope, { kind: 'whole' });
  assert.equal(started.run.startCommit, await git(root, ['rev-parse', 'HEAD']));
  assert.equal(started.run.startedAt, now.toISOString());
  assert.equal(started.run.queueId, null);
  assert.equal(started.prompt, 'genesis prompt --task deslop "Deslop the whole app."');
  const leftOut = reasons(started);
  assert.equal(leftOut['package-lock.json'], 'lockfile');
  assert.equal(leftOut['genesis/blueprint.md'], 'genesis');
  assert.equal(leftOut['src/a.js'], undefined);
  const ledger = await readFile(path.join(stateDir, 'deslop/run/ledger.tsv'), 'utf8');
  assert.match(ledger, /^src\/a\.js\tunread\t$/mu);
  assert.match(ledger, /^src\/b\.js\tunread\t$/mu);
  assert.match(ledger, /^package-lock\.json\tleft-out\tlockfile$/mu);
  const paths = ledger.trim().split('\n').map((line) => line.split('\t')[0]);
  assert.deepEqual(paths, [...paths].sort());
  assert.equal(started.ledger.total, paths.length);
  const [step] = (await readFile(path.join(stateDir, 'deslop/run/steps.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(step.step, 'started');
  assert.deepEqual(step.evidence, { files: started.ledger.total });
  assert.deepEqual(JSON.parse(await readFile(path.join(stateDir, 'deslop/run/run.json'), 'utf8')), started.run);

  const error = await startPass({ ...at, pass: 'deslop', scope: 'whole' }).catch((caught) => caught);
  assert.ok(refused('PASS_RUN_OPEN')(error));
  assert.match(error.message, /genesis pass status/u);
  assert.match(error.message, /genesis pass abandon deslop --reason "<why>"/u);
});

test('pass start leaves out a binary, an empty, a linguist-generated and a vendored file, a link and the review\'s tests', async (t) => {
  const { root, at } = await passProject(t, {
    'src/a.js': 'export const a = 1;\n',
    'src/logo.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2]),
    'src/empty.js': '',
    'src/generated.js': 'export const g = 1;\n',
    'vendor/lib.js': 'export const l = 1;\n',
    'test/a.test.js': 'test();\n',
    '.gitattributes': 'src/generated.js linguist-generated=true\nvendor/** linguist-vendored\n',
  }, { sections: [{ name: 'Test locations', lines: ['- `test/`'] }] });
  await symlink('a.js', path.join(root, 'src/link.js'));
  await commitAll(root, 'A link');

  const started = await startPass({ ...at, pass: 'review', scope: 'whole', request: 'Review the sign-in.', queueId: 'q-1' });
  const leftOut = reasons(started);
  assert.equal(leftOut['src/logo.png'], 'binary');
  assert.equal(leftOut['src/empty.js'], 'empty');
  assert.equal(leftOut['src/generated.js'], 'generated');
  assert.equal(leftOut['vendor/lib.js'], 'generated');
  assert.equal(leftOut['src/link.js'], 'link');
  assert.equal(leftOut['test/a.test.js'], 'test');
  assert.equal(leftOut['src/a.js'], undefined);
  assert.equal(leftOut['.gitattributes'], undefined);
  assert.equal(started.run.request, 'Review the sign-in.');
  assert.equal(started.run.queueId, 'q-1');
  assert.equal(started.prompt, 'genesis prompt --task review "Review the sign-in."');
});

test('pass start since a commit lists each changed file with its ranges, and covers the whole app past the threshold', async (t) => {
  const { root, stateDir, at } = await passProject(t, { 'src/a.js': lines(40), 'src/b.js': lines(40), 'src/c.js': lines(40) });
  const first = await git(root, ['rev-parse', 'HEAD']);
  const short = await git(root, ['rev-parse', '--short', first]);
  await writeFile(path.join(root, 'src/a.js'), lines(40, 15));
  await commitAll(root, 'Change a');

  const started = await startPass({ ...at, pass: 'deslop', scope: 'since', since: short });
  assert.deepEqual(started.run.scope, { kind: 'since', since: first });
  assert.equal(started.run.request, `Deslop: the changes since commit ${short}, judged against the whole app.`);
  assert.deepEqual(started.ledger, { total: 1, leftOut: [] });
  assert.equal(started.fallback, undefined);
  assert.equal(await readFile(path.join(stateDir, 'deslop/run/ledger.tsv'), 'utf8'), 'src/a.js\tunread\t5-25\n');

  // Past the threshold, the run reads the whole app, its scope as given.
  await rm(path.join(stateDir, 'deslop'), { recursive: true });
  for (const file of ['src/b.js', 'src/c.js']) await writeFile(path.join(root, file), lines(40).replace(/= (\d+);/gu, '= -$1;'));
  await commitAll(root, 'Change b and c');
  const wide = await startPass({ ...at, pass: 'deslop', scope: 'since', since: first });
  assert.equal(wide.fallback, true);
  assert.deepEqual(wide.run.scope, { kind: 'since', since: first });
  assert.equal(reasons(wide)['package-lock.json'], 'lockfile');
  assert.match(await readFile(path.join(stateDir, 'deslop/run/ledger.tsv'), 'utf8'), /^src\/b\.js\tunread\t$/mu);
});

test('pass start since the last completed run takes its commit and request from the pass record', async (t) => {
  const { root, at } = await passProject(t, { 'src/a.js': lines(40), 'src/b.js': lines(40), 'src/c.js': lines(40) });
  const first = await git(root, ['rev-parse', 'HEAD']);
  await writeFile(path.join(root, 'genesis/passes.json'), `${JSON.stringify({ deslop: { lastRun: '2026-01-01T00:00:00Z', commit: first } })}\n`);
  await writeFile(path.join(root, 'src/a.js'), lines(40, 30));
  await commitAll(root, 'Record deslop, change a');
  const short = await git(root, ['rev-parse', '--short', first]);

  const started = await startPass({ ...at, pass: 'deslop', scope: 'since-last' });
  assert.deepEqual(started.run.scope, { kind: 'since', since: first });
  assert.equal(started.run.request, `Deslop: the changes since commit ${short}, judged against the whole app.`);
  assert.deepEqual(started.ledger, { total: 1, leftOut: [] });
});

test('pass start refuses a bad scope and a commit outside HEAD\'s history, writing nothing', async (t) => {
  const { stateDir, at } = await passProject(t);
  await assert.rejects(startPass({ ...at, pass: 'deslop', scope: 'everything' }), refused('PASS_SCOPE_INVALID'));
  await assert.rejects(startPass({ ...at, pass: 'deslop', scope: 'since' }), refused('PASS_SCOPE_INVALID'));
  await assert.rejects(startPass({ ...at, pass: 'deslop', scope: 'whole', since: 'HEAD' }), refused('PASS_SCOPE_INVALID'));
  await assert.rejects(startPass({ ...at, pass: 'deslop', scope: 'since', since: 'deadbeef' }), refused('PASS_COMMIT_INVALID'));
  await assert.rejects(readFile(path.join(stateDir, 'deslop/run/run.json')), { code: 'ENOENT' });
});

test('a run whose ledger has nothing to read is read at once, so it can reach its finish', async (t) => {
  const { root, stateDir, at } = await passProject(t);
  // Only a lockfile changed since the commit: the run has nothing to read.
  const first = await git(root, ['rev-parse', 'HEAD']);
  await writeFile(path.join(root, 'package-lock.json'), '{"changed":true}\n');
  await commitAll(root, 'Lockfile only');
  const started = await startPass({ ...at, pass: 'deslop', scope: 'since', since: first });
  assert.equal(started.ledger.total, 0);
  const steps = (await readFile(path.join(stateDir, 'deslop/run/steps.jsonl'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(steps.map(({ step }) => step), ['started', 'read']);
  assert.deepEqual(steps[1].evidence, { files: 0 });
  assert.equal((await passStatus(at)).step.name, 'Fix each finding');
  // A run with a file to read is not.
  await rm(path.join(stateDir, 'deslop'), { recursive: true });
  await startPass({ ...at, pass: 'deslop', scope: 'whole' });
  assert.equal((await passStatus(at)).step.name, 'Read every file');
});

test('pass start refuses a pass folder that is a link, removing nothing it points at', async (t) => {
  const { stateDir, at } = await passProject(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), 'genesis-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await mkdir(path.join(outside, 'run'));
  await writeFile(path.join(outside, 'run/keep'), 'kept\n');
  await mkdir(stateDir, { recursive: true });
  await symlink(outside, path.join(stateDir, 'deslop'));
  await assert.rejects(startPass({ ...at, pass: 'deslop', scope: 'whole' }), refused('PASS_STATE_INVALID'));
  assert.equal(await readFile(path.join(outside, 'run/keep'), 'utf8'), 'kept\n');
});
