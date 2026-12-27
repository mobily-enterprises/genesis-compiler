import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';

import { breakStatus } from './breaks.js';
import { passQueueNext } from './pass-queue.js';
import { countedFromEntry, inHeadHistory, inspectPassRecord, passRecordStart, recordProjectPassDone } from './pass-record.js';
import {
  appendStep, cleanTree, doneFolder, openRun, passCommandName, passContext, passSteps, readQueue, refuse, writeQueue,
} from './pass-state.js';
import { gitOrEmpty } from './process.js';

// The last step of a pass's run: finish, once every step before it holds on the code as it is, records the pass when
// the run is its own, and moves the run to `done/`; abandon moves it there with a reason and records nothing. Either
// marks the run's queue item, and a finish starts the queue's next pass.

const fullCommit = (root, commit) => gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);

// Whether the run is the pass's own run, the one its record counts: over the whole app, or since the commit the pass's
// last record counts from. A run over a base a host chose is never recorded. A run since a commit a Save rewrote (same
// tree, new parent), which HEAD's history no longer holds, is its own while the pass's entry is the one it counted from.
async function ownRun(root, run) {
  if (run.scope.kind === 'whole') return true;
  const entry = (await inspectPassRecord(root)).record[run.pass];
  const start = entry ? await passRecordStart(root, run.pass, entry) : null;
  if (!start) return false;
  const since = await fullCommit(root, run.scope.since);
  if (await fullCommit(root, start.commit) === since) return true;
  return Boolean(since) && !await inHeadHistory(root, since) && countedFromEntry(root, since, run.pass, entry);
}

// Moves the run's folder, whole, to `done/<runId>/`, or `done/<runId>-<n>/` when an earlier run started in the same
// second already holds that name.
async function moveDone(stateRoot, folder, run) {
  const first = doneFolder(stateRoot, run.pass, run.runId);
  await mkdir(path.dirname(first), { recursive: true });
  for (let n = 1; ; n += 1) {
    const done = n === 1 ? first : `${first}-${n}`;
    try {
      await rename(folder, done);
      return;
    } catch (error) {
      if (!['ENOTEMPTY', 'EEXIST'].includes(error?.code)) throw error;
    }
  }
}

// Marks the run's item in the queue it belongs to; the queue, or null when the run is not that queue's.
async function markQueueItem(stateRoot, run, mark) {
  const queue = await readQueue(stateRoot);
  if (!queue || !run.queueId || run.queueId !== queue.id) return null;
  const item = queue.items.find(({ pass }) => pass === run.pass);
  if (!item) return null;
  Object.assign(item, { runId: run.runId }, mark);
  await writeQueue(stateRoot, queue);
  return queue;
}

/**
 * Finishes the open run (the named pass's, or the queue's running item's first): refused PASS_STEPS_MISSING, changing
 * nothing, unless every step through verification holds now, no break is applied and the tracked tree is clean. The
 * pass's own run is recorded and committed as `genesis passes done <pass> --commit` does; then the finished marker, the
 * run moved to `done/`, its queue item marked, the Master pass recorded when a queue verified at its end has finished
 * every pass, and, unless `noNext`, the queue's next pass started.
 * @returns {Promise<{ recordCommit: string | null, recordedAt: string | null, recorded: boolean, next: { pass: string, prompt: string } | null }>}
 */
export async function finishPass({ projectRoot, rootMode, stateDir, pass = null, noNext = false, stackPackages = [], now = new Date() } = {}) {
  const { root, stateRoot } = await passContext({ projectRoot, rootMode, stateDir });
  const { run, folder } = await openRun(stateRoot, pass);
  const { missing } = await passSteps(root, folder);
  if ((await breakStatus({ projectRoot: root, rootMode: 'directory' })).applied.length) missing.push('breaks');
  if (!await cleanTree(root)) missing.push('clean-tree');
  if (missing.length) {
    refuse('PASS_STEPS_MISSING', `The ${run.pass} pass cannot finish: ${missing.join(', ')} do not hold. `
      + `\`${passCommandName()} status\` shows each step.`, { missing });
  }

  // The commit the pass was verified on, before its record commit: the one the record names and counts from.
  let doneCommit = null;
  let recordCommit = null;
  let recordedAt = null;
  const recorded = await ownRun(root, run);
  if (recorded) {
    doneCommit = await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    const done = await recordProjectPassDone({ projectRoot: root, rootMode: 'directory', passes: [run.pass], at: doneCommit, commitRecord: true, now });
    recordCommit = done.committed;
    recordedAt = done.lastRun;
  }
  await appendStep(folder, 'finished', 'agent', { doneCommit, recordCommit, at: recordedAt }, now);
  await moveDone(stateRoot, folder, run);

  const queue = await markQueueItem(stateRoot, run, { state: 'finished', doneCommit, recordCommit });
  let next = null;
  if (queue) {
    const settled = !queue.items.some(({ state }) => state === 'queued' || state === 'running');
    const finished = queue.items.filter(({ state }) => state === 'finished');
    if (queue.verify === 'end' && settled && finished.length === queue.items.length) {
      // Each pass counts from the commit it was verified on (its record commit, as a queue finished before 1.11.3 kept
      // it), or, when a Save rewrote that commit, the commit in HEAD's history that carries its entry now; one that was
      // not recorded leaves the Master pass unrecorded too.
      await recordProjectPassDone({
        projectRoot: root, rootMode: 'directory', master: true, passes: finished.map((item) => item.pass),
        seen: Object.fromEntries(finished.filter((item) => item.recordCommit).map((item) => [item.pass, item.doneCommit ?? item.recordCommit])),
        commitRecord: true, now,
      });
    }
    if (!noNext) {
      const started = await passQueueNext({ projectRoot, rootMode, stateDir, stackPackages });
      next = started.run ? { pass: started.run.pass, prompt: started.prompt } : null;
    }
  }
  return { doneCommit, recordCommit, recordedAt, recorded, next };
}

/**
 * Abandons a pass's open run with a reason: the abandoned marker, the run moved to `done/` and its queue item marked
 * abandoned, where the queue stops until its next pass is started. Nothing is recorded.
 */
export async function abandonPass({ projectRoot, rootMode, stateDir, pass, reason } = {}) {
  if (!pass || typeof reason !== 'string' || !reason.trim()) {
    refuse('PASS_REASON_REQUIRED', `Abandon names the pass and why: \`${passCommandName()} abandon <pass> --reason <why>\`.`);
  }
  const { stateRoot } = await passContext({ projectRoot, rootMode, stateDir });
  const { run, folder } = await openRun(stateRoot, pass);
  await appendStep(folder, 'abandoned', 'agent', { reason: reason.trim() });
  await moveDone(stateRoot, folder, run);
  await markQueueItem(stateRoot, run, { state: 'abandoned' });
  return { run };
}
