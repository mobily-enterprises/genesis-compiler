import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { prepareBlueprintCandidate } from './blueprint-candidate.js';
import {
  inspectBlueprintProposalInput,
  proposeBlueprint,
} from './blueprint-proposer.js';
import { GenesisError } from './errors.js';
import { gitContext } from './git.js';
import {
  installProjectOperations,
  projectInstallPlanHash,
  readProjectInstallJournal,
  recoverProjectInstall,
} from './project-install.js';
import { authorProgramProject } from './program-authoring.js';
import { isDiscoverableProgramPath } from './program-paths.js';
import { readProgramReceipt, PROGRAM_RECEIPT_PATH } from './program-receipt.js';
import {
  abortReadyProposal,
  inspectCurrentReadyProposal,
  loadReadyProposalForInstall,
  readyProposalStoreRoot,
  withReadyProposalAttempt,
} from './ready-proposal-store.js';
import { sha256, stableJson } from './utils.js';

const MODE = 'UPDATE_PROJECT';
const BLUEPRINT_PATH = 'genesis/blueprint.md';
const UPDATE_KINDS = Object.freeze({
  blueprint: 'update-from-blueprint',
  program: 'update-from-program',
});

function requestInvalid(message, details = undefined) {
  throw new GenesisError('UPDATE_REQUEST_INVALID', message, details);
}

function normalizeRequest(options = {}) {
  const {
    abort = false,
    installFaultInjector = null,
    onEvent = null,
    projectRoot,
    resolveFrom = null,
    runner = null,
    write = false,
  } = options;
  if (
    typeof projectRoot !== 'string'
    || !projectRoot
    || typeof abort !== 'boolean'
    || typeof write !== 'boolean'
    || abort && write
    || ![null, 'blueprint', 'program'].includes(resolveFrom)
    || (runner !== null && typeof runner !== 'function')
    || (onEvent !== null && typeof onEvent !== 'function')
    || (installFaultInjector !== null && typeof installFaultInjector !== 'function')
    || options.resume === true
  ) {
    requestInvalid('Authority update requires one project and one valid lifecycle action.');
  }
  return Object.freeze({
    abort,
    installFaultInjector,
    onEvent,
    projectRoot: path.resolve(projectRoot),
    resolveFrom,
    runner,
    write,
  });
}

function action(id, argv, {
  direction = null,
  reviewRequired = false,
} = {}) {
  return Object.freeze({
    id,
    argv: Object.freeze([...argv]),
    direction,
    reviewRequired,
  });
}

const NEXT_ACTION = action('navigator.next', ['genesis', 'next']);

function proposeAction(direction, explicit = false) {
  return action(
    `update.propose-from-${direction}`,
    explicit
      ? ['genesis', 'update', '--resolve-from', direction]
      : ['genesis', 'update'],
    { direction, reviewRequired: false },
  );
}

function installAction(direction) {
  return action('update.install-reviewed', ['genesis', 'update', '--write'], {
    direction,
    reviewRequired: true,
  });
}

function abortAction(direction) {
  return action('update.abort-reviewed', ['genesis', 'update', '--abort'], {
    direction,
    reviewRequired: true,
  });
}

async function emit(onEvent, code, message, details = {}) {
  if (!onEvent) return;
  await onEvent(Object.freeze({
    type: 'genesis.update',
    code,
    message,
    details: Object.freeze({ ...details }),
  }));
}

function generation(value = null) {
  return value || Object.freeze({
    attempts: 0,
    modelTurns: 0,
    repairCount: 0,
    firstProposalPassed: null,
    tokenUsage: null,
    activity: null,
    modelMilliseconds: 0,
    deterministicToolMilliseconds: 0,
    budget: null,
  });
}

function baseResult({
  actions = [],
  applied = false,
  changedFiles = [],
  diagnostics = [],
  diff = '',
  direction = null,
  generation: generationValue = null,
  guidance,
  nextAction = null,
  programFiles = [],
  status,
  summary,
}) {
  return {
    status,
    mode: MODE,
    direction,
    summary,
    applied,
    blueprintPath: BLUEPRINT_PATH,
    programFiles,
    changedFiles,
    diff,
    diagnostics,
    guidance,
    machine: Object.freeze({ status: 'not-updated' }),
    nextAction,
    actions: Object.freeze([...actions]),
    generation: generation(generationValue),
  };
}

