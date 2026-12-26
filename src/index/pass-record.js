import path from 'node:path';

import { fail } from './errors.js';
import { inspectionRoot } from './git.js';
import { loggedPassRun } from './pass-run-log.js';
import { MASTER_PASS, PASSES } from './passes.js';
import { GIT_SAFETY_CONFIG, gitOrEmpty, runGitText, runProcess } from './process.js';
import { inspectProjectFormatAtRoot } from './project-format.js';
import { readRegularFile, stableJson, writeFileAtomic } from './utils.js';

// When each pass was last declared finished, committed with the project so every clone and host sees the same record:
// `{ "<pass id>": { "lastRun": "<UTC time>" } }`, and the Master pass's with the passes it ran,
// `"master-pass": { "lastRun": ..., "passes": ["<pass id>", ...] }`. A pass is finished only when the person, or the
// host on their behalf, declares it finished: `genesis passes done` records it then, never the pass's own run. The
// pass's next run since its last completed one counts from the commit in HEAD's history that carries its entry, the
// newest commit whose change to the record file adds the entry's text, so a host keeps the commit that carries it
// apart from any later work. An entry written with `--at` also holds `"commit": "<full id>"`, the commit the pass
// counts from instead, whichever commit carries it (null, as genesis-compiler 1.10.50 wrote when it knew none: no run
// since it). An entry that is a bare time is the shape Genesis wrote before 1.10.50, as the pass's own last step: the
// commit that carries it may hold later work the pass never saw, so it offers no run since it, and a warning names the
// fix.
// Two files, so that genesis-compiler 1.10.21 and earlier, which read only `genesis/passes.json` and refuse an id they
// do not know, never met a pass added since: the passes they knew stay there, and every pass added since, the Master
// pass among them, is recorded in `genesis/passes-added.json`. Every Genesis before this one refuses a pass's entry,
// the Master pass's apart, that holds only its time in an object, in either file, so once a pass is recorded so, only
// this Genesis or a later one lists or records that project's passes. This Genesis keeps an entry it does not know, which a newer Genesis wrote,
// and leaves it unused, so a pass added later never strands it.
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
  fail('PASS_RECORD_INVALID', `${file} ${problem}. It maps pass ids to { "lastRun": <UTC time such as 2026-01-31T09:30:00Z> }, with "commit": <the full id of the commit the pass counts from> when --at named one, and ${MASTER_PASS.task} to the same with "passes": [<pass id>, ...]; fix or remove the entry.`, { path: file });
}

const utcTime = (value) => typeof value === 'string' && UTC_TIME.test(value) && !Number.isNaN(Date.parse(value));
const markCommit = (value) => value === null || (typeof value === 'string' && COMMIT_ID.test(value));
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
    source = await readRegularFile(path.join(root, file));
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
 * The project's pass record, from both files: each recorded pass id with its entry, the UTC time it was last declared
 * finished, the commit it counts from when `--at` named one, and the Master pass's with the passes it ran; as `old`,
 * the entries that are a bare time, which Genesis wrote before 1.10.50: they still give the time, with a null commit;
 * and, as `unknown`, the entries this Genesis does not know, which it keeps and does not use. Missing files record none.
 * @returns {Promise<{ record: object, old: { id: string, path: string }[], unknown: { id: string, path: string }[] }>}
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
      if (!master && utcTime(value)) {
        old.push({ id, path: file });
        record[id] = { lastRun: value, commit: null };
        continue;
      }
      const ran = master ? ['passes'] : [];
      if (![['lastRun', ...ran], ['lastRun', 'commit', ...ran]].some((keys) => hasKeys(value, keys)) || !utcTime(value.lastRun)
        || (Object.hasOwn(value, 'commit') && !markCommit(value.commit)) || (master && !passList(value.passes))) {
        invalidRecord(file, `records ${JSON.stringify(value)} for ${id}, which is not a UTC time, with the full id of a commit or none${master ? ', and the passes it ran' : ''}`);
      }
      record[id] = value;
    }
  }
  return { record, old, unknown };
}

