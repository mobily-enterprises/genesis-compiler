import path from 'node:path';

import { fail } from './errors.js';
import { inspectionRoot } from './git.js';
import { MASTER_PASS, PASSES } from './passes.js';
import { GIT_SAFETY_CONFIG, gitOrEmpty, runGitText, runProcess } from './process.js';
import { inspectProjectFormatAtRoot } from './project-format.js';
import { readRegularFile, stableJson, writeFileAtomic } from './utils.js';

// When each pass was last finished, committed with the project so every clone and host sees the same record:
// `genesis/passes.json`, `{ "<pass id>": { "commit": "<full id>", "lastRun": "<UTC time>" } }`, and the Master pass's
// with the passes it ran, `"master-pass": { "commit", "lastRun", "passes": ["<pass id>", ...] }`. `commit` is the
// commit the pass was done at, which its next run since its last one counts from. Vibe64's Save rewrites the commits
// since the last Save into one (same tree, new parent and id), so that commit may leave HEAD's history while what it
// marked is still there: the pass then counts from the commit in HEAD's history that carries its entry.
export const PASS_RECORD_PATH = 'genesis/passes.json';

const PASS_IDS = PASSES.map(({ task }) => task);
const RECORDED_IDS = [...PASS_IDS, MASTER_PASS.task];
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;
// A full SHA-1 or SHA-256 commit id.
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

function invalidRecord(problem) {
  fail('PASS_RECORD_INVALID', `${PASS_RECORD_PATH} ${problem}. It maps pass ids to { "commit": <full commit id>, "lastRun": <UTC time such as 2026-01-31T09:30:00Z>, "verified": <the commit the whole Verification passed at, or null> }, and ${MASTER_PASS.task} to the same with "passes": [<pass id>, ...]; fix or remove the entry.`, { path: PASS_RECORD_PATH });
}

// The passes a Master pass ran: pass ids this Genesis has, each once, at least one.
const passList = (value) => Array.isArray(value) && value.length > 0 && new Set(value).size === value.length
  && value.every((id) => PASS_IDS.includes(id));

// A pass a person marked as not belonging to the project: the reason and when it was decided, and nothing else.
const notApplicableEntry = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === 2 && typeof value.notApplicable === 'string' && value.notApplicable.trim() !== ''
  && typeof value.decidedAt === 'string' && UTC_TIME.test(value.decidedAt) && !Number.isNaN(Date.parse(value.decidedAt));

// An entry's keys: a pass's, `verified` being the commit the whole Verification passed at or null (an entry recorded
// by 1.12.0 has none: it never says), and `base`, the commit its run started from, which `pass finish` records (so the
// run's own review covered base..commit), or its not-applicable mark; the Master pass's, with the passes it ran.
function validEntry(id, value) {
  if (id !== MASTER_PASS.task && Object.hasOwn(value ?? {}, 'notApplicable')) return notApplicableEntry(value);
  const keys = id === MASTER_PASS.task ? [['commit', 'lastRun', 'passes']]
    : [['commit', 'lastRun'], ['commit', 'lastRun', 'verified'], ['commit', 'lastRun', 'verified', 'base']];
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && keys.some((set) => Object.keys(value).length === set.length && set.every((key) => Object.hasOwn(value, key)))
    && (!Object.hasOwn(value, 'base') || (typeof value.base === 'string' && COMMIT_ID.test(value.base)))
    && (!Object.hasOwn(value, 'verified') || value.verified === null || (typeof value.verified === 'string' && COMMIT_ID.test(value.verified)))
    && typeof value.commit === 'string' && COMMIT_ID.test(value.commit)
    && typeof value.lastRun === 'string' && UTC_TIME.test(value.lastRun) && !Number.isNaN(Date.parse(value.lastRun))
    && (id !== MASTER_PASS.task || passList(value.passes));
}

