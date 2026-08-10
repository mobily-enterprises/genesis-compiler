import { GenesisError } from './errors.js';
import {
  installProjectOperations,
  PROJECT_INSTALL_FAULT_POINTS,
  PROJECT_INSTALL_SCHEMA_VERSION,
  PROJECT_INSTALL_TRANSITIONS,
  projectInstallPlanHash,
  readProjectInstallJournal,
  recoverProjectInstall,
} from './project-install.js';

export const PROGRAM_INSTALL_FAULT_POINTS = PROJECT_INSTALL_FAULT_POINTS;
export const PROGRAM_INSTALL_SCHEMA_VERSION = PROJECT_INSTALL_SCHEMA_VERSION;
export const PROGRAM_INSTALL_TRANSITIONS = PROJECT_INSTALL_TRANSITIONS;

function compatibilityError(error) {
  if (
    !(error instanceof GenesisError)
    || typeof error.code !== 'string'
    || !error.code.startsWith('PROJECT_INSTALL_')
  ) return error;
  const planIdentityMismatch = (
    error.code === 'PROJECT_INSTALL_JOURNAL_INVALID'
    && error.message === 'Project installation journal operations do not match its exact plan hash.'
  );
  const code = planIdentityMismatch
    ? 'PROGRAM_INSTALL_IDENTITY_MISMATCH'
    : error.code.replace(/^PROJECT_INSTALL_/u, 'PROGRAM_INSTALL_');
  return new GenesisError(
    code,
    error.message
      .replaceAll('Project installation', 'Program installation')
      .replaceAll('Project write', 'Program write')
      .replaceAll('Project deletion', 'Program deletion'),
    error.details,
  );
}

async function withCompatibilityErrors(operation) {
  try {
    return await operation();
  } catch (error) {
    throw compatibilityError(error);
  }
}

function requestedOperations({ operations, writes, deletions }) {
  if (operations !== undefined) {
    if (writes !== undefined || deletions !== undefined || !Array.isArray(operations)) {
      throw new GenesisError(
        'PROGRAM_INSTALL_JOURNAL_INVALID',
        'Use either ordered operations or the legacy writes/deletions fields, not both.',
      );
    }
    return operations;
  }
  if (!Array.isArray(writes) || (deletions !== undefined && !Array.isArray(deletions))) {
    throw new GenesisError(
      'PROGRAM_INSTALL_JOURNAL_INVALID',
      'Program installation requires one ordered operation list.',
    );
  }
  return [
    ...writes.map((write) => ({ ...write, action: 'write' })),
    ...(deletions || []).map((deletion) => ({ ...deletion, action: 'delete' })),
  ];
}

/** Compatibility name for the generic ordered project-install plan identity. */
export function programInstallPlanHash(operations) {
  try {
    return projectInstallPlanHash(operations);
  } catch (error) {
    throw compatibilityError(error);
  }
}

/**
 * Compatibility wrapper for Program callers. New callers should use the
 * ordered `installProjectOperations` API directly.
 */
export async function installProgramWrites({
  projectRoot,
  journalPath,
  runId,
  inputIdentity,
  planHash = null,
  operations,
  writes,
  deletions,
  faultInjector = null,
}) {
  const selected = requestedOperations({ operations, writes, deletions });
  const acceptedPlanHash = planHash ?? programInstallPlanHash(selected);
  return withCompatibilityErrors(() => installProjectOperations({
    projectRoot,
    journalPath,
    runId,
    inputIdentity,
    planHash: acceptedPlanHash,
    operations: selected,
    faultInjector,
  }));
}

/**
 * Compatibility recovery accepts an omitted plan hash because older Program
 * callers bind it immediately before this call. Generic callers must provide
 * their accepted plan hash explicitly.
 */
export async function recoverProgramInstall({
  projectRoot,
  journalPath,
  runId,
  inputIdentity,
  planHash = null,
  faultInjector = null,
}) {
  return withCompatibilityErrors(async () => {
    let acceptedPlanHash = planHash;
    if (acceptedPlanHash === null) {
      const journal = await readProjectInstallJournal(journalPath);
      if (journal === null) {
        throw new GenesisError(
          'PROJECT_INSTALL_REQUIRED',
          'There is no Project installation journal to recover.',
          { journalPath },
        );
      }
      acceptedPlanHash = journal.planHash;
    }
    return recoverProjectInstall({
      projectRoot,
      journalPath,
      runId,
      inputIdentity,
      planHash: acceptedPlanHash,
      faultInjector,
    });
  });
}

export const resumeProgramInstall = recoverProgramInstall;

export async function readProgramInstallJournal(journalPath) {
  return withCompatibilityErrors(() => readProjectInstallJournal(journalPath));
}