/**
 * What a reader says about entries that are a bare time: the pass's own last step wrote each, so the commit that carries
 * it may hold later work the pass never saw, and each offers its whole-app run only until it is recorded again, at the
 * commit the person chooses.
 */
export function oldRecordMessage(old) {
  return `The pass record holds a bare time for ${old.map(({ id }) => id).join(', ')}, as Genesis wrote it before `
    + '1.10.50, at the end of the pass\'s own run: the commit that carries such an entry may hold later work the pass '
    + 'never saw, so these passes offer their whole-app run only. To keep the run since the last completed one, record '
    + `each again at the commit you choose as the one it was finished at: ${old.map(({ id }) => `genesis passes done ${id} --at <commit>`).join('; ')}.`;
}

/** What a reader says about entries that no commit in HEAD's history carries yet, which offer no run since them. */
export function uncommittedRecordMessage(ids) {
  return `The pass record's entries for ${ids.join(', ')} are not committed: each pass recorded without --at counts `
    + 'its run since its last completed one from the commit that carries its entry, so that run is offered once the '
    + 'entry is committed.';
}

/** What a reader says about entries it does not know: a newer Genesis wrote them, and a release that has them uses them. */
export function unknownRecordMessage(unknown) {
  const names = unknown.map(({ id, path: file }) => `${id} (${file})`).join(', ');
  return `The pass record names passes this Genesis does not know: ${names}. A newer Genesis recorded them; they are `
    + 'kept as they are, and a Genesis release that has them uses those records.';
}

/**
 * Records that `passes` were declared finished now, or, with `master`, that the Master pass that ran them was, which
 * records it with them, in the order it runs them, and each of them too. The person, or the host on their behalf,
 * declares a pass finished, never the pass's own run. Each entry holds its time; with `at`, a commit of HEAD's history,
 * it also holds that commit, which the pass counts from, and otherwise the pass counts from the commit that carries
 * its entry. The record files are written and left for the caller to commit; with `commitRecord`, Genesis commits
 * them, and only them, as the person would, with a message naming the passes. Entries this Genesis does not know
 * stay as they are.
 *
 * Each pass may instead count from the commit it saw through (`seen`, by pass id), as a Master pass leaves each pass
 * at the commit it finished at. A Master pass given neither `seen` nor `at` takes each settled pass's seen-through
 * commit from its run's status (`genesis passes log`), where it logged a run of every pass being recorded; a pass that
 * run skipped did not run, and keeps its entry (`skipped`). With either, only the passes that have a seen-through
 * commit are recorded; the Master pass itself, with the passes that ran, only when every one of them has one, at the
 * last pass's commit; the others keep the entries they had (`notRecorded`). Without such a status or `seen`, every
 * pass counts from one mark, `at` or the commit that carries the record.
 *
 * Vibe64's Save rewrites the commits since the last Save into one (same tree, new parent and id), so a stored id may
 * have left HEAD's history while the content it marked is still there. A seen-through commit HEAD's history no longer
 * holds stands for the commit in HEAD's history that carries that pass's entry, and an `at` for the commit a Save made
 * of it (rewrittenCommit); either is refused PASS_RECORD_COMMIT_INVALID only when neither is there. No old-to-new
 * mapping is taken: the record entries are the one source of truth.
 * @returns the passes recorded (the Master pass first), their time, `commit`, the commit each counts from where it is
 * known (`at`, or the commit Genesis made), `committed`, the commit Genesis made or null, `notRecorded`, `skipped`,
 * and the files changed
 */