// A record file's object, or {} when it is missing.
async function readRecordFile(root, file) {
  let source;
  try {
    source = await readRegularFile(path.join(root, file));
  } catch (error) {
    if (error?.code === 'ENOENT') return {};
    throw error;
  }
  let record;
  try {
    record = JSON.parse(source);
  } catch (error) {
    fail('PASS_RECORD_INVALID', `${file} is not JSON (${error.message}); fix or remove it.`, { path: file });
  }
  if (record === null || typeof record !== 'object' || Array.isArray(record)) fail('PASS_RECORD_INVALID', `${file} is not a JSON object; fix or remove it.`, { path: file });
  return record;
}

/**
 * The project's pass record: each recorded pass id with its entry. A missing file records none.
 * @returns {Promise<{ record: object }>}
 */
export async function inspectPassRecord(root) {
  const record = await readRecordFile(root, PASS_RECORD_PATH);
  for (const [id, value] of Object.entries(record)) {
    if (!RECORDED_IDS.includes(id)) invalidRecord(`records ${JSON.stringify(id)}, which is not a pass`);
    if (!validEntry(id, value)) invalidRecord(`records ${JSON.stringify(value)} for ${id}`);
  }
  return { record };
}

/**
 * Marks `pass` as not belonging to the project, with the person's `reason`, or, with `reason` null, removes the mark.
 * Only a person decides it. The record file is written and left for the caller to commit.
 * @returns {Promise<{ pass: string, notApplicable: { reason: string, decidedAt: string } | null, changedFiles: string[] }>}
 */
export async function setPassApplicability({ projectRoot, rootMode = 'repository', pass, reason = null, now = new Date() } = {}) {
  if (!PASS_IDS.includes(pass)) fail('PASS_RECORD_PASSES_INVALID', `Name one pass, one of ${PASS_IDS.join(', ')}.`);
  const why = typeof reason === 'string' ? reason.trim() : reason;
  if (why === '') fail('PASS_RECORD_REASON_REQUIRED', `Say why ${pass} does not belong to this project: --reason "<why>".`);
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Pass record' });
  const { record } = await inspectPassRecord(root);
  const mark = why === null ? null : { notApplicable: why, decidedAt: now.toISOString().replace(/\.\d{3}Z$/u, 'Z') };
  if (!mark && !record[pass]?.notApplicable) return { pass, notApplicable: null, changedFiles: [] };
  const next = { ...record };
  if (mark) next[pass] = mark;
  else delete next[pass];
  await writeFileAtomic(path.join(root, PASS_RECORD_PATH), stableJson(next));
  return { pass, notApplicable: mark && { reason: mark.notApplicable, decidedAt: mark.decidedAt }, changedFiles: [PASS_RECORD_PATH] };
}

/**
 * Records `passes` finished now, at `at` (a commit a Save rewrote stands for the commit the Save made of it), else
 * HEAD; with `master`, records only the Master pass that ran them, each of which its own finish recorded. With
 * `commitRecord` Genesis commits the record file, and only it, as the person would.
 * @returns the passes recorded, their time, `commit`, `committed` (the commit Genesis made, or null) and the files
 * changed
 */
export async function recordProjectPassDone({ projectRoot, passes = [], master = false, at = null, verified = null, base = null, commitRecord = false, now = new Date(), rootMode = 'repository' } = {}) {
  if (!passList(passes)) {
    fail('PASS_RECORD_PASSES_INVALID', `Name each pass to record once, one or more of ${PASS_IDS.join(', ')}.`);
  }
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Pass record' });
  const format = await inspectProjectFormatAtRoot(root);
  if (format.status !== 'current') {
    fail('PASS_RECORD_PROJECT_REQUIRED', `Passes are recorded in a current Genesis project; this one is ${format.status} (next action: ${format.action}).`);
  }
  const commit = at === null ? await headCommit(root) : await atCommit(root, at);
  if (!commit) fail('PASS_RECORD_COMMIT_INVALID', 'A pass is recorded at a commit, and this repository has none yet; commit the work first.');
  const { record } = await inspectPassRecord(root);
  const lastRun = now.toISOString().replace(/\.\d{3}Z$/u, 'Z');
  const ran = master ? MASTER_PASS.order.filter((id) => passes.includes(id)) : passes;
  const entries = master ? { [MASTER_PASS.task]: { commit, lastRun, passes: ran } } : Object.fromEntries(ran.map((id) => [id, { commit, lastRun, verified, ...(base ? { base } : {}) }]));
  await writeFileAtomic(path.join(root, PASS_RECORD_PATH), stableJson({ ...record, ...entries }));
  const recorded = Object.keys(entries);
  const changedFiles = [PASS_RECORD_PATH];
  const committed = commitRecord ? await commitPassRecord(root, recorded, commit, master ? undefined : verified, changedFiles) : null;
  return { status: 'recorded', recorded, lastRun, commit, committed, changedFiles };
}

