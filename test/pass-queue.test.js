import assert from 'node:assert/strict';
import { access, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { passQueue, passQueueAdd, passQueueClear, passQueueNext } from '../src/index/pass-queue.js';
import { PASS_QUEUE_SCHEMA, PASS_SCHEMA, readQueue, refuse, runFolder, writeJson, writeQueue } from '../src/index/pass-state.js';
import { passProject, refused } from './pass-helpers.js';

// A stand-in for startPass: it records each call and opens the run as start would, writing run.json; `noRecord`
// refuses a since-last start as start does for a pass with no record.
function fakeStart(stateDir, { noRecord = false } = {}) {
  const calls = [];
  const start = async (options) => {
    calls.push(options);
    if (noRecord && options.scope === 'since-last') refuse('PASS_NO_RECORD', 'No record.');
    const run = { schema: PASS_SCHEMA, runId: `${options.pass}-20261226T000000Z`, pass: options.pass, scope: { kind: 'whole' }, queueId: options.queueId };
    await writeJson(path.join(runFolder(stateDir, options.pass), 'run.json'), run);
    return { run, ledger: { total: 0 }, prompt: 'p' };
  };
  return { start, calls };
}

test('a queue keeps the Master order, merges passes once and keeps its verify', async (t) => {
  const { at } = await passProject(t);
  const first = await passQueueAdd({ ...at, passes: ['deslop', 'review'], scope: 'whole', verify: 'end', request: 'Master pass' });
  assert.equal(first.schema, PASS_QUEUE_SCHEMA);
  assert.match(first.id, /^queue-\d{8}T\d{6}Z[0-9a-f]{4}$/u);
  assert.equal(first.request, 'Master pass');
  assert.deepEqual(first.items, [{ pass: 'review', state: 'queued', runId: null }, { pass: 'deslop', state: 'queued', runId: null }]);
  const merged = await passQueueAdd({ ...at, passes: ['review', 'security-pass'], scope: 'whole' });
  assert.equal(merged.id, first.id);
  assert.deepEqual(merged.items.map(({ pass }) => pass), ['review', 'security-pass', 'deslop']);
  assert.equal(merged.verify, 'end');
  assert.deepEqual(await passQueue(at), merged);
});

test('a new queue verifies each pass by default, and merged queued items follow those already run', async (t) => {
  const { at, stateDir } = await passProject(t);
  assert.equal(await passQueue(at), null);
  const queue = await passQueueAdd({ ...at, passes: ['deslop'], scope: 'since-last' });
  assert.equal(queue.verify, 'each');
  assert.equal(queue.request, null);
  await writeQueue(stateDir, { ...queue, items: [{ pass: 'deslop', state: 'finished', runId: 'deslop-x' }, { pass: 'ui-pass', state: 'queued', runId: null }] });
  const merged = await passQueueAdd({ ...at, passes: ['review'], scope: 'since-last' });
  assert.deepEqual(merged.items.map(({ pass, state }) => `${pass}:${state}`), ['deslop:finished', 'review:queued', 'ui-pass:queued']);
});

test('a queue whose every item finished or was abandoned is replaced', async (t) => {
  const { at, stateDir } = await passProject(t);
  const old = await passQueueAdd({ ...at, passes: ['deslop', 'review'], scope: 'whole', verify: 'end' });
  await writeQueue(stateDir, { ...old, id: 'queue-old', items: old.items.map((item) => ({ ...item, state: 'abandoned' })) });
  const fresh = await passQueueAdd({ ...at, passes: ['ui-pass'], scope: 'since-last' });
  assert.notEqual(fresh.id, 'queue-old');
  assert.equal(fresh.verify, 'each');
  assert.deepEqual(fresh.items, [{ pass: 'ui-pass', state: 'queued', runId: null }]);
});

test('adding refuses an unknown pass, an invalid scope or verify, and a different one for an existing queue', async (t) => {
  const { at, stateDir } = await passProject(t);
  await assert.rejects(passQueueAdd({ ...at, passes: ['nope'], scope: 'whole' }), refused('PASS_UNKNOWN'));
  await assert.rejects(passQueueAdd({ ...at, passes: ['deslop'], scope: 'since' }), refused('PASS_SCOPE_INVALID'));
  await assert.rejects(passQueueAdd({ ...at, passes: ['deslop'], scope: 'whole', verify: 'never' }), refused('PASS_QUEUE_INVALID'));
  await assert.rejects(passQueueAdd({ ...at, passes: [], scope: 'whole' }), refused('PASS_QUEUE_INVALID'));
  assert.equal(await readQueue(stateDir), null);
  await passQueueAdd({ ...at, passes: ['deslop'], scope: 'whole' });
  await assert.rejects(passQueueAdd({ ...at, passes: ['review'], scope: 'since-last' }), (error) => refused('PASS_QUEUE_INVALID')(error) && /queue clear/u.test(error.message));
  await assert.rejects(passQueueAdd({ ...at, passes: ['review'], scope: 'whole', verify: 'end' }), refused('PASS_QUEUE_INVALID'));
});

test('next starts the first queued pass with the queue id, marks it running, and refuses while its run is open', async (t) => {
  const { at, root, stateDir } = await passProject(t);
  const queue = await passQueueAdd({ ...at, passes: ['deslop', 'review'], scope: 'whole' });
  const { start, calls } = fakeStart(stateDir);
  const answer = await passQueueNext({ ...at, stackPackages: ['s'], start });
  assert.equal(answer.run.pass, 'review');
  assert.equal(answer.run.queueId, queue.id);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].pass, 'review');
  assert.equal(calls[0].scope, 'whole');
  assert.equal(calls[0].queueId, queue.id);
  assert.equal(calls[0].projectRoot, root);
  assert.equal(calls[0].rootMode, 'directory');
  assert.deepEqual(calls[0].stackPackages, ['s']);
  assert.deepEqual((await passQueue(at)).items, [
    { pass: 'review', state: 'running', runId: 'review-20261226T000000Z' }, { pass: 'deslop', state: 'queued', runId: null },
  ]);
  await assert.rejects(passQueueNext({ ...at, start }), refused('PASS_RUN_OPEN'));
  assert.equal(calls.length, 1);
});

