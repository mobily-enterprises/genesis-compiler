import {
  mkdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { checkProgramTree, projectionPathFor } from './check.js';
import { discoverConversion } from './conversion-inventory.js';
import { GenesisError, asDiagnostic, fail } from './errors.js';
import {
  gitContext,
  gitContextsEqual,
  writeCheckpoints,
} from './git.js';
import {
  copyCandidateForVerification,
  ensureCandidateRepository,
} from './initialization-candidate.js';
import {
  compareFileStates,
  copyFileStates,
  gitVisibleFileStates,
} from './initialization-tree.js';
import { guardedInstall } from './install.js';
import { acquirePairLock } from './lock.js';
import {
  buildOwnershipManifest,
  ownershipPathFor,
  readModuleOwnership,
} from './ownership.js';
import { readProjectIndex } from './project-index.js';
import {
  REALIZATION_INDEX_PATH,
  realizationAuxiliaries,
  realizationEnvironment,
  realizationPrimary,
} from './realization.js';
import {
  abortRebindRun,
  completeRebindRun,
  createRebindRun,
  loadRebindRun,
  rebindRunDetails,
  updateRebindRun,
} from './rebind-run.js';
import { resolveRealizationInput } from './resolver.js';
import { currentPairSnapshot } from './snapshot.js';
import {
  executionEnvironment,
} from './execution-environments.js';
import {
  readTechnologyStack,
  STACK_PROJECTION_PATH,
} from './stack.js';
import { compileExplicitRebindCandidate } from './sync.js';
import {
  targetDescriptor,
} from './target-adapters.js';
import {
  ensureNoSymlink,
  normalizeRelative,
  readRegularFileInside,
  relativeInside,
  sha256,
  stableJson,
  stateIdentity,
  statesEqual,
} from './utils.js';
import { executeStackCommands } from './verification.js';
import { runGit, runGitText } from './process.js';

const MODE = 'REBIND_MODULE';
const LOCK = 'genesis:rebind';
const NATIVE_MANIFEST_NAMES = new Set([
  'CMakeLists.txt',
  'Cargo.toml',
  'Dockerfile',
  'Makefile',
  'composer.json',
  'package.json',
  'pyproject.toml',
]);

async function emit(onEvent, code, message, details = {}) {
  if (!onEvent) return;
  await onEvent({
    type: 'genesis.rebind',
    code,
    message,
    details,
  });
}

function canonicalTarget(value) {
  if (typeof value !== 'string' || value.length === 0) {
    fail('REBIND_TARGET_INVALID', 'Rebind requires a non-empty target path.');
  }
  const target = normalizeRelative(value);
  if (
    target !== value
    || target.includes('\\')
    || target.split('/').some((segment) => segment === '.' || segment === '..')
    || /[*?[\]{}]/u.test(target)
    || target === '.git'
    || target.startsWith('.git/')
    || target === '.genesis'
    || target.startsWith('.genesis/')
    || target === 'genesis'
    || target.startsWith('genesis/')
  ) {
    fail(
      'REBIND_TARGET_INVALID',
      `Rebind target is not an exact managed implementation path: ${value}`,
      { targetPath: value },
    );
  }
  targetDescriptor(target, { required: true });
  return target;
}

function stateEntries(states) {
  return [...states]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([file, state]) => ({
      path: file,
      state: stateIdentity(state),
    }));
}

function stateMap(entries) {
  return new Map(entries.map((entry) => [entry.path, entry.state]));
}

function inputHash(entries) {
  return sha256(stableJson(entries));
}

function realizationSummary(programFile, value) {
  const primary = realizationPrimary(value);
  return {
    programFile,
    environment: realizationEnvironment(value),
    primary,
    auxiliaries: realizationAuxiliaries(value),
    targetAdapter: targetDescriptor(primary, { required: true }).adapter,
  };
}

function checkpointState(context, pair, snapshot, ownershipHash) {
  return {
    head: context.head,
    branch: context.branch,
    pair,
    snapshot,
    contextHash: null,
    dependencyHash: null,
    ownershipHash,
    runner: {
      model: 'gpt-5.6-sol',
      reasoningEffort: 'xhigh',
    },
    recordedAt: new Date().toISOString(),
  };
}

