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
import { machineQualityIdentity } from './machine-quality.js';
import { readRegularFileInside, stableJson } from './utils.js';

const JOURNAL_VERSION = 4;
const JOURNAL_PHASES = new Set([
  'existing-modules',
  'program-drafting',
  'program-linking',
  'implementation-aligning',
  'finalizing',
  'completed',
]);
const QUALITY_ACTION_KINDS = new Set([
  'adopt-module',
  'align-module',
  'create-implementation',
  'repair-metadata',
]);

function managedMachinePaths(action) {
  return new Set((action.module?.files || []).map((file) => file.target));
}

function preparedMachineChanged(action, writes) {
  const managed = managedMachinePaths(action);
  return managed.size > 0 && (writes || []).some((write) => (
    managed.has(write.path)
    && stableJson(write.before) !== stableJson(write.after)
  ));
}

function changedMachinePath(action, changedPaths) {
  const managed = managedMachinePaths(action);
  return managed.size > 0 && (changedPaths || []).some((file) => managed.has(file));
}

function requireActionQuality(
  action,
  quality,
  stage,
  { writes = null, changedPaths = null } = {},
) {
  const required = action.machineQualityRequired === true
    || preparedMachineChanged(action, writes)
    || changedMachinePath(action, changedPaths);
  if (required && quality?.status !== 'completed') {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      `The ${stage} conversion action lacks completed Machine Deslop evidence.`,
      { action: action.id, qualityStatus: quality?.status || null },
    );
  }
}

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

function validLegacyCompletedEntry(entry) {
  return entry !== null
    && typeof entry === 'object'
    && !Array.isArray(entry)
    && typeof entry.id === 'string'
    && typeof entry.kind === 'string'
    && Array.isArray(entry.changedPaths)
    && entry.changedPaths.every((file) => typeof file === 'string');
}

function validQuality(value) {
  if (value === null) return true;
  try {
    machineQualityIdentity(value);
    return true;
  } catch {
    return false;
  }
}

function validQualityCandidateIdentity(active) {
  const identity = active.qualityCandidateIdentity;
  if (identity === undefined) {
    return active.quality === null || Array.isArray(active.preparedWrites);
  }
  if (identity === null) return active.quality === null;
  return (
    active.quality !== null
    && /^sha256:[0-9a-f]{64}$/u.test(identity)
    && identity === active.quality.afterIdentity
  );
}

function validCompletedEntry(entry) {
  return validLegacyCompletedEntry(entry)
    && Object.hasOwn(entry, 'quality')
    && validQuality(entry.quality);
}

function validCandidate(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && typeof value.directory === 'string'
    && path.isAbsolute(value.directory)
    && Number.isSafeInteger(value.attempt)
    && value.attempt >= 0
    && Array.isArray(value.diagnostics)
    && value.diagnostics.every((entry) => (
      entry !== null
      && typeof entry === 'object'
      && !Array.isArray(entry)
      && typeof entry.code === 'string'
      && typeof entry.message === 'string'
    ))
    && (
      value.sessionId === null
      || typeof value.sessionId === 'string'
    );
}

function validVerificationFailure(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && typeof value.code === 'string'
    && Array.isArray(value.repairablePaths)
    && value.repairablePaths.every((file) => typeof file === 'string');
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
    && JOURNAL_PHASES.has(value.phase)
    && Array.isArray(value.completed)
    && value.completed.every(validCompletedEntry)
    && (value.active === null || (
      value.active !== null
      && typeof value.active === 'object'
      && typeof value.active.id === 'string'
      && typeof value.active.kind === 'string'
      && typeof value.active.inputHash === 'string'
      && Array.isArray(value.active.inputStates)
      && value.active.inputStates.every(validInputState)
      && (
        value.active.candidate === null
        || validCandidate(value.active.candidate)
      )
      && (
        value.active.preparedWrites === null
        || (
          Array.isArray(value.active.preparedWrites)
          && value.active.preparedWrites.every(validPreparedWrite)
        )
      )
      && Object.hasOwn(value.active, 'quality')
      && validQuality(value.active.quality)
      && validQualityCandidateIdentity(value.active)
    ))
    && typeof value.expectedInputHash === 'string'
    && (
      value.expectedInputStates === undefined
      || (
        Array.isArray(value.expectedInputStates)
        && value.expectedInputStates.every(validInputState)
      )
    )
    && (
      value.verificationFailure === undefined
      || value.verificationFailure === null
      || validVerificationFailure(value.verificationFailure)
    );
}