function blockedAuthorityResult(receipt) {
  return baseResult({
    status: 'blocked',
    summary: 'Blueprint and Program authority cannot be updated from this receipt state.',
    diagnostics: receipt.diagnostics.length > 0
      ? receipt.diagnostics
      : [{
        code: 'UPDATE_AUTHORITY_INVALID',
        message: `Accepted Program receipt is ${receipt.status}.`,
      }],
    guidance: 'Restore a valid accepted Blueprint/Program receipt before selecting an authority update.',
  });
}

function conflictResult(receipt) {
  const choices = [
    proposeAction('blueprint', true),
    proposeAction('program', true),
  ];
  return baseResult({
    status: 'blocked',
    summary: 'Blueprint and Program both changed after their last acceptance.',
    diagnostics: [{
      code: 'BLUEPRINT_PROGRAM_CONFLICT',
      message: 'Choose exactly one complete authority; Genesis will not merge them.',
      details: {
        receipt: receipt.path,
        status: receipt.status,
      },
    }],
    guidance: 'Choose Blueprint or Program explicitly. No proposal was generated and no project file was written.',
    actions: choices,
    nextAction: null,
  });
}

function selectedDirection(receipt, resolveFrom) {
  if (receipt.status === 'current') {
    if (resolveFrom !== null) {
      requestInvalid('--resolve-from is only valid when Blueprint and Program both changed.', {
        receiptStatus: receipt.status,
      });
    }
    return null;
  }
  if (receipt.status === 'blueprint-stale') {
    if (resolveFrom !== null) {
      requestInvalid('--resolve-from is only valid when Blueprint and Program both changed.', {
        receiptStatus: receipt.status,
      });
    }
    return 'blueprint';
  }
  if (receipt.status === 'program-stale') {
    if (resolveFrom !== null) {
      requestInvalid('--resolve-from is only valid when Blueprint and Program both changed.', {
        receiptStatus: receipt.status,
      });
    }
    return 'program';
  }
  if (receipt.status === 'program-and-blueprint-stale') return resolveFrom;
  return undefined;
}

function assertUpdateChangedFiles(direction, changedFiles) {
  const invalid = direction === 'program'
    ? changedFiles.find((file) => ![BLUEPRINT_PATH, PROGRAM_RECEIPT_PATH].includes(file))
    : changedFiles.find((file) => !(
      isDiscoverableProgramPath(file)
      || file === PROGRAM_RECEIPT_PATH
      || file.startsWith('.genesis/index/')
    ));
  if (invalid) {
    throw new GenesisError(
      'UPDATE_WRITE_BOUNDARY_INVALID',
      'Authority update attempted to cross its exact Blueprint/Program boundary.',
      { direction, path: invalid },
    );
  }
}

function wrapProgramResult(result, direction, { explicitResolution = false } = {}) {
  assertUpdateChangedFiles(direction, result.changedFiles || []);
  if (result.status === 'ready') {
    const install = installAction(direction);
    const abort = abortAction(direction);
    return baseResult({
      ...result,
      direction,
      nextAction: install,
      actions: [install, abort],
      guidance: 'Review the complete Program diff, then install or abort this exact proposal in a separate invocation.',
      generation: result.generation,
    });
  }
  if (result.status === 'blocked') {
    const retry = proposeAction(direction, explicitResolution);
    return baseResult({
      ...result,
      direction,
      nextAction: retry,
      actions: [retry],
      guidance: 'Clarify the complete winning Blueprint, then request a fresh authority proposal.',
      generation: result.generation,
    });
  }
  if (result.status === 'aborted') {
    const next = proposeAction(direction, explicitResolution);
    return baseResult({
      ...result,
      direction,
      nextAction: next,
      actions: [next],
      guidance: 'The reviewed authority proposal was discarded. A fresh proposal is a separate invocation.',
      generation: result.generation,
    });
  }
  return baseResult({
    ...result,
    direction,
    nextAction: NEXT_ACTION,
    actions: [NEXT_ACTION],
    guidance: 'Blueprint and Program are accepted. Machine was not updated; request the next transition separately.',
    generation: result.generation,
  });
}

async function materializeBlueprint(candidateRoot, source) {
  const absolute = path.join(candidateRoot, ...BLUEPRINT_PATH.split('/'));
  await mkdir(path.dirname(absolute), { recursive: true, mode: 0o700 });
  await writeFile(absolute, source, { flag: 'wx', mode: 0o600 });
  return [{
    path: BLUEPRINT_PATH,
    contentHash: sha256(source),
    mode: 0o100600,
  }];
}

