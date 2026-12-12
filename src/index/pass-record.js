import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { fail } from './errors.js';
import { gitContext } from './git.js';
import { MASTER_PASS, PASSES } from './passes.js';
import { runGitText } from './process.js';
import { inspectProjectFormatAtRoot } from './project-format.js';
import { stableJson, writeFileAtomic } from './utils.js';

// When each pass last finished and the commit its run started from, committed with the project so every clone and
// host sees the same record: `{ "<pass id>": { "lastRun": "<UTC time>", "commit": "<commit>" } }`, and the Master
// pass's with the passes it ran, `"master-pass": { "lastRun": ..., "commit": ..., "passes": ["<pass id>", ...] }`.
// `commit` is the full id of the saved commit the run started from (prompt.js's runStartCommit), or null for a run
// that started before the project's first commit; the pass's next run since its last completed one starts there,
// whichever later commit happened to carry the record. The pass's own last step writes it, so a pass that never
// finished is never recorded. An entry holding only a time (for the Master pass, no `commit`) is the shape Genesis
// wrote before it recorded the start: it still says when the pass last finished, and a warning names the one-time fix.
// Two files, so that genesis-compiler 1.10.21 and earlier, which read only `genesis/passes.json` and refuse an id they
// do not know, never met a pass added since: the passes they knew stay there, and every pass added since, the Master
// pass among them, is recorded in `genesis/passes-added.json`. Every Genesis before the one that records the start
// refuses an entry that is not a bare time, in either file, so once a pass is recorded with its start, only a Genesis
// that records it lists or records that project's passes. This Genesis keeps an entry it does not know, which a
// newer Genesis wrote, and leaves it unused, so a pass added later never strands it.
export const PASS_RECORD_PATH = 'genesis/passes.json';
export const ADDED_PASS_RECORD_PATH = 'genesis/passes-added.json';

const FIRST_PASS_IDS = Object.freeze([
  'deslop', 'ui-pass', 'identity-pass', 'quality-pass', 'data-pass', 'security-pass', 'ux-pass', 'speed-pass',
]);
const PASS_IDS = PASSES.map(({ task }) => task);
const RECORDED_IDS = [...PASS_IDS, MASTER_PASS.task];
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;
// A full SHA-1 or SHA-256 commit id.
const COMMIT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

/** The file that records `pass`. */
export function passRecordPath(pass) {
  return FIRST_PASS_IDS.includes(pass) ? PASS_RECORD_PATH : ADDED_PASS_RECORD_PATH;
}

function invalidRecord(file, problem) {
  fail('PASS_RECORD_INVALID', `${file} ${problem}. It maps pass ids to { "lastRun": <UTC time such as 2026-01-31T09:30:00Z>, "commit": <the full id of the commit the run started from, or null> }, and ${MASTER_PASS.task} to the same with "passes": [<pass id>, ...]; fix or remove the entry.`, { path: file });
}

const utcTime = (value) => typeof value === 'string' && UTC_TIME.test(value) && !Number.isNaN(Date.parse(value));
const startCommit = (value) => value === null || (typeof value === 'string' && COMMIT_ID.test(value));
const hasKeys = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

// The passes a Master pass ran: pass ids, each once, at least one. A record may name a pass a newer Genesis added; a
// Master pass recorded here names only passes this Genesis has.
const passList = (value, known = null) => Array.isArray(value) && value.length > 0
  && new Set(value).size === value.length
  && value.every((id) => typeof id === 'string' && (!known || known.includes(id)));