export function newConversionJournal(plan) {
  return {
    schemaVersion: JOURNAL_VERSION,
    planId: plan.planId,
    status: 'running',
    phase: 'program-drafting',
    expectedInputHash: plan.inputHash,
    expectedInputStates: [...(plan.inputStates || [])],
    completed: [],
    active: null,
    verificationFailure: null,
  };
}

function phaseForAction(action) {
  if (action.kind === 'draft-program') return 'program-drafting';
  if (action.kind === 'validate-program-graph') return 'program-linking';
  if (action.kind === 'align-module') return 'implementation-aligning';
  if (
    action.kind === 'rewrite-package-boundary'
    || action.kind === 'record-final-artifacts'
    || action.kind === 'record-package-currentness'
    || action.kind === 'retire-orphaned-ownership'
    || action.kind === 'accept-program-authority'
  ) return 'finalizing';
  return 'existing-modules';
}

function migratedCompletedEntries(entries) {
  return entries.flatMap((entry) => {
    if (entry.kind !== 'assimilate-module' || !entry.id.startsWith('module:')) {
      return [{ ...entry, quality: null }];
    }
    const genesisFile = entry.id.slice('module:'.length);
    return [
      {
        id: `program:${genesisFile}`,
        kind: 'draft-program',
        changedPaths: entry.changedPaths,
        quality: null,
      },
      {
        id: `implementation:${genesisFile}`,
        kind: 'align-module',
        changedPaths: entry.changedPaths,
        quality: null,
      },
    ];
  });
}

function validVersionTwoJournal(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.schemaVersion === 2
    && typeof value.planId === 'string'
    && ['completed', 'running'].includes(value.status)
    && typeof value.expectedInputHash === 'string'
    && Array.isArray(value.completed)
    && value.completed.every(validLegacyCompletedEntry)
    && (
      value.active === null
      || (
        value.active !== null
        && typeof value.active === 'object'
        && !Array.isArray(value.active)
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
      )
    );
}

function migrateVersionTwo(value) {
  if (!validVersionTwoJournal(value)) return null;
  if ((value.active?.preparedWrites || []).length > 0) {
    fail(
      'CONVERSION_JOURNAL_UPGRADE_UNSAFE',
      'The older conversion journal contains a prepared installation and cannot be upgraded automatically.',
      {
        active: value.active,
        guidance: 'Resume with the Genesis version that prepared the write, or inspect the recovery journal before upgrading.',
      },
    );
  }
  const migrated = migratedCompletedEntries(value.completed);
  const completedWithoutEvidence = value.status === 'running'
    ? migrated.filter(({ kind }) => QUALITY_ACTION_KINDS.has(kind))
    : [];
  if (completedWithoutEvidence.length > 0) {
    fail(
      'CONVERSION_JOURNAL_UPGRADE_UNSAFE',
      'The older conversion journal cannot prove Machine Deslop evidence for an installed conversion action.',
      {
        completedActions: completedWithoutEvidence.map(({ id }) => id),
        guidance: 'Resume with the Genesis version that produced this journal, or inspect the exact installed action before restarting conversion.',
      },
    );
  }
  return {
    schemaVersion: JOURNAL_VERSION,
    planId: value.planId,
    status: value.status,
    phase: value.status === 'completed' ? 'completed' : 'program-drafting',
    expectedInputHash: value.expectedInputHash,
    completed: migrated,
    active: null,
  };
}