async function assertCurrentInputs(context, entries) {
  const observedContext = await gitContext(context.projectRoot);
  if (!gitContextsEqual(context, observedContext)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git worktree, branch, or base changed while the rebind proposal was active.',
      { expected: context, observed: observedContext },
    );
  }
  const expected = stateMap(entries);
  const observed = await gitVisibleFileStates(context.projectRoot);
  const changes = compareFileStates(expected, observed);
  if (changes.changed.length > 0) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'Project inputs changed while the rebind proposal was active.',
      { changedPaths: changes.changed },
    );
  }
}

function requestMatches(state, {
  environment,
  inputPath,
  projectRoot,
  targetPath,
}) {
  if (targetPath !== undefined && targetPath !== state.request.targetPath) {
    return false;
  }
  if (environment !== undefined && environment !== state.request.environment) {
    return false;
  }
  const selectedInput = inputPath === undefined
    ? undefined
    : relativeInside(projectRoot, inputPath);
  if (
    selectedInput !== undefined
    && selectedInput !== state.request.programFile
    && selectedInput !== state.currentRealization.primary
  ) {
    return false;
  }
  return true;
}

async function resolveNewRequest({
  environment,
  inputPath,
  projectRoot,
  targetPath,
}) {
  const [project, stack] = await Promise.all([
    readProjectIndex(projectRoot),
    readTechnologyStack(projectRoot),
  ]);
  const resolved = await resolveRealizationInput({
    inputPath,
    project,
    projectRoot,
    stack,
  });
  if (resolved.role === 'auxiliary') {
    fail(
      'IMPLEMENTATION_OWNED_AS_AUXILIARY',
      `Private auxiliary cannot be rebound independently: ${resolved.selectedPath}`,
      {
        inputPath: resolved.selectedPath,
        owner: resolved.pair.programPath,
        guidance: `Rebind ${resolved.pair.programPath}.`,
      },
    );
  }
  if (resolved.implicit || !resolved.manifest) {
    fail(
      'REALIZATION_MISSING',
      `Rebinding requires an explicit version-three realization: ${resolved.pair.programPath}`,
      {
        programFile: resolved.pair.programPath,
        guidance: 'Run genesis check or deterministically neutralize the legacy module before rebinding it.',
      },
    );
  }
  if (![3, 4, 5].includes(resolved.manifest.value.schemaVersion)) {
    fail(
      'REALIZATION_MIGRATION_REQUIRED',
      `Rebinding requires a migrated version-three realization: ${resolved.pair.programPath}`,
      {
        programFile: resolved.pair.programPath,
        schemaVersion: resolved.manifest.value.schemaVersion,
      },
    );
  }
  const target = canonicalTarget(targetPath);
  const selectedEnvironment = environment || resolved.pair.environment;
  if (!executionEnvironment(stack, selectedEnvironment)) {
    fail(
      'REALIZATION_ENVIRONMENT_MISSING',
      `Requested rebind environment is not declared: ${selectedEnvironment}`,
      {
        environment: selectedEnvironment,
        declaredEnvironments: stack.executionEnvironments.map((entry) => entry.id),
      },
    );
  }
  const foreignClaims = (project.ownership.claims.get(target) || [])
    .filter((claim) => claim.genesisFile !== resolved.pair.programPath);
  if (foreignClaims.length > 0) {
    fail(
      'REBIND_TARGET_CONFLICT',
      `Requested target is already owned by another Program module: ${target}`,
      { targetPath: target, owners: foreignClaims },
    );
  }
  const containing = project.modules
    .filter((module) => module.programPath !== resolved.pair.programPath)
    .filter((module) => (
      module.target.auxiliaryRoot
      && target.startsWith(module.target.auxiliaryRoot)
    ))
    .map((module) => module.programPath)
    .sort();
  if (containing.length > 0) {
    fail(
      'REBIND_TARGET_CONFLICT',
      `Requested target lies inside another module's private allocation root: ${target}`,
      { targetPath: target, possibleOwners: containing },
    );
  }
  const current = resolved.manifest.value;
  const currentAuxiliaries = realizationAuxiliaries(current);
  const compatibility = target === resolved.pair.implementationPath
    ? []
    : [resolved.pair.implementationPath];
  const requested = buildOwnershipManifest(
    resolved.pair.programPath,
    [...new Set([...currentAuxiliaries, ...compatibility])],
    {
      boundary: current.boundary || null,
      boundaryEvidence: current.boundaryEvidence || [],
      environment: selectedEnvironment,
      primaryPath: target,
      ...(current.publicSurfaces === undefined
        ? {}
        : { publicSurfaces: current.publicSurfaces }),
    },
  );
  return {
    current,
    project,
    requested,
    resolved,
    stack,
    request: {
      programFile: resolved.pair.programPath,
      targetPath: target,
      environment: selectedEnvironment,
    },
  };
}

