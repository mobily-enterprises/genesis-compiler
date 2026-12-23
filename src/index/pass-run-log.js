import { mkdir, readFile, appendFile } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { MASTER_PASS, PASSES } from './passes.js';
import { runGitText } from './process.js';
import { writeFileAtomic } from './utils.js';

/** The schema of a pass run's status, which a host reads instead of the Markdown ledger. */
export const PASS_RUN_SCHEMA = 'genesis.pass-run.v1';

const RUNS = [MASTER_PASS.task, ...PASSES.map(({ task }) => task)];
const TITLES = new Map([[MASTER_PASS.task, MASTER_PASS.title], ...PASSES.map(({ task, title }) => [task, title])]);
const RUN_KINDS = ['full', 'since', 'catch-up'];
const ENDS = ['finished', 'stopped'];

// What each event kind holds beside `kind`, `pass` (where marked) and an optional `message`: each field's type, and a
// trailing `?` for one that may be left out.
const EVENTS = {
  start: { request: 'string', startCommit: 'commit', passes: 'passes', 'recorded?': 'recorded' },
  'pass-start': { pass: 'pass', runKind: 'runKind', from: 'commit?', round: 'count?', 'itemsTotal?': 'count' },
  'items-total': { pass: 'pass', itemsTotal: 'count' },
  'item-done': { pass: 'pass', item: 'string' },
  finding: { pass: 'pass', item: 'string', summary: 'string' },
  fix: { pass: 'pass', commit: 'commit', subject: 'string', files: 'files' },
  'pass-end': { pass: 'pass', runKind: 'runKind', to: 'commit', itemsTotal: 'count', itemsDone: 'count', 'tests?': 'tests' },
  'catch-up-start': { after: 'pass', round: 'count', passes: 'passes' },
  'catch-up-end': { after: 'pass', round: 'count', changed: 'boolean' },
  settled: { pass: 'pass', seenThrough: 'commit' },
  bounce: { passes: 'passes', files: 'bounceFiles', question: 'string' },
  question: { pass: 'pass', text: 'string' },
  answer: { pass: 'pass', text: 'string' },
  skipped: { pass: 'pass', reason: 'string' },
  'whole-suite': { asked: 'boolean', 'answer?': 'string', 'result?': 'string' },
  end: { state: 'end' },
};

const isCount = (value) => Number.isInteger(value) && value >= 0;
const isText = (value) => typeof value === 'string' && value.trim().length > 0;
const CHECKS = {
  string: isText,
  commit: (value) => typeof value === 'string' && /^[0-9a-f]{7,64}$/u.test(value),
  pass: (value) => PASSES.some(({ task }) => task === value),
  passes: (value) => Array.isArray(value) && value.length > 0 && value.every(CHECKS.pass) && new Set(value).size === value.length,
  recorded: (value) => value && typeof value === 'object' && !Array.isArray(value)
    && Object.entries(value).every(([id, commit]) => CHECKS.pass(id) && (commit === null || CHECKS.commit(commit))),
  runKind: (value) => RUN_KINDS.includes(value),
  count: isCount,
  boolean: (value) => typeof value === 'boolean',
  end: (value) => ENDS.includes(value),
  files: (value) => Array.isArray(value) && value.every((file) => isText(file?.path) && isCount(file.added) && isCount(file.removed)),
  bounceFiles: (value) => Array.isArray(value) && value.length > 0
    && value.every((file) => isText(file?.path) && Array.isArray(file.lines) && file.lines.every((line) => isCount(line) && line > 0)),
  tests: (value) => value && isCount(value.ran) && isCount(value.passed) && isCount(value.failed),
};

function invalid(message) {
  throw new GenesisError('PASS_RUN_EVENT_INVALID', message);
}