function validVersionThreeJournal(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.schemaVersion === 3
    && typeof value.planId === 'string'
    && ['completed', 'running'].includes(value.status)
    && JOURNAL_PHASES.has(value.phase)
    && Array.isArray(value.completed)
    && value.completed.every(validLegacyCompletedEntry)
    && (value.active === null || (
      value.active !== null
      && typeof value.active === 'object'
      && !Array.isArray(value.active)
      && typeof value.active.id === 'string'
      && typeof value.active.kind === 'string'
      && typeof value.active.inputHash === 'string'
      && Array.isArray(value.active.inputStates)
      && value.active.inputStates.every(validInputState)
      && (value.active.candidate === null || validCandidate(value.active.candidate))
      && (
        value.active.preparedWrites === null
        || (
          Array.isArray(value.active.preparedWrites)
          && value.active.preparedWrites.every(validPreparedWrite)
        )
      )
    ))
    && typeof value.expectedInputHash === 'string'
    && (
      value.expectedInputStates === undefined
      || (
        Array.isArray(value.expectedInputStates)
        && value.expectedInputStates.every(validInputState)
      )
    )
    && (
      value.verificationFailure === undefined
      || value.verificationFailure === null
      || validVerificationFailure(value.verificationFailure)
    );
}

function migrateVersionThree(value) {
  if (!validVersionThreeJournal(value)) return null;
  const completedWithoutEvidence = value.status === 'running'
    ? value.completed.filter(({ kind }) => QUALITY_ACTION_KINDS.has(kind))
    : [];
  const preparedWithoutEvidence = value.active?.preparedWrites?.length > 0
    && QUALITY_ACTION_KINDS.has(value.active.kind);
  if (completedWithoutEvidence.length > 0 || preparedWithoutEvidence) {
    fail(
      'CONVERSION_JOURNAL_UPGRADE_UNSAFE',
      'The older conversion journal cannot prove Machine Deslop evidence for an installed conversion action.',
      {
        completedActions: completedWithoutEvidence.map(({ id }) => id),
        activeAction: preparedWithoutEvidence ? value.active.id : null,
        guidance: 'Resume with the Genesis version that produced this journal, or inspect the exact installed action before restarting conversion.',
      },
    );
  }
  return {
    ...value,
    schemaVersion: JOURNAL_VERSION,
    completed: value.completed.map((entry) => ({ ...entry, quality: null })),
    active: value.active === null
      ? null
      : {
        ...value.active,
        quality: null,
        qualityCandidateIdentity: null,
      },
  };
}

export function writeConversionJournal(context, journal) {
  if (!validJournal(journal)) {
    fail('CONVERSION_JOURNAL_INVALID', 'Refusing to write a malformed conversion journal.');
  }
  return atomicJournalWrite(conversionJournalPath(context), journal);
}