test('next answers { next: null } with nothing queued, and leaves the queue unchanged when start refuses', async (t) => {
  const { at, stateDir } = await passProject(t);
  const { start } = fakeStart(stateDir);
  assert.deepEqual(await passQueueNext({ ...at, start }), { next: null });
  await passQueueAdd({ ...at, passes: ['deslop'], scope: 'whole' });
  const failing = async () => refuse('PASS_TREE_DIRTY', 'Dirty.');
  await assert.rejects(passQueueNext({ ...at, start: failing }), refused('PASS_TREE_DIRTY'));
  assert.equal((await passQueue(at)).items[0].state, 'queued');
  await passQueueNext({ ...at, start });
  await writeQueue(stateDir, { ...await passQueue(at), items: [{ pass: 'deslop', state: 'finished', runId: 'deslop-x' }] });
  assert.deepEqual(await passQueueNext({ ...at, start }), { next: null });
});

test('a since-last queue runs a pass with no record over the whole app', async (t) => {
  const { at, stateDir } = await passProject(t);
  await passQueueAdd({ ...at, passes: ['deslop'], scope: 'since-last' });
  const { start, calls } = fakeStart(stateDir, { noRecord: true });
  const answer = await passQueueNext({ ...at, start });
  assert.equal(answer.run.pass, 'deslop');
  assert.deepEqual(calls.map(({ scope }) => scope), ['since-last', 'whole']);
  assert.equal((await passQueue(at)).items[0].state, 'running');
});

test('clear refuses while a running item has an open run, naming abandon, and removes the queue otherwise', async (t) => {
  const { at, stateDir } = await passProject(t);
  await passQueueAdd({ ...at, passes: ['deslop'], scope: 'whole' });
  const { start } = fakeStart(stateDir);
  await passQueueNext({ ...at, start });
  await assert.rejects(passQueueClear(at), (error) => refused('PASS_RUN_OPEN')(error) && /abandon/u.test(error.message));
  assert.ok(await passQueue(at));
  await writeQueue(stateDir, { ...await passQueue(at), items: [{ pass: 'deslop', state: 'running', runId: 'deslop-x' }] });
  await rm(runFolder(stateDir, 'deslop'), { recursive: true });
  assert.deepEqual(await passQueueClear(at), { cleared: true });
  await assert.rejects(access(path.join(stateDir, 'queue.json')), { code: 'ENOENT' });
  assert.deepEqual(await passQueueClear(at), { cleared: true });
});
