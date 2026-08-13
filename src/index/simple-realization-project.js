import {
  mkdir,
  mkdtemp,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { GenesisError } from './errors.js';
import { gitContext } from './git.js';
import {
  compareFileStates,
  copyFileStates,
  gitVisibleFileStates,
  projectFileStates,
} from './initialization-tree.js';
import { runMachineDeslop } from './machine-quality.js';
import { ownershipPathFor } from './ownership.js';
import { runSharedMachineAssessment } from './shared-machine-assessment.js';
import {
  assertCompletedFileInstallJournal,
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
import { REALIZATION_INDEX_PATH } from './realization.js';
import {
  inspectRealizationInput,
  validateRetainedRealizationInput,
} from './realization-input.js';
import {
  inspectSubstrateTransition,
  SUBSTRATE_MANIFEST_PATH,
} from './substrate.js';
import { preflightRealizationStack } from './stack-realization-preflight.js';
import {
  sharedMachineSemanticInputHash,
  sharedMachineStackAuthority,
  SUBSTRATE_QUALITY_PATH,
  substrateSourcePaths,
} from './substrate-quality.js';
import {
  abortReadyProposal,
  inspectReadyProposalState,
  loadReadyProposalForInstall,
  MAX_RETAINED_REALIZATION_INPUT_BYTES,
  readyProposalStoreRoot,
  withReadyProposalAttempt,
} from './ready-proposal-store.js';
import { runGit } from './process.js';
import { redactSensitiveCommandText } from './sensitive-argv.js';
import {
  createProgressEmitter,
  pathState,
  readRegularFileInside,
  statesEqual,
  textDecoder,
} from './utils.js';

const MODE = 'REALIZE_PROJECT';

function requestInvalid(message, details = undefined) {
  throw new GenesisError('REALIZATION_REQUEST_INVALID', message, details);
}

function normalizeRequest(options = {}) {
  const {
    abort = false,
    deslopRunner = null,
    inPlace = false,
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
    || typeof inPlace !== 'boolean'
    || typeof write !== 'boolean'
    || abort && write
    || inPlace && (abort || write)
    || !Array.isArray(programPaths)
    || programPaths.length > 1
    || programPaths.some((entry) => typeof entry !== 'string' || !entry)
    || (runner !== null && typeof runner !== 'function')
    || (deslopRunner !== null && typeof deslopRunner !== 'function')
    || (onEvent !== null && typeof onEvent !== 'function')
    || (installFaultInjector !== null && typeof installFaultInjector !== 'function')
    || options.resume === true
    || options.registeredNodeRuntimeRoot !== undefined
  ) requestInvalid('Machine realization requires one project, zero or one Program path, and one lifecycle action.');
  if ((abort || write) && programPaths.length > 0) {
    requestInvalid('Machine realization --abort and --write do not accept a Program operand.');
  }
  return Object.freeze({
    abort,
    deslopRunner,
    inPlace,
    installFaultInjector,
    onEvent,
    programPaths: [...programPaths],
    projectRoot: path.resolve(projectRoot),
    runner,
    write,
  });
}

const emit = createProgressEmitter('genesis.machine', { freeze: true });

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
      : 'Edit the complete Blueprint and accept its Program update before realizing more behavior.',
    generation: emptyGeneration(),
  };
}

function blockedResult(value) {
  return {
    status: 'blocked',
    mode: MODE,
    summary: 'The whole-project Machine candidate did not pass deterministic validation.',
    applied: false,
    runId: null,
    phase: 'completed',
    selectedModules: value.modules.map(({ programPath }) => programPath),
    changedFiles: value.changedPaths,
    diff: '',
    diagnostics: value.diagnostics,
    guidance: value.workspaceRoot
      ? `Correct the reported blocker, then run genesis realize again to continue the retained workspace at ${value.workspaceRoot}. Use genesis realize --abort to discard it.`
      : 'Correct the reported blocker, then run genesis realize again.',
    generation: generation(value.usage),
  };
}

function preflightBlockedResult(input, preflight) {
  return {
    status: 'blocked',
    mode: MODE,
    summary: preflight.message,
    applied: false,
    runId: null,
    phase: 'preflight',
    selectedModules: input.request.selectedProgramPaths,
    changedFiles: [],
    diff: '',
    diagnostics: [{ code: preflight.code, message: preflight.message }],
    guidance: 'Provide the Stack-required runtime resources, then run genesis realize again.',
    generation: emptyGeneration(),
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
  const ignoredAuthorities = realizationIgnoredAuthorities(input);
  for (const authority of ignoredAuthorities) {
    const absolute = path.join(workRoot, ...authority.path.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true, mode: 0o700 });
    await writeFile(absolute, authority.source, { mode: 0o444 });
  }
}