async function prepareWorkspace(run, projectRoot) {
  if (run.state.phase !== 'created') return;
  const initial = stateMap(run.state.inputStates);
  await rm(run.workspaceRoot, { recursive: true, force: true });
  await mkdir(run.workspaceRoot, { recursive: true, mode: 0o700 });
  await copyFileStates(projectRoot, run.workspaceRoot, initial);
  const baselineCommit = await ensureCandidateRepository(
    run.workspaceRoot,
    initial.keys(),
  );
  await updateRebindRun(run, {
    phase: 'candidate-ready',
    baselineCommit,
  });
}

async function materializeRequestedRealization(run) {
  if (run.state.phase !== 'candidate-ready') return;
  const manifestPath = ownershipPathFor(run.state.request.programFile);
  await ensureNoSymlink(run.workspaceRoot, manifestPath);
  await mkdir(path.dirname(path.join(run.workspaceRoot, manifestPath)), {
    recursive: true,
  });
  await writeFile(
    path.join(run.workspaceRoot, manifestPath),
    stableJson(run.state.requestedRealization),
    { mode: 0o644 },
  );
  await updateRebindRun(run, {
    phase: 'compiling',
    status: 'running',
  });
}

async function candidateDiff(workspaceRoot, baselineCommit) {
  await runGit(workspaceRoot, ['add', '--all', '--force']);
  return runGitText(workspaceRoot, [
    'diff',
    '--cached',
    '--binary',
    '--no-ext-diff',
    baselineCommit,
    '--',
  ]);
}

function nativeManifestPath(file) {
  return NATIVE_MANIFEST_NAMES.has(path.posix.basename(file))
    || file.endsWith('.gemspec');
}

function ancestorDirectory(file, target) {
  const directory = path.posix.dirname(file);
  const targetDirectory = path.posix.dirname(target);
  return directory === '.'
    || targetDirectory === directory
    || targetDirectory.startsWith(`${directory}/`);
}

async function relevantNativeManifests(
  projectRoot,
  files,
  currentPrimary,
  requestedPrimary,
) {
  const manifests = [];
  for (const file of files.filter(nativeManifestPath)) {
    const source = (
      await readRegularFileInside(projectRoot, file)
    ).toString('utf8');
    if (
      source.includes(currentPrimary)
      || source.includes(requestedPrimary)
      || ancestorDirectory(file, currentPrimary)
      || ancestorDirectory(file, requestedPrimary)
    ) {
      manifests.push(file);
    }
  }
  return manifests.sort();
}

function programConsumers(project, programFile) {
  const values = new Set();
  for (const provider of project.program.providers.values()) {
    if (provider.module.programPath !== programFile) continue;
    for (const consumer of provider.productionConsumers || []) values.add(consumer);
  }
  return [...values].sort();
}

async function implementationConsumers(context, stack, primary) {
  const discovery = await discoverConversion({
    projectRoot: context.projectRoot,
    paths: [],
    gitContext: context,
    stackContextPaths: stack.contextFiles.map((entry) => entry.path),
  });
  return discovery.source.edges
    .filter((edge) => !edge.test && edge.to === primary)
    .map((edge) => ({
      path: edge.from,
      names: [...edge.names].sort(),
    }))
    .sort((left, right) => left.path.localeCompare(right.path));
}

async function runVerification(run, onEvent) {
  const stack = await readTechnologyStack(run.workspaceRoot);
  const verificationRoot = await copyCandidateForVerification(run.workspaceRoot);
  try {
    return await executeStackCommands({
      projectRoot: verificationRoot,
      stack,
      kinds: ['prepare', 'verify'],
      failureCode: () => 'REBIND_VERIFICATION_FAILED',
      commandStarted: (command) => emit(
        onEvent,
        command.kind === 'prepare'
          ? 'REBIND_PREPARATION_COMMAND'
          : 'REBIND_VERIFICATION_COMMAND',
        `${command.kind === 'prepare' ? 'Preparing' : 'Verifying'} the proposed realization: ${command.label}.`,
        {
          kind: command.kind,
          label: command.label,
          argv: command.argv,
        },
      ),
    });
  } finally {
    await rm(verificationRoot, { recursive: true, force: true }).catch(() => {});
  }
}

