import { readdir } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { rewrittenCommit } from './pass-record.js';
import { MASTER_PASS, PASSES } from './passes.js';
import { gitOrEmpty, runGitText } from './process.js';
import { codebaseHash } from './project-state.js';
import { appendRegularFile, readRegularFile, refuseLinkedFolders, writeFileAtomic } from './utils.js';

// A pass's one state, kept by Genesis whether a person, an agent or a host drives it: in the folder the caller names
// (`--state-dir`), else GENESIS_PASS_STATE_DIR, else `genesis/passes` in Git's own directory for the worktree, never
// tracked. `<root>/<pass>/run/` is the pass's open run, at most one, `<root>/<pass>/done/<runId>/` each run that
// finished or was abandoned, moved there whole, and `<root>/queue.json` the queue. Lines are appended whole to the
// `.tsv` and `.jsonl` files, and `.json` files replaced by rename; `run.json` is written last at start, so a folder
// without it holds no run. Each file is read and appended to only as a regular file: an agent can write this folder,
// and a FIFO there would hang the command, a link lead its reads and appends elsewhere.

export const PASS_SCHEMA = 'genesis.pass.v2';
export const PASS_QUEUE_SCHEMA = 'genesis.pass-queue.v1';

/**
 * The steps of a pass, in order, by the marker each writes. The whole Verification is no step: it runs only when the
 * person asks for it, and finish records whether it held.
 */
export const PASS_STEPS = Object.freeze([
  { step: 'started', name: 'Start' },
  { step: 'read', name: 'Read every file' },
  { step: 'reviewed', name: 'Review' },
  { step: 'finished', name: 'Finish' },
]);

/** The command prompts and refusals name: `genesis pass`, or the one a host gives in GENESIS_PASS_COMMAND. */
export function passCommandName(environment = process.env) {
  return environment.GENESIS_PASS_COMMAND?.trim() || 'genesis pass';
}

/**
 * The host that runs passes, as GENESIS_PASS_HOST names it, or null when the agent runs a pass's every step itself.
 * Under a host the host starts each run, runs the review and the final check, and finishes it; the agent reads, ticks,
 * adds, leaves out and records findings.
 */
export function passHostName(environment = process.env) {
  return environment.GENESIS_PASS_HOST?.trim() || null;
}

/**
 * A refusal: the command changes nothing and says why. The CLI answers it with exit 2 and `{ ok: false, code,
 * message }`.
 */
export function refuse(code, message, details = undefined) {
  const error = new GenesisError(code, message, details);
  error.refused = true;
  throw error;
}

/** The pass a command names, by id; refused when this Genesis has none such. */
export function passById(id) {
  const pass = PASSES.find(({ task }) => task === id);
  if (!pass) refuse('PASS_UNKNOWN', `${JSON.stringify(id)} is not a pass; use one of ${PASSES.map(({ task }) => task).join(', ')}.`);
  return pass;
}

/** The Master order of `passes`; passes it does not name follow, in the order given. */
export function masterOrdered(passes) {
  const order = MASTER_PASS.order;
  return [...passes.filter((id) => order.includes(id)).sort((a, b) => order.indexOf(a) - order.indexOf(b)),
    ...passes.filter((id) => !order.includes(id))];
}

/**
 * The project's root and the pass state's root folder.
 * @returns {Promise<{ root: string, stateRoot: string }>}
 */
export async function passContext({ projectRoot, rootMode = 'repository', stateDir = null, environment = process.env } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Pass' });
  const named = stateDir ?? (environment.GENESIS_PASS_STATE_DIR || null);
  const stateRoot = named
    ? path.resolve(named)
    : path.resolve(root, await runGitText(root, ['rev-parse', '--git-path', 'genesis/passes']));
  return { root, stateRoot };
}

export const runFolder = (stateRoot, pass) => path.join(stateRoot, pass, 'run');
export const doneFolder = (stateRoot, pass, runId) => path.join(stateRoot, pass, 'done', runId);

/**
 * Refused PASS_STATE_INVALID when the pass's folder, its run folder or its done folder is a link: each append opens its
 * file without following a link, but a linked folder above it would still lead every write, and finish's or abandon's
 * move, where it points. The state root itself may be a link, as a folder named with `--state-dir` may be.
 */
export async function refuseLinkedRun(stateRoot, pass) {
  try {
    for (const folder of [runFolder(stateRoot, pass), path.join(stateRoot, pass, 'done')]) {
      await refuseLinkedFolders(path.join(stateRoot, pass), folder, 'PASS_STATE_INVALID');
    }
  } catch (error) {
    if (error?.code === 'PASS_STATE_INVALID') error.refused = true;
    throw error;
  }
}

