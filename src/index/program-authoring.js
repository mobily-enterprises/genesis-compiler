import {
  mkdir,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { gitContext } from './git.js';
import { inspectProgramAuthoringEligibility } from './program-authoring-eligibility.js';
import { prepareProgramCandidate } from './program-candidate.js';
import {
  installProgramWrites,
  programInstallPlanHash,
  readProgramInstallJournal,
  recoverProgramInstall,
} from './program-install.js';
import { assertCompletedFileInstallJournal } from './project-install.js';
import {
  inspectProgramProposalInput,
  proposeProgram,
} from './program-proposer.js';
import { readProgramReceipt } from './program-receipt.js';
import {
  abortReadyProposal,
  loadReadyProposalForInstall,
  readyProposalStoreRoot,
  withReadyProposalAttempt,
} from './ready-proposal-store.js';
import { createProgressEmitter, stableJson } from './utils.js';

const MODE = 'AUTHOR_PROGRAM';
const PROPOSAL_KINDS = new Set(['program', 'update-from-blueprint']);

function requestError(message, details = undefined) {
  throw new GenesisError('PROGRAM_AUTHORING_REQUEST_INVALID', message, details);
}

function normalizeRequest(options = {}) {
  const {
    abort = false,
    authority = 'preserve',
    installFaultInjector = null,
    onEvent = null,
    projectRoot,
    proposalKind = 'program',
    runner = null,
    write = false,
  } = options;
  if (
    typeof projectRoot !== 'string'
    || !projectRoot
    || typeof abort !== 'boolean'
    || typeof write !== 'boolean'
    || abort && write
    || !['preserve', 'blueprint'].includes(authority)
    || !PROPOSAL_KINDS.has(proposalKind)
    || (proposalKind === 'program') !== (authority === 'preserve')
    || (runner !== null && typeof runner !== 'function')
    || (onEvent !== null && typeof onEvent !== 'function')
    || (installFaultInjector !== null && typeof installFaultInjector !== 'function')
    || options.resume === true
  ) {
    requestError('Program authoring requires one project root and one valid lifecycle action.');
  }
  return Object.freeze({
    abort,
    authority,
    installFaultInjector,
    onEvent,
    projectRoot: path.resolve(projectRoot),
    proposalKind,
    runner,
    write,
  });
}

const emit = createProgressEmitter('genesis.program-authoring', { freeze: true });

function generation(attempts = 0, usage = null) {
  return Object.freeze({
    attempts,
    modelTurns: usage?.modelTurns ?? attempts,
    repairCount: Math.max(0, attempts - 1),
    firstProposalPassed: usage?.firstProposalPassed
      ?? (attempts === 0 ? null : attempts === 1),
    tokenUsage: usage?.tokenUsage ?? null,
    activity: usage?.activity ?? null,
    modelMilliseconds: usage?.modelMilliseconds ?? 0,
    deterministicToolMilliseconds: usage?.deterministicToolMilliseconds ?? 0,
    budget: usage?.budget ?? null,
  });
}

function semanticDisposition(changedFiles) {
  return changedFiles.some((filePath) => (
    filePath.startsWith('genesis/') && filePath.endsWith('.md')
  )) ? 'changed' : 'already-current';
}

function unchangedResult(eligibility) {
  return {
    status: 'unchanged',
    mode: MODE,
    summary: 'The living Blueprint and accepted Program already match.',
    semanticDisposition: 'already-current',
    applied: false,
    programFiles: eligibility.programFiles,
    changedFiles: [],
    diff: '',
    diagnostics: [],
    guidance: 'Edit genesis/blueprint.md when the product description changes.',
    generation: generation(),
  };
}

function blockedResult(result) {
  return {
    status: 'blocked',
    mode: MODE,
    summary: 'The complete Program proposal did not pass deterministic validation.',
    semanticDisposition: 'undetermined',
    applied: false,
    programFiles: result.files.map(({ path: programPath }) => programPath),
    changedFiles: [],
    diff: '',
    diagnostics: result.diagnostics,
    guidance: 'Clarify genesis/blueprint.md, then run genesis program again for a fresh attempt.',
    generation: generation(result.attempts, result.usage),
  };
}

async function materializeProgram(candidateRoot, files) {
  for (const file of files) {
    const absolute = path.join(candidateRoot, ...file.path.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true, mode: 0o700 });
    await writeFile(absolute, file.source, { flag: 'wx', mode: 0o600 });
  }
  return files.map(({ path: filePath, contentHash }) => ({
    path: filePath,
    contentHash,
    mode: 0o100600,
  }));
}