async function readRecordFile(root, file) {
  let source;
  try {
    source = await readFile(path.join(root, file), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return {};
    throw error;
  }
  let record;
  try {
    record = JSON.parse(source);
  } catch (error) {
    invalidRecord(file, `is not JSON (${error.message})`);
  }
  if (record === null || typeof record !== 'object' || Array.isArray(record)) invalidRecord(file, 'is not a JSON object');
  return record;
}

/**
 * The project's pass record, from both files: each recorded pass id with the UTC time it last finished and the commit
 * its run started from, and the Master pass's with the passes it ran; as `old`, the entries holding only a time, which
 * Genesis wrote before it recorded the start: they still give the time, with a null commit; and, as `unknown`, the
 * entries this Genesis does not know, which it keeps and does not use. Missing files record none.
 * @returns {Promise<{ record: object, old: { id: string, path: string, entry: object }[], unknown: { id: string, path: string }[] }>}
 */
export async function inspectPassRecord(root) {
  const record = {};
  const old = [];
  const unknown = [];
  for (const file of [PASS_RECORD_PATH, ADDED_PASS_RECORD_PATH]) {
    for (const [id, value] of Object.entries(await readRecordFile(root, file))) {
      if (!RECORDED_IDS.includes(id)) {
        unknown.push({ id, path: file });
        continue;
      }
      if (passRecordPath(id) !== file) invalidRecord(file, `records ${id}, which belongs in ${passRecordPath(id)}; move the entry there`);
      const master = id === MASTER_PASS.task;
      const ran = master ? ['passes'] : [];
      if (master ? hasKeys(value, ['lastRun', 'passes']) && utcTime(value.lastRun) && passList(value.passes) : utcTime(value)) {
        old.push({ id, path: file, entry: master ? value : { lastRun: value } });
        record[id] = master ? { lastRun: value.lastRun, commit: null, passes: value.passes } : { lastRun: value, commit: null };
        continue;
      }
      if (!hasKeys(value, ['lastRun', 'commit', ...ran]) || !utcTime(value.lastRun) || !startCommit(value.commit)
        || (master && !passList(value.passes))) {
        invalidRecord(file, `records ${JSON.stringify(value)} for ${id}, which is not a UTC time with the commit its run started from${master ? ' and the passes it ran' : ''}`);
      }
      record[id] = value;
    }
  }
  return { record, old, unknown };
}

/**
 * What a reader says about entries holding only a time: where each pass's next run since its last completed one would
 * start is unknown, so each offers its whole-app run only until it is recorded again or the entry gets, once, the
 * commit its last run started from.
 */
export function oldRecordMessage(old) {
  const fixes = old.map(({ id, path: file, entry: { lastRun, passes } }) => `in ${file}, "${id}": { "lastRun": `
    + `"${lastRun}", "commit": "<commit id>"${passes ? `, "passes": ${JSON.stringify(passes)}` : ''} }`);
  return `The pass record holds only a time for ${old.map(({ id }) => id).join(', ')}: Genesis now counts each pass's run `
    + 'since its last completed one from the commit that run started from, which these entries do not hold, so these '
    + 'passes offer their whole-app run only. To keep the run since the last completed one, write each entry once with '
    + 'the full id (git rev-parse <commit>) of the saved commit its last run started from, or null if it is not known: '
    + `${fixes.join('; ')}. A pass's next completed run records it as well.`;
}

/** What a reader says about entries it does not know: a newer Genesis wrote them, and a release that has them uses them. */
export function unknownRecordMessage(unknown) {
  const names = unknown.map(({ id, path: file }) => `${id} (${file})`).join(', ');
  return `The pass record names passes this Genesis does not know: ${names}. A newer Genesis recorded them; they are `
    + 'kept as they are, and a Genesis release that has them uses those records.';
}

/**
 * Records that `pass` finished now, as its last step, with `from`, the commit its run started from, which its PASS
 * RECORD step names (none for a run that started before the project's first commit); the Master pass records the
 * passes it ran with it, in the order it runs them. Entries this Genesis does not know stay as they are.
 */
export async function recordProjectPassDone({ projectRoot, pass, passes = [], from = null, now = new Date() } = {}) {
  if (!RECORDED_IDS.includes(pass)) {
    fail('PASS_UNKNOWN', `${JSON.stringify(pass)} is not a pass this Genesis knows; use one of ${RECORDED_IDS.join(', ')}; a Genesis release that added it records it.`);
  }
  const master = pass === MASTER_PASS.task;
  if (master ? !passList(passes, PASS_IDS) : passes.length > 0) {
    fail('PASS_RECORD_PASSES_INVALID', master
      ? `The ${MASTER_PASS.title} records the passes it ran, each once: name at least one of ${PASS_IDS.join(', ')}.`
      : `Only the ${MASTER_PASS.title} records the passes it ran; record ${pass} on its own.`);
  }
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const format = await inspectProjectFormatAtRoot(root);
  if (format.status !== 'current') {
    fail('PASS_RECORD_PROJECT_REQUIRED', `Passes are recorded in a current Genesis project; this one is ${format.status} (next action: ${format.action}).`);
  }
  await inspectPassRecord(root);
  const commit = from === null ? null : await runGitText(root, ['rev-parse', '--verify', '--quiet', `${from}^{commit}`]).catch((error) => {
    if (error?.code !== 'GIT_EXEC_FAILED') throw error;
    return fail('PASS_RECORD_COMMIT_INVALID', `${JSON.stringify(from)} is not a commit of this repository; pass --from the commit this run started from, as its PASS RECORD step names it.`, { pass });
  });
  const file = passRecordPath(pass);
  const lastRun = now.toISOString().replace(/\.\d{3}Z$/u, 'Z');
  const ran = MASTER_PASS.order.filter((id) => passes.includes(id));
  const entries = { ...await readRecordFile(root, file), [pass]: { lastRun, commit, ...(master ? { passes: ran } : {}) } };
  await writeFileAtomic(path.join(root, file), stableJson(entries));
  return {
    status: 'recorded',
    pass,
    lastRun,
    commit,
    ...(master ? { passes: ran } : {}),
    path: file,
    changedFiles: [file],
  };
}

/**
 * Where each pass's run since its last completed one starts: the commit that run started from, as its record holds
 * it, by its short id, with the commits on HEAD since it; null when the record holds no commit or HEAD's history no
 * longer holds it, as after a history rewrite. Each distinct commit is looked up once.
 * @param {string} root the project's repository root
 * @param {[string, string | null][]} starts each pass id with the commit its last run started from, from readPassRecord
 * @returns {Promise<Map<string, { commit: string, commitsSince: number } | null>>} by pass id
 */
export async function passRecordStarts(root, starts) {
  const distinct = [...new Set(starts.map(([, commit]) => commit).filter(Boolean))];
  const found = new Map(await Promise.all(distinct.map(async (commit) => [commit, await commitSince(root, commit)])));
  return new Map(starts.map(([pass, commit]) => [pass, commit ? found.get(commit) : null]));
}

/** Where one pass's run since its last completed one starts, as passRecordStarts finds it. */
export async function passRecordStart(root, pass, commit) {
  return (await passRecordStarts(root, [[pass, commit]])).get(pass);
}

// A commit's short id and the commits on HEAD since it, while HEAD's history holds it; otherwise null. The merge base
// of a commit with HEAD is that commit exactly when HEAD's history holds it, and Git fails for a repository without
// commits and a commit it does not have.
async function commitSince(root, commit) {
  const base = await runGitText(root, ['merge-base', commit, 'HEAD']).catch((error) => {
    if (error?.code === 'GIT_EXEC_FAILED') return '';
    throw error;
  });
  if (base !== commit) return null;
  const [short, count] = await Promise.all([
    runGitText(root, ['rev-parse', '--short', commit]),
    runGitText(root, ['rev-list', '--count', `${commit}..HEAD`]),
  ]);
  return { commit: short, commitsSince: Number(count) };
}