async function blueprintProposalResult({ generated, projectRoot, proposal }) {
  const inspected = await inspectBlueprintProposalInput({ projectRoot });
  if (inspected.inputHash !== proposal.inputIdentity) {
    throw new GenesisError(
      'BLUEPRINT_PROPOSER_INPUT_CHANGED',
      'The winning Program changed before its ready Blueprint could be shown.',
      {
        expectedInputHash: proposal.inputIdentity,
        observedInputHash: inspected.inputHash,
      },
    );
  }
  const candidate = await prepareBlueprintCandidate({
    projectRoot,
    candidateRoot: proposal.candidateRoot,
    expectedInputHash: proposal.inputIdentity,
  });
  if (candidate.installationPlanHash !== proposal.installationPlanHash) {
    throw new GenesisError(
      'BLUEPRINT_INSTALL_IDENTITY_MISMATCH',
      'The displayed Blueprint installation plan differs from the exact ready proposal.',
    );
  }
  const install = installAction('program');
  const abort = abortAction('program');
  return baseResult({
    status: 'ready',
    direction: 'program',
    summary: generated?.attempts === 0
      ? 'Reused the unchanged ready full-Blueprint proposal without a model call.'
      : 'Prepared one full Blueprint proposal for review.',
    applied: false,
    programFiles: candidate.programFiles,
    changedFiles: candidate.changedFiles,
    diff: candidate.diff,
    diagnostics: [],
    guidance: 'Review the complete Blueprint diff, then install or abort this exact proposal in a separate invocation.',
    nextAction: install,
    actions: [install, abort],
    generation: generated
      ? {
        attempts: generated.attempts,
        modelTurns: generated.attempts,
        repairCount: Math.max(0, generated.attempts - 1),
        firstProposalPassed: generated.attempts === 1,
        tokenUsage: null,
        activity: null,
        modelMilliseconds: 0,
        deterministicToolMilliseconds: 0,
        budget: null,
      }
      : null,
  });
}

async function proposeFromProgram(request, storeRoot, { explicitResolution = false } = {}) {
  const inspected = await inspectBlueprintProposalInput({
    projectRoot: request.projectRoot,
  });
  const attempted = await withReadyProposalAttempt({
    storeRoot,
    kind: UPDATE_KINDS.program,
    inputIdentity: inspected.inputHash,
  }, async (attempt) => {
    const generated = await proposeBlueprint({
      projectRoot: request.projectRoot,
      privateRoot: attempt.candidateRoot,
      expectedInputHash: inspected.inputHash,
      runner: request.runner,
      onEvent: request.onEvent,
    });
    if (generated.status !== 'ready') return generated;
    const manifest = await materializeBlueprint(attempt.candidateRoot, generated.source);
    const candidate = await prepareBlueprintCandidate({
      projectRoot: request.projectRoot,
      candidateRoot: attempt.candidateRoot,
      expectedInputHash: inspected.inputHash,
    });
    await attempt.markReady(manifest, {
      installationPlanHash: candidate.installationPlanHash,
    });
    return generated;
  });
  if (attempted.value?.status === 'blocked') {
    const next = proposeAction('program', explicitResolution);
    return baseResult({
      status: 'blocked',
      direction: 'program',
      summary: 'The full Blueprint proposal did not pass deterministic validation.',
      programFiles: inspected.inputs.programFiles.map(({ path: programPath }) => programPath),
      diagnostics: attempted.value.diagnostics,
      guidance: 'Repair the winning complete Program if necessary, then request a fresh full-Blueprint proposal.',
      nextAction: next,
      actions: [next],
      generation: {
        attempts: attempted.value.attempts,
        modelTurns: attempted.value.attempts,
        repairCount: Math.max(0, attempted.value.attempts - 1),
        firstProposalPassed: false,
        tokenUsage: null,
        activity: null,
        modelMilliseconds: 0,
        deterministicToolMilliseconds: 0,
        budget: null,
      },
    });
  }
  return blueprintProposalResult({
    generated: attempted.value,
    projectRoot: request.projectRoot,
    proposal: attempted.proposal,
  });
}

