import {
  mkdir,
  mkdtemp,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { gitContext } from './git.js';
import { copyFileStates } from './initialization-tree.js';
import {
  installProjectOperations,
  projectInstallPlanHash,
  readProjectInstallJournal,
  recoverProjectInstall,
} from './project-install.js';
import {
  prepareRealizationCandidate,
  realizationCandidateManifest,
} from './realization-candidate.js';
import { proposeRealization } from './realization-builder.js';
import { inspectRealizationInput } from './realization-input.js';
import { inspectSubstrateTransition } from './substrate.js';
import {
  abortReadyProposal,
  loadReadyProposalForInstall,
  readyProposalStoreRoot,
  withReadyProposalAttempt,
} from './ready-proposal-store.js';
import { runGit } from './process.js';
import { redactSensitiveCommandText } from './sensitive-argv.js';

const MODE = 'REALIZE_PROJECT';

function requestInvalid(message, details = undefined) {
  throw new GenesisError('REALIZATION_REQUEST_INVALID', message, details);
}

function normalizeRequest(options = {}) {
  const {
    abort = false,
    installFaultInjector = null,
    onEvent = null,
    programPaths = [],
    projectRoot,
    runner = null,
    write = false,
  } = options;
  if (
    typeof projectRoot !== 'string'
    || !projectRoot
    || typeof abort !== 'boolean'
    || typeof write !== 'boolean'
    || abort && write
    || !Array.isArray(programPaths)
    || programPaths.length > 1
    || programPaths.some((entry) => typeof entry !== 'string' || !entry)
    || (runner !== null && typeof runner !== 'function')
    || (onEvent !== null && typeof onEvent !== 'function')
    || (installFaultInjector !== null && typeof installFaultInjector !== 'function')
    || options.resume === true
    || options.registeredNodeRuntimeRoot !== undefined
  ) requestInvalid('Realization requires one project, zero or one Program path, and one lifecycle action.');
  if ((abort || write) && programPaths.length > 0) {
    requestInvalid('Realization --abort and --write do not accept a Program operand.');
  }
  return Object.freeze({
    abort,
    installFaultInjector,
    onEvent,
    programPaths: [...programPaths],
    projectRoot: path.resolve(projectRoot),
    runner,
    write,
  });
}

async function emit(onEvent, code, message, details = {}) {
  if (!onEvent) return;
  await onEvent(Object.freeze({
    type: 'genesis.realization',
    code,
    message,
    details: Object.freeze({ ...details }),
  }));
}

function emptyGeneration() {
  return Object.freeze({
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

function generation(value) {
  return value || emptyGeneration();
}

function unchangedResult(input) {
  return {
    status: 'unchanged',
    mode: MODE,
    summary: input.request.programPaths.length > 0
      ? 'The requested Program module already has accepted ownership.'
      : 'Every current Program module already has accepted ownership.',
    applied: false,
    runId: null,
    phase: 'completed',
    selectedModules: [],
    changedFiles: [],
    diff: '',
    diagnostics: [],
    guidance: input.request.programPaths.length > 0
      ? 'Use genesis sync after changing behavior of an already-realized module.'
      : 'Edit the living seed and accept its Program update before realizing more behavior.',
    generation: emptyGeneration(),
  };
}

function blockedResult(value) {
  return {
    status: 'blocked',
    mode: MODE,
    summary: 'The whole-project realization candidate did not pass deterministic validation.',
    applied: false,
    runId: null,
    phase: 'completed',
    selectedModules: value.modules.map(({ programPath }) => programPath),
    changedFiles: value.changedPaths,
    diff: '',
    diagnostics: value.diagnostics,
    guidance: 'Clarify Program or stack authority, then run genesis realize again for a fresh attempt.',
    generation: generation(value.usage),
  };
}

function migrationCandidateFiles(input) {
  return input.projectFiles
    .filter(({ path: filePath }) => !(
      filePath === 'genesis'
      || filePath.startsWith('genesis/')
      || filePath === '.genesis'
      || filePath.startsWith('.genesis/')
    ))
    .map(({ path: filePath, contentHash, mode }) => ({
      path: filePath,
      contentHash,
      mode,
    }));
}

function inputStateMap(input) {
  return new Map(input.projectFiles.map((entry) => [entry.path, {
    exists: true,
    hash: entry.contentHash,
    mode: entry.mode,
  }]));
}

async function createPrivateWorktree(projectRoot, workRoot, input) {
  if (input.missingProjectPaths.length > 0) {
    throw new GenesisError(
      'REALIZATION_INPUT_INVALID',
      'Commit or restore tracked deletions before starting a disposable realization attempt.',
      { missingPaths: input.missingProjectPaths },
    );
  }
  await mkdir(workRoot, { recursive: true, mode: 0o700 });
  await copyFileStates(projectRoot, workRoot, inputStateMap(input));
  await runGit(workRoot, ['init', '--quiet']);
  await runGit(workRoot, ['add', '-f', '--all']);
  await runGit(workRoot, [
    '-c', 'user.name=Genesis Builder',
    '-c', 'user.email=builder@genesis.invalid',
    'commit', '--quiet', '-m', 'frozen realization input',
  ]);

  // The accepted Program receipt, stack projection, and ownership manifests
  // are intentionally ignored by Git in generated projects. They are still
  // controller authority the builder must be able to inspect, so materialize
  // the exact frozen copies after committing the Git-visible baseline. They
  // remain read-only inputs: candidate validation recreates and checks its own
  // controller metadata.
  const ignoredAuthorities = [
    {
      path: input.receipt.path,
      source: input.receipt.source,
    },
    {
      path: input.stack.projectionPath,
      source: input.stack.projectionSource,
    },
    ...(input.substrate.manifest === null
      ? []
      : [{
        path: input.substrate.manifest.path,
        source: input.substrate.manifest.source,
      }]),
    ...input.ownership.map(({ path: authorityPath, source }) => ({
      path: authorityPath,
      source,
    })),
  ];
  for (const authority of ignoredAuthorities) {
    const absolute = path.join(workRoot, ...authority.path.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true, mode: 0o700 });
    await writeFile(absolute, authority.source, { mode: 0o444 });
  }
}

function candidateManifest(proposal) {
  return {
    schemaVersion: 1,
    modules: proposal.modules,
    files: proposal.files.map(({ path: filePath, contentHash, mode }) => ({
      path: filePath,
      contentHash,
      mode,
    })),
    ...(proposal.substrate === null ? {} : { substrate: proposal.substrate }),
  };
}

function diagnostic(error) {
  const rawOutput = [
    error?.details?.stdout,
    error?.details?.transcript?.stdout,
    error?.details?.stderr,
    error?.details?.transcript?.stderr,
  ]
    .filter((value) => typeof value === 'string' && value.trim())
    .join('\n');
  const normalizedOutput = redactSensitiveCommandText(rawOutput)
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const outputTail = normalizedOutput.length <= 320
    ? normalizedOutput
    : `...${normalizedOutput.slice(-317)}`;
  const message = error?.message || String(error);
  return {
    code: typeof error?.code === 'string' ? error.code : 'REALIZATION_VALIDATION_FAILED',
    message: outputTail ? `${message} Command output (tail): ${outputTail}` : message,
    ...(typeof error?.details?.path === 'string' ? { path: error.details.path } : {}),
    ...(typeof error?.details?.reason === 'string' ? { reason: error.details.reason } : {}),
  };
}

async function buildProposal(request, input, attempt, services) {
  const currentRoot = path.dirname(attempt.candidateRoot);
  const workRoot = path.join(currentRoot, 'work');
  await createPrivateWorktree(request.projectRoot, workRoot, input);
  let prepared = null;
  const validateCandidate = async ({ candidateRoot, input: frozen, proposal }) => {
    if (prepared) {
      await rm(prepared.root, { recursive: true, force: true });
      prepared = null;
    }
    const temporary = await mkdtemp(path.join(currentRoot, 'validated-'));
    try {
      const result = await services.prepareRealizationCandidate({
        projectRoot: request.projectRoot,
        workRoot: candidateRoot,
        candidateRoot: temporary,
        input: frozen,
        manifest: candidateManifest(proposal),
        processRunner: services.processRunner,
        substrateStrategies: services.substrateStrategies,
        verify: true,
      });
      prepared = { root: temporary, result };
      return [];
    } catch (error) {
      await rm(temporary, { recursive: true, force: true });
      return [diagnostic(error)];
    }
  };
  const built = await services.proposeRealization({
    projectRoot: request.projectRoot,
    candidateRoot: workRoot,
    expectedInputIdentity: input.inputIdentity,
    packageRoots: services.packageRoots,
    programPaths: request.programPaths,
    runner: request.runner,
    substrateStrategies: services.substrateStrategies,
    onEvent: request.onEvent,
    validateCandidate,
  });
  if (built.status !== 'ready') {
    if (prepared) await rm(prepared.root, { recursive: true, force: true });
    return built;
  }
  if (!prepared) {
    throw new GenesisError(
      'REALIZATION_CANDIDATE_INVALID',
      'The ready builder result has no matching deterministically validated candidate.',
    );
  }
  await rm(attempt.candidateRoot, { recursive: true, force: true });
  await rename(prepared.root, attempt.candidateRoot);
  const manifest = await realizationCandidateManifest(attempt.candidateRoot);
  await attempt.markReady(manifest, {
    installationPlanHash: prepared.result.installationPlanHash,
  });
  return built;
}

async function buildSubstrateMigrationProposal(request, input, attempt, services) {
  const currentRoot = path.dirname(attempt.candidateRoot);
  const workRoot = path.join(currentRoot, 'work');
  await createPrivateWorktree(request.projectRoot, workRoot, input);
  const transition = await inspectSubstrateTransition({
    afterRoot: workRoot,
    afterProjectFiles: input.projectFiles,
    before: input.substrate,
    beforeRoot: request.projectRoot,
    beforeProjectPaths: input.projectFiles.map(({ path: filePath }) => filePath),
    changedPaths: [],
    operation: 'additive-realization',
    selectedProgramPaths: [],
    stack: input.stack,
    substrateStrategies: services.substrateStrategies,
  });
  const manifest = {
    schemaVersion: 1,
    modules: [],
    files: migrationCandidateFiles(input),
    substrate: {
      manifest: transition.manifest,
      changedPaths: transition.changedPaths,
      legacyOwnership: input.substrate.legacyOwnership,
      transitionHash: transition.transitionHash,
    },
  };
  const temporary = await mkdtemp(path.join(currentRoot, 'validated-migration-'));
  let prepared;
  try {
    prepared = await services.prepareRealizationCandidate({
      projectRoot: request.projectRoot,
      workRoot,
      candidateRoot: temporary,
      input,
      manifest,
      processRunner: services.processRunner,
      substrateStrategies: services.substrateStrategies,
      verify: false,
    });
    await rm(attempt.candidateRoot, { recursive: true, force: true });
    await rename(temporary, attempt.candidateRoot);
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
  await attempt.markReady(
    await realizationCandidateManifest(attempt.candidateRoot),
    { installationPlanHash: prepared.installationPlanHash },
  );
  return {
    status: 'ready',
    usage: emptyGeneration(),
  };
}

async function readyResult(request, input, attempted, services) {
  const candidate = await services.prepareRealizationCandidate({
    projectRoot: request.projectRoot,
    candidateRoot: attempted.proposal.candidateRoot,
    input,
    substrateStrategies: services.substrateStrategies,
    verify: false,
  });
  if (candidate.installationPlanHash !== attempted.proposal.installationPlanHash) {
    throw new GenesisError(
      'REALIZATION_INSTALL_IDENTITY_MISMATCH',
      'The displayed realization installation plan differs from the exact ready proposal.',
    );
  }
  const built = attempted.value;
  const metadataOnly = candidate.selectedProgramPaths.length === 0
    && candidate.manifest.substrate?.legacyOwnership.length > 0;
  const result = {
    status: 'ready',
    mode: MODE,
    summary: metadataOnly
      ? (attempted.started
        ? 'Prepared a metadata-only substrate authority migration with no model call.'
        : 'Reused the unchanged metadata-only substrate authority migration with no model call.')
      : (attempted.started
        ? 'Prepared one complete realization candidate for review.'
        : 'Reused the unchanged ready realization candidate without a model call.'),
    applied: false,
    runId: attempted.proposal.proposalHash,
    phase: 'ready',
    selectedModules: candidate.selectedProgramPaths,
    changedFiles: candidate.changedFiles,
    diff: candidate.diff,
    diagnostics: [],
    guidance: metadataOnly
      ? 'Review the ownership and substrate metadata diff, then run genesis realize --write.'
      : 'Review the complete implementation diff, then run genesis realize --write.',
    generation: generation(built?.usage),
  };
  await emit(request.onEvent, 'REALIZATION_PROPOSAL_READY', result.summary, {
    selectedModules: result.selectedModules,
    changedFiles: result.changedFiles,
    modelTurns: result.generation.modelTurns,
  });
  return result;
}

async function propose(request, storeRoot, input, services) {
  const attempted = await withReadyProposalAttempt({
    storeRoot,
    kind: 'realization',
    inputIdentity: input.inputIdentity,
  }, (attempt) => buildProposal(request, input, attempt, services));
  if (attempted.value?.status === 'blocked') {
    const result = blockedResult(attempted.value);
    await emit(request.onEvent, 'REALIZATION_PROPOSAL_BLOCKED', result.summary, {
      modelTurns: result.generation.modelTurns,
    });
    return result;
  }
  return readyResult(request, input, attempted, services);
}

async function proposeSubstrateMigration(request, storeRoot, input, services) {
  const attempted = await withReadyProposalAttempt({
    storeRoot,
    kind: 'realization',
    inputIdentity: input.inputIdentity,
  }, (attempt) => buildSubstrateMigrationProposal(request, input, attempt, services));
  return readyResult(request, input, attempted, services);
}

function assertCompletedJournal(journal) {
  if (journal?.status !== 'completed' || journal.nextOperation !== journal.operations.length) {
    throw new GenesisError(
      'REALIZATION_INSTALL_JOURNAL_INVALID',
      'Realization installation did not reach its completed roll-forward state.',
    );
  }
}

async function installReady(request, storeRoot, services) {
  return loadReadyProposalForInstall({
    storeRoot,
    kind: 'realization',
  }, async (installation) => {
    let journal = await readProjectInstallJournal(installation.installJournalPath);
    let candidate;
    if (journal) {
      if (journal.planHash !== installation.installationPlanHash) {
        throw new GenesisError(
          'REALIZATION_INSTALL_IDENTITY_MISMATCH',
          'The realization install journal does not belong to the exact ready proposal.',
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
      candidate = await services.prepareRealizationCandidate({
        projectRoot: request.projectRoot,
        candidateRoot: installation.candidateRoot,
        substrateStrategies: services.substrateStrategies,
        verify: false,
      });
      const observed = await services.inspectRealizationInput({
        projectRoot: request.projectRoot,
        programPaths: candidate.input.request.programPaths,
        packageRoots: services.packageRoots,
        substrateStrategies: services.substrateStrategies,
      });
      if (observed.inputIdentity !== installation.inputIdentity) {
        throw new GenesisError(
          'REALIZATION_INPUT_CHANGED',
          'The ready realization no longer matches Program, stack, knowledge, ownership, or source.',
          {
            expectedInputIdentity: installation.inputIdentity,
            observedInputIdentity: observed.inputIdentity,
          },
        );
      }
      if (
        candidate.inputIdentity !== installation.inputIdentity
        || candidate.installationPlanHash !== installation.installationPlanHash
        || projectInstallPlanHash(candidate.operations) !== installation.installationPlanHash
      ) {
        throw new GenesisError(
          'REALIZATION_INSTALL_IDENTITY_MISMATCH',
          'The realization installation plan changed after becoming ready.',
        );
      }
      if (candidate.operations.length > 0) {
        journal = await installProjectOperations({
          projectRoot: request.projectRoot,
          journalPath: installation.installJournalPath,
          runId: installation.proposalHash,
          inputIdentity: installation.inputIdentity,
          planHash: installation.installationPlanHash,
          operations: candidate.operations,
          faultInjector: request.installFaultInjector,
        });
      }
    }
    if (journal) assertCompletedJournal(journal);
    const installed = await services.prepareRealizationCandidate({
      projectRoot: request.projectRoot,
      candidateRoot: installation.candidateRoot,
      substrateStrategies: services.substrateStrategies,
      verify: false,
    });
    if (installed.operations.length !== 0) {
      throw new GenesisError(
        'REALIZATION_INSTALL_CONCURRENT_CHANGE',
        'Installed project differs from the exact ready realization candidate.',
        { changedFiles: installed.changedFiles },
      );
    }
    const changedFiles = journal?.operations.map(({ path: filePath }) => filePath)
      || candidate?.changedFiles
      || [];
    await installation.finalize();
    const result = {
      status: changedFiles.length > 0 ? 'updated' : 'unchanged',
      mode: MODE,
      summary: changedFiles.length > 0
        ? 'Installed the reviewed whole-project realization candidate.'
        : 'The reviewed realization candidate was already installed.',
      applied: changedFiles.length > 0,
      runId: installation.proposalHash,
      phase: 'completed',
      selectedModules: installed.selectedProgramPaths,
      changedFiles,
      diff: '',
      diagnostics: [],
      guidance: 'Run genesis realize again to confirm zero-model convergence.',
      generation: emptyGeneration(),
    };
    await emit(request.onEvent, 'REALIZATION_INSTALLED', result.summary, {
      selectedModules: result.selectedModules,
      changedFiles,
    });
    return result;
  });
}

async function abortProposal(request, storeRoot) {
  const aborted = await abortReadyProposal({ storeRoot, kind: 'realization' });
  const result = {
    status: aborted.discarded ? 'aborted' : 'unchanged',
    mode: MODE,
    summary: aborted.discarded
      ? 'Discarded the private realization proposal.'
      : 'There is no private realization proposal to discard.',
    applied: false,
    runId: aborted.proposal?.proposalHash || null,
    phase: 'completed',
    selectedModules: [],
    changedFiles: [],
    diff: '',
    diagnostics: [],
    guidance: 'Run genesis realize to start one fresh non-resumable builder attempt.',
    generation: emptyGeneration(),
  };
  await emit(request.onEvent, 'REALIZATION_ABORTED', result.summary);
  return result;
}

const DEFAULT_SERVICES = Object.freeze({
  inspectRealizationInput,
  packageRoots: undefined,
  prepareRealizationCandidate,
  processRunner: undefined,
  proposeRealization,
  substrateStrategies: null,
});

export function createSimpleRealizationProjectController(overrides = {}) {
  const services = Object.freeze({ ...DEFAULT_SERVICES, ...overrides });
  return async function realizeProject(options) {
    const request = normalizeRequest(options);
    const context = await gitContext(request.projectRoot);
    const normalized = Object.freeze({ ...request, projectRoot: context.projectRoot });
    const storeRoot = await readyProposalStoreRoot(context);
    if (normalized.abort) return abortProposal(normalized, storeRoot);
    if (normalized.write) return installReady(normalized, storeRoot, services);
    const input = await services.inspectRealizationInput({
      projectRoot: normalized.projectRoot,
      programPaths: normalized.programPaths,
      packageRoots: services.packageRoots,
      substrateStrategies: services.substrateStrategies,
    });
    if (input.request.selectedProgramPaths.length === 0) {
      if (
        input.substrate.selection !== null
        && input.substrate.manifest === null
        && input.substrate.legacyOwnership.length > 0
      ) {
        return proposeSubstrateMigration(normalized, storeRoot, input, services);
      }
      const result = unchangedResult(input);
      await emit(normalized.onEvent, 'REALIZATION_UNCHANGED', result.summary);
      return result;
    }
    return propose(normalized, storeRoot, input, services);
  };
}

export const realizeProject = createSimpleRealizationProjectController();