// The event checked against its kind's fields: every required field present and of its type, no field the kind does
// not name, and the commit fields resolved later. Refused with the field it fails on.
function checkedEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) invalid('An event is a JSON object with a kind.');
  const spec = EVENTS[event.kind];
  if (!spec) invalid(`${JSON.stringify(event.kind)} is not an event kind; use one of ${Object.keys(EVENTS).join(', ')}.`);
  const fields = new Map(Object.entries(spec).map(([name, type]) => [name.replace(/\?$/u, ''), { type: type.replace(/\?$/u, ''), optional: name.endsWith('?') || type.endsWith('?') }]));
  for (const name of Object.keys(event)) {
    if (name !== 'kind' && name !== 'message' && !fields.has(name)) invalid(`A ${event.kind} event has no field ${name}; its fields are ${[...fields.keys()].join(', ')}.`);
  }
  if (event.message !== undefined && typeof event.message !== 'string') invalid('An event\'s message is a string.');
  for (const [name, { type, optional }] of fields) {
    if (event[name] === undefined || event[name] === null) {
      if (!optional) invalid(`A ${event.kind} event needs ${name}.`);
      continue;
    }
    if (!CHECKS[type](event[name])) invalid(`A ${event.kind} event's ${name} is not a valid ${type}: ${JSON.stringify(event[name])}.`);
  }
  return event;
}

// Where a run keeps its files, in Git's own directory for the worktree, never committed: the events, one per line,
// and the status folded from them.
async function runFiles(root, run) {
  const folder = path.resolve(root, await runGitText(root, ['rev-parse', '--git-path', 'genesis/passes']));
  return { folder, events: path.join(folder, `${run}.events.jsonl`), status: path.join(folder, `${run}.json`) };
}

