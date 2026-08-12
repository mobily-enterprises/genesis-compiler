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
  bindingProvenance,
  expectedProgramRevisionAtRoot,
} from './machine-provenance.js';
import {
  machineDeslopPolicyIdentity,
  machineDeslopSourcePaths,
  machineQualityIdentity,
} from './machine-quality.js';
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
  realizationResources,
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
  createProgressEmitter,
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

const emit = createProgressEmitter('genesis.rebind');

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

async function qualityPolicyTransition(stack, binding, requestedEnvironment) {
  const previousPolicyHash = bindingProvenance(binding).qualityPolicyHash;
  const requested = await machineDeslopPolicyIdentity({
    environments: [requestedEnvironment],
    stack,
  });
  return {
    schemaVersion: 1,
    previousPolicyHash,
    requestedPolicyHash: requested.policyHash,
    changed: previousPolicyHash !== null
      && previousPolicyHash !== requested.policyHash,
    continuityUnproven: previousPolicyHash === null,
  };
}

async function assertQualityPolicyTransition(run, projectRoot, stack = null) {
  const [selectedStack, ownership] = await Promise.all([
    stack === null ? readTechnologyStack(projectRoot) : stack,
    readModuleOwnership(projectRoot, run.state.request.programFile),
  ]);
  const observed = await qualityPolicyTransition(
    selectedStack,
    ownership?.value || null,
    run.state.request.environment,
  );
  if (stableJson(observed) !== stableJson(run.state.qualityPolicyTransition)) {
    fail(
      'REBIND_POLICY_CHANGED',
      'The applicable Machine quality policy changed while the rebind was active.',
      {
        expected: run.state.qualityPolicyTransition,
        observed,
        guidance: 'Discard this proposal with `genesis rebind --abort` and create a new one.',
      },
    );
  }
  return observed;
}

async function semanticInputTransition({
  binding,
  currentEnvironment,
  environment,
  programFile,
  project,
  projectRoot,
  stack,
}) {
  const acceptedProgramRevision = bindingProvenance(binding).programRevision;
  const revisionFor = (selectedEnvironment) => expectedProgramRevisionAtRoot({
    analysis: project.program,
    environment: selectedEnvironment,
    modules: project.modules,
    programPath: programFile,
    projectRoot,
    stack,
  });
  const currentProgramRevision = await revisionFor(currentEnvironment);
  const requestedProgramRevision = environment === currentEnvironment
    ? currentProgramRevision
    : await revisionFor(environment);
  return {
    schemaVersion: 1,
    acceptedProgramRevision,
    currentProgramRevision,
    requestedProgramRevision,
    authorityChanged: acceptedProgramRevision !== currentProgramRevision,
    changed: acceptedProgramRevision !== requestedProgramRevision,
  };
}

async function assertSemanticInputTransition(run, projectRoot) {
  const [project, stack] = await Promise.all([
    readProjectIndex(projectRoot),
    readTechnologyStack(projectRoot),
  ]);
  const module = project.modules.find((entry) => (
    entry.programPath === run.state.request.programFile
  ));
  const observed = await semanticInputTransition({
    binding: module?.ownership || null,
    currentEnvironment: run.state.currentRealization.environment,
    environment: run.state.request.environment,
    programFile: run.state.request.programFile,
    project,
    projectRoot,
    stack,
  });
  if (stableJson(observed) !== stableJson(run.state.semanticInputTransition)) {
    fail(
      'REBIND_SEMANTIC_INPUT_CHANGED',
      'The accepted or requested semantic Machine input changed while the rebind was active.',
      {
        expected: run.state.semanticInputTransition,
        observed,
        guidance: 'Discard this proposal with `genesis rebind --abort` and create a new one.',
      },
    );
  }
  return observed;
}

