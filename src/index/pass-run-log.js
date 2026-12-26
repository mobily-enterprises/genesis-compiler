import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { MASTER_PASS, PASSES } from './passes.js';
import { runGitText } from './process.js';
import { appendRegularFile, readRegularFile, writeFileAtomic } from './utils.js';

/** The schema of a pass run's status, which a host reads instead of the Markdown ledger. */
export const PASS_RUN_SCHEMA = 'genesis.pass-run.v1';

const RUNS = [MASTER_PASS.task, ...PASSES.map(({ task }) => task)];
const TITLES = new Map([[MASTER_PASS.task, MASTER_PASS.title], ...PASSES.map(({ task, title }) => [task, title])]);
// A Master pass has no catch-ups (24 Dec 2026, the owner's decision): a run is a pass's whole run or its run since a
// commit. A run an earlier Genesis logged as a catch-up still folds as the run it was.
const RUN_KINDS = ['full', 'since'];
const ENDS = ['finished', 'stopped'];
// The events whose status write measures each pass's `behindBy`. Every other step, `item-done` above all, logged once
// per file a pass reads, writes it null: a reader takes it from `inspect run`, which measures it on each read.
const MEASURED = new Set(['settled', 'pass-end', 'end']);

// What each event kind holds beside `kind`, `pass` (where marked) and an optional `message`: each field's type, and a
// trailing `?` for one that may be left out.
const EVENTS = {
  start: { request: 'string', startCommit: 'commit', passes: 'passes', 'recorded?': 'recorded' },
  'pass-start': { pass: 'pass', runKind: 'runKind', from: 'commit?', 'itemsTotal?': 'count' },
  'items-total': { pass: 'pass', itemsTotal: 'count' },
  'item-done': { pass: 'pass', item: 'string' },
  finding: { pass: 'pass', item: 'string', summary: 'string' },
  fix: { pass: 'pass', commit: 'commit', subject: 'string', files: 'files' },
  'pass-end': { pass: 'pass', runKind: 'runKind', to: 'commit', itemsTotal: 'count', itemsDone: 'count', 'tests?': 'tests' },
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
  // Its own kinds only: `toString` or `__proto__` is no kind, whatever every object inherits.
  const spec = Object.hasOwn(EVENTS, event.kind) ? EVENTS[event.kind] : null;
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
  try { text = await readRegularFile(file); } catch (error) {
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
    switch (event.kind) {
      case 'pass-start':
        pass.state = 'running';
        pass.runs.push({
          kind: event.runKind, from: event.from ?? null, to: null, startedAt: event.at,
          endedAt: null, itemsTotal: event.itemsTotal ?? null, itemsDone: 0, findings: 0, fixes: 0, commits: [], files: [], tests: null,
        });
        status.state = 'running';
        break;
      case 'items-total':
        if (current) current.itemsTotal = event.itemsTotal;
        break;
      case 'item-done':
        if (current) current.itemsDone += 1;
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
        status.changes.push({ commit: event.commit, subject: event.subject, pass: event.pass,
          run: pass.runs.length - 1, files: event.files.map((file) => ({ ...file })) });
        break;
      case 'pass-end': {
        // The open run of the kind it names, never simply the latest: one run may end while another is open.
        const ended = openRunOf(pass, event.runKind);
        if (ended) Object.assign(ended, { to: event.to, endedAt: event.at, itemsTotal: event.itemsTotal,
          itemsDone: event.itemsDone, tests: event.tests ?? null });
        if (RUN_KINDS.includes(event.runKind)) pass.fullRunDone = true;
        break;
      }
      case 'settled':
        pass.state = 'settled';
        pass.seenThrough = event.seenThrough;
        // Settling ends the pass's runs, logged or not.
        for (const run of pass.runs) if (run.endedAt === null) run.endedAt = event.at;
        break;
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
        // Events this Genesis no longer logs, such as an earlier Genesis's catch-up rounds, leave the status as it is.
        break;
    }
  }
  if (status) Object.assign(status, derived(status));
  return status;
}

// What a reader needs at a glance, derived from the passes: the runs going on now,
// `step`, the latest of them, kept for older readers, and `current`, one plain sentence saying where the run stands.
function derived(status) {
  const running = status.passes.flatMap((pass) => pass.runs.filter(({ endedAt }) => endedAt === null)
    .map(({ kind, startedAt }) => ({ pass: pass.id, kind, startedAt })))
    .sort((a, b) => (a.startedAt < b.startedAt ? -1 : 1))
    .map(({ startedAt, ...run }) => run);
  const title = (id) => TITLES.get(id);
  let current;
  if (status.state === 'waiting-for-person') current = 'waiting for the person';
  else if (['finished', 'stopped'].includes(status.state)) current = status.state;
  else {
    const run = running.at(-1);
    if (run) {
      const index = status.passes.findIndex(({ id }) => id === run.pass);
      const { itemsDone, itemsTotal } = status.passes[index].runs.at(-1);
      current = `pass ${index + 1} of ${status.passes.length}: ${title(run.pass)}, ${itemsDone} of ${itemsTotal ?? '?'} items`;
    } else current = 'between passes';
  }
  return { running, step: running.at(-1) ?? null, current };
}