async function readEvents(file) {
  let text;
  try { text = await readFile(file, 'utf8'); } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

// A commit's full id and short id, by any id Git resolves in this repository, or a refusal naming the field.
async function resolvedCommit(root, value, field) {
  const full = await runGitText(root, ['rev-parse', '--verify', '--quiet', `${value}^{commit}`]).catch(() => '');
  if (!full) invalid(`${field} ${JSON.stringify(value)} is not a commit of this repository.`);
  return { id: full, short: await runGitText(root, ['rev-parse', '--short', full]) };
}

// The event as it is stored: its commit fields resolved to { id, short }, with its time and sequence number.
async function storedEvent(root, event, seq, at) {
  const stored = { seq, at, ...event };
  for (const field of ['startCommit', 'from', 'commit', 'to', 'seenThrough']) {
    if (typeof event[field] === 'string') stored[field] = await resolvedCommit(root, event[field], field);
  }
  if (event.recorded) {
    stored.recorded = Object.fromEntries(await Promise.all(Object.entries(event.recorded)
      .map(async ([id, commit]) => [id, commit ? await resolvedCommit(root, commit, `recorded.${id}`) : null])));
  }
  return stored;
}

const runOf = (status, pass) => status.passes.find(({ id }) => id === pass)?.runs.at(-1) ?? null;
const openRunOf = (pass, kind) => pass.runs.findLast((run) => run.kind === kind && run.endedAt === null) ?? null;

/**
 * The status a run's events fold to, in order: the same events always give the same status, so the two never
 * disagree. `headCommit` and each pass's `behindBy` are added where the status is written.
 */
export function foldPassRunEvents(run, events) {
  let status = null;
  for (const event of events) {
    if (event.kind === 'start') {
      status = {
        schema: PASS_RUN_SCHEMA,
        run,
        request: event.request,
        startedAt: event.at,
        updatedAt: event.at,
        startCommit: event.startCommit,
        headCommit: null,
        state: 'running',
        step: null,
        passes: event.passes.map((id) => ({
          id,
          title: TITLES.get(id),
          state: 'to-do',
          recordedCommit: event.recorded?.[id] ?? null,
          seenThrough: null,
          behindBy: null,
          fullRunDone: false,
          runs: [],
          questions: [],
        })),
        catchUps: [],
        bounces: [],
        changes: [],
        wholeSuite: null,
      };
      continue;
    }
    if (!status) continue;
    status.updatedAt = event.at;
    const pass = status.passes.find(({ id }) => id === event.pass);
    const current = event.pass ? runOf(status, event.pass) : null;
    // The open catch-up round's entry for this pass, while its catch-up runs in that round.
    const openRound = status.catchUps.findLast(({ endedAt }) => endedAt === null);
    const entry = openRound?.entries.find((candidate) => candidate.pass === event.pass) ?? null;
    const namesKind = event.kind === 'pass-start' || event.kind === 'pass-end';
    const inRound = entry && (namesKind ? event.runKind === 'catch-up' : current?.kind === 'catch-up');
    switch (event.kind) {
      case 'pass-start':
        pass.state = event.runKind === 'catch-up' ? 'catching-up' : 'running';
        pass.runs.push({
          kind: event.runKind, from: event.from ?? null, to: null, round: event.round ?? null, startedAt: event.at,
          endedAt: null, itemsTotal: event.itemsTotal ?? null, itemsDone: 0, findings: 0, fixes: 0, commits: [], files: [], tests: null,
        });
        status.state = 'running';
        if (inRound) Object.assign(entry, { state: 'running', itemsTotal: event.itemsTotal ?? null });
        break;
      case 'items-total':
        if (current) current.itemsTotal = event.itemsTotal;
        if (inRound) entry.itemsTotal = event.itemsTotal;
        break;
      case 'item-done':
        if (current) current.itemsDone += 1;
        if (inRound) entry.itemsDone += 1;
        break;
      case 'finding':
        if (current) current.findings += 1;
        break;
      case 'fix':
        if (current) {
          current.fixes += 1;
          current.commits.push(event.commit);
          for (const file of event.files) {
            const seen = current.files.find(({ path: name }) => name === file.path);
            if (seen) { seen.added += file.added; seen.removed += file.removed; } else current.files.push({ ...file });
          }
        }
        if (inRound) entry.commits.push(event.commit);
        status.changes.push({ commit: event.commit, subject: event.subject, pass: event.pass,
          run: pass.runs.length - 1, files: event.files.map((file) => ({ ...file })) });
        break;
      case 'pass-end': {
        // The open run of the kind it names, never simply the latest: a full run may end while a catch-up is open.
        const ended = openRunOf(pass, event.runKind);
        if (ended) Object.assign(ended, { to: event.to, endedAt: event.at, itemsTotal: event.itemsTotal,
          itemsDone: event.itemsDone, tests: event.tests ?? null });
        if (event.runKind !== 'catch-up') pass.fullRunDone = true;
        if (inRound) Object.assign(entry, { state: 'done', itemsTotal: event.itemsTotal, itemsDone: event.itemsDone });
        break;
      }
      case 'settled':
        pass.state = 'settled';
        pass.seenThrough = event.seenThrough;
        // Settling ends the pass's runs, logged or not.
        for (const run of pass.runs) if (run.endedAt === null) run.endedAt = event.at;
        if (inRound) entry.state = 'done';
        break;
      case 'catch-up-start':
        status.catchUps.push({ after: event.after, round: event.round, passes: [...event.passes], changed: null,
          startedAt: event.at, endedAt: null,
          entries: event.passes.map((id) => ({ pass: id, state: 'waiting', itemsDone: 0, itemsTotal: null, commits: [] })) });
        break;
      case 'catch-up-end': {
        const round = status.catchUps.findLast((entry) => entry.after === event.after && entry.round === event.round);
        if (round) Object.assign(round, { changed: event.changed, endedAt: event.at });
        break;
      }
      case 'bounce':
        status.bounces.push({ passes: [...event.passes], files: event.files.map((file) => ({ ...file, lines: [...file.lines] })),
          question: event.question, at: event.at });
        status.state = 'waiting-for-person';
        break;
      case 'question':
        pass.questions.push({ text: event.text, askedAt: event.at, answer: null, answeredAt: null });
        pass.state = 'questions';
        status.state = 'waiting-for-person';
        break;
      case 'answer': {
        const open = pass.questions.find(({ answer }) => answer === null);
        if (open) Object.assign(open, { answer: event.text, answeredAt: event.at });
        if (pass.questions.every(({ answer }) => answer !== null)) pass.state = pass.runs.length ? 'running' : 'to-do';
        if (status.passes.every(({ questions }) => questions.every(({ answer }) => answer !== null))) status.state = 'running';
        break;
      }
      case 'skipped':
        pass.state = 'skipped';
        pass.skipped = event.reason;
        break;
      case 'whole-suite':
        status.wholeSuite = { asked: event.asked, answer: event.answer ?? null, result: event.result ?? null };
        break;
      case 'end':
        status.state = event.state;
        break;
      default:
        break;
    }
  }
  if (status) Object.assign(status, derived(status));
  return status;
}

// What a reader needs at a glance, derived from the passes: the runs going on now (several catch-ups may run at once),
// `step`, the latest of them, kept for older readers, and `current`, one plain sentence saying where the run stands.
function derived(status) {
  const running = status.passes.flatMap((pass) => pass.runs.filter(({ endedAt }) => endedAt === null)
    .map(({ kind, round, startedAt }) => ({ pass: pass.id, kind, round, startedAt })))
    .sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))
    .map(({ startedAt, ...run }) => run);
  const open = status.catchUps.findLast(({ endedAt }) => endedAt === null);
  const title = (id) => TITLES.get(id);
  let current;
  if (status.state === 'waiting-for-person') current = 'waiting for the person';
  else if (['finished', 'stopped'].includes(status.state)) current = status.state;
  else if (open) {
    const done = open.entries.filter(({ state }) => state === 'done').length;
    current = `catch-up round ${open.round} after ${title(open.after)}: ${done} of ${open.entries.length} catch-ups done`;
  } else {
    const run = running.findLast(({ kind }) => kind !== 'catch-up');
    if (run) {
      const index = status.passes.findIndex(({ id }) => id === run.pass);
      const { itemsDone, itemsTotal } = status.passes[index].runs.at(-1);
      current = `pass ${index + 1} of ${status.passes.length}: ${title(run.pass)}, ${itemsDone} of ${itemsTotal ?? '?'} items`;
    } else current = 'between passes';
  }
  return { running, step: running.at(-1) ?? null, current };
}