// Commits the record files alone, as the person would commit them, whatever else is staged: "Pass finished: <titles>
// at <commit>", the commit the passes count from. The new commit's full id.
async function commitPassRecord(root, recorded, commit, verified, files) {
  const titles = recorded.map((id) => (id === MASTER_PASS.task ? MASTER_PASS : PASSES.find(({ task }) => task === id)).title);
  const short = (id) => runGitText(root, ['rev-parse', '--short', id]);
  // Whether the whole Verification held on the finished code, said honestly; a Master pass's passes each said it.
  const check = verified === undefined ? '' : verified ? ` (verified at ${await short(verified)})` : ' (focused tests only)';
  const message = `Pass finished: ${titles.join(', ')} at ${await short(commit)}${check}`;
  // Genesis's own bookkeeping, which a host makes too: no program the repository's configuration names runs (hooks,
  // fsmonitor, signing), and no Git variable of the caller's environment sends it to another index or repository. The
  // commit is unsigned even where the person signs every commit, as a repository's own configuration could name the
  // signing program; the person's identity and their other global settings still apply.
  // Nor does the commit start Git's automatic maintenance, which detaches and would pack objects while the caller goes on.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !GIT_LOCATION_VARIABLES.has(key)
    && !/^GIT_CONFIG_(?:KEY|VALUE)_\d+$/u.test(key)));
  const git = (args) => runProcess('git', [...GIT_SAFETY_CONFIG, ...NO_AUTO_MAINTENANCE, ...args], { cwd: root, env, code: 'PASS_RECORD_COMMIT_FAILED' });
  await refuseFilteredRecord(root, files);
  await git(['add', '--all', '--', ...files]);
  await git(['commit', '--quiet', '--no-verify', '--message', message, '--only', '--', ...files]);
  return runGitText(root, ['rev-parse', 'HEAD']);
}

// Adding and committing a file runs the clean filter the repository's attributes give it, a program its configuration
// names. Genesis's own JSON needs none, so a record file given a filter is refused before Git runs anything on it.
async function refuseFilteredRecord(root, files) {
  const fields = (await runGitText(root, ['check-attr', '-z', 'filter', '--', ...files])).split('\0');
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const [file, , value] = fields.slice(index, index + 3);
    if (!['unspecified', 'unset', 'set'].includes(value)) {
      fail('PASS_RECORD_COMMIT_FAILED', `${file} has the Git attribute filter=${value}, whose clean program Git would run to commit it; the pass record needs no filter, so remove that attribute for ${file} from the repository's attributes and commit the record again.`, { path: file });
    }
  }
}

const NO_AUTO_MAINTENANCE = ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0'];

// The Git variables that choose which repository, index or objects a command acts on, or add configuration (with
// GIT_CONFIG_KEY_<n> and GIT_CONFIG_VALUE_<n>, which go with GIT_CONFIG_COUNT).
const GIT_LOCATION_VARIABLES = new Set([
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_COMMON_DIR', 'GIT_NAMESPACE', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
]);

// The full id of the commit `--at` names, which HEAD's history must hold, or the commit a Save made of it.
async function atCommit(root, at) {
  const commit = await rewrittenCommit(root, at);
  if (!commit) {
    fail('PASS_RECORD_COMMIT_INVALID', `${JSON.stringify(at)} is not a commit in HEAD's history; name one that is with --at (git log lists them), or leave --at out to record at HEAD.`);
  }
  return commit;
}