function assertCandidateBoundary(run, changed, realized) {
  const allowed = new Set([
    ownershipPathFor(run.state.request.programFile),
    projectionPathFor(run.state.request.programFile),
    REALIZATION_INDEX_PATH,
    STACK_PROJECTION_PATH,
    realized.primary,
    ...realized.auxiliaries,
  ]);
  const forbidden = changed.filter((file) => (
    !allowed.has(file)
    && !file.startsWith('.genesis/index/')
  ));
  if (forbidden.length > 0) {
    fail(
      'REBIND_CANDIDATE_INVALID',
      `Rebind candidate changed files outside the requested realization: ${forbidden.join(', ')}`,
      { forbidden },
    );
  }
}

async function discardGeneratedRebindState(run) {
  await Promise.all([
    rm(path.join(run.workspaceRoot, '.genesis/index'), {
      recursive: true,
      force: true,
    }),
    rm(path.join(run.workspaceRoot, STACK_PROJECTION_PATH), { force: true }),
  ]);
  await runGit(run.workspaceRoot, [
    'rm',
    '-r',
    '--cached',
    '--ignore-unmatch',
    '--',
    ':(literal).genesis/index',
    `:(literal)${STACK_PROJECTION_PATH}`,
  ]);
}

async function validateCandidate(
  run,
  context,
  originalProject,
  originalStack,
  onEvent,
) {
  const checked = await checkProgramTree({ projectRoot: run.workspaceRoot });
  if (checked.status !== 'ok') {
    fail(
      'REBIND_CANDIDATE_INVALID',
      'The proposed realization failed the complete Program check.',
      {
        diagnostics: [
          ...(checked.diagnostics || []),
          ...checked.files.flatMap((file) => file.diagnostics),
        ],
      },
    );
  }
  const candidateProject = await readProjectIndex(run.workspaceRoot);
  const module = candidateProject.modules.find((entry) => (
    entry.programPath === run.state.request.programFile
  ));
  if (
    !module?.ownership
    || ![3, 4, 5].includes(module.ownership.schemaVersion)
    || module.environment !== run.state.request.environment
    || module.target.targetFile !== run.state.request.targetPath
    || !module.target.targetAdapter
  ) {
    fail(
      'REBIND_CANDIDATE_INVALID',
      'The candidate does not contain the exact requested realization.',
      {
        requested: run.state.request,
        actual: module
          ? {
            environment: module.environment,
            targetPath: module.target.targetFile,
            targetAdapter: module.target.targetAdapter,
            schemaVersion: module.ownership?.schemaVersion || null,
          }
          : null,
      },
    );
  }
  const realized = realizationSummary(module.programPath, module.ownership);
  const oldPrimary = run.state.currentRealization.primary;
  if (
    oldPrimary !== realized.primary
    && !realized.auxiliaries.includes(oldPrimary)
  ) {
    fail(
      'REBIND_CANDIDATE_INVALID',
      'The proposed realization discarded the established primary instead of retaining its compatibility facade.',
      { oldPrimary, requestedPrimary: realized.primary },
    );
  }
  const verification = await runVerification(run, onEvent);
  await discardGeneratedRebindState(run);
  const diff = await candidateDiff(run.workspaceRoot, run.state.baselineCommit);
  const initial = stateMap(run.state.inputStates);
  const current = await gitVisibleFileStates(run.workspaceRoot);
  const changes = compareFileStates(initial, current);
  if (changes.deleted.length > 0) {
    fail(
      'REBIND_CANDIDATE_INVALID',
      'Rebinding must not delete established project source.',
      { deleted: changes.deleted },
    );
  }
  assertCandidateBoundary(run, changes.changed, realized);
  const originalProgram = initial.get(run.state.request.programFile);
  const candidateProgram = current.get(run.state.request.programFile);
  if (!statesEqual(originalProgram, candidateProgram)) {
    fail(
      'REBIND_CANDIDATE_INVALID',
      'Rebinding changed Program meaning while selecting a realization.',
      { programFile: run.state.request.programFile },
    );
  }
  const createdFiles = changes.changed.filter((file) => !initial.get(file)?.exists);
  const changedFiles = changes.changed.filter((file) => initial.get(file)?.exists);
  const oldFiles = [
    run.state.currentRealization.primary,
    ...run.state.currentRealization.auxiliaries,
  ].sort();
  const program = originalProject.modules.find((entry) => (
    entry.programPath === run.state.request.programFile
  ));
  const nativeManifests = await relevantNativeManifests(
    context.projectRoot,
    run.state.inputStates.map((entry) => entry.path),
    run.state.currentRealization.primary,
    run.state.request.targetPath,
  );
  const implementationConsumerRecords = await implementationConsumers(
    context,
    originalStack,
    run.state.currentRealization.primary,
  );
  const verificationContracts = [
    {
      kind: 'program-boundary',
      boundary: program.parsed.boundaryKind,
      provides: program.parsed.provides.map((provide) => ({
        name: provide.name,
        kind: provide.kind,
      })),
    },
    ...originalStack.commands
      .filter((command) => command.kind === 'verify')
      .map((command) => ({
        kind: 'stack-command',
        label: command.label,
        argv: command.argv,
      })),
  ];
  const proposalCore = {
    programFile: run.state.request.programFile,
    publicBoundary: program.parsed.boundaryKind,
    current: run.state.currentRealization,
    requested: realized,
    programConsumers: programConsumers(originalProject, program.programPath),
    implementationConsumers: implementationConsumerRecords,
    nativeManifests,
    compatibilityFacades: oldPrimary === realized.primary ? [] : [oldPrimary],
    verificationContracts,
    createdFiles,
    changedFiles,
    retainedFiles: oldFiles,
    eventualRemovalCandidates: oldPrimary === realized.primary ? [] : [oldPrimary],
    diff,
    verification,
    inputHash: run.state.inputHash,
  };
  return {
    proposalId: sha256(stableJson(proposalCore)),
    ...proposalCore,
    candidateHash: sha256(stableJson({
      changedFiles: [...changes.changed].sort().map((file) => ({
        path: file,
        state: stateIdentity(current.get(file)),
      })),
      diff,
    })),
  };
}