async function readText(file) {
  try { return await readRegularFile(file); } catch (error) {
    if (error?.code === 'ENOENT') return null;
    throw error;
  }
}

export async function readJson(file) {
  const text = await readText(file);
  return text === null ? null : JSON.parse(text);
}

export const writeJson = (file, value) => writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);

// A field of a `.tsv` line, with its tab, newline, carriage return and backslash escaped, and back.
const escapeField = (value) => String(value ?? '').replace(/[\\\t\n\r]/gu, (character) => ({ '\\': '\\\\', '\t': '\\t', '\n': '\\n', '\r': '\\r' })[character]);
const unescapeField = (value) => value.replace(/\\([\\tnr])/gu, (_, character) => ({ '\\': '\\', t: '\t', n: '\n', r: '\r' })[character]);

/** Appends whole lines to a file in one write, opened to append, so concurrent writers never interleave a line. */
export async function appendLines(file, lines) {
  if (lines.length === 0) return;
  await appendRegularFile(file, lines.map((line) => `${line}\n`).join(''));
}

export const tsvLine = (fields) => fields.map(escapeField).join('\t');

// A file's whole lines: a last line a writer is still writing, with no newline yet, is not one.
async function wholeLines(file) {
  const text = await readText(file);
  if (!text) return [];
  return text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean);
}

const tsvRows = async (file) => (await wholeLines(file)).map((line) => line.split('\t').map(unescapeField));
const jsonRows = async (file) => (await wholeLines(file)).map((line) => JSON.parse(line));

/** The ledger: each path's state (`unread`, `left-out` or `waiting`) and info, the last line for a path winning. */
export async function readLedger(folder) {
  const ledger = new Map();
  for (const [file, state, info = ''] of await tsvRows(path.join(folder, 'ledger.tsv'))) ledger.set(file, { state, info });
  return ledger;
}

export const appendLedger = (folder, rows) => appendLines(path.join(folder, 'ledger.tsv'), rows.map(({ path: file, state, info }) => tsvLine([file, state, info])));

/** Each ticked path's first tick: when, by whom, and the file's Git blob id then. */
export async function readTicks(folder) {
  const ticks = new Map();
  for (const [file, at, by, blob] of await tsvRows(path.join(folder, 'ticks.tsv'))) if (!ticks.has(file)) ticks.set(file, { at, by, blob });
  return ticks;
}

export const appendTicks = (folder, rows) => appendLines(path.join(folder, 'ticks.tsv'), rows.map(({ path: file, at, by, blob }) => tsvLine([file, at, by, blob])));

/** The findings, numbered by their order in the file, so two recorded at once are both kept. */
export async function readFindings(folder) {
  return (await jsonRows(path.join(folder, 'findings.jsonl'))).map((finding, index) => ({ ...finding, n: index + 1 }));
}

export const appendFinding = (folder, finding) => appendLines(path.join(folder, 'findings.jsonl'), [JSON.stringify(finding)]);

export const readSteps = (folder) => jsonRows(path.join(folder, 'steps.jsonl'));

const OPEN_WHEN_REPLACED = 'open when Genesis 1.12.0 removed fix proofs';

// A run stored before Genesis 1.12.0 (`genesis.pass.v1`), converted once: a proven finding is fixed in its proof's
// commit, a dismissed one not fixed with its reason, an open one not fixed; the `fixed` marker goes. run.json is
// written last, so an interrupted conversion runs again.
async function convertRun(folder, run) {
  // A run before 1.12.0 rewrote a finding by appending it again under its number: the last line for a number wins.
  const latest = new Map((await jsonRows(path.join(folder, 'findings.jsonl'))).map((finding) => [finding.n, finding]));
  const findings = [...latest.values()].map(({ n, summary, state, proof, reason }) => (
    state === 'proven' && proof?.commit ? { n, summary, state: 'fixed', commit: proof.commit }
      : { n, summary, state: 'not-fixed', reason: state === 'dismissed' ? reason : OPEN_WHEN_REPLACED }));
  const steps = (await readSteps(folder)).filter(({ step }) => step !== 'fixed');
  const lines = (rows) => rows.map((row) => `${JSON.stringify(row)}\n`).join('');
  await writeFileAtomic(path.join(folder, 'findings.jsonl'), lines(findings));
  await writeFileAtomic(path.join(folder, 'steps.jsonl'), lines(steps));
  const converted = { ...run, schema: PASS_SCHEMA };
  await writeJson(path.join(folder, 'run.json'), converted);
  return converted;
}

export const appendStep = (folder, step, by, evidence = {}, now = new Date()) => appendLines(
  path.join(folder, 'steps.jsonl'),
  [JSON.stringify({ step, at: now.toISOString(), by, evidence })],
);