// HEAD's commit, and, for each pass with a seen-through commit, the commits and changed lines since it, measured
// against HEAD now; and the counts of passes whose own run is done and of those settled at HEAD.
async function withHead(root, status) {
  if (!status) return status;
  const head = await runGitText(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => '');
  status.headCommit = head ? { id: head, short: await runGitText(root, ['rev-parse', '--short', head]) } : null;
  await Promise.all(status.passes.map(async (pass) => {
    if (!pass.seenThrough || !head) return;
    const [count, stat] = await Promise.all([
      runGitText(root, ['rev-list', '--count', `${pass.seenThrough.id}..HEAD`]),
      runGitText(root, ['diff', '--shortstat', pass.seenThrough.id, 'HEAD', '--']),
    ]);
    const changed = [...stat.matchAll(/(\d+) (?:insertion|deletion)/gu)].reduce((total, [, n]) => total + Number(n), 0);
    pass.behindBy = { commits: Number(count), lines: changed };
  }));
  status.counts = {
    passes: status.passes.length,
    fullRunDone: status.passes.filter(({ fullRunDone }) => fullRunDone).length,
    settledAtHead: status.passes.filter(({ seenThrough }) => head && seenThrough?.id === head).length,
  };
  return status;
}

// A pass-end ends a run of the kind it names that is open, or is refused, naming the runs that are.
function checkedEnd(status, event) {
  const pass = status.passes.find(({ id }) => id === event.pass);
  if (openRunOf(pass, event.runKind)) return;
  const open = pass.runs.filter(({ endedAt }) => endedAt === null).map(({ kind }) => `its ${kind} run`);
  invalid(`${event.pass} has no ${event.runKind} run open to end; ${open.length ? `its open run is ${open.join(' and ')}` : 'it has no open run'}. `
    + 'A pass-end names the kind of the run it ends: full, since or catch-up.');
}

// A catch-up runs a finished pass again over other passes' changes since its seen-through commit, never over its own
// fixes, which its run's one review of its diffs checks: a pass that has not settled, or has nothing else to see, is
// refused.
async function checkedCatchUps(root, status, passes) {
  const head = await runGitText(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => '');
  for (const id of passes) {
    const { seenThrough } = status.passes.find((pass) => pass.id === id);
    if (!seenThrough) invalid(`${id} has not settled yet: a catch-up runs again only a pass that has, from its seen-through commit.`);
    const nothing = (why) => invalid(`${id} has nothing to catch up on: ${why}. A catch-up runs a pass again only over other `
      + 'passes\' changes, never its own, which its run\'s review of its diffs checks.');
    if (seenThrough.id === head) nothing(`its seen-through commit ${seenThrough.short} is HEAD`);
    const own = new Set(status.changes.filter((change) => change.pass === id).map(({ commit }) => commit.id));
    const since = (await runGitText(root, ['rev-list', `${seenThrough.id}..HEAD`])).split('\n').filter(Boolean);
    if (since.every((commit) => own.has(commit))) nothing(`every commit since its seen-through commit ${seenThrough.short} is its own fix`);
  }
}