async function proposalResult({
  authority,
  projectRoot,
  inputHash,
  proposal,
  generated,
}) {
  const observed = await inspectProgramProposalInput({ authority, projectRoot });
  if (observed.inputHash !== inputHash) {
    throw new GenesisError(
      'PROGRAM_PROPOSER_INPUT_CHANGED',
      'Blueprint or accepted Program changed before the ready proposal could be shown.',
      { expectedInputHash: inputHash, observedInputHash: observed.inputHash },
    );
  }
  const candidate = await prepareProgramCandidate({
    projectRoot,
    candidateRoot: proposal.candidateRoot,
    authority,
    expectedInputHash: inputHash,
  });
  if (candidate.installationPlanHash !== proposal.installationPlanHash) {
    throw new GenesisError(
      'PROGRAM_INSTALL_IDENTITY_MISMATCH',
      'The displayed Program installation plan differs from the exact ready proposal.',
    );
  }
  const attempts = generated?.attempts || 0;
  const disposition = semanticDisposition(candidate.changedFiles);
  return {
    status: 'ready',
    mode: MODE,
    summary: disposition === 'already-current'
      ? attempts === 0
        ? 'Reused the reviewed assertion that the accepted Program already expresses the changed Blueprint.'
        : 'AUTHOR_PROGRAM asserts that the accepted Program already expresses every guarantee in the changed Blueprint.'
      : attempts === 0
        ? 'Reused the unchanged ready Program proposal without a model call.'
        : 'Prepared one complete Program proposal for review.',
    semanticDisposition: disposition,
    applied: false,
    programFiles: candidate.programFiles,
    changedFiles: candidate.changedFiles,
    diff: candidate.diff,
    diagnostics: [],
    guidance: disposition === 'already-current'
      ? 'Review this semantic no-change assertion and the complete accepted Program; run genesis program --write only if the changed Blueprint is already fully covered, or genesis program --abort if it is not.'
      : 'Review the complete Program diff, then run genesis program --write.',
    generation: generation(attempts, generated?.usage),
  };
}

async function propose(request, storeRoot, eligibility) {
  const inspected = await inspectProgramProposalInput({
    authority: request.authority,
    projectRoot: request.projectRoot,
  });
  if (inspected.inputHash !== eligibility.runInputs.inputHash) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_INPUT_CHANGED',
      'Program inputs changed after eligibility inspection.',
    );
  }
  const attempted = await withReadyProposalAttempt({
    storeRoot,
    kind: request.proposalKind,
    inputIdentity: inspected.inputHash,
  }, async (attempt) => {
    const generated = await proposeProgram({
      projectRoot: request.projectRoot,
      privateRoot: attempt.candidateRoot,
      authority: request.authority,
      expectedInputHash: inspected.inputHash,
      runner: request.runner,
      onEvent: request.onEvent,
    });
    if (generated.status !== 'ready') return generated;
    const manifest = await materializeProgram(attempt.candidateRoot, generated.files);
    const candidate = await prepareProgramCandidate({
      projectRoot: request.projectRoot,
      candidateRoot: attempt.candidateRoot,
      authority: request.authority,
      expectedInputHash: inspected.inputHash,
    });
    await attempt.markReady(manifest, {
      installationPlanHash: candidate.installationPlanHash,
    });
    return generated;
  });
  if (attempted.value?.status === 'blocked') {
    const result = blockedResult(attempted.value);
    await emit(request.onEvent, 'PROGRAM_PROPOSAL_BLOCKED', result.summary, {
      attempts: result.generation.attempts,
    });
    return result;
  }
  const result = await proposalResult({
    projectRoot: request.projectRoot,
    authority: request.authority,
    inputHash: inspected.inputHash,
    proposal: attempted.proposal,
    generated: attempted.value,
  });
  await emit(request.onEvent, 'PROGRAM_PROPOSAL_READY', result.summary, {
    programFiles: result.programFiles,
    changedFiles: result.changedFiles,
    semanticDisposition: result.semanticDisposition,
    attempts: result.generation.attempts,
  });
  return result;
}

