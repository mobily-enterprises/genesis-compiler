import { randomBytes } from 'node:crypto';
import {
  mkdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { fail } from './errors.js';
import { privateConversionDirectory } from './conversion-plan.js';
import { readRegularFileInside, stableJson } from './utils.js';

const JOURNAL_VERSION = 2;

function validFileState(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && typeof value.exists === 'boolean'
    && (value.exists
      ? (
        (value.symlink === true || value.special === true)
        || (typeof value.hash === 'string' && Number.isInteger(value.mode))
      )
      : value.hash === null && value.mode === null);
}

function validInputState(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && typeof value.path === 'string'
    && validFileState(value.state);
}

function validPreparedWrite(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && typeof value.path === 'string'
    && validFileState(value.before)
    && validFileState(value.after);
}

export function conversionJournalPath(context) {
  return path.join(privateConversionDirectory(context), 'journal.json');
}

async function atomicJournalWrite(file, value) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${randomBytes(12).toString('hex')}`;
  try {
    await writeFile(temporary, stableJson(value), { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

function validJournal(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.schemaVersion === JOURNAL_VERSION
    && typeof value.planId === 'string'
    && ['completed', 'running'].includes(value.status)
    && Array.isArray(value.completed)
    && value.completed.every((entry) => (
      entry !== null
      && typeof entry === 'object'
      && typeof entry.id === 'string'
      && Array.isArray(entry.changedPaths)
    ))
    && (value.active === null || (
      value.active !== null
      && typeof value.active === 'object'
      && typeof value.active.id === 'string'
      && typeof value.active.kind === 'string'
      && typeof value.active.inputHash === 'string'
      && Array.isArray(value.active.inputStates)
      && value.active.inputStates.every(validInputState)
      && (
        value.active.preparedWrites === null
        || (
          Array.isArray(value.active.preparedWrites)
          && value.active.preparedWrites.every(validPreparedWrite)
        )
      )
    ))
    && typeof value.expectedInputHash === 'string';
}

export function newConversionJournal(plan) {
  return {
    schemaVersion: JOURNAL_VERSION,
    planId: plan.planId,
    status: 'running',
    expectedInputHash: plan.inputHash,
    completed: [],
    active: null,
  };
}

export function writeConversionJournal(context, journal) {
  if (!validJournal(journal)) {
    fail('CONVERSION_JOURNAL_INVALID', 'Refusing to write a malformed conversion journal.');
  }
  return atomicJournalWrite(conversionJournalPath(context), journal);
}

export async function readConversionJournal(context) {
  const file = conversionJournalPath(context);
  let source;
  try {
    source = await readRegularFileInside(
      path.dirname(file),
      path.basename(file),
      'CONVERSION_JOURNAL_INVALID',
      16 * 1024 * 1024,
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  let value;
  try {
    value = JSON.parse(source.toString('utf8'));
  } catch (error) {
    fail('CONVERSION_JOURNAL_INVALID', 'Conversion journal is malformed JSON.', {
      cause: error.message,
    });
  }
  if (!validJournal(value)) {
    fail('CONVERSION_JOURNAL_INVALID', 'Conversion journal has an unsupported schema.');
  }
  return value;
}

export async function beginJournalAction(context, journal, action, discovery) {
  const next = {
    ...journal,
    status: 'running',
    active: {
      id: action.id,
      kind: action.kind,
      inputHash: discovery.inputHash,
      inputStates: discovery.inputStates,
      preparedWrites: null,
    },
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function prepareJournalAction(context, journal, action, writes) {
  if (journal.active?.id !== action.id) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'The prepared conversion action does not match the active journal action.',
      {
        expected: journal.active?.id,
        actual: action.id,
      },
    );
  }
  const next = {
    ...journal,
    active: {
      ...journal.active,
      preparedWrites: [...writes]
        .map((write) => ({
          path: write.path,
          before: write.before,
          after: write.after,
        }))
        .sort((left, right) => left.path.localeCompare(right.path)),
    },
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function resetJournalAction(context, journal) {
  const next = {
    ...journal,
    active: null,
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function completeJournalAction(
  context,
  journal,
  action,
  changedPaths,
  expectedInputHash,
) {
  const next = {
    ...journal,
    expectedInputHash,
    completed: [
      ...journal.completed,
      {
        id: action.id,
        kind: action.kind,
        changedPaths: [...new Set(changedPaths)].sort(),
      },
    ],
    active: null,
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function completeConversionJournal(context, journal, expectedInputHash) {
  const next = {
    ...journal,
    status: 'completed',
    expectedInputHash,
    active: null,
  };
  await writeConversionJournal(context, next);
  return next;
}

export { JOURNAL_VERSION };