/** Who a command acts for: `agent` by default, `person`, or `host:<name>`. */
export function checkedBy(by = 'agent', allowed = ['agent', 'person']) {
  if (allowed.includes(by) || /^host:[\w.-]+$/u.test(by)) return by;
  return refuse('PASS_BY_INVALID', `--by is ${allowed.join(', ')} or host:<name>, not ${JSON.stringify(by)}.`);
}

// A run's id as start writes it: its pass, then the UTC second it started.
const RUN_STARTED = /^\d{8}T\d{6}Z$/u;

/**
 * A pass's open run, or null; refused PASS_STATE_INVALID when its run.json names another pass, one this Genesis has
 * none of, or an id start never writes, since finish and abandon move the run to a folder named by both.
 */
export async function readRun(stateRoot, pass) {
  const file = path.join(runFolder(stateRoot, pass), 'run.json');
  const run = await readJson(file);
  if (run === null) return null;
  if (run?.pass !== pass || !PASSES.some(({ task }) => task === pass) || typeof run.runId !== 'string'
    || !run.runId.startsWith(`${pass}-`) || !RUN_STARTED.test(run.runId.slice(pass.length + 1))) {
    refuse('PASS_STATE_INVALID', `${file} is not a run Genesis started: its pass must be ${JSON.stringify(pass)}, the folder it is in, and its runId <pass>-<YYYYMMDD>T<HHMMSS>Z; remove ${path.dirname(file)} to start the pass again.`);
  }
  return run.schema === 'genesis.pass.v1' ? convertRun(path.dirname(file), run) : run;
}

/** Every open run, the latest start first. */
export async function openRuns(stateRoot) {
  const entries = await readdir(stateRoot, { withFileTypes: true }).catch((error) => {
    if (error?.code === 'ENOENT') return [];
    throw error;
  });
  const runs = (await Promise.all(entries.filter((entry) => entry.isDirectory()).map((entry) => readRun(stateRoot, entry.name))))
    .filter(Boolean);
  return runs.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
}

export const readQueue = (stateRoot) => readJson(path.join(stateRoot, 'queue.json'));
export const writeQueue = (stateRoot, queue) => writeJson(path.join(stateRoot, 'queue.json'), queue);

/**
 * The run a command acts on: the named pass's open run, or with none named the open run, the queue's running item's
 * first. Refused PASS_NO_RUN when there is none, PASS_STATE_INVALID when its folder is reached through a link.
 * @returns {Promise<{ run: object, folder: string }>}
 */
export async function openRun(stateRoot, pass = null) {
  let run;
  if (pass) {
    passById(pass);
    run = await readRun(stateRoot, pass);
  } else {
    const running = (await readQueue(stateRoot))?.items.find(({ state }) => state === 'running');
    run = (running && await readRun(stateRoot, running.pass)) || (await openRuns(stateRoot))[0];
  }
  if (!run) refuse('PASS_NO_RUN', `${pass ? `The ${pass} pass has` : 'There is'} no open run; start one with \`${passCommandName()} start <pass> --whole\`.`);
  await refuseLinkedRun(stateRoot, run.pass);
  return { run, folder: runFolder(stateRoot, run.pass) };
}

export const headCommit = (root) => gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);

/** Whether Git's tracked files hold no uncommitted change. */
export async function cleanTree(root) {
  return (await runGitText(root, ['status', '--porcelain', '--untracked-files=no'])) === '';
}

/** Genesis's hash of the code as it is now, which a verification is recorded against. */
export const treeHash = (root) => codebaseHash(root);

/** Whether HEAD's history holds `commit`, a full id. */
export async function inHistory(root, commit) {
  return Boolean(commit) && (await gitOrEmpty(root, ['merge-base', commit, 'HEAD'])) === commit;
}

/** A commit in HEAD's history by its full id; refused otherwise. */
export async function historyCommit(root, value, option) {
  const commit = typeof value === 'string' && /^[0-9a-f]{4,64}$|^HEAD$/u.test(value)
    ? await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${value}^{commit}`]) : '';
  if (!commit || !await inHistory(root, commit)) refuse('PASS_COMMIT_INVALID', `${option} ${JSON.stringify(value)} is not a commit in HEAD's history.`);
  return commit;
}

/**
 * The commit the open run's changes start from: its start commit while HEAD's history holds it; otherwise, as Vibe64's
 * Save rewrote it, the commit the Save made of it, or, when the Save folded it together with later work, the saved
 * version the run grew from, so its review never covers fewer changes than the run made. Refused PASS_COMMIT_INVALID
 * when HEAD's history shares neither its tree nor its history.
 */