export async function recordProjectPassDone({ projectRoot, passes = [], master = false, at = null, seen = null, commitRecord = false, now = new Date(), rootMode = 'repository' } = {}) {
  const unknown = passes.find((id) => !RECORDED_IDS.includes(id));
  if (unknown !== undefined) {
    fail('PASS_UNKNOWN', `${JSON.stringify(unknown)} is not a pass this Genesis knows; use one of ${RECORDED_IDS.join(', ')}; a Genesis release that added it records it.`);
  }
  if (!passList(passes, PASS_IDS)) {
    fail('PASS_RECORD_PASSES_INVALID', `Name each pass to record once, one or more of ${PASS_IDS.join(', ')}; `
      + `for a ${MASTER_PASS.title}, name ${MASTER_PASS.task} first, then the passes it ran.`);
  }
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Pass record' });
  const format = await inspectProjectFormatAtRoot(root);
  if (format.status !== 'current') {
    fail('PASS_RECORD_PROJECT_REQUIRED', `Passes are recorded in a current Genesis project; this one is ${format.status} (next action: ${format.action}).`);
  }
  const { record } = await inspectPassRecord(root);
  if (seen !== null && at !== null) fail('PASS_RECORD_COMMIT_INVALID', 'Give each pass its seen-through commit with --seen, or one commit for all with --at, not both.');
  const commit = at === null ? null : await atCommit(root, at);
  const lastRun = now.toISOString().replace(/\.\d{3}Z$/u, 'Z');
  const mark = commit ? { commit } : {};
  const selected = master ? MASTER_PASS.order.filter((id) => passes.includes(id)) : passes;
  // `--at` and `--seen` name the commits themselves; otherwise a Master pass reads its logged run, when it ran these.
  const logged = master && seen === null && at === null ? await loggedMasterRun(root, selected) : null;
  // A pass the run skipped, as not applying to the software, did not run: it keeps its entry.
  const skipped = selected.filter((id) => logged?.skipped.includes(id));
  const ran = selected.filter((id) => !skipped.includes(id));
  const seenThrough = seen ?? logged?.seenThrough ?? null;
  if (seen) {
    for (const id of Object.keys(seen)) {
      if (!ran.includes(id)) fail('PASS_RECORD_PASSES_INVALID', `--seen names ${id}, which is not one of the passes being recorded (${ran.join(', ')}).`);
    }
  }
  const counted = seenThrough ? ran.filter((id) => seenThrough[id]) : ran;
  const notRecorded = ran.filter((id) => !counted.includes(id));
  // Each distinct seen-through commit is looked up once: passes that found nothing settle where the one before them did.
  const found = new Map();
  const lookup = (value) => {
    if (!found.has(value)) found.set(value, historyCommit(root, value));
    return found.get(value);
  };
  const headText = headTexts(root);
  // A seen-through commit HEAD's history no longer holds, as Vibe64's Save rewrites the commits since the last Save into
  // one, stands for the commit in HEAD's history that carries the pass's entry; refused only when neither is there.
  const seenCommit = async (id) => {
    const commit = await lookup(seenThrough[id]) || (record[id] && await carrierCommit(root, id, record[id], headText));
    if (!commit) {
      fail('PASS_RECORD_COMMIT_INVALID', `${id}'s seen-through commit ${JSON.stringify(seenThrough[id])} is not a commit in `
        + `HEAD's history, and no commit in HEAD's history carries the ${id} entry of ${passRecordPath(id)}; give ${id} `
        + `a commit that is with --seen ${id}=<commit> (git log lists them), or leave it out.`);
    }
    return commit;
  };
  const commits = new Map();
  for (const id of counted) commits.set(id, seenThrough ? await seenCommit(id) : null);
  const entryOf = (id) => (seenThrough ? { lastRun, commit: commits.get(id) } : { lastRun, ...mark });
  const entries = [
    ...(master && notRecorded.length === 0 && ran.length > 0
      ? [[MASTER_PASS.task, { lastRun, ...(seenThrough ? { commit: commits.get(ran.at(-1)) } : mark), passes: ran }]] : []),
    ...counted.map((id) => [id, entryOf(id)]),
  ];
  const byFile = new Map();
  for (const [id, entry] of entries) byFile.set(passRecordPath(id), { ...byFile.get(passRecordPath(id)), [id]: entry });
  const changedFiles = [PASS_RECORD_PATH, ADDED_PASS_RECORD_PATH].filter((file) => byFile.has(file));
  for (const file of changedFiles) {
    await writeFileAtomic(path.join(root, file), stableJson({ ...await readRecordFile(root, file), ...byFile.get(file) }));
  }
  const recorded = entries.map(([id]) => id);
  const committed = commitRecord && changedFiles.length ? await commitPassRecord(root, recorded, commit, changedFiles) : null;
  return { status: 'recorded', recorded, lastRun, commit: commit ?? committed, committed, ...(notRecorded.length ? { notRecorded } : {}), ...(skipped.length ? { skipped } : {}), changedFiles };
}