function checkedRun(run) {
  if (!RUNS.includes(run)) invalid(`${JSON.stringify(run)} is not a run; use ${MASTER_PASS.task} or a pass id.`);
  return run;
}

/**
 * Logs one step of a pass's or a Master pass's run: the event is checked, given its time and number, appended to the
 * run's events file, and the run's status is folded again from every event and written whole, both in Git's own
 * directory. A `start` event begins the run's files afresh. Returns the event as stored and the status.
 */
export async function logPassRunEvent({ projectRoot, rootMode = 'repository', run, event, now = new Date() } = {}) {
  checkedRun(run);
  checkedEvent(event);
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Pass run log' });
  const files = await runFiles(root, run);
  const previous = event.kind === 'start' ? [] : await readEvents(files.events);
  if (event.kind !== 'start' && previous.length === 0) invalid(`The ${run} run has no start event yet; log start first.`);
  if (event.kind !== 'start') {
    const before = foldPassRunEvents(run, previous);
    const ran = before.passes.map(({ id }) => id);
    if (event.kind === 'items-total' && !before.passes.find(({ id }) => id === event.pass)?.runs.length) {
      invalid(`${event.pass} has no run yet; log its pass-start first.`);
    }
    for (const name of [event.pass, ...(event.passes ?? []), event.after].filter(Boolean)) {
      if (!ran.includes(name)) invalid(`${name} is not a pass of this run; its passes are ${ran.join(', ')}.`);
    }
    if (event.kind === 'pass-end') checkedEnd(before, event);
    if (event.kind === 'catch-up-start') await checkedCatchUps(root, before, event.passes);
  }
  const at = now.toISOString().replace(/\.\d{3}Z$/u, 'Z');
  const stored = await storedEvent(root, event, previous.length + 1, at);
  const status = foldPassRunEvents(run, [...previous, stored]);
  await mkdir(files.folder, { recursive: true });
  const line = `${JSON.stringify(stored)}\n`;
  if (event.kind === 'start') await writeFileAtomic(files.events, line);
  else await appendFile(files.events, line);
  await writeFileAtomic(files.status, `${JSON.stringify(await withHead(root, status), null, 2)}\n`);
  return { event: stored, status };
}

const CHECKLIST_ITEM = /^\s*- \[([ ~xX])\] (.+)$/u;
const MARKS = { ' ': 'to-do', '~': 'built', x: 'done', X: 'done' };

// A pass's checklist, read from its checklist file in the run's folder: each item's text and mark, and how many of all
// are done; null where the pass has no such file, as when its checklist is the host's own plan.
async function passChecklist(folder, pass) {
  let text;
  try { text = await readFile(path.join(folder, `${pass}.md`), 'utf8'); } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  const items = text.split('\n').map((line) => CHECKLIST_ITEM.exec(line)).filter(Boolean)
    .map(([, mark, item]) => ({ text: item.trim(), mark: MARKS[mark], done: MARKS[mark] === 'done' }));
  // Its `Deep run:` request, so a host tells a run going on now from the one before, whose ticks the file still holds
  // until the next run rewrites it.
  const request = /^\s*Deep run: (.+)$/mu.exec(text)?.[1].trim() ?? null;
  return { request, items, done: items.filter(({ done }) => done).length, total: items.length };
}

/**
 * A run's status as a host reads it, or a status whose state is none where the run has never been logged, with each
 * pass's checklist (a single pass's run, its own) read from the checklist files, which stay the source.
 */
export async function inspectProjectPassRun({ projectRoot, rootMode = 'repository', run = MASTER_PASS.task } = {}) {
  checkedRun(run);
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Pass run' });
  const files = await runFiles(root, run);
  // Folded again from the events and measured against HEAD now, so a status read later never shows a stale
  // `behindBy`, and a status written by an older Genesis gains every field.
  const events = await readEvents(files.events);
  const status = events.length
    ? await withHead(root, foldPassRunEvents(run, events))
    : { schema: PASS_RUN_SCHEMA, run, state: 'none' };
  await Promise.all((status.passes ?? []).map(async (pass) => { pass.checklist = await passChecklist(files.folder, pass.id); }));
  if (run !== MASTER_PASS.task) status.checklist = await passChecklist(files.folder, run);
  return status;
}