export async function runStartCommit(root, run) {
  const commit = await rewrittenCommit(root, run.startCommit, { base: true });
  if (!commit) {
    refuse('PASS_COMMIT_INVALID', `The run's start commit ${run.startCommit} is not in HEAD's history, and HEAD's history `
      + `shares neither its tree nor its history; abandon the run with \`${passCommandName()} abandon ${run.pass} --reason "<why>"\` and start it again.`);
  }
  return commit;
}

/** The ledger's counts: every path, those ticked, those left out, those waiting for a person and those unread. */
export function ledgerCounts(ledger, ticks) {
  const counts = { total: ledger.size, ticked: 0, leftOut: [], waiting: [], unread: [] };
  for (const [file, { state, info }] of ledger) {
    if (state === 'left-out') counts.leftOut.push({ path: file, reason: info });
    else if (state === 'waiting') counts.waiting.push({ path: file, reason: info });
    else if (ticks.has(file)) counts.ticked += 1;
    else counts.unread.push(file);
  }
  return counts;
}

// The latest marker of a step, or null.
const latest = (steps, step) => steps.findLast((entry) => entry.step === step) ?? null;

/**
 * Which steps hold now, each checked against the state as it is, never only its marker: read, while every ledger path
 * is ticked or left out and none waits; reviewed, while it reviewed through HEAD. Each needs the one before it.
 * `missing` names the markers that do not hold, finish's excepted; `current` is the first step that does not hold;
 * `verified`, whether the whole Verification passed on HEAD and the code still has the hash it passed with.
 */
export async function passSteps(root, folder, { ledger, ticks, findings, steps, head = null, tree = null } = {}) {
  const [l, t, f, s] = await Promise.all([
    ledger ?? readLedger(folder), ticks ?? readTicks(folder), findings ?? readFindings(folder), steps ?? readSteps(folder),
  ]);
  const now = { head: head ?? await headCommit(root), tree };
  const counts = ledgerCounts(l, t);
  const reviewed = latest(s, 'reviewed');
  const verified = latest(s, 'verified');
  const verifiedHolds = async () => {
    if (!verified || verified.evidence.head !== now.head || verified.evidence.exit !== 0) return false;
    now.tree ??= await treeHash(root);
    return verified.evidence.tree === now.tree;
  };
  const checks = {
    started: () => Boolean(latest(s, 'started')),
    read: () => Boolean(latest(s, 'read')) && counts.unread.length === 0 && counts.waiting.length === 0,
    reviewed: () => Boolean(reviewed) && reviewed.evidence.through === now.head,
    finished: () => Boolean(latest(s, 'finished')),
  };
  const holds = {};
  let before = true;
  for (const { step } of PASS_STEPS) {
    holds[step] = before && await checks[step]();
    before = holds[step];
  }
  const index = PASS_STEPS.findIndex(({ step }) => !holds[step]);
  const current = index === -1 ? null : { n: index + 1, of: PASS_STEPS.length, name: PASS_STEPS[index].name };
  const missing = PASS_STEPS.slice(0, -1).filter(({ step }) => !holds[step]).map(({ step }) => step);
  return { holds, current, missing, counts, verified: await verifiedHolds(), steps: s, findings: f, head: now.head, tree: now.tree };
}

/** Writes the read marker once every ledger path is ticked or left out and none waits, when it does not hold yet. */
export async function settleRead(root, folder, by) {
  const state = await passSteps(root, folder);
  if (state.holds.started && !state.holds.read && state.counts.unread.length === 0 && state.counts.waiting.length === 0) {
    await appendStep(folder, 'read', by, { files: state.counts.total });
  }
}

/**
 * A pass's status: its open run, the step it is at, the markers written, its ledger's counts with the first 50 unread
 * paths, its findings and the queue. With no pass named, the open run, the queue's running item first; with none,
 * `{ run: null, queue }`.
 */
export async function passStatus({ pass = null, ...options } = {}) {
  const { root, stateRoot } = await passContext(options);
  const queue = await readQueue(stateRoot);
  let opened;
  try { opened = await openRun(stateRoot, pass); } catch (error) {
    if (error.code === 'PASS_NO_RUN') return { run: null, queue, command: passCommandName() };
    throw error;
  }
  const { run, folder } = opened;
  const state = await passSteps(root, folder);
  return {
    run,
    step: state.current,
    verified: state.verified,
    steps: state.steps,
    ledger: {
      total: state.counts.total,
      ticked: state.counts.ticked,
      leftOut: state.counts.leftOut,
      waiting: state.counts.waiting,
      unread: state.counts.unread.slice(0, 50),
      unreadCount: state.counts.unread.length,
    },
    findings: state.findings,
    head: state.head,
    tree: state.tree ?? await treeHash(root),
    queue,
    command: passCommandName(),
  };
}