// The Master pass's logged run, read from its events alone, when it ran every pass being recorded (otherwise it is
// another run's, and null): each settled pass's seen-through commit, and the passes it skipped.
async function loggedMasterRun(root, passes) {
  const status = await loggedPassRun({ projectRoot: root, rootMode: 'directory', run: MASTER_PASS.task });
  if (!status || !passes.every((id) => status.passes.some((pass) => pass.id === id))) return null;
  return {
    seenThrough: Object.fromEntries(status.passes.filter(({ state, seenThrough }) => state === 'settled' && seenThrough)
      .map(({ id, seenThrough }) => [id, seenThrough.id])),
    skipped: status.passes.filter(({ state }) => state === 'skipped').map(({ id }) => id),
  };
}

// Commits the record files alone, as the person would commit them, whatever else is staged: "Pass finished: <titles>
// at <commit>", the commit the passes count from, or HEAD, where the work they checked ends. The new commit's full id.
async function commitPassRecord(root, recorded, commit, files) {
  const at = commit ?? await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  const titles = recorded.map((id) => (id === MASTER_PASS.task ? MASTER_PASS : PASSES.find(({ task }) => task === id)).title);
  const message = `Pass finished: ${titles.join(', ')}${at ? ` at ${await runGitText(root, ['rev-parse', '--short', at])}` : ''}`;
  // Genesis's own bookkeeping, which a host makes too: no program the repository's configuration names runs (hooks,
  // fsmonitor, signing), and no Git variable of the caller's environment sends it to another index or repository. The
  // commit is unsigned even where the person signs every commit, as a repository's own configuration could name the
  // signing program; the person's identity and their other global settings still apply.
  // Nor does the commit start Git's automatic maintenance, which detaches and would pack objects while the caller goes on.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !GIT_LOCATION_VARIABLES.has(key)
    && !/^GIT_CONFIG_(?:KEY|VALUE)_\d+$/u.test(key)));
  const git = (args) => runProcess('git', [...GIT_SAFETY_CONFIG, ...NO_AUTO_MAINTENANCE, ...args], { cwd: root, env, code: 'PASS_RECORD_COMMIT_FAILED' });
  await refuseFilteredRecord(root, files);
  await git(['add', '--', ...files]);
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