// HEAD's commit, and, for each pass with a seen-through commit, the commits and changed lines since it, measured
// against HEAD now, once for each distinct commit: passes that found nothing settle where the one before them did; and
// the counts of passes whose own run is done and of those settled at HEAD. Without `measure`, `behindBy` stays null.
async function withHead(root, status, { measure = true } = {}) {
  if (!status) return status;
  const head = await runGitText(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']).catch(() => '');
  status.headCommit = head ? { id: head, short: await runGitText(root, ['rev-parse', '--short', head]) } : null;
  const behind = new Map();
  const behindBy = (commit) => {
    if (!behind.has(commit)) {
      behind.set(commit, Promise.all([
        runGitText(root, ['rev-list', '--count', `${commit}..HEAD`]),
        // The files' own lines, through no diff program or textconv filter the repository names.
        runGitText(root, ['diff', '--shortstat', '--no-ext-diff', '--no-textconv', commit, 'HEAD', '--']),
      ]).then(([count, stat]) => ({
        commits: Number(count),
        lines: [...stat.matchAll(/(\d+) (?:insertion|deletion)/gu)].reduce((total, [, n]) => total + Number(n), 0),
      })));
    }
    return behind.get(commit);
  };
  await Promise.all(status.passes.map(async (pass) => {
    if (!measure || !pass.seenThrough || !head) return;
    pass.behindBy = { ...await behindBy(pass.seenThrough.id) };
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
    + 'A pass-end names the kind of the run it ends: full or since.');
}

function checkedRun(run) {
  if (!RUNS.includes(run)) invalid(`${JSON.stringify(run)} is not a run; use ${MASTER_PASS.task} or a pass id.`);
  return run;
}

/**
 * Logs one step of a pass's or a Master pass's run: the event is checked, given its time and number, appended to the
 * run's events file, and the run's status is folded again from every event and written whole, both in Git's own
 * directory, each pass's `behindBy` measured only on `settled`, `pass-end` and `end`. A `start` event begins the run's
 * files afresh. Returns the event as stored and the status.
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
    for (const name of [event.pass, ...(event.passes ?? [])].filter(Boolean)) {
      if (!ran.includes(name)) invalid(`${name} is not a pass of this run; its passes are ${ran.join(', ')}.`);
    }
    if (event.kind === 'pass-end') checkedEnd(before, event);
  }
  const at = now.toISOString().replace(/\.\d{3}Z$/u, 'Z');
  const stored = await storedEvent(root, event, previous.length + 1, at);
  const status = foldPassRunEvents(run, [...previous, stored]);
  await mkdir(files.folder, { recursive: true });
  const line = `${JSON.stringify(stored)}\n`;
  if (event.kind === 'start') await writeFileAtomic(files.events, line);
  else await appendRegularFile(files.events, line);
  await writeFileAtomic(files.status, `${JSON.stringify(await withHead(root, status, { measure: MEASURED.has(event.kind) }), null, 2)}\n`);
  return { event: stored, status };
}

const CHECKLIST_ITEM = /^\s*- \[([ ~xX])\] (.+)$/u;
const MARKS = { ' ': 'to-do', '~': 'built', x: 'done', X: 'done' };

// A pass's checklist, read from its checklist file in the run's folder: each item's text and mark, and how many of all
// are done; null where the pass has no such file, as when its checklist is the host's own plan.
async function passChecklist(folder, pass) {
  let text;
  try { text = await readRegularFile(path.join(folder, `${pass}.md`)); } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
  const items = text.split('\n').map((line) => CHECKLIST_ITEM.exec(line)).filter(Boolean)
    .map(([, mark, item]) => ({ text: item.trim(), mark: MARKS[mark], done: MARKS[mark] === 'done' }));
  // Its request (`Request: `, or `Deep run: ` as Genesis wrote it before its ledger), so a host tells a run going on now
  // from the one before, whose ticks the file still holds until the next run rewrites it.
  const request = /^\s*(?:Request|Deep run): (.+)$/mu.exec(text)?.[1].trim() ?? null;
  return { request, items, done: items.filter(({ done }) => done).length, total: items.length };
}

/**
 * A run's status folded from its logged events alone, or null where the run has never been logged: no Git process
 * beyond finding the run's files, no `behindBy` and no checklists, for a reader that needs only the run's state, its
 * passes and their seen-through commits, at the same cost whatever the number of passes.
 */
export async function loggedPassRun({ projectRoot, rootMode = 'repository', run = MASTER_PASS.task } = {}) {
  checkedRun(run);
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Pass run' });
  const events = await readEvents((await runFiles(root, run)).events);
  return events.length ? foldPassRunEvents(run, events) : null;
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