function realizationIgnoredAuthorities(input) {
  return [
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
    ...(input.substrate.quality?.authority == null
      ? []
      : [{
        path: input.substrate.quality.authority.path,
        source: input.substrate.quality.authority.source,
      }]),
    ...input.ownership.map(({ path: authorityPath, source }) => ({
      path: authorityPath,
      source,
    })),
  ];
}

async function stagedQualityFileStates(workspaceRoot) {
  for (const reservedPath of ['.git', 'node_modules']) {
    const state = await pathState(path.join(workspaceRoot, reservedPath), false);
    if (state.exists) {
      throw new GenesisError(
        'MACHINE_DESLOP_INVALID',
        `Machine Deslop created a reserved workspace path: ${reservedPath}`,
        { path: reservedPath },
      );
    }
  }
  return projectFileStates(workspaceRoot);
}

async function realizationQualityInputStates(workspaceRoot, input) {
  const states = await gitVisibleFileStates(workspaceRoot);
  // Blueprint is frozen by the outer controller for proposal currency, but it
  // is never materialized into a Machine model's workspace.
  states.delete(input.blueprint.path);
  for (const authority of realizationIgnoredAuthorities(input)) {
    const state = await pathState(
      path.join(workspaceRoot, ...authority.path.split('/')),
      false,
    );
    if (!state.exists || state.symlink || state.special) {
      throw new GenesisError(
        'REALIZATION_CANDIDATE_INVALID',
        `Realization quality authority is not a regular file: ${authority.path}`,
        { path: authority.path },
      );
    }
    states.set(authority.path, state);
  }
  return states;
}

function qualityUsageCounter() {
  const totals = {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
  };
  let measuredTurns = 0;
  return {
    observe(event) {
      if (event?.code !== 'CODEX_TURN_COMPLETED' || !event.details?.usage) return;
      const usage = event.details.usage;
      const aliases = {
        inputTokens: ['input_tokens', 'inputTokens'],
        cachedInputTokens: ['cached_input_tokens', 'cachedInputTokens'],
        outputTokens: ['output_tokens', 'outputTokens'],
        reasoningOutputTokens: ['reasoning_output_tokens', 'reasoningOutputTokens'],
      };
      let measured = false;
      for (const [target, names] of Object.entries(aliases)) {
        const value = names.map((name) => usage[name]).find((entry) => (
          Number.isSafeInteger(entry) && entry >= 0
        ));
        if (value === undefined) continue;
        totals[target] += value;
        measured = true;
      }
      if (measured) measuredTurns += 1;
    },
    result(modelTurns, modelMilliseconds) {
      return {
        modelTurns,
        modelMilliseconds: Math.max(0, Math.round(modelMilliseconds)),
        tokenUsage: measuredTurns === 0 ? null : { measuredTurns, ...totals },
      };
    },
  };
}

function mergeQualityGeneration(base, extra) {
  if (!extra || extra.modelTurns === 0) return base;
  const tokenUsage = base.tokenUsage === null && extra.tokenUsage === null
    ? null
    : {
      measuredTurns: (base.tokenUsage?.measuredTurns || 0) + (extra.tokenUsage?.measuredTurns || 0),
      inputTokens: (base.tokenUsage?.inputTokens || 0) + (extra.tokenUsage?.inputTokens || 0),
      cachedInputTokens: (base.tokenUsage?.cachedInputTokens || 0)
        + (extra.tokenUsage?.cachedInputTokens || 0),
      outputTokens: (base.tokenUsage?.outputTokens || 0) + (extra.tokenUsage?.outputTokens || 0),
      reasoningOutputTokens: (base.tokenUsage?.reasoningOutputTokens || 0)
        + (extra.tokenUsage?.reasoningOutputTokens || 0),
    };
  return {
    ...base,
    modelTurns: base.modelTurns + extra.modelTurns,
    modelMilliseconds: base.modelMilliseconds + extra.modelMilliseconds,
    tokenUsage,
  };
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

function retainedDiagnostic(error) {
  const value = diagnostic(error);
  const code = /^[A-Z][A-Z0-9_]*$/u.test(value.code)
    ? value.code
    : 'REALIZATION_VALIDATION_FAILED';
  const message = value.message
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, 16 * 1024);
  return {
    code,
    message: message || 'The retained realization attempt failed.',
  };
}