async function buildProposal(run, context, runner, onEvent) {
  if (run.state.phase === 'ready') return run.state.proposal;
  await prepareWorkspace(run, context.projectRoot);
  await materializeRequestedRealization(run);
  await emit(
    onEvent,
    'REBIND_CANDIDATE_STARTED',
    `Compiling ${run.state.request.programFile} into ${run.state.request.targetPath}.`,
    { ...rebindRunDetails(run), request: run.state.request },
  );
  try {
    const result = await compileExplicitRebindCandidate({
      compilationHints: [
        `This is an explicit architectural rebind from ${run.state.currentRealization.primary} to ${run.state.request.targetPath} in environment ${run.state.request.environment}.`,
        `Keep ${run.state.currentRealization.primary} as a compatibility facade when existing consumers or native manifests still enter through it. The facade must delegate to the requested realization or provide an equivalent bridge; do not leave two unrelated implementations.`,
      ],
      inputPath: run.state.request.programFile,
      projectRoot: run.workspaceRoot,
      runner,
      onEvent,
    });
    if (result.status === 'blocked') {
      const diagnostic = {
        code: 'REBIND_CANDIDATE_BLOCKED',
        message: result.report?.summary || 'The proposed realization was blocked.',
        details: { result },
      };
      await updateRebindRun(run, {
        phase: 'failed',
        status: 'failed',
        diagnostics: [...run.state.diagnostics, diagnostic],
      });
      return {
        blocked: true,
        result: {
          status: 'blocked',
          mode: MODE,
          summary: diagnostic.message,
          applied: false,
          ...rebindRunDetails(run),
          diagnostics: [diagnostic],
        },
      };
    }
    await emit(
      onEvent,
      'REBIND_CANDIDATE_READY',
      'The target adapter produced a structurally valid candidate.',
      { targetPath: run.state.request.targetPath },
    );
    const originalProject = await readProjectIndex(context.projectRoot);
    const originalStack = await readTechnologyStack(context.projectRoot);
    const proposal = await validateCandidate(
      run,
      context,
      originalProject,
      originalStack,
      onEvent,
    );
    await updateRebindRun(run, {
      phase: 'ready',
      status: 'ready',
      proposal,
      diagnostic: null,
    });
    await emit(
      onEvent,
      'REBIND_READY',
      `Validated rebind proposal ${proposal.proposalId}.`,
      {
        proposalId: proposal.proposalId,
        changedFiles: proposal.changedFiles,
        ...rebindRunDetails(run),
      },
    );
    return { blocked: false, proposal };
  } catch (error) {
    const diagnostic = asDiagnostic(error);
    await updateRebindRun(run, {
      phase: 'failed',
      status: 'failed',
      diagnostic,
      diagnostics: [...run.state.diagnostics, diagnostic],
    }).catch(() => {});
    throw new GenesisError(
      error.code || 'REBIND_CANDIDATE_INVALID',
      error.message || String(error),
      {
        ...(error.details || {}),
        ...rebindRunDetails(run),
        guidance: 'The candidate and diagnostics were preserved. Resume with `genesis rebind --resume` or discard with `genesis rebind --abort`.',
      },
    );
  }
}

