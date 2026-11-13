import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { fail } from './errors.js';
import { gitContext } from './git.js';
import { PASSES } from './passes.js';
import { inspectProjectFormatAtRoot } from './project-format.js';
import { stableJson, writeFileAtomic } from './utils.js';

// When each pass last finished, committed with the project so every clone and host sees the same record:
// `{ "<pass id>": "<UTC time>" }`. The pass's own last step writes it, so it lands in the pass's commit and a pass
// that never finished is never recorded.
export const PASS_RECORD_PATH = 'genesis/passes.json';

const PASS_IDS = PASSES.map(({ task }) => task);
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;

function invalidRecord(problem) {
  fail('PASS_RECORD_INVALID', `${PASS_RECORD_PATH} ${problem}. It maps pass ids (${PASS_IDS.join(', ')}) to UTC times such as 2026-01-31T09:30:00Z; fix or remove the entry.`, { path: PASS_RECORD_PATH });
}

/** The project's pass record: each recorded pass id with the UTC time it last finished. A missing file records none. */
export async function readPassRecord(root) {
  let source;
  try {
    source = await readFile(path.join(root, PASS_RECORD_PATH), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return {};
    throw error;
  }
  let record;
  try {
    record = JSON.parse(source);
  } catch (error) {
    invalidRecord(`is not JSON (${error.message})`);
  }
  if (record === null || typeof record !== 'object' || Array.isArray(record)) invalidRecord('is not a JSON object');
  for (const [id, time] of Object.entries(record)) {
    if (!PASS_IDS.includes(id)) invalidRecord(`names ${JSON.stringify(id)}, which is not a pass`);
    if (typeof time !== 'string' || !UTC_TIME.test(time) || Number.isNaN(Date.parse(time))) {
      invalidRecord(`records ${JSON.stringify(time)} for ${id}, which is not a UTC time`);
    }
  }
  return record;
}

/** Records that `pass` finished now, as its last step. */
export async function recordProjectPassDone({ projectRoot, pass, now = new Date() } = {}) {
  if (!PASS_IDS.includes(pass)) {
    fail('PASS_UNKNOWN', `${JSON.stringify(pass)} is not a pass; use one of ${PASS_IDS.join(', ')}.`);
  }
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const format = await inspectProjectFormatAtRoot(root);
  if (format.status !== 'current') {
    fail('PASS_RECORD_PROJECT_REQUIRED', `Passes are recorded in a current Genesis project; this one is ${format.status} (next action: ${format.action}).`);
  }
  const lastRun = now.toISOString().replace(/\.\d{3}Z$/u, 'Z');
  const record = { ...await readPassRecord(root), [pass]: lastRun };
  await writeFileAtomic(path.join(root, PASS_RECORD_PATH), stableJson(record));
  return { status: 'recorded', pass, lastRun, path: PASS_RECORD_PATH, changedFiles: [PASS_RECORD_PATH] };
}