function controllerMetadataPaths(input) {
  return [
    REALIZATION_INDEX_PATH,
    SUBSTRATE_MANIFEST_PATH,
    SUBSTRATE_QUALITY_PATH,
    ...input.request.selectedProgramPaths.map(ownershipPathFor),
  ];
}

async function discardPreparedCandidate(prepared) {
  if (prepared !== null) {
    await rm(prepared.root, { recursive: true, force: true });
  }
}

async function withCandidateValidationWorkspace({
  attempt,
  candidateRoot,
  currentRoot,
  input,
  projectRoot,
}, operation) {
  const recoveringInPlaceInstall = attempt.workspace === 'in-place'
    && attempt.resumed
    && await readProjectInstallJournal(attempt.installJournalPath) !== null;
  if (!recoveringInPlaceInstall) return operation(candidateRoot);

  const validationRoot = await mkdtemp(path.join(currentRoot, 'resume-validation-'));
  await rm(validationRoot, { recursive: true, force: true });
  await runGit(candidateRoot, [
    'worktree',
    'add',
    '--detach',
    validationRoot,
    'HEAD',
  ]);
  try {
    const sourceStates = await gitVisibleFileStates(candidateRoot);
    for (const [relative] of sourceStates) {
      await rm(path.join(validationRoot, ...relative.split('/')), { force: true });
    }
    await copyFileStates(candidateRoot, validationRoot, sourceStates);

    // A prior in-place run may have stopped during controller-metadata
    // installation. Hide that partial installation while rebuilding the exact
    // candidate plan; source work remains intact and the journal is recovered
    // only after the candidate passes deterministic validation again.
    for (const filePath of controllerMetadataPaths(input)) {
      const baseline = input.projectFiles.find(({ path: inputPath }) => inputPath === filePath);
      const target = path.join(validationRoot, ...filePath.split('/'));
      if (baseline === undefined) {
        await rm(target, { force: true });
        continue;
      }
      const bytes = await readRegularFileInside(
        projectRoot,
        filePath,
        'REALIZATION_INPUT_CHANGED',
      );
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, bytes, { mode: baseline.mode & 0o777 });
    }
    return await operation(validationRoot);
  } finally {
    await runGit(projectRoot, [
      'worktree',
      'remove',
      '--force',
      validationRoot,
    ]).catch(() => {});
    await rm(validationRoot, { recursive: true, force: true });
    await runGit(projectRoot, ['worktree', 'prune']).catch(() => {});
  }
}