/**
 * The commit in HEAD's history that a stored commit id stands for, as Vibe64's Save rewrites the commits since the
 * last Save into one (same tree, new parent and id): the id itself while HEAD's history holds it; otherwise the newest
 * commit of HEAD's first-parent history since the two histories part that has its tree, the commit the Save made of
 * it; otherwise, with `base`, the commit where they part, the saved version it grew from; null when Git has no such
 * commit or HEAD's history shares none of its history. The walk covers only the commits since they part.
 */
export async function rewrittenCommit(root, value, { base = false } = {}) {
  const commit = await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${value}^{commit}`]);
  const parted = commit && await gitOrEmpty(root, ['merge-base', commit, 'HEAD']);
  if (!parted) return null;
  if (parted === commit) return commit;
  const tree = await runGitText(root, ['rev-parse', `${commit}^{tree}`]);
  const same = (await runGitText(root, ['log', '--first-parent', '--format=%H %T', `${parted}..HEAD`])).split('\n')
    .find((line) => line.endsWith(` ${tree}`));
  return same ? same.slice(0, same.indexOf(' ')) : base ? parted : null;
}

/**
 * Where each pass's run since its last one starts, by the commit's short id, with the commits on HEAD since it: the
 * commit its entry names while HEAD's history holds it, else the commit in HEAD's history that carries its entry; null
 * for no entry, or when neither is there. Each distinct commit is looked up once, and the record at HEAD is read once.
 * @param {string} root the project's repository root
 * @param {[string, object | null][]} entries each pass id with its entry, as inspectPassRecord gives it, or null
 * @returns {Promise<Map<string, { commit: string, commitsSince: number } | null>>} by pass id
 */
export async function passRecordStarts(root, entries) {
  const atHead = gitOrEmpty(root, ['show', `HEAD:${PASS_RECORD_PATH}`]);
  const read = () => atHead;
  const distinct = [...new Set(entries.map(([, entry]) => entry?.commit).filter(Boolean))];
  const found = new Map(await Promise.all(distinct.map(async (commit) => [commit, await commitSince(root, commit)])));
  return new Map(await Promise.all(entries.map(async ([id, entry]) => {
    if (!entry?.commit) return [id, null];
    if (found.get(entry.commit)) return [id, found.get(entry.commit)];
    const carrier = await carrierCommit(root, PASS_RECORD_PATH, id, entry, read);
    return [id, carrier ? await commitSince(root, carrier) : null];
  })));
}

/** Where one pass's run since its last one starts, as passRecordStarts finds it. */
export async function passRecordStart(root, pass, entry) {
  return (await passRecordStarts(root, [[pass, entry]])).get(pass);
}

// The commit in HEAD's history that carries an entry of a record file: the newest commit whose change to the file adds
// the entry's text, as Genesis writes it, while HEAD's file holds that text; null otherwise, as before it is committed.
// It searches the file's own text: no textconv filter the repository's attributes and config name runs.
async function carrierCommit(root, file, id, entry, read) {
  const text = stableJson({ [id]: entry }).slice(2, -3);
  if (!(await read(file)).includes(text)) return null;
  return (await gitOrEmpty(root, ['log', '-1', '--format=%H', '--no-textconv', `-S${text}`, 'HEAD', '--', file])) || null;
}

// Whether HEAD's history holds a commit, by its full id: the merge base of a commit with HEAD is that commit exactly
// when it does.
export async function inHeadHistory(root, commit) {
  return Boolean(commit) && await gitOrEmpty(root, ['merge-base', commit, 'HEAD']) === commit;
}

/** The full id of the commit `value` names, or ''. */
export const fullCommit = (root, value) => gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${value}^{commit}`]);

/** HEAD's full id, or '' before the first commit. */
export const headCommit = (root) => fullCommit(root, 'HEAD');

// A commit's short id and the commits on HEAD since it, while HEAD's history holds it; otherwise null.
async function commitSince(root, commit) {
  if (!await inHeadHistory(root, commit)) return null;
  const [short, count] = await Promise.all([
    runGitText(root, ['rev-parse', '--short', commit]),
    runGitText(root, ['rev-list', '--count', `${commit}..HEAD`]),
  ]);
  return { commit: short, commitsSince: Number(count) };
}