function machineProvenanceTransition(binding, states) {
  const provenance = bindingProvenance(binding);
  if (provenance.status !== 'proven') {
    return {
      schemaVersion: 1,
      status: 'unproven',
      changed: false,
      changedFiles: [],
      sourceChanged: false,
      sourceChangedFiles: [],
    };
  }
  const sourcePaths = new Set(machineDeslopSourcePaths([{
    programPath: binding.programFile,
    environment: realizationEnvironment(binding),
    primary: realizationPrimary(binding),
    auxiliaries: realizationAuxiliaries(binding),
  }]));
  const resourcePaths = new Set(realizationResources(binding));
  const records = provenance.files.map((file) => {
    const observed = states.get(file.path);
    return {
      file,
      contentChanged: !observed?.exists
        || observed.symlink
        || observed.special
        || observed.hash !== file.contentHash,
      changed: !observed?.exists
        || observed.symlink
        || observed.special
        || observed.hash !== file.contentHash
        || observed.mode !== file.mode,
    };
  });
  const changedFiles = records
    .filter(({ changed }) => changed)
    .map(({ file }) => file.path)
    .sort();
  const sourceChangedFiles = records
    .filter(({ contentChanged, file }) => contentChanged && sourcePaths.has(file.path))
    .map(({ file }) => file.path)
    .sort();
  const resourceChangedFiles = records
    .filter(({ changed, file }) => changed && resourcePaths.has(file.path))
    .map(({ file }) => file.path)
    .sort();
  return {
    schemaVersion: 1,
    status: 'proven',
    changed: changedFiles.length > 0,
    changedFiles,
    ...(resourcePaths.size > 0 ? {
      resourceChanged: resourceChangedFiles.length > 0,
      resourceChangedFiles,
    } : {}),
    sourceChanged: sourceChangedFiles.length > 0,
    sourceChangedFiles,
  };
}

async function assertMachineProvenanceTransition(run, projectRoot) {
  const [project, states] = await Promise.all([
    readProjectIndex(projectRoot),
    gitVisibleFileStates(projectRoot),
  ]);
  const module = project.modules.find((entry) => (
    entry.programPath === run.state.request.programFile
  ));
  const observed = machineProvenanceTransition(
    module?.ownership || null,
    states,
  );
  if (stableJson(observed) !== stableJson(run.state.machineProvenanceTransition)) {
    fail(
      'REBIND_MACHINE_INPUT_CHANGED',
      'The accepted Machine provenance changed while the rebind was active.',
      {
        expected: run.state.machineProvenanceTransition,
        observed,
        guidance: 'Discard this proposal with `genesis rebind --abort` and create a new one.',
      },
    );
  }
  return observed;
}

function realizationSummary(programFile, value) {
  const primary = realizationPrimary(value);
  const resources = realizationResources(value);
  return {
    programFile,
    environment: realizationEnvironment(value),
    primary,
    auxiliaries: realizationAuxiliaries(value),
    ...(resources.length > 0 ? { resources } : {}),
    targetAdapter: targetDescriptor(primary, { required: true }).adapter,
  };
}