export async function readConversionJournal(context, {
  writeMigration = true,
} = {}) {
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
  if (value?.schemaVersion === 2) {
    value = migrateVersionTwo(value);
    if (value && writeMigration) await atomicJournalWrite(file, value);
  }
  if (value?.schemaVersion === 3) {
    value = migrateVersionThree(value);
    if (value && writeMigration) await atomicJournalWrite(file, value);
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
    phase: phaseForAction(action),
    active: {
      id: action.id,
      kind: action.kind,
      inputHash: discovery.inputHash,
      inputStates: discovery.inputStates,
      preparedWrites: null,
      candidate: null,
      quality: null,
      qualityCandidateIdentity: null,
    },
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function reopenCompletedJournalAction(
  context,
  journal,
  action,
  discovery,
) {
  if (
    journal.active !== null
    || !journal.completed.some((entry) => entry.id === action.id)
  ) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'Only one completed conversion action can be reopened for a diagnosed Program repair.',
      {
        action: action.id,
        active: journal.active,
      },
    );
  }
  const next = {
    ...journal,
    status: 'running',
    phase: phaseForAction(action),
    expectedInputHash: discovery.inputHash,
    expectedInputStates: [...discovery.inputStates],
    completed: journal.completed.filter((entry) => entry.id !== action.id),
    active: {
      id: action.id,
      kind: action.kind,
      inputHash: discovery.inputHash,
      inputStates: discovery.inputStates,
      preparedWrites: null,
      candidate: null,
      quality: null,
      qualityCandidateIdentity: null,
    },
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function updateJournalCandidate(context, journal, action, candidate) {
  if (journal.active?.id !== action.id) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'The preserved candidate does not match the active conversion action.',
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
      candidate: {
        directory: candidate.directory,
        attempt: candidate.attempt,
        diagnostics: [...candidate.diagnostics],
        sessionId: candidate.sessionId || null,
      },
    },
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function recordJournalActionQuality(
  context,
  journal,
  action,
  quality,
  candidateIdentity,
) {
  if (journal.active?.id !== action.id) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'The completed Machine quality pass does not match the active conversion action.',
      {
        expected: journal.active?.id,
        actual: action.id,
      },
    );
  }
  if (!validQuality(quality) || candidateIdentity !== quality?.afterIdentity) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'The completed Machine quality pass lacks its exact candidate identity.',
      { action: action.id },
    );
  }
  if (journal.active.preparedWrites !== null) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'Machine quality evidence must be checkpointed before installation is prepared.',
      { action: action.id },
    );
  }
  if (journal.active.quality !== null) {
    if (stableJson(journal.active.quality) !== stableJson(quality)) {
      fail(
        'CONVERSION_JOURNAL_INVALID',
        'The active conversion action cannot replace its completed Machine quality evidence.',
        { action: action.id },
      );
    }
    if (journal.active.qualityCandidateIdentity === candidateIdentity) return journal;
    if (journal.active.qualityCandidateIdentity !== undefined) {
      fail(
        'CONVERSION_JOURNAL_INVALID',
        'The active conversion action cannot replace its completed Machine quality identity.',
        { action: action.id },
      );
    }
  }
  const next = {
    ...journal,
    active: {
      ...journal.active,
      quality,
      qualityCandidateIdentity: candidateIdentity,
    },
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function prepareJournalAction(
  context,
  journal,
  action,
  writes,
  quality = null,
) {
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
  if (!validQuality(quality)) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'The prepared conversion action has invalid Machine Deslop evidence.',
      { action: action.id },
    );
  }
  requireActionQuality(action, quality, 'prepared', { writes });
  if (
    quality !== null
    && (
      journal.active.quality === null
      || (
        journal.active.qualityCandidateIdentity !== quality.afterIdentity
        && !(
          journal.active.qualityCandidateIdentity === undefined
          && Array.isArray(journal.active.preparedWrites)
        )
      )
    )
  ) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'The prepared conversion action did not checkpoint its completed Machine quality evidence.',
      { action: action.id },
    );
  }
  if (
    journal.active.quality !== null
    && stableJson(journal.active.quality) !== stableJson(quality)
  ) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'The conversion action cannot replace its exact prepared Machine Deslop evidence.',
      { action: action.id },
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
      quality,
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
  discovery,
  quality = null,
) {
  if (!validQuality(quality)) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'The completed conversion action has invalid Machine Deslop evidence.',
      { action: action.id },
    );
  }
  requireActionQuality(action, quality, 'completed', {
    writes: journal.active?.preparedWrites,
    changedPaths,
  });
  if (
    Array.isArray(journal.active?.preparedWrites)
    && stableJson(journal.active.quality) !== stableJson(quality)
  ) {
    fail(
      'CONVERSION_JOURNAL_INVALID',
      'The completed conversion action does not retain its exact prepared Machine Deslop evidence.',
      { action: action.id },
    );
  }
  const next = {
    ...journal,
    expectedInputHash: discovery.inputHash,
    expectedInputStates: [...discovery.inputStates],
    completed: [
      ...journal.completed,
      {
        id: action.id,
        kind: action.kind,
        changedPaths: [...new Set(changedPaths)].sort(),
        quality,
      },
    ],
    active: null,
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function refreshConversionJournalInput(
  context,
  journal,
  discovery,
) {
  const next = {
    ...journal,
    expectedInputHash: discovery.inputHash,
    expectedInputStates: [...discovery.inputStates],
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function recordConversionVerificationFailure(
  context,
  journal,
  { code, repairablePaths },
) {
  const next = {
    ...journal,
    phase: 'finalizing',
    verificationFailure: {
      code,
      repairablePaths: [...new Set(repairablePaths)].sort(),
    },
  };
  await writeConversionJournal(context, next);
  return next;
}

export async function completeConversionJournal(context, journal, discovery) {
  const next = {
    ...journal,
    status: 'completed',
    phase: 'completed',
    expectedInputHash: discovery.inputHash,
    expectedInputStates: [...discovery.inputStates],
    active: null,
    verificationFailure: null,
  };
  await writeConversionJournal(context, next);
  return next;
}

export { JOURNAL_VERSION };
