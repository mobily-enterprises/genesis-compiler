import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { inspectPasses } from '../src/index.js';
import { inspectPassRecord } from '../src/index/pass-record.js';
import { passQueueAdd, passQueueNext } from '../src/index/pass-queue.js';
import { startPass } from '../src/index/pass-start.js';
import { projectSessionContext } from '../src/index/session-context.js';
import { runCliInProcess } from './helpers.js';
import { git, passProject, refused } from './pass-helpers.js';

// 29 Dec 2026 (owner): a pass can be marked as not belonging to a project, by a person, in the one record file.

const record = async (root) => JSON.parse(await readFile(path.join(root, 'genesis/passes.json'), 'utf8'));
const passes = (root, args) => runCliInProcess(['passes', ...args, '--project-root', root, '--json']);

test('a person marks a pass not applicable with a reason, and applicable again; the record holds exactly the mark', async (t) => {
  const { root } = await passProject(t);
  const marked = await passes(root, ['not-applicable', 'data-pass', '--reason', '  No database: a static site.  ']);
  assert.equal(marked.code, 0, marked.stderr);
  const { 'data-pass': entry } = await record(root);
  assert.deepEqual(Object.keys(entry).sort(), ['decidedAt', 'notApplicable']);
  assert.equal(entry.notApplicable, 'No database: a static site.');
  assert.match(entry.decidedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u);
  assert.deepEqual((await inspectPassRecord(root)).record['data-pass'], entry);

  for (const args of [['not-applicable', 'data-pass'], ['not-applicable', 'data-pass', '--reason', ' '], ['not-applicable', 'master-pass', '--reason', 'x'], ['not-applicable', 'nope', '--reason', 'x']]) {
    const result = await passes(root, args);
    assert.equal(result.code, 1, args.join(' '));
  }
  const undone = await passes(root, ['applicable', 'data-pass']);
  assert.equal(undone.code, 0, undone.stderr);
  assert.equal((await record(root))['data-pass'], undefined);
});

test('a mark of another shape is refused: a reason is required, and no commit or lastRun stands beside it', async (t) => {
  const { root } = await passProject(t);
  const head = await git(root, ['rev-parse', 'HEAD']);
  for (const entry of [{ notApplicable: '', decidedAt: '2026-12-29T08:00:00Z' }, { notApplicable: 'x' },
    { notApplicable: 'x', decidedAt: '2026-12-29T08:00:00Z', commit: head }, { notApplicable: 'x', decidedAt: '2026-12-29T08:00:00Z', lastRun: '2026-12-29T08:00:00Z' }]) {
    await writeFile(path.join(root, 'genesis/passes.json'), JSON.stringify({ 'data-pass': entry }));
    await assert.rejects(inspectPassRecord(root), { code: 'PASS_RECORD_INVALID' }, JSON.stringify(entry));
  }
  await writeFile(path.join(root, 'genesis/passes.json'), JSON.stringify({ 'master-pass': { notApplicable: 'x', decidedAt: '2026-12-29T08:00:00Z' } }));
  await assert.rejects(inspectPassRecord(root), { code: 'PASS_RECORD_INVALID' });
});

test('a marked pass does not start, a queue skips it and names it, and the listing shows it as not applicable', async (t) => {
  const { root, at } = await passProject(t);
  await passes(root, ['not-applicable', 'data-pass', '--reason', 'No database.']);
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Mark the Data pass']);
  const error = await startPass({ ...at, pass: 'data-pass', scope: 'whole' }).catch((caught) => caught);
  assert.equal(refused('PASS_NOT_APPLICABLE')(error), true);
  assert.match(error.message, /No database\./u);
  assert.match(error.message, /genesis passes applicable data-pass/u);

  await passQueueAdd({ ...at, passes: ['data-pass', 'deslop'], scope: 'whole' });
  const next = await passQueueNext(at);
  assert.equal(next.run.pass, 'deslop');
  assert.deepEqual(next.skipped, [{ pass: 'data-pass', reason: 'No database.' }]);

  const listing = await inspectPasses({ projectRoot: root });
  const data = listing.passes.find(({ id }) => id === 'data-pass');
  assert.equal(data.notApplicable.reason, 'No database.');
  assert.deepEqual(data.runs, []);
  assert.equal(listing.passes.find(({ id }) => id === 'deslop').notApplicable, null);
  assert.equal(listing.master.passes.includes('data-pass'), false);
  assert.deepEqual(listing.master.notApplicable, ['data-pass']);
});

test('when the Stack gains what a marked pass needs, the session guidance flags it and leaves the mark', async (t) => {
  const { root } = await passProject(t, undefined, { stack: ['python', 'django', 'sqlite', 'django-sqlite'] });
  await passes(root, ['not-applicable', 'data-pass', '--reason', 'No database.']);
  const { output } = await projectSessionContext({ projectRoot: root });
  assert.match(output, /data-pass is marked not applicable \(No database\.\), but the Stack now declares a database \(database\); a person runs `genesis passes applicable data-pass` if it applies\./u);
  assert.equal((await record(root))['data-pass'].notApplicable, 'No database.');
});

test('the project skill says only a person marks a pass not applicable: an agent suggests it, never runs it', async () => {
  const skill = (await readFile(new URL('../skills/genesis-project/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  assert.match(skill, /an agent may suggest, in its report, that a pass does not apply and why, but never runs `genesis passes not-applicable` or `genesis passes applicable` itself\./u);
});