function compilerAssessmentRequired(run) {
  return run.state.semanticInputTransition.changed
    || run.state.machineProvenanceTransition.changed
    || run.state.currentRealization.primary !== run.state.request.targetPath;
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
  if (resolved.role === 'resource') {
    fail(
      'IMPLEMENTATION_OWNED_AS_RESOURCE',
      `Read-only Machine resource cannot be rebound independently: ${resolved.selectedPath}`,
      {
        inputPath: resolved.selectedPath,
        owner: resolved.pair.programPath,
        guidance: `Rebind ${resolved.pair.programPath}; resources remain fixed evidence.`,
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
  if (![3, 4, 5, 6].includes(resolved.manifest.value.schemaVersion)) {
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
  const retained = run.state.inputStates
    .map(({ path: file }) => file)
    .filter((file) => (
      file.startsWith('.genesis/index/')
      || file === STACK_PROJECTION_PATH
    ))
    .sort();
  if (retained.length > 0) {
    await runGit(run.workspaceRoot, [
      'restore',
      `--source=${run.state.baselineCommit}`,
      '--worktree',
      '--',
      ...retained.map((file) => `:(literal)${file}`),
    ]);
  }
}

function candidateHash(changes, current, diff) {
  return sha256(stableJson({
    changedFiles: [...changes.changed].sort().map((file) => ({
      path: file,
      state: stateIdentity(current.get(file)),
    })),
    diff,
  }));
}

async function validateCandidate(
  run,
  context,
  originalProject,
  originalStack,
  quality,
  onEvent,
) {
  const qualityPolicy = await assertQualityPolicyTransition(
    run,
    context.projectRoot,
    originalStack,
  );
  const semanticTransition = await assertSemanticInputTransition(
    run,
    context.projectRoot,
  );
  const machineTransition = await assertMachineProvenanceTransition(
    run,
    context.projectRoot,
  );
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
  const expectedResources = [...(run.state.currentRealization.resources || [])].sort();
  const expectedSchemaVersion = expectedResources.length > 0 ? 6 : 5;
  if (
    !module?.ownership
    || module.ownership.schemaVersion !== expectedSchemaVersion
    || module.environment !== run.state.request.environment
    || module.target.targetFile !== run.state.request.targetPath
    || !module.target.targetAdapter
    || bindingProvenance(module.ownership).programRevision
      !== semanticTransition.requestedProgramRevision
    || bindingProvenance(module.ownership).qualityPolicyHash
      !== qualityPolicy.requestedPolicyHash
    || stableJson(realizationResources(module.ownership)) !== stableJson(expectedResources)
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
            programRevision: bindingProvenance(module.ownership).programRevision,
            qualityPolicyHash: bindingProvenance(module.ownership).qualityPolicyHash,
            resources: realizationResources(module.ownership),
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
  const candidateSourceChanged = machineDeslopSourcePaths([{
    programPath: realized.programFile,
    environment: realized.environment,
    primary: realized.primary,
    auxiliaries: realized.auxiliaries,
  }]).some((filePath) => (
    initial.get(filePath)?.hash !== current.get(filePath)?.hash
  ));
  const qualitySourceChanged = machineTransition.sourceChanged || candidateSourceChanged;
  const qualityResourceChanged = machineTransition.resourceChanged === true;
  const policyContinuityUnproven = qualityPolicy.continuityUnproven;
  const qualityRequired = qualitySourceChanged
    || qualityResourceChanged
    || qualityPolicy.changed
    || policyContinuityUnproven;
  const compilerRequired = compilerAssessmentRequired(run);
  if (qualityRequired) {
    machineQualityIdentity(quality);
    if (
      quality.status !== 'completed'
      || quality.policyHash !== qualityPolicy.requestedPolicyHash
    ) {
      fail(
        'REBIND_CANDIDATE_INVALID',
        'The rebind candidate was not certified by its exact applicable Machine quality policy.',
        {
          expectedPolicyHash: qualityPolicy.requestedPolicyHash,
          observedPolicyHash: quality.policyHash,
          status: quality.status,
        },
      );
    }
  } else if (quality != null) {
    fail(
      'REBIND_CANDIDATE_INVALID',
      'A source-neutral rebind must not contain Machine Deslop evidence.',
    );
  }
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
    ...(run.state.currentRealization.resources || []),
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
    qualityRequired,
    qualityBasis: {
      sourceChanged: qualitySourceChanged,
      ...(Object.hasOwn(machineTransition, 'resourceChanged')
        ? { resourceChanged: qualityResourceChanged }
        : {}),
      policyChanged: qualityPolicy.changed,
      policyContinuityUnproven,
    },
    qualityPolicyTransition: qualityPolicy,
    quality: quality ?? null,
    semanticInputTransition: semanticTransition,
    machineProvenanceTransition: machineTransition,
    compilerAssessment: {
      schemaVersion: 1,
      required: compilerRequired,
      status: compilerRequired ? 'completed' : 'not-required',
    },
    inputHash: run.state.inputHash,
  };
  return {
    proposalId: sha256(stableJson(proposalCore)),
    ...proposalCore,
    candidateHash: candidateHash(changes, current, diff),
  };
}

function validatedStoredProposal(
  proposal,
  qualityPolicyTransition,
  semanticInputTransitionValue,
  machineProvenanceTransitionValue,
) {
  if (
    !proposal
    || typeof proposal !== 'object'
    || Array.isArray(proposal)
    || typeof proposal.proposalId !== 'string'
    || typeof proposal.candidateHash !== 'string'
  ) {
    fail(
      'REBIND_PROPOSAL_INVALID',
      'The persisted rebind proposal is malformed.',
    );
  }
  const proposalId = proposal.proposalId;
  const core = { ...proposal };
  delete core.proposalId;
  delete core.candidateHash;
  const resourceAware = Object.hasOwn(
    machineProvenanceTransitionValue,
    'resourceChanged',
  );
  const qualityBasisKeys = [
    'policyChanged',
    'policyContinuityUnproven',
    ...(resourceAware ? ['resourceChanged'] : []),
    'sourceChanged',
  ];
  try {
    if (
      typeof core.qualityRequired !== 'boolean'
      || !core.qualityBasis
      || typeof core.qualityBasis !== 'object'
      || Array.isArray(core.qualityBasis)
      || typeof core.qualityBasis.sourceChanged !== 'boolean'
      || (resourceAware && typeof core.qualityBasis.resourceChanged !== 'boolean')
      || (!resourceAware && Object.hasOwn(core.qualityBasis, 'resourceChanged'))
      || typeof core.qualityBasis.policyChanged !== 'boolean'
      || typeof core.qualityBasis.policyContinuityUnproven !== 'boolean'
      || stableJson(Object.keys(core.qualityBasis).sort())
        !== stableJson(qualityBasisKeys)
      || core.qualityRequired !== (
        core.qualityBasis.sourceChanged
        || core.qualityBasis.resourceChanged === true
        || core.qualityBasis.policyChanged
        || core.qualityBasis.policyContinuityUnproven
      )
      || stableJson(core.qualityPolicyTransition)
        !== stableJson(qualityPolicyTransition)
      || core.qualityBasis.policyChanged !== qualityPolicyTransition.changed
      || core.qualityBasis.policyContinuityUnproven
        !== qualityPolicyTransition.continuityUnproven
      || (resourceAware && core.qualityBasis.resourceChanged
        !== machineProvenanceTransitionValue.resourceChanged)
      || stableJson(core.semanticInputTransition)
        !== stableJson(semanticInputTransitionValue)
      || stableJson(core.machineProvenanceTransition)
        !== stableJson(machineProvenanceTransitionValue)
      || !core.compilerAssessment
      || typeof core.compilerAssessment !== 'object'
      || Array.isArray(core.compilerAssessment)
      || core.compilerAssessment.schemaVersion !== 1
      || typeof core.compilerAssessment.required !== 'boolean'
      || core.compilerAssessment.required !== (
        semanticInputTransitionValue.changed
        || machineProvenanceTransitionValue.changed
        || core.current?.primary !== core.requested?.primary
      )
      || core.compilerAssessment.status !== (
        core.compilerAssessment.required ? 'completed' : 'not-required'
      )
      || stableJson(Object.keys(core.compilerAssessment).sort())
        !== stableJson(['required', 'schemaVersion', 'status'])
    ) {
      throw new GenesisError(
        'MACHINE_DESLOP_INVALID',
        'Persisted rebind quality applicability is malformed.',
      );
    }
    if (core.qualityRequired) {
      machineQualityIdentity(core.quality);
      if (
        core.quality.status !== 'completed'
        || core.quality.policyHash !== qualityPolicyTransition.requestedPolicyHash
      ) {
        throw new GenesisError(
          'MACHINE_DESLOP_INVALID',
          'Persisted rebind quality evidence used different policy authority.',
        );
      }
    } else if (core.quality !== null) {
      throw new GenesisError(
        'MACHINE_DESLOP_INVALID',
        'Source-neutral persisted rebind evidence must be null.',
      );
    }
  } catch (error) {
    fail(
      'REBIND_PROPOSAL_INVALID',
      'The persisted rebind proposal has invalid Machine Deslop evidence.',
      { cause: error.code || error.message },
    );
  }
  const observed = sha256(stableJson(core));
  if (observed !== proposalId) {
    fail(
      'REBIND_PROPOSAL_INVALID',
      'The persisted rebind proposal identity does not match its exact evidence.',
      { expectedProposalId: proposalId, observedProposalId: observed },
    );
  }
  return proposal;
}

async function buildProposal(run, context, runner, deslopRunner, onEvent) {
  if (run.state.phase === 'ready') {
    await assertQualityPolicyTransition(run, context.projectRoot);
    await assertSemanticInputTransition(run, context.projectRoot);
    await assertMachineProvenanceTransition(run, context.projectRoot);
    return {
      blocked: false,
      proposal: validatedStoredProposal(
        run.state.proposal,
        run.state.qualityPolicyTransition,
        run.state.semanticInputTransition,
        run.state.machineProvenanceTransition,
      ),
    };
  }
  await prepareWorkspace(run, context.projectRoot);
  await materializeRequestedRealization(run);
  await emit(
    onEvent,
    'REBIND_CANDIDATE_STARTED',
    `Compiling ${run.state.request.programFile} into ${run.state.request.targetPath}.`,
    { ...rebindRunDetails(run), request: run.state.request },
  );
  try {
    const requiresCompiler = compilerAssessmentRequired(run);
    const result = await compileExplicitRebindCandidate({
      compilationHints: [
        `This is an explicit architectural rebind from ${run.state.currentRealization.primary} to ${run.state.request.targetPath} in environment ${run.state.request.environment}.`,
        `Keep ${run.state.currentRealization.primary} as a compatibility facade when existing consumers or native manifests still enter through it. The facade must delegate to the requested realization or provide an equivalent bridge; do not leave two unrelated implementations.`,
      ],
      deslopRunner,
      inputPath: run.state.request.programFile,
      policyOnlyQuality: (
        run.state.qualityPolicyTransition.changed
        || run.state.qualityPolicyTransition.continuityUnproven
      ) && !requiresCompiler,
      projectRoot: run.workspaceRoot,
      rebindAcceptedSourceChanged: run.state.machineProvenanceTransition.sourceChanged,
      rebindAcceptedResourceChanged:
        run.state.machineProvenanceTransition.resourceChanged,
      rebindCompilerAssessment: requiresCompiler,
      rebindQualityPolicyUnproven:
        run.state.qualityPolicyTransition.continuityUnproven,
      rebindQualityPolicyChanged: run.state.qualityPolicyTransition.changed,
      rebindRequestedProgramRevision:
        run.state.semanticInputTransition.requestedProgramRevision,
      rebindResourcePaths: run.state.currentRealization.resources || [],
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
      result.quality,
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
  const hash = candidateHash(changes, current, diff);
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
  await assertQualityPolicyTransition(run, context.projectRoot);
  await assertSemanticInputTransition(run, context.projectRoot);
  await assertMachineProvenanceTransition(run, context.projectRoot);
  const reviewedProposal = validatedStoredProposal(
    run.state.proposal,
    run.state.qualityPolicyTransition,
    run.state.semanticInputTransition,
    run.state.machineProvenanceTransition,
  );
  await lock.assertOwned();
  await assertCurrentInputs(context, run.state.inputStates);
  await lock.assertOwned();
  const candidate = await candidateState(run);
  await lock.assertOwned();
  if (
    candidate.hash !== reviewedProposal.candidateHash
    || candidate.diff !== reviewedProposal.diff
  ) {
    fail(
      'REBIND_CANDIDATE_INVALID',
      'The private rebind candidate changed after its proposal was validated.',
      {
        expectedCandidateHash: reviewedProposal.candidateHash,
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
    ...reviewedProposal,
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
  deslopRunner = null,
  environment,
  inputPath,
  onEvent,
  projectRoot,
  resume = false,
  runner,
  targetPath,
  write = false,
}) {
  if (deslopRunner !== null && typeof deslopRunner !== 'function') {
    fail(
      'REBIND_REQUEST_INVALID',
      'Rebind requires a valid optional Machine Deslop runner.',
    );
  }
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
      const built = await buildProposal(
        run,
        context,
        runner,
        deslopRunner,
        onEvent,
      );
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
    const qualityPolicy = await qualityPolicyTransition(
      selected.stack,
      selected.current,
      selected.request.environment,
    );
    const semanticTransition = await semanticInputTransition({
      binding: selected.current,
      currentEnvironment: realizationEnvironment(selected.current),
      environment: selected.request.environment,
      programFile: selected.request.programFile,
      project: selected.project,
      projectRoot: root,
      stack: selected.stack,
    });
    const machineTransition = machineProvenanceTransition(
      selected.current,
      inputs,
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
      qualityPolicyTransition: qualityPolicy,
      semanticInputTransition: semanticTransition,
      machineProvenanceTransition: machineTransition,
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
    const built = await buildProposal(
      run,
      context,
      runner,
      deslopRunner,
      onEvent,
    );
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
