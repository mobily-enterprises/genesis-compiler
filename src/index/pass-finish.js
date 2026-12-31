import { mkdir, rename } from 'node:fs/promises';
import path from 'node:path';

import { passQueueNext } from './pass-queue.js';
import { inspectPassRecord, passRecordStart, recordProjectPassDone } from './pass-record.js';
import {
  appendStep, cleanTree, doneFolder, openRun, passCommandName, passContext, passSteps, readQueue, refuse, runStartCommit, writeQueue,
} from './pass-state.js';
import { gitOrEmpty, runGitText } from './process.js';
import { readRegularFile } from './utils.js';

// The last step of a pass's run: finish, once every step before it holds on the code as it is, records the pass when
// the run is its own, and moves the run to `done/`; abandon moves it there with a reason and records nothing. Either
// marks the run's queue item, and a finish starts the queue's next pass.

const fullCommit = (root, commit) => gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);

// Whether the run is the pass's own run, the one its record counts: over the whole app, or since the commit the pass's
// last record counts from, as its entry names it or, after a Save rewrote that, as it is found now. A run since another
// commit is never recorded.
async function ownRun(root, run) {
  if (run.scope.kind === 'whole') return true;
  const entry = (await inspectPassRecord(root)).record[run.pass];
  if (!entry) return false;
  if (entry.commit === run.scope.since) return true;
  const start = await passRecordStart(root, run.pass, entry);
  return Boolean(start) && await fullCommit(root, start.commit) === run.scope.since;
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

// The lines of `later.md` in Git's own directory this run added, as the pass report lists them: this pass's, in the
// one form a line takes, dated the day the run started or after. A host shows them with the finish.
async function laterLines(root, run) {
  const file = path.resolve(root, await runGitText(root, ['rev-parse', '--git-path', 'genesis/later.md']));
  const text = await readRegularFile(file).catch((error) => {
    if (error?.code === 'ENOENT') return '';
    throw error;
  });
  const since = run.startedAt.slice(0, 10);
  const form = new RegExp(`^- .+ — deferred because .+ — .+ \\(${run.pass} pass, (\\d{4}-\\d{2}-\\d{2})\\)$`, 'u');
  return text.split('\n').filter((line) => (form.exec(line)?.[1] ?? '') >= since);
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

// The branches and detached worktree HEADs holding commits made since the run started that HEAD lacks, at most 20:
// work the run made and never landed. Commits from before the run never count.
async function unlandedWork(root, run) {
  const refs = new Map();
  for (const line of (await runGitText(root, ['for-each-ref', '--format=%(refname:short) %(objectname)', 'refs/heads'])).split('\n')) {
    const [ref, sha] = line.split(' ');
    if (sha) refs.set(ref, sha);
  }
  for (const entry of (await runGitText(root, ['worktree', 'list', '--porcelain'])).split('\n\n')) {
    const sha = /^HEAD (\S+)$/mu.exec(entry)?.[1];
    if (sha && !/^branch /mu.test(entry)) refs.set(/^worktree (.+)$/mu.exec(entry)[1], sha);
  }
  const unlanded = [];
  for (const [ref, sha] of refs) {
    const commits = Number(await gitOrEmpty(root, ['rev-list', '--count', `--since=${run.startedAt}`, `HEAD..${sha}`]));
    if (commits > 0) unlanded.push({ ref, commits });
  }
  return unlanded.slice(0, 20);
}

/**
 * Finishes the open run (the named pass's, or the queue's running item's first): refused PASS_STEPS_MISSING, changing
 * nothing, unless every step through the review holds now and the tracked tree is clean, and PASS_WORK_UNLANDED while a
 * branch or worktree holds commits made since the run started that HEAD lacks; the whole Verification is not needed. The pass's own run is recorded and committed, saying whether the whole Verification held on the finished code;
 * then the finished marker, the run moved to `done/`, its queue item marked, the Master pass recorded when the queue has
 * finished and recorded every pass, and, unless `noNext`, the queue's next pass started.
 * @returns {Promise<{ recordCommit: string | null, recordedAt: string | null, recorded: boolean, later: string[], next: { pass: string, prompt: string } | null }>}
 */
export async function finishPass({ projectRoot, rootMode, stateDir, pass = null, noNext = false, stackPackages = [], now = new Date() } = {}) {
  const { root, stateRoot } = await passContext({ projectRoot, rootMode, stateDir });
  const { run, folder } = await openRun(stateRoot, pass);
  const { missing, verified } = await passSteps(root, folder);
  if (!await cleanTree(root)) missing.push('clean-tree');
  if (missing.length) {
    refuse('PASS_STEPS_MISSING', `The ${run.pass} pass cannot finish: ${missing.join(', ')} do not hold. `
      + `\`${passCommandName()} status\` shows each step.`, { missing });
  }
  const unlanded = await unlandedWork(root, run);
  if (unlanded.length) {
    const named = unlanded.map(({ ref, commits }) => `${ref} holds ${commits} commits`).join(', ');
    refuse('PASS_WORK_UNLANDED', `The ${run.pass} pass cannot finish: ${named} made since the run started that HEAD lacks `
      + `(work the run made and never landed); merge them, or delete the branch.`, { unlanded });
  }

  // The commit the pass was done at, before its record commit: the one the record names and counts from.
  let doneCommit = null;
  let recordCommit = null;
  let recordedAt = null;
  const recorded = await ownRun(root, run);
  if (recorded) {
    doneCommit = await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
    const done = await recordProjectPassDone({ projectRoot: root, rootMode: 'directory', passes: [run.pass], at: doneCommit, verified: verified ? doneCommit : null, base: await runStartCommit(root, run), commitRecord: true, now });
    recordCommit = done.committed;
    recordedAt = done.lastRun;
  }
  const later = await laterLines(root, run);
  await appendStep(folder, 'finished', 'agent', { doneCommit, recordCommit, at: recordedAt }, now);
  await moveDone(stateRoot, folder, run);

  const queue = await markQueueItem(stateRoot, run, { state: 'finished', doneCommit, recordCommit });
  let next = null;
  if (queue) {
    const finished = queue.items.filter(({ state }) => state === 'finished');
    // A queue whose every pass finished and was recorded records the Master pass, at the last one's done commit; each
    // pass recorded itself at its own finish.
    const settled = queue.items.every(({ state }) => state === 'finished' || state === 'skipped');
    if (finished.length && settled && finished.every((item) => item.doneCommit)) {
      await recordProjectPassDone({
        projectRoot: root, rootMode: 'directory', master: true, passes: finished.map((item) => item.pass),
        at: finished.at(-1).doneCommit, commitRecord: true, now,
      });
    }
    if (!noNext) {
      const started = await passQueueNext({ projectRoot, rootMode, stateDir, stackPackages });
      next = started.run ? { pass: started.run.pass, prompt: started.prompt } : null;
    }
  }
  return { doneCommit, recordCommit, recordedAt, recorded, later, next };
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