async function prepareBuilderCandidate({
  attempt,
  candidateRoot,
  currentRoot,
  input,
  manifest,
  quality,
  request,
  services,
}) {
  const temporary = await mkdtemp(path.join(currentRoot, 'validated-'));
  try {
    const result = await withCandidateValidationWorkspace({
      attempt,
      candidateRoot,
      currentRoot,
      input,
      projectRoot: request.projectRoot,
    }, (workRoot) => services.prepareRealizationCandidate({
      projectRoot: request.projectRoot,
      workRoot,
      candidateRoot: temporary,
      input,
      manifest,
      quality: quality?.module || null,
      sharedQuality: quality?.shared || null,
      processRunner: services.processRunner,
      substrateStrategies: services.substrateStrategies,
      verify: true,
    }));
    return { root: temporary, result };
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}

function realizationFailureRecorder({ attempt, request, workspaceRoot }) {
  // A private workspace becomes retainable only after Git creates it. An
  // in-place workspace already exists when the attempt begins. Completion
  // disables retention so post-completion bookkeeping cannot relabel success.
  let recorded = false;
  let enabled = request.inPlace;
  let sessionId = attempt.sessionId;
  return {
    workspaceReady() {
      enabled = true;
    },
    observeSession(nextSessionId) {
      sessionId = nextSessionId || sessionId;
    },
    complete() {
      enabled = false;
    },
    async record(error) {
      if (recorded || !enabled) return;
      await attempt.markFailed({
        diagnostic: retainedDiagnostic(error),
        programPaths: request.programPaths,
        sessionId: error?.details?.sessionId || sessionId,
        workspace: attempt.workspace,
      });
      recorded = true;
    },
    annotate(error) {
      if (!error || typeof error !== 'object') return;
      error.details = {
        ...(error.details && typeof error.details === 'object' ? error.details : {}),
        retained: recorded || undefined,
        workspaceRoot,
      };
    },
  };
}

async function installInPlaceMetadata({ attempt, input, prepared, request, services }) {
  let journal = await readProjectInstallJournal(attempt.installJournalPath);
  if (journal !== null) {
    journal = await recoverProjectInstall({
      projectRoot: request.projectRoot,
      journalPath: attempt.installJournalPath,
      runId: input.inputIdentity,
      inputIdentity: input.inputIdentity,
      planHash: journal.planHash,
      faultInjector: request.installFaultInjector,
    });
  } else if (prepared.result.operations.length > 0) {
    journal = await installProjectOperations({
      projectRoot: request.projectRoot,
      journalPath: attempt.installJournalPath,
      runId: input.inputIdentity,
      inputIdentity: input.inputIdentity,
      planHash: prepared.result.installationPlanHash,
      operations: prepared.result.operations,
      faultInjector: request.installFaultInjector,
    });
    assertCompletedFileInstallJournal(
      journal,
      'REALIZATION_IN_PLACE_INSTALL_INVALID',
      'In-place realization metadata did not reach its completed state.',
    );
  }

  const remaining = await services.prepareRealizationCandidate({
    projectRoot: request.projectRoot,
    candidateRoot: prepared.root,
    input,
    substrateStrategies: services.substrateStrategies,
    verify: false,
  });
  if (remaining.operations.length !== 0) {
    throw new GenesisError(
      'REALIZATION_IN_PLACE_CONCURRENT_CHANGE',
      'The current project differs from the exact validated in-place result.',
      { changedFiles: remaining.changedFiles },
    );
  }
  return journal;
}

async function promotePreparedCandidate(attempt, prepared) {
  await rm(attempt.candidateRoot, { recursive: true, force: true });
  await rename(prepared.root, attempt.candidateRoot);
  const manifest = await realizationCandidateManifest(attempt.candidateRoot);
  await attempt.markReady(manifest, {
    installationPlanHash: prepared.result.installationPlanHash,
  });
}

async function runStagedRealizationQuality({
  candidateRoot,
  currentRoot,
  frozen,
  proposal,
  request,
  services,
  turn,
}) {
  const stageRoot = await mkdtemp(path.join(currentRoot, 'quality-'));
  try {
    const inputStates = await realizationQualityInputStates(candidateRoot, frozen);
    await copyFileStates(candidateRoot, stageRoot, inputStates);
    const sharedPaths = substrateSourcePaths(
      { files: proposal.substrate?.manifest.files || [] },
      frozen.substrate.editableSharedKinds,
    );
    const usage = qualityUsageCounter();
    const publish = async (event) => {
      usage.observe(event);
      await request.onEvent?.(event);
    };
    let modelTurns = 0;
    let modelMilliseconds = 0;
    let moduleQuality = null;
    let sharedQuality = null;
    if (proposal.modules.length > 0) {
      const started = performance.now();
      modelTurns += 1;
      moduleQuality = await services.runMachineDeslop({
        authority: {
          inputIdentity: frozen.inputIdentity,
          program: frozen.programFiles
            .filter(({ path: programPath }) => (
              proposal.modules.some((module) => module.programPath === programPath)
            ))
            .map(({ path: programPath, source }) => ({ path: programPath, source })),
        },
        captureState: () => stagedQualityFileStates(stageRoot),
        modules: proposal.modules,
        onEvent: publish,
        runId: `${frozen.inputIdentity}:turn-${turn}:modules`,
        runner: request.deslopRunner,
        sharedPaths: [],
        stack: frozen.stack,
        workspaceRoot: stageRoot,
      });
      modelMilliseconds += performance.now() - started;
    }
    if (sharedPaths.length > 0) {
      const semanticInputHash = sharedMachineSemanticInputHash({
        inventory: proposal.substrate.manifest,
        programFiles: frozen.receipt.value.programFiles,
        stack: frozen.stack,
      });
      let started = performance.now();
      modelTurns += 1;
      const assessment = await services.runSharedMachineAssessment({
        authority: {
          program: frozen.programFiles.map(({ path: programPath, source }) => ({
            path: programPath,
            source,
          })),
          stack: sharedMachineStackAuthority({
            inventory: proposal.substrate.manifest,
            stack: frozen.stack,
          }),
          sharedSubstrate: {
            strategy: proposal.substrate.manifest.strategy,
            paths: sharedPaths,
          },
        },
        captureState: () => stagedQualityFileStates(stageRoot),
        onEvent: publish,
        runId: `${semanticInputHash}:turn-${turn}:shared-assessment`,
        runner: request.runner,
        semanticInputHash,
        workspaceRoot: stageRoot,
        writePaths: sharedPaths,
      });
      modelMilliseconds += performance.now() - started;
      started = performance.now();
      modelTurns += 1;
      const deslop = await services.runMachineDeslop({
        authority: {
          program: frozen.programFiles.map(({ path: programPath, source }) => ({
            path: programPath,
            source,
          })),
          sharedSubstrate: {
            strategy: proposal.substrate.manifest.strategy,
            paths: sharedPaths,
          },
        },
        captureState: () => stagedQualityFileStates(stageRoot),
        modules: [],
        onEvent: publish,
        runId: `${semanticInputHash}:turn-${turn}:shared-deslop`,
        runner: request.deslopRunner,
        sharedPaths,
        stack: frozen.stack,
        workspaceRoot: stageRoot,
      });
      modelMilliseconds += performance.now() - started;
      sharedQuality = { schemaVersion: 1, semanticInputHash, assessment, deslop };
    }
    const inspectedFiles = [...new Set([
      ...(moduleQuality?.inspectedFiles || []),
      ...(sharedQuality?.assessment.inspectedFiles || []),
      ...(sharedQuality?.deslop.inspectedFiles || []),
    ])].sort();
    const changedFiles = [...new Set([
      ...(moduleQuality?.changedFiles || []),
      ...(sharedQuality?.assessment.changedFiles || []),
      ...(sharedQuality?.deslop.changedFiles || []),
    ])].sort();
    for (const filePath of inspectedFiles) {
      const expectedBefore = inputStates.get(filePath);
      const candidatePath = path.join(candidateRoot, ...filePath.split('/'));
      const observedBefore = await pathState(candidatePath, false);
      if (!expectedBefore || !statesEqual(expectedBefore, observedBefore)) {
        throw new GenesisError(
          'REALIZATION_CANDIDATE_INVALID',
          `Realization source changed while its quality pass was active: ${filePath}`,
          { path: filePath },
        );
      }
    }
    for (const filePath of changedFiles) {
      const candidatePath = path.join(candidateRoot, ...filePath.split('/'));
      await writeFile(
        candidatePath,
        await readRegularFileInside(stageRoot, filePath, 'REALIZATION_CANDIDATE_INVALID'),
      );
    }
    for (const filePath of inspectedFiles) {
      const candidatePath = path.join(candidateRoot, ...filePath.split('/'));
      const expectedAfter = await pathState(
        path.join(stageRoot, ...filePath.split('/')),
        false,
      );
      const observedAfter = await pathState(candidatePath, false);
      if (!statesEqual(expectedAfter, observedAfter)) {
        throw new GenesisError(
          'REALIZATION_CANDIDATE_INVALID',
          `Realization could not import the validated quality edit: ${filePath}`,
          { path: filePath },
        );
      }
    }
    return {
      module: moduleQuality,
      shared: sharedQuality,
      generation: usage.result(modelTurns, modelMilliseconds),
    };
  } finally {
    await rm(stageRoot, { recursive: true, force: true });
  }
}

function implementationInventory(states) {
  return [...states]
    .filter(([filePath]) => !(
      filePath === 'genesis'
      || filePath.startsWith('genesis/')
      || filePath === '.genesis'
      || filePath.startsWith('.genesis/')
    ))
    .map(([filePath, state]) => ({
      path: filePath,
      contentHash: state.hash,
      mode: state.mode,
    }))
    .sort((left, right) => left.path.localeCompare(right.path));
}

async function buildSubstrateQualityProposal(request, input, attempt, services) {
  const currentRoot = path.dirname(attempt.candidateRoot);
  const workRoot = path.join(currentRoot, 'work');
  await createPrivateWorktree(request.projectRoot, workRoot, input);
  const qualityProposal = input.substrate.manifest === null
    ? { modules: [], substrate: null }
    : {
      modules: [],
      substrate: { manifest: input.substrate.manifest.value },
    };
  const hasSharedSource = substrateSourcePaths(
    input.substrate.inventory,
    input.substrate.editableSharedKinds,
  ).length > 0;
  const quality = hasSharedSource
    ? await runStagedRealizationQuality({
      candidateRoot: workRoot,
      currentRoot,
      frozen: input,
      proposal: qualityProposal,
      request,
      services,
      turn: 1,
    })
    : { module: null, shared: null, generation: emptyGeneration() };
  const afterStates = await gitVisibleFileStates(workRoot);
  const changedPaths = compareFileStates(inputStateMap(input), afterStates).changed;
  const afterProjectFiles = [...afterStates].map(([filePath, state]) => ({
    path: filePath,
    contentHash: state.hash,
    mode: state.mode,
  }));
  const transition = await inspectSubstrateTransition({
    afterRoot: workRoot,
    afterProjectFiles,
    before: input.substrate,
    beforeRoot: request.projectRoot,
    beforeProjectPaths: input.projectFiles.map(({ path: filePath }) => filePath),
    changedPaths,
    operation: 'quality-review',
    selectedProgramPaths: [],
    stack: input.stack,
    substrateStrategies: services.substrateStrategies,
  });
  const manifest = {
    schemaVersion: 1,
    modules: [],
    files: implementationInventory(afterStates),
    substrate: transition.strategy === null
      ? null
      : {
        manifest: transition.manifest,
        changedPaths: transition.changedPaths,
        legacyOwnership: input.substrate.legacyOwnership,
        transitionHash: transition.transitionHash,
      },
  };
  const temporary = await mkdtemp(path.join(currentRoot, 'validated-quality-'));
  let prepared;
  try {
    prepared = await services.prepareRealizationCandidate({
      projectRoot: request.projectRoot,
      workRoot,
      candidateRoot: temporary,
      input,
      manifest,
      quality: quality.module,
      sharedQuality: quality.shared,
      processRunner: services.processRunner,
      substrateStrategies: services.substrateStrategies,
      verify: true,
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
  return { status: 'ready', usage: quality.generation };
}

async function buildProposal(request, input, attempt, services) {
  const currentRoot = path.dirname(attempt.candidateRoot);
  const workRoot = request.inPlace ? request.projectRoot : attempt.workspaceRoot;
  await attempt.saveFrozenInput(input);
  let prepared = null;
  let qualityGeneration = emptyGeneration();
  const failure = realizationFailureRecorder({ attempt, request, workspaceRoot: workRoot });
  const validateCandidate = async ({ candidateRoot, input: frozen, proposal, quality }) => {
    await discardPreparedCandidate(prepared);
    prepared = null;
    try {
      prepared = await prepareBuilderCandidate({
        attempt,
        candidateRoot,
        currentRoot,
        input: frozen,
        manifest: candidateManifest(proposal),
        quality,
        request,
        services,
      });
      return [];
    } catch (error) {
      return [diagnostic(error)];
    }
  };
  try {
    if (!attempt.resumed && !request.inPlace) {
      await createPrivateWorktree(request.projectRoot, workRoot, input);
    }
    failure.workspaceReady();
    const built = await services.proposeRealization({
      projectRoot: request.projectRoot,
      candidateRoot: workRoot,
      expectedInputIdentity: input.inputIdentity,
      frozenInput: request.inPlace ? input : null,
      inPlace: request.inPlace,
      allowDirtyInPlace: request.inPlace && attempt.replacedFailed,
      initialSessionId: attempt.sessionId,
      resume: attempt.resumed,
      finalizeCandidate: async ({ candidateRoot, input: frozen, proposal, turn }) => {
        const quality = await runStagedRealizationQuality({
          candidateRoot,
          currentRoot,
          frozen,
          proposal,
          request,
          services,
          turn,
        });
        qualityGeneration = mergeQualityGeneration(qualityGeneration, quality.generation);
        return quality;
      },
      packageRoots: services.packageRoots,
      programPaths: request.programPaths,
      runner: request.runner,
      substrateStrategies: services.substrateStrategies,
      onEvent: request.onEvent,
      validateCandidate,
    });
    failure.observeSession(built.sessionId);
    if (built.status !== 'ready') {
      await discardPreparedCandidate(prepared);
      prepared = null;
      await failure.record(built.diagnostics?.[0] || {
        code: 'REALIZATION_PROPOSAL_BLOCKED',
        message: 'The realization candidate did not pass deterministic validation.',
      });
      return { ...built, workspaceRoot: workRoot };
    }
    if (!prepared) {
      throw new GenesisError(
        'REALIZATION_CANDIDATE_INVALID',
        'The ready builder result has no matching deterministically validated candidate.',
      );
    }
    const completedUsage = mergeQualityGeneration(generation(built.usage), qualityGeneration);
    if (request.inPlace) {
      const journal = await installInPlaceMetadata({
        attempt,
        input,
        prepared,
        request,
        services,
      });
      await discardPreparedCandidate(prepared);
      prepared = null;
      await attempt.completeInPlace();
      failure.complete();
      return {
        ...built,
        status: 'in-place-complete',
        appliedPaths: journal?.operations.map(({ path: filePath }) => filePath) || [],
        usage: completedUsage,
      };
    }
    await promotePreparedCandidate(attempt, prepared);
    prepared = null;
    failure.complete();
    return {
      ...built,
      usage: completedUsage,
    };
  } catch (error) {
    await discardPreparedCandidate(prepared);
    await failure.record(error);
    failure.annotate(error);
    throw error;
  }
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
      'The displayed Machine installation plan differs from the exact ready proposal.',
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
        ? 'Prepared one complete Machine candidate for review.'
        : 'Reused the unchanged ready Machine candidate without a model call.'),
    applied: false,
    runId: attempted.proposal.proposalHash,
    phase: 'ready',
    selectedModules: candidate.selectedProgramPaths,
    changedFiles: candidate.changedFiles,
    diff: candidate.diff,
    diagnostics: [],
    quality: candidate.quality,
    sharedQuality: candidate.sharedQuality,
    guidance: metadataOnly
      ? 'Review the ownership and substrate metadata diff, then run genesis realize --write.'
      : 'Review the complete implementation diff, then run genesis realize --write.',
    generation: generation(built?.usage),
  };
  await emit(request.onEvent, 'REALIZATION_PROPOSAL_READY', result.summary, {
    selectedModules: result.selectedModules,
    changedFiles: result.changedFiles,
    modelTurns: result.generation.modelTurns,
    quality: result.quality,
    sharedQuality: result.sharedQuality,
  });
  return result;
}

async function propose(request, storeRoot, input, services) {
  const options = {
    storeRoot,
    kind: 'realization',
    inputIdentity: input.inputIdentity,
    workspace: request.inPlace ? 'in-place' : 'work',
  };
  const attempted = await withReadyProposalAttempt(
    options,
    (attempt) => buildProposal(request, input, attempt, services),
  );
  if (attempted.value?.status === 'blocked') {
    const result = blockedResult({
      ...attempted.value,
      workspaceRoot: attempted.proposal.workspaceRoot || request.projectRoot,
    });
    await emit(request.onEvent, 'REALIZATION_PROPOSAL_BLOCKED', result.summary, {
      modelTurns: result.generation.modelTurns,
    });
    return result;
  }
  if (attempted.value?.status === 'in-place-complete') {
    const result = {
      status: 'updated',
      mode: MODE,
      summary: 'Completed the whole-project Machine realization in the current worktree.',
      applied: true,
      runId: input.inputIdentity,
      phase: 'completed',
      selectedModules: attempted.value.modules.map(({ programPath }) => programPath),
      changedFiles: attempted.value.changedPaths,
      diff: '',
      diagnostics: [],
      quality: attempted.value.quality,
      guidance: 'Review and commit the current worktree.',
      generation: generation(attempted.value.usage),
    };
    await emit(request.onEvent, 'REALIZATION_IN_PLACE_COMPLETED', result.summary, {
      selectedModules: result.selectedModules,
      changedFiles: result.changedFiles,
    });
    return result;
  }
  return readyResult(request, input, attempted, services);
}

async function retainedInPlaceInput(request, storeRoot) {
  if (!request.inPlace) return null;
  const state = await inspectReadyProposalState({ storeRoot });
  if (
    state.status !== 'failed'
    || state.kind !== 'machine'
    || state.workspace !== 'in-place'
    || JSON.stringify(state.programPaths) !== JSON.stringify(request.programPaths)
  ) return null;
  const source = await readRegularFileInside(
    path.dirname(state.frozenInputPath),
    path.basename(state.frozenInputPath),
    'READY_PROPOSAL_INVALID',
    MAX_RETAINED_REALIZATION_INPUT_BYTES,
  );
  let input;
  try {
    input = JSON.parse(textDecoder.decode(source));
  } catch {
    throw new GenesisError(
      'READY_PROPOSAL_INVALID',
      'The retained in-place realization input is malformed.',
    );
  }
  if (input.inputIdentity !== state.inputIdentity) {
    throw new GenesisError(
      'READY_PROPOSAL_INVALID',
      'The retained in-place realization input identity differs from its failed state.',
    );
  }
  try {
    return await validateRetainedRealizationInput(request.projectRoot, input);
  } catch (error) {
    if (error?.code === 'REALIZATION_INPUT_CHANGED') return null;
    throw error;
  }
}

async function proposeSubstrateMigration(request, storeRoot, input, services) {
  const attempted = await withReadyProposalAttempt({
    storeRoot,
    kind: 'realization',
    inputIdentity: input.inputIdentity,
  }, (attempt) => buildSubstrateMigrationProposal(request, input, attempt, services));
  return readyResult(request, input, attempted, services);
}

async function proposeSubstrateQuality(request, storeRoot, input, services) {
  const attempted = await withReadyProposalAttempt({
    storeRoot,
    kind: 'realization',
    inputIdentity: input.inputIdentity,
  }, (attempt) => buildSubstrateQualityProposal(request, input, attempt, services));
  return readyResult(request, input, attempted, services);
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
          'The Machine install journal does not belong to the exact ready proposal.',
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
          'The Machine installation plan changed after becoming ready.',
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
    if (journal) {
      assertCompletedFileInstallJournal(
        journal,
        'REALIZATION_INSTALL_JOURNAL_INVALID',
        'Machine installation did not reach its completed roll-forward state.',
      );
    }
    const installed = await services.prepareRealizationCandidate({
      projectRoot: request.projectRoot,
      candidateRoot: installation.candidateRoot,
      substrateStrategies: services.substrateStrategies,
      verify: false,
    });
    if (installed.operations.length !== 0) {
      throw new GenesisError(
        'REALIZATION_INSTALL_CONCURRENT_CHANGE',
        'Installed project differs from the exact ready Machine candidate.',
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
        ? 'Installed the reviewed whole-project Machine candidate.'
        : 'The reviewed Machine candidate was already installed.',
      applied: changedFiles.length > 0,
      runId: installation.proposalHash,
      phase: 'completed',
      selectedModules: installed.selectedProgramPaths,
      changedFiles,
      diff: '',
      diagnostics: [],
      quality: installed.quality,
      sharedQuality: installed.sharedQuality,
      guidance: 'Run genesis realize again to confirm zero-model convergence.',
      generation: emptyGeneration(),
    };
    await emit(request.onEvent, 'REALIZATION_INSTALLED', result.summary, {
      selectedModules: result.selectedModules,
      changedFiles,
      quality: result.quality,
      sharedQuality: result.sharedQuality,
    });
    return result;
  });
}

async function abortProposal(request, storeRoot) {
  await emit(
    request.onEvent,
    'REALIZATION_ABORT_STARTED',
    'Discarding the private Machine proposal...',
  );
  const aborted = await abortReadyProposal({ storeRoot, kind: 'realization' });
  const result = {
    status: aborted.discarded ? 'aborted' : 'unchanged',
    mode: MODE,
    summary: aborted.discarded
      ? 'Discarded the private Machine proposal.'
      : 'There is no private Machine proposal to discard.',
    applied: false,
    runId: aborted.proposal?.proposalHash || null,
    phase: 'completed',
    selectedModules: [],
    changedFiles: [],
    diff: '',
    diagnostics: [],
    guidance: 'Run genesis realize to start a new builder attempt.',
    generation: emptyGeneration(),
  };
  return result;
}

const DEFAULT_SERVICES = Object.freeze({
  inspectRealizationInput,
  packageRoots: undefined,
  prepareRealizationCandidate,
  preflightRealizationStack,
  processRunner: undefined,
  proposeRealization,
  runMachineDeslop,
  runSharedMachineAssessment,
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
    const input = await retainedInPlaceInput(normalized, storeRoot)
      || await services.inspectRealizationInput({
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
      if (
        input.substrate.quality.cleanupRequired === true
        || (
          input.substrate.manifest !== null
          && ['modified', 'outdated', 'unproven'].includes(input.substrate.quality.status)
        )
      ) {
        return proposeSubstrateQuality(normalized, storeRoot, input, services);
      }
      const result = unchangedResult(input);
      await emit(normalized.onEvent, 'REALIZATION_UNCHANGED', result.summary);
      return result;
    }
    const preflight = await services.preflightRealizationStack({
      input,
      processRunner: services.processRunner,
      projectRoot: normalized.projectRoot,
    });
    if (preflight !== null) {
      const result = preflightBlockedResult(input, preflight);
      await emit(normalized.onEvent, 'REALIZATION_STACK_PREFLIGHT_BLOCKED', result.summary, {
        selectedModules: result.selectedModules,
      });
      return result;
    }
    return propose(normalized, storeRoot, input, services);
  };
}

export const realizeProject = createSimpleRealizationProjectController();