function assertCompletedJournal(journal) {
  if (journal?.status !== 'completed' || journal.nextOperation !== journal.operations.length) {
    throw new GenesisError(
      'BLUEPRINT_INSTALL_JOURNAL_INVALID',
      'Blueprint installation did not reach its completed roll-forward state.',
    );
  }
}

async function installProgramWinner(request, storeRoot) {
  return loadReadyProposalForInstall({
    storeRoot,
    kind: UPDATE_KINDS.program,
  }, async (installation) => {
    let journal = await readProjectInstallJournal(installation.installJournalPath);
    let prepared = null;
    if (journal) {
      if (projectInstallPlanHash(journal.operations) !== installation.installationPlanHash) {
        throw new GenesisError(
          'BLUEPRINT_INSTALL_IDENTITY_MISMATCH',
          'The Blueprint installation journal does not belong to the exact ready proposal.',
        );
      }
      journal = await recoverProjectInstall({
        projectRoot: request.projectRoot,
        journalPath: installation.installJournalPath,
        runId: installation.proposalHash,
        inputIdentity: installation.inputIdentity,
        planHash: installation.installationPlanHash,
        faultInjector: request.installFaultInjector,
      });
    } else {
      const inspected = await inspectBlueprintProposalInput({
        projectRoot: request.projectRoot,
      });
      if (inspected.inputHash !== installation.inputIdentity) {
        throw new GenesisError(
          'BLUEPRINT_PROPOSER_INPUT_CHANGED',
          'The ready Blueprint no longer matches its frozen complete Program.',
          {
            expectedInputHash: installation.inputIdentity,
            observedInputHash: inspected.inputHash,
          },
        );
      }
      prepared = await prepareBlueprintCandidate({
        projectRoot: request.projectRoot,
        candidateRoot: installation.candidateRoot,
        expectedInputHash: installation.inputIdentity,
      });
      if (prepared.installationPlanHash !== installation.installationPlanHash) {
        throw new GenesisError(
          'BLUEPRINT_INSTALL_IDENTITY_MISMATCH',
          'The Blueprint installation plan changed after review.',
        );
      }
      if (prepared.operations.length > 0) {
        journal = await installProjectOperations({
          projectRoot: request.projectRoot,
          journalPath: installation.installJournalPath,
          runId: installation.proposalHash,
          inputIdentity: installation.inputIdentity,
          planHash: installation.installationPlanHash,
          operations: prepared.operations,
          faultInjector: request.installFaultInjector,
        });
      }
    }
    if (journal) assertCompletedJournal(journal);
    const accepted = await readProgramReceipt(request.projectRoot);
    if (accepted.status !== 'current') {
      throw new GenesisError(
        'BLUEPRINT_INSTALL_CONCURRENT_CHANGE',
        'Installed Blueprint did not accept the exact frozen complete Program.',
        { status: accepted.status, diagnostics: accepted.diagnostics },
      );
    }
    const verified = await prepareBlueprintCandidate({
      projectRoot: request.projectRoot,
      candidateRoot: installation.candidateRoot,
    });
    if (
      stableJson(accepted.receipt) !== stableJson(verified.receipt)
      || verified.operations.length !== 0
    ) {
      throw new GenesisError(
        'BLUEPRINT_INSTALL_CONCURRENT_CHANGE',
        'Installed Blueprint or Program receipt differs from the reviewed candidate.',
      );
    }
    const changedFiles = journal
      ? journal.operations.map(({ path: operationPath }) => operationPath)
      : prepared?.changedFiles || [];
    assertUpdateChangedFiles('program', changedFiles);
    await installation.finalize();
    return baseResult({
      status: changedFiles.length > 0 ? 'updated' : 'unchanged',
      direction: 'program',
      summary: changedFiles.length > 0
        ? 'Installed the reviewed full Blueprint and refreshed its Program receipt.'
        : 'The reviewed Blueprint and receipt were already installed.',
      applied: changedFiles.length > 0,
      programFiles: verified.programFiles,
      changedFiles,
      guidance: 'Blueprint and Program are accepted. Machine was not updated; request the next transition separately.',
      nextAction: NEXT_ACTION,
      actions: [NEXT_ACTION],
    });
  });
}

