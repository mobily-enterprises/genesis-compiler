import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { fail } from './errors.js';
import { gitContext } from './git.js';
import { MASTER_PASS, PASSES } from './passes.js';
import { runGitText } from './process.js';
import { inspectProjectFormatAtRoot } from './project-format.js';
import { stableJson, writeFileAtomic } from './utils.js';

// When each pass last finished, committed with the project so every clone and host sees the same record:
// `{ "<pass id>": "<UTC time>" }`, and the Master pass's time with the passes it ran,
// `"master-pass": { "lastRun": "<UTC time>", "passes": ["<pass id>", ...] }`. The pass's own last step writes it, so
// it lands in the pass's commit and a pass that never finished is never recorded.
// Two files, so that a Genesis older than a pass never meets its record: genesis-compiler 1.10.21 and earlier read only
// `genesis/passes.json` and refuse an id they do not know, so that file keeps the passes they know, and every pass
// added since, the Master pass among them, is recorded in `genesis/passes-added.json`. This Genesis keeps an entry it
// does not know, which a newer Genesis wrote, and leaves it unused, so a pass added later never strands it.
export const PASS_RECORD_PATH = 'genesis/passes.json';
export const ADDED_PASS_RECORD_PATH = 'genesis/passes-added.json';

const FIRST_PASS_IDS = Object.freeze([
  'deslop', 'ui-pass', 'identity-pass', 'quality-pass', 'data-pass', 'security-pass', 'ux-pass', 'speed-pass',
]);
const PASS_IDS = PASSES.map(({ task }) => task);
const RECORDED_IDS = [...PASS_IDS, MASTER_PASS.task];
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;

/** The file that records `pass`. */
export function passRecordPath(pass) {
  return FIRST_PASS_IDS.includes(pass) ? PASS_RECORD_PATH : ADDED_PASS_RECORD_PATH;
}

function invalidRecord(file, problem) {
  fail('PASS_RECORD_INVALID', `${file} ${problem}. It maps pass ids to UTC times such as 2026-01-31T09:30:00Z, and ${MASTER_PASS.task} to { "lastRun": <UTC time>, "passes": [<pass id>, ...] }; fix or remove the entry.`, { path: file });
}

const utcTime = (value) => typeof value === 'string' && UTC_TIME.test(value) && !Number.isNaN(Date.parse(value));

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
 * The project's pass record, from both files: each recorded pass id with the UTC time it last finished, and the Master
 * pass's time with the passes it ran; and, as `unknown`, the entries this Genesis does not know, which it keeps and
 * does not use. Missing files record none.
 * @returns {Promise<{ record: object, unknown: { id: string, path: string }[] }>}
 */
export async function inspectPassRecord(root) {
  const record = {};
  const unknown = [];
  for (const file of [PASS_RECORD_PATH, ADDED_PASS_RECORD_PATH]) {
    for (const [id, value] of Object.entries(await readRecordFile(root, file))) {
      if (!RECORDED_IDS.includes(id)) {
        unknown.push({ id, path: file });
        continue;
      }
      if (passRecordPath(id) !== file) invalidRecord(file, `records ${id}, which belongs in ${passRecordPath(id)}; move the entry there`);
      if (id === MASTER_PASS.task) {
        if (!utcTime(value?.lastRun) || !passList(value?.passes) || Object.keys(value).length !== 2) {
          invalidRecord(file, `records ${JSON.stringify(value)} for ${id}, which is not a UTC time with the passes it ran`);
        }
      } else if (!utcTime(value)) {
        invalidRecord(file, `records ${JSON.stringify(value)} for ${id}, which is not a UTC time`);
      }
      record[id] = value;
    }
  }
  return { record, unknown };
}

/** The project's pass record: each pass id this Genesis knows with its last finished run. */
export async function readPassRecord(root) {
  return (await inspectPassRecord(root)).record;
}

/** What a reader says about entries it does not know: a newer Genesis wrote them, and updating Genesis uses them. */
export function unknownRecordMessage(unknown) {
  const names = unknown.map(({ id, path: file }) => `${id} (${file})`).join(', ');
  return `The pass record names passes this Genesis does not know: ${names}. A newer Genesis recorded them; they are `
    + 'kept as they are. Update genesis-compiler to the release that has them to use those records.';
}

/**
 * Records that `pass` finished now, as its last step; the Master pass records the passes it ran with it, in the order
 * it runs them. Entries this Genesis does not know stay as they are.
 */
export async function recordProjectPassDone({ projectRoot, pass, passes = [], now = new Date() } = {}) {
  if (!RECORDED_IDS.includes(pass)) {
    fail('PASS_UNKNOWN', `${JSON.stringify(pass)} is not a pass this Genesis knows; use one of ${RECORDED_IDS.join(', ')}, or update genesis-compiler to the release that added it.`);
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
  const file = passRecordPath(pass);
  const lastRun = now.toISOString().replace(/\.\d{3}Z$/u, 'Z');
  const ran = MASTER_PASS.order.filter((id) => passes.includes(id));
  const entries = { ...await readRecordFile(root, file), [pass]: master ? { lastRun, passes: ran } : lastRun };
  await writeFileAtomic(path.join(root, file), stableJson(entries));
  return {
    status: 'recorded',
    pass,
    lastRun,
    ...(master ? { passes: ran } : {}),
    path: file,
    changedFiles: [file],
  };
}

/**
 * The commit that recorded a pass's last completed run, which is the pass's own commit, and the commits since it on
 * HEAD; null when the run is not committed or that commit is no longer in HEAD's history. Git keeps it: the commit
 * that added this exact entry to the pass's record file (for the Master pass, its time), so nothing else is stored.
 * @param {string} root the project's repository root
 * @param {string} pass the pass id
 * @param {string | null} lastRun the run's UTC time, from readPassRecord
 * @returns {Promise<{ commit: string, commitsSince: number } | null>}
 */
export async function passRecordCommit(root, pass, lastRun) {
  if (!lastRun) return null;
  try {
    await runGitText(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  } catch (error) {
    // A repository without commits has no history to find the run in.
    if (error?.code === 'GIT_EXEC_FAILED') return null;
    throw error;
  }
  const entry = pass === MASTER_PASS.task ? `"lastRun": "${lastRun}"` : `"${pass}": "${lastRun}"`;
  const commit = await runGitText(root, ['log', '-1', '--format=%h', `-S${entry}`, 'HEAD', '--', passRecordPath(pass)]);
  if (!commit) return null;
  const commitsSince = Number(await runGitText(root, ['rev-list', '--count', `${commit}..HEAD`]));
  return { commit, commitsSince };
}
