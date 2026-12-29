import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';

import { inspectPassRecord } from './pass-record.js';
import { startPass } from './pass-start.js';
import {
  PASS_QUEUE_SCHEMA, masterOrdered, passById, passCommandName, passContext, readQueue, readRun, refuse, writeQueue,
} from './pass-state.js';

// The queue: passes run one after another, each as its own run, in the Master order, as a Master pass runs them. It
// is `<stateRoot>/queue.json`; an item is queued, running (with its run's id), finished or abandoned. A queue with an
// item queued or running is open, and a pass added to it joins it; one whose items all ended is replaced.

const SCOPES = ['whole', 'since-last'];

const isOpen = (queue) => Boolean(queue?.items.some(({ state }) => state === 'queued' || state === 'running'));

// A queue's id: `queue-`, the UTC time to the second and 4 random hex digits.
const queueId = (now = new Date()) => `queue-${now.toISOString().replace(/[-:]|\.\d+/gu, '')}${randomBytes(2).toString('hex')}`;

// Refused PASS_RUN_OPEN while the queue's running item still has its run open.
async function refuseOpenRun(stateRoot, queue, then) {
  const running = queue?.items.find(({ state }) => state === 'running');
  if (running && await readRun(stateRoot, running.pass)) {
    refuse('PASS_RUN_OPEN', `The ${running.pass} pass's run is still open; finish it with \`${passCommandName()} finish\`, or abandon it with \`${passCommandName()} abandon\`, ${then}.`);
  }
}

/**
 * Adds passes to the queue, in the Master order: to the open queue, each once, its queued passes re-sorted after those
 * already run, or else to a new queue with `scope` ('whole' or 'since-last'). An open queue keeps its own scope.
 */
export async function passQueueAdd({ passes, scope, request = null, ...options } = {}) {
  const { stateRoot } = await passContext(options);
  if (!Array.isArray(passes) || passes.length === 0) refuse('PASS_QUEUE_INVALID', 'Name at least one pass to queue.');
  passes.forEach(passById);
  if (!SCOPES.includes(scope)) refuse('PASS_SCOPE_INVALID', `A queue's scope is ${SCOPES.join(' or ')}, not ${JSON.stringify(scope)}.`);
  const current = await readQueue(stateRoot);
  let queue;
  if (isOpen(current)) {
    if (scope !== current.scope) {
      refuse('PASS_QUEUE_INVALID', `The open queue runs ${current.scope}; add passes with the same, or clear it first with \`${passCommandName()} queue clear\`.`);
    }
    const ran = current.items.filter(({ state }) => state !== 'queued');
    const queued = current.items.filter(({ state }) => state === 'queued').map(({ pass }) => pass);
    const added = [...new Set(passes)].filter((pass) => !current.items.some((item) => item.pass === pass));
    queue = { ...current, items: [...ran, ...masterOrdered([...queued, ...added]).map((pass) => ({ pass, state: 'queued', runId: null }))] };
  } else {
    const items = masterOrdered([...new Set(passes)]).map((pass) => ({ pass, state: 'queued', runId: null }));
    queue = { schema: PASS_QUEUE_SCHEMA, id: queueId(), request: request ?? null, scope, items };
  }
  await writeQueue(stateRoot, queue);
  return queue;
}

/** The queue, or null. */
export async function passQueue(options = {}) {
  const { stateRoot } = await passContext(options);
  return readQueue(stateRoot);
}

/**
 * Starts the queue's first queued pass and marks it running: since its last completed run for a 'since-last' queue,
 * over the whole app when it has none, as a Master pass does. Answers start's answer, or `{ next: null }` with nothing
 * queued; refused while a running item's run is open.
 */
export async function passQueueNext({ stackPackages = [], start = startPass, ...options } = {}) {
  const { root, stateRoot } = await passContext(options);
  const queue = await readQueue(stateRoot);
  await refuseOpenRun(stateRoot, queue, 'before the next starts');
  // A pass a person marked not applicable is skipped, and named.
  const { record } = await inspectPassRecord(root);
  const skipped = [];
  for (const queued of queue?.items.filter(({ state }) => state === 'queued') ?? []) {
    const reason = record[queued.pass]?.notApplicable;
    if (!reason) break;
    Object.assign(queued, { state: 'skipped', reason });
    skipped.push({ pass: queued.pass, reason });
  }
  if (skipped.length) await writeQueue(stateRoot, queue);
  const item = queue?.items.find(({ state }) => state === 'queued');
  if (!item) return { next: null, ...(skipped.length ? { skipped } : {}) };
  const begin = (scope) => start({ projectRoot: root, rootMode: 'directory', stateDir: stateRoot, stackPackages, pass: item.pass, scope, queueId: queue.id });
  const started = await begin(queue.scope).catch((error) => {
    if (queue.scope === 'since-last' && error?.code === 'PASS_NO_RECORD') return begin('whole');
    throw error;
  });
  Object.assign(item, { state: 'running', runId: started.run.runId });
  await writeQueue(stateRoot, queue);
  return skipped.length ? { ...started, skipped } : started;
}

/** Removes the queue; refused while a running item's run is open. */
export async function passQueueClear(options = {}) {
  const { stateRoot } = await passContext(options);
  await refuseOpenRun(stateRoot, await readQueue(stateRoot), 'before clearing the queue');
  await rm(path.join(stateRoot, 'queue.json'), { force: true });
  return { cleared: true };
}