async function abortProgramWinner(request, storeRoot, { explicitResolution = false } = {}) {
  const aborted = await abortReadyProposal({
    storeRoot,
    kind: UPDATE_KINDS.program,
  });
  const next = proposeAction('program', explicitResolution);
  return baseResult({
    status: aborted.discarded ? 'aborted' : 'unchanged',
    direction: 'program',
    summary: aborted.discarded
      ? 'Discarded the private full-Blueprint proposal.'
      : 'There is no private full-Blueprint proposal to discard.',
    guidance: 'A fresh authority proposal is a separate invocation.',
    nextAction: next,
    actions: [next],
  });
}

function directionForKind(kind) {
  if (kind === UPDATE_KINDS.blueprint) return 'blueprint';
  if (kind === UPDATE_KINDS.program) return 'program';
  return null;
}

async function currentUpdateProposal(storeRoot) {
  const proposal = await inspectCurrentReadyProposal({ storeRoot });
  if (proposal === null || proposal.status !== 'ready') {
    throw new GenesisError(
      'UPDATE_PROPOSAL_REQUIRED',
      'There is no ready authority-update proposal for this project.',
    );
  }
  const direction = directionForKind(proposal.kind);
  if (direction === null) {
    throw new GenesisError(
      'READY_PROPOSAL_CONFLICT',
      'The current reviewed proposal belongs to another lifecycle.',
      { kind: proposal.kind },
    );
  }
  return { proposal, direction };
}

/**
 * Performs exactly one reviewed Blueprint/Program authority transition:
 * propose, install, abort, or report convergence/conflict. It never updates
 * Machine, stack, ownership, substrate, or implementation source.
 */
export async function updateProject(options = {}) {
  const request = normalizeRequest(options);
  const context = await gitContext(request.projectRoot);
  const selected = Object.freeze({ ...request, projectRoot: context.projectRoot });
  const storeRoot = await readyProposalStoreRoot(context);
  if (selected.write || selected.abort) {
    const current = await currentUpdateProposal(storeRoot);
    const receipt = await readProgramReceipt(selected.projectRoot);
    const explicitResolution = receipt.status === 'program-and-blueprint-stale';
    if (selected.resolveFrom !== null && selected.resolveFrom !== current.direction) {
      requestInvalid('The supplied resolution does not match the reviewed update proposal.', {
        expected: current.direction,
        observed: selected.resolveFrom,
      });
    }
    const result = current.direction === 'blueprint'
      ? wrapProgramResult(await authorProgramProject({
        abort: selected.abort,
        authority: 'blueprint',
        installFaultInjector: selected.installFaultInjector,
        onEvent: selected.onEvent,
        projectRoot: selected.projectRoot,
        proposalKind: UPDATE_KINDS.blueprint,
        write: selected.write,
      }), 'blueprint', { explicitResolution })
      : selected.abort
        ? await abortProgramWinner(selected, storeRoot, { explicitResolution })
        : await installProgramWinner(selected, storeRoot);
    await emit(selected.onEvent, 'UPDATE_COMPLETED', result.summary, {
      status: result.status,
      direction: result.direction,
      changedFiles: result.changedFiles,
    });
    return result;
  }

  const receipt = await readProgramReceipt(selected.projectRoot);
  const direction = selectedDirection(receipt, selected.resolveFrom);
  if (direction === undefined) return blockedAuthorityResult(receipt);
  if (receipt.status === 'program-and-blueprint-stale' && direction === null) {
    return conflictResult(receipt);
  }
  if (direction === null) {
    return baseResult({
      status: 'unchanged',
      summary: 'Blueprint and Program authority already agree exactly.',
      programFiles: receipt.receipt?.programFiles.map(({ path: programPath }) => programPath) || [],
      guidance: 'Authority is current. Machine was not changed; request the next transition separately.',
      nextAction: NEXT_ACTION,
      actions: [NEXT_ACTION],
    });
  }
  const explicitResolution = receipt.status === 'program-and-blueprint-stale';
  const result = direction === 'blueprint'
    ? wrapProgramResult(await authorProgramProject({
      authority: 'blueprint',
      onEvent: selected.onEvent,
      projectRoot: selected.projectRoot,
      proposalKind: UPDATE_KINDS.blueprint,
      runner: selected.runner,
    }), direction, { explicitResolution })
    : await proposeFromProgram(selected, storeRoot, { explicitResolution });
  await emit(selected.onEvent, 'UPDATE_PROPOSAL_FINISHED', result.summary, {
    status: result.status,
    direction: result.direction,
    changedFiles: result.changedFiles,
  });
  return result;
}