async function candidateState(run) {
  const initial = stateMap(run.state.inputStates);
  const diff = await candidateDiff(run.workspaceRoot, run.state.baselineCommit);
  const current = await gitVisibleFileStates(run.workspaceRoot);
  const changes = compareFileStates(initial, current);
  const hash = sha256(stableJson({
    changedFiles: [...changes.changed].sort().map((file) => ({
      path: file,
      state: stateIdentity(current.get(file)),
    })),
    diff,
  }));
  return { changes, current, diff, hash };
}

async function installProposal(run, context, lock, onEvent) {
  if (run.state.phase !== 'ready' || !run.state.proposal) {
    fail(
      'REBIND_PROPOSAL_NOT_READY',
      'The active rebind run has no validated proposal ready to install.',
      {
        phase: run.state.phase,
        ...rebindRunDetails(run),
        guidance: 'Continue it with `genesis rebind --resume`.',
      },
    );
  }
  await lock.assertOwned();
  await assertCurrentInputs(context, run.state.inputStates);
  await lock.assertOwned();
  const candidate = await candidateState(run);
  await lock.assertOwned();
  if (
    candidate.hash !== run.state.proposal.candidateHash
    || candidate.diff !== run.state.proposal.diff
  ) {
    fail(
      'REBIND_CANDIDATE_INVALID',
      'The private rebind candidate changed after its proposal was validated.',
      {
        expectedCandidateHash: run.state.proposal.candidateHash,
        actualCandidateHash: candidate.hash,
      },
    );
  }
  const currentResolved = await resolveRealizationInput({
    inputPath: run.state.request.programFile,
    projectRoot: context.projectRoot,
  });
  await lock.assertOwned();
  const expectedFiles = candidate.changes.changed.map((file) => ({
    path: file,
    state: stateMap(run.state.inputStates).get(file) || {
      exists: false,
      hash: null,
      mode: null,
    },
  }));
  await guardedInstall({
    projectRoot: context.projectRoot,
    candidateRoot: run.workspaceRoot,
    pair: currentResolved.pair,
    changedFiles: candidate.changes.changed,
    expectedSnapshot: run.state.expectedSnapshot,
    expectedSharedType: null,
    expectedFiles,
    preflight: async () => {
      await lock.assertOwned();
      await assertCurrentInputs(context, run.state.inputStates);
    },
    finalize: async ({ transientPaths }) => {
      await lock.assertOwned();
      const checked = await checkProgramTree({
        projectRoot: context.projectRoot,
        ignoredPaths: new Set(transientPaths),
        writeProjections: false,
      });
      if (checked.status !== 'ok') {
        fail(
          'REBIND_CANDIDATE_INVALID',
          'The installed realization failed the complete Program check.',
          {
            diagnostics: [
              ...(checked.diagnostics || []),
              ...checked.files.flatMap((file) => file.diagnostics),
            ],
          },
        );
      }
      const resolved = await resolveRealizationInput({
        ignoredPaths: new Set(transientPaths),
        inputPath: run.state.request.programFile,
        projectRoot: context.projectRoot,
      });
      if (
        resolved.pair.implementationPath !== run.state.request.targetPath
        || resolved.pair.environment !== run.state.request.environment
      ) {
        fail(
          'REBIND_CANDIDATE_INVALID',
          'The installed realization does not match the reviewed proposal.',
          { request: run.state.request, pair: resolved.pair },
        );
      }
      const snapshot = await currentPairSnapshot(
        context.projectRoot,
        resolved.pair,
      );
      const ownership = await readModuleOwnership(
        context.projectRoot,
        resolved.pair.programPath,
      );
      if (ownership === null) {
        fail(
          'REBIND_CANDIDATE_INVALID',
          'The installed rebind is missing its authoritative Machine binding.',
          { programPath: resolved.pair.programPath },
        );
      }
      await writeCheckpoints(context, [{
        programPath: resolved.pair.programPath,
        moduleState: checkpointState(
          context,
          resolved.pair,
          snapshot,
          sha256(stableJson(ownership.value)),
        ),
      }]);
    },
  });
  const proposal = {
    ...run.state.proposal,
    installedAt: new Date().toISOString(),
  };
  await completeRebindRun(context, run, proposal);
  await emit(
    onEvent,
    'REBIND_INSTALLED',
    `Installed rebind proposal ${proposal.proposalId}.`,
    {
      proposalId: proposal.proposalId,
      changedFiles: proposal.changedFiles,
    },
  );
  return {
    status: 'updated',
    mode: MODE,
    summary: `Rebound ${proposal.programFile} to ${proposal.requested.primary}.`,
    applied: true,
    runId: run.state.runId,
    proposal,
  };
}