async function installReady(request, storeRoot) {
  return loadReadyProposalForInstall({
    storeRoot,
    kind: request.proposalKind,
  }, async (installation) => {
    let journal = await readProgramInstallJournal(installation.installJournalPath);
    let prepared = null;
    if (journal) {
      if (programInstallPlanHash(journal.operations) !== installation.installationPlanHash) {
        throw new GenesisError(
          'PROGRAM_INSTALL_IDENTITY_MISMATCH',
          'The Program installation journal does not belong to the exact ready proposal.',
        );
      }
      journal = await recoverProgramInstall({
        projectRoot: request.projectRoot,
        journalPath: installation.installJournalPath,
        runId: installation.proposalHash,
        inputIdentity: installation.inputIdentity,
        faultInjector: request.installFaultInjector,
      });
    } else {
      const inspected = await inspectProgramProposalInput({
        authority: request.authority,
        projectRoot: request.projectRoot,
      });
      if (inspected.inputHash !== installation.inputIdentity) {
        throw new GenesisError(
          'PROGRAM_PROPOSER_INPUT_CHANGED',
          'The ready Program proposal no longer matches the living Blueprint and accepted Program.',
          {
            expectedInputHash: installation.inputIdentity,
            observedInputHash: inspected.inputHash,
          },
        );
      }
      prepared = await prepareProgramCandidate({
        projectRoot: request.projectRoot,
        candidateRoot: installation.candidateRoot,
        authority: request.authority,
        expectedInputHash: installation.inputIdentity,
      });
      if (prepared.installationPlanHash !== installation.installationPlanHash) {
        throw new GenesisError(
          'PROGRAM_INSTALL_IDENTITY_MISMATCH',
          'The Program installation plan changed after the proposal became ready.',
        );
      }
      if (prepared.operations.length > 0) {
        journal = await installProgramWrites({
          projectRoot: request.projectRoot,
          journalPath: installation.installJournalPath,
          runId: installation.proposalHash,
          inputIdentity: installation.inputIdentity,
          operations: prepared.operations,
          faultInjector: request.installFaultInjector,
        });
      }
    }

    if (journal) {
      assertCompletedFileInstallJournal(
        journal,
        'PROGRAM_INSTALL_JOURNAL_INVALID',
        'Program installation did not reach its completed roll-forward state.',
      );
    }
    const accepted = await readProgramReceipt(request.projectRoot);
    if (accepted.status !== 'current') {
      throw new GenesisError(
        'PROGRAM_INSTALL_CONCURRENT_CHANGE',
        'Installed Program did not become the exact current accepted Program.',
        { status: accepted.status, diagnostics: accepted.diagnostics },
      );
    }
    const verified = await prepareProgramCandidate({
      projectRoot: request.projectRoot,
      candidateRoot: installation.candidateRoot,
      authority: request.authority,
    });
    if (
      stableJson(accepted.receipt) !== stableJson(verified.receipt)
      || verified.operations.length !== 0
    ) {
      throw new GenesisError(
        'PROGRAM_INSTALL_CONCURRENT_CHANGE',
        'Installed Program differs from the exact ready candidate.',
      );
    }
    const changedFiles = journal
      ? journal.operations.map(({ path: operationPath }) => operationPath)
      : prepared?.changedFiles || [];
    const disposition = semanticDisposition(changedFiles);
    await installation.finalize();
    const result = {
      status: changedFiles.length > 0 ? 'updated' : 'unchanged',
      mode: MODE,
      summary: disposition === 'already-current'
        ? changedFiles.length > 0
          ? 'Accepted the reviewed assertion that the Program already expresses the changed Blueprint.'
          : 'The reviewed semantic no-change assertion was already installed.'
        : changedFiles.length > 0
          ? 'Installed the reviewed complete Program proposal.'
          : 'The reviewed Program proposal was already installed.',
      semanticDisposition: disposition,
      applied: changedFiles.length > 0,
      programFiles: verified.programFiles,
      changedFiles,
      diff: '',
      diagnostics: [],
      guidance: 'Select the compact technology stack, then run genesis realize.',
      generation: generation(),
    };
    await emit(request.onEvent, 'PROGRAM_INSTALLED', result.summary, {
      programFiles: result.programFiles,
      changedFiles,
      semanticDisposition: disposition,
    });
    return result;
  });
}

async function abortProposal(request, storeRoot) {
  const aborted = await abortReadyProposal({
    storeRoot,
    kind: request.proposalKind,
  });
  const result = {
    status: aborted.discarded ? 'aborted' : 'unchanged',
    mode: MODE,
    summary: aborted.discarded
      ? 'Discarded the private Program proposal.'
      : 'There is no private Program proposal to discard.',
    semanticDisposition: 'not-applicable',
    applied: false,
    programFiles: [],
    changedFiles: [],
    diff: '',
    diagnostics: [],
    guidance: 'Run genesis program to create a fresh proposal from the living Blueprint.',
    generation: generation(),
  };
  await emit(request.onEvent, 'PROGRAM_ABORTED', result.summary);
  return result;
}

export async function authorProgramProject(options) {
  const request = normalizeRequest(options);
  const context = await gitContext(request.projectRoot);
  const projectRequest = Object.freeze({
    ...request,
    projectRoot: context.projectRoot,
  });
  const storeRoot = await readyProposalStoreRoot(context);
  if (projectRequest.abort) return abortProposal(projectRequest, storeRoot);
  if (projectRequest.write) return installReady(projectRequest, storeRoot);

  const eligibility = await inspectProgramAuthoringEligibility({
    authority: projectRequest.authority,
    projectRoot: projectRequest.projectRoot,
  });
  if (eligibility.status === 'unchanged') {
    const result = unchangedResult(eligibility);
    await emit(projectRequest.onEvent, 'PROGRAM_UNCHANGED', result.summary, {
      programFiles: result.programFiles,
    });
    return result;
  }
  return propose(projectRequest, storeRoot, eligibility);
}