// The full id of the commit `value` names while HEAD's history holds it, or ''.
async function historyCommit(root, value) {
  const commit = await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${value}^{commit}`]);
  return commit && await inHeadHistory(root, commit) ? commit : '';
}

// The full id of the commit `--at` names, which HEAD's history must hold, or the commit a Save made of it.
async function atCommit(root, at) {
  const commit = await rewrittenCommit(root, at);
  if (!commit) {
    fail('PASS_RECORD_COMMIT_INVALID', `${JSON.stringify(at)} is not a commit in HEAD's history; name one that is with --at (git log lists them), or leave --at out to count from the commit that carries the record.`);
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
 * Whether a run since `commit` counted from the pass's entry as it is: `commit` is the one the entry names, or, for an
 * entry naming none, the record file at `commit` holds the entry, as the commit that carried it does. A run whose start
 * a Save rewrote still counts from the pass's last record so.
 */
export async function countedFromEntry(root, commit, id, entry) {
  if (Object.hasOwn(entry, 'commit')) return entry.commit === commit;
  return (await gitOrEmpty(root, ['show', `${commit}:${passRecordPath(id)}`])).includes(entryText(id, entry));
}

/**
 * Where each pass's run since its last completed one starts, by the commit's short id, with the commits on HEAD since
 * it: the commit its entry names (`--at`), while HEAD's history holds it, and otherwise the commit in HEAD's history
 * that carries its entry; null for an entry with neither, such as one not committed yet, a null commit or a bare time.
 * Each distinct commit is looked up once, and each record file's text at HEAD is read once.
 * @param {string} root the project's repository root
 * @param {[string, object | null][]} entries each pass id with its entry, as inspectPassRecord gives it, or null
 * @returns {Promise<Map<string, { commit: string, commitsSince: number } | null>>} by pass id
 */
export async function passRecordStarts(root, entries) {
  const headText = headTexts(root);
  const marks = await Promise.all(entries.map(async ([id, entry]) => [id, entry, !entry ? null
    : Object.hasOwn(entry, 'commit') ? entry.commit : await carrierCommit(root, id, entry, headText)]));
  const distinct = [...new Set(marks.map(([, , commit]) => commit).filter(Boolean))];
  const found = new Map(await Promise.all(distinct.map(async (commit) => [commit, await commitSince(root, commit)])));
  return new Map(await Promise.all(marks.map(async ([id, entry, commit]) => {
    const start = commit ? found.get(commit) : null;
    if (start || !commit || !Object.hasOwn(entry, 'commit')) return [id, start];
    // The commit the entry names left HEAD's history, as a Save rewrites it: the pass counts from the commit that
    // carries the entry.
    const carrier = await carrierCommit(root, id, entry, headText);
    return [id, carrier ? await commitSince(root, carrier) : null];
  })));
}

/** Where one pass's run since its last completed one starts, as passRecordStarts finds it. */
export async function passRecordStart(root, pass, entry) {
  return (await passRecordStarts(root, [[pass, entry]])).get(pass);
}

// The commit in HEAD's history that carries an entry holding no commit: the newest commit whose change to the record
// file adds the entry's text, as Genesis writes it, while HEAD's file holds that text; null otherwise, as before the
// entry is committed. Git's pickaxe finds the newest commit that changed how often the file holds that text, which is
// the one that added it while HEAD holds it. It searches the file's own text: no textconv filter the repository's
// attributes and config name runs.
async function carrierCommit(root, id, entry, headText) {
  const file = passRecordPath(id);
  const text = entryText(id, entry);
  if (!(await headText(file)).includes(text)) return null;
  return (await gitOrEmpty(root, ['log', '-1', '--format=%H', '--no-textconv', `-S${text}`, 'HEAD', '--', file])) || null;
}

// An entry's text, as Genesis writes it in the record file.
const entryText = (id, entry) => stableJson({ [id]: entry }).slice(2, -3);

// Each record file's text at HEAD, read once.
function headTexts(root) {
  const atHead = new Map();
  return (file) => {
    if (!atHead.has(file)) atHead.set(file, gitOrEmpty(root, ['show', `HEAD:${file}`]));
    return atHead.get(file);
  };
}

// Whether HEAD's history holds a commit, by its full id: the merge base of a commit with HEAD is that commit exactly
// when it does.
export async function inHeadHistory(root, commit) {
  return await gitOrEmpty(root, ['merge-base', commit, 'HEAD']) === commit;
}

// A commit's short id and the commits on HEAD since it, while HEAD's history holds it; otherwise null.
async function commitSince(root, commit) {
  if (!await inHeadHistory(root, commit)) return null;
  const [short, count] = await Promise.all([
    runGitText(root, ['rev-parse', '--short', commit]),
    runGitText(root, ['rev-list', '--count', `${commit}..HEAD`]),
  ]);
  return { commit: short, commitsSince: Number(count) };
}