export async function rebind({
  abort = false,
  environment,
  inputPath,
  onEvent,
  projectRoot,
  resume = false,
  runner,
  targetPath,
  write = false,
}) {
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  const lock = await acquirePairLock(context, LOCK);
  try {
    if (abort) {
      const result = await abortRebindRun(context);
      await emit(onEvent, 'REBIND_ABORTED', result.summary, {
        runId: result.runId,
      });
      return result;
    }

    if (resume) {
      const run = await loadRebindRun(context);
      await emit(
        onEvent,
        'REBIND_RESUMED',
        `Resumed rebind run ${run.state.runId} at ${run.state.phase}.`,
        rebindRunDetails(run),
      );
      const built = await buildProposal(run, context, runner, onEvent);
      if (built.blocked) return built.result;
      return {
        status: 'planned',
        mode: MODE,
        summary: `Validated rebind proposal ${built.proposal.proposalId}.`,
        applied: false,
        ...rebindRunDetails(run),
        proposal: built.proposal,
      };
    }

    if (write) {
      if (inputPath === undefined || targetPath === undefined) {
        fail(
          'REBIND_REQUEST_MISMATCH',
          'Writing a rebind requires the reviewed module and exact target to be repeated.',
          {
            inputPath: inputPath || null,
            targetPath: targetPath || null,
          },
        );
      }
      const requestedTarget = canonicalTarget(targetPath);
      const run = await loadRebindRun(context);
      if (!requestMatches(run.state, {
        environment,
        inputPath,
        projectRoot: root,
        targetPath: requestedTarget,
      })) {
        fail(
          'REBIND_REQUEST_MISMATCH',
          'The writing request does not match the active reviewed rebind proposal.',
          {
            expected: run.state.request,
            actual: {
              environment,
              inputPath: relativeInside(root, inputPath),
              targetPath: requestedTarget,
            },
          },
        );
      }
      return await installProposal(run, context, lock, onEvent);
    }

    const selected = await resolveNewRequest({
      environment,
      inputPath,
      projectRoot: root,
      targetPath,
    });
    const inputs = await gitVisibleFileStates(root);
    const entries = stateEntries(inputs);
    const expectedSnapshot = await currentPairSnapshot(
      root,
      selected.resolved.pair,
    );
    const run = await createRebindRun(context, {
      request: selected.request,
      inputHash: inputHash(entries),
      inputStates: entries,
      expectedSnapshot,
      currentRealization: realizationSummary(
        selected.resolved.pair.programPath,
        selected.current,
      ),
    });
    await updateRebindRun(run, {
      requestedRealization: selected.requested,
    });
    await emit(
      onEvent,
      'REBIND_STARTED',
      `Started an isolated rebind from ${selected.resolved.pair.implementationPath} to ${selected.request.targetPath}.`,
      {
        request: selected.request,
        ...rebindRunDetails(run),
      },
    );
    const built = await buildProposal(run, context, runner, onEvent);
    if (built.blocked) return built.result;
    return {
      status: 'planned',
      mode: MODE,
      summary: `Validated rebind proposal ${built.proposal.proposalId}.`,
      applied: false,
      ...rebindRunDetails(run),
      proposal: built.proposal,
    };
  } finally {
    await lock.release();
  }
}
