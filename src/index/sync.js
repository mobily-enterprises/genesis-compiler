import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import path from 'node:path';

import {
  assertCandidateInputsCurrent,
  createCandidate,
  candidateDiff,
  inspectCandidateWrites,
  removeCandidate,
} from './candidate.js';
import {
  checkProgramTree,
  prepareModuleProjection,
  projectionPathFor,
} from './check.js';
import {
  assembleContext,
  resolveRelativeInput,
  synchronizationPrompt,
} from './context.js';
import { GenesisError, asDiagnostic } from './errors.js';
import {
  applicableCheckpoint,
  changedGitPaths,
  gitFileState,
  gitContext,
  gitContextsEqual,
  writeCheckpoint,
  writeCheckpoints,
} from './git.js';
import {
  nearestPackageContext,
  transitiveConsumers,
} from './graph.js';
import { guardedInstall } from './install.js';
import { copyCandidateForVerification } from './initialization-candidate.js';
import { acquirePairLock } from './lock.js';
import {
  bindingProvenance,
  expectedProgramRevisionAtRoot,
} from './machine-provenance.js';
import {
  machineDeslopPolicyIdentity,
  machineDeslopSourcePaths,
  machineQualityIdentity,
  machineQualityStateIdentity,
  runMachineDeslop,
} from './machine-quality.js';
import {
  legacyBindingBoundaryEvidence,
  ownershipPathFor,
  ownershipAuxiliaryPaths,
  ownershipResourcePaths,
  parseOwnershipManifestSource,
  preferredAuxiliaryOwner,
  prepareOwnershipWrite,
  readModuleOwnership,
} from './ownership.js';
import { invokeRunner } from './runner.js';
import { readProjectIndex } from './project-index.js';
import { readProgramReceipt } from './program-receipt.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import {
  buildRealizationIndex,
  pairFromRealization,
  REALIZATION_INDEX_PATH,
} from './realization.js';
import { resolveRealizationInput } from './resolver.js';
import { sourceFactsForFile } from './source.js';
import {
  readTechnologyStack,
  STACK_PATH,
  technologyStackContext,
} from './stack.js';
import {
  checkpointSnapshot,
  currentPairSnapshot,
  gitPairSnapshot,
  pairSnapshotsEqual,
  selectMode,
  snapshotChanges,
} from './snapshot.js';
import { validateCandidateModule, validateSharedTypeEdits } from './validate.js';
import { executeStackCommands } from './verification.js';
import { targetAdapterForPath } from './target-adapters.js';
import {
  isProgramTest,
  listRegularFiles,
  materializeGeneratedFile,
  normalizeCompilationHints,
  normalizeRelative,
  pathState,
  provideImplementationName,
  provideIsModuleExport,
  readRegularFileInside,
  relativeInside,
  sha256,
  stableJson,
  toPosix,
} from './utils.js';

const SYNCHRONIZATION_RUN_STATE_VERSION = 5;
const SHA256_ID = /^sha256:[0-9a-f]{64}$/u;

async function gitAcceptedOwnership(context, programPath) {
  const manifestPath = ownershipPathFor(programPath);
  const state = await gitFileState(context, context.head, manifestPath);
  if (!state.exists) return null;
  return parseOwnershipManifestSource(
    Buffer.from(state.content, 'base64').toString('utf8'),
    manifestPath,
    programPath,
  );
}

async function assertSynchronizationBindingRetained(discovery) {
  const [currentRecord, accepted] = await Promise.all([
    readModuleOwnership(discovery.projectRoot, discovery.pair.programPath),
    gitAcceptedOwnership(discovery.context, discovery.pair.programPath),
  ]);
  const current = currentRecord?.value || null;
  const currentHash = current === null ? null : sha256(stableJson(current));
  const checkpoint = discovery.checkpoint.module;
  const checkpointHash = typeof checkpoint?.ownershipHash === 'string'
    ? checkpoint.ownershipHash
    : null;
  const checkpointRequiresBinding = (
    Number.isSafeInteger(checkpoint?.pair?.realizationSchemaVersion)
    && checkpoint.pair.realizationSchemaVersion > 0
  );
  const bindingChanged = checkpointHash !== null
    ? currentHash !== checkpointHash
    : accepted !== null && stableJson(current) !== stableJson(accepted);
  if (!bindingChanged && (!checkpointRequiresBinding || current !== null)) return;
  throw new GenesisError(
    'SYNCHRONIZATION_BINDING_AUTHORITY_CHANGED',
    'Ordinary synchronization cannot replace or remove the accepted realization binding.',
    {
      programPath: discovery.pair.programPath,
      guidance: 'Restore the accepted ownership manifest or use the explicit rebind workflow.',
    },
  );
}

const repairableCodes = new Set([
  'INVALID_IMPLEMENTATION',
  'INVALID_PROGRAM',
  'IMPLEMENTATION_MODE_MISMATCH',
  'PAIR_SURFACE_MISMATCH',
  'UNSUPPORTED_VUE_SCRIPT',
]);

function synchronizationRunDirectory(discovery) {
  const identity = sha256([
    discovery.context.subtree || '.',
    discovery.pair.programPath,
  ].join('\0')).slice('sha256:'.length);
  return path.join(
    discovery.context.gitDirectory,
    'genesis',
    'synchronization',
    identity,
  );
}

function validSynchronizationRunState(value, expected) {
  return (
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.schemaVersion === SYNCHRONIZATION_RUN_STATE_VERSION
    && value.contextHash === expected.contextHash
    && value.mode === expected.mode
    && value.operation === expected.operation
    && (value.sessionId === null || typeof value.sessionId === 'string')
    && value.diagnosticReplayVersion === 1
    && Array.isArray(value.diagnostics)
    && validSynchronizationQuality(value)
  );
}

function validSynchronizationQuality(value) {
  if (value.quality === undefined && value.qualityCandidateIdentity === undefined) {
    return true;
  }
  if (value.quality === null && value.qualityCandidateIdentity === null) return true;
  try {
    machineQualityIdentity(value.quality);
  } catch {
    return false;
  }
  return (
    value.qualityCandidateIdentity === value.quality.afterIdentity
    && /^sha256:[0-9a-f]{64}$/u.test(value.qualityCandidateIdentity)
  );
}

async function readSynchronizationRunState(directory, expected) {
  let source;
  try {
    source = await readFile(path.join(directory, 'synchronization.json'), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  try {
    const value = JSON.parse(source);
    return validSynchronizationRunState(value, expected) ? value : null;
  } catch {
    return null;
  }
}

async function writeSynchronizationRunState(directory, state) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const destination = path.join(directory, 'synchronization.json');
  const temporary = path.join(directory, 'synchronization.json.tmp');
  await writeFile(temporary, stableJson(state), { mode: 0o600 });
  await rename(temporary, destination);
}

async function prepareSynchronizationRun(discovery, capsule, operation) {
  const directory = synchronizationRunDirectory(discovery);
  const expected = {
    contextHash: capsule.contextHash,
    mode: discovery.mode,
    operation,
  };
  const existing = await readSynchronizationRunState(directory, expected);
  if (existing) return { directory, state: existing };
  await rm(directory, { recursive: true, force: true });
  return {
    directory,
    state: {
      schemaVersion: SYNCHRONIZATION_RUN_STATE_VERSION,
      ...expected,
      sessionId: null,
      diagnosticReplayVersion: 1,
      diagnostics: [],
      quality: null,
      qualityCandidateIdentity: null,
    },
  };
}

function discoveryRecord(code, message, details) {
  return {
    type: 'genesis.discovery',
    code,
    message,
    details,
  };
}

function publicPair(pair) {
  const {
    realizationPath,
    realizationSchemaVersion,
    ...publicFields
  } = pair;
  return {
    ...publicFields,
    bindingPath: realizationPath,
    bindingSchemaVersion: realizationSchemaVersion,
  };
}

function contextDiscoveryRecord(capsule) {
  return discoveryRecord(
    'CONTEXT_ASSEMBLED',
    'Assembled the retained synchronization context.',
    {
      stage: 'context',
      contextHash: capsule.contextHash,
      dependencyHash: capsule.dependencyHash,
      allowedPaths: capsule.target.allowedPaths,
      allowedPathPrefixes: capsule.target.allowedPathPrefixes,
      useCount: capsule.parsedProgram?.uses?.length || 0,
      typeReferenceCount: capsule.parsedProgram?.typeReferences?.length || 0,
      stackHash: capsule.technologyStack.sourceHash,
      stackContextHash: capsule.technologyStack.contextHash,
      stackContextFileCount: capsule.technologyStack.contextFiles.length,
      environment: capsule.target.environment,
      targetAdapter: capsule.target.targetAdapter,
      bindingPath: capsule.target.realizationPath,
    },
  );
}

function modeDiscoveryRecord(discovery, operation, dependencyChanged = false) {
  return discoveryRecord('MODE_SELECTED', `Selected synchronization mode ${discovery.mode}.`, {
    stage: 'mode',
    mode: discovery.mode,
    dependencyChanged,
    operation,
  });
}

async function emit(onEvent, record) {
  if (onEvent) await onEvent(record);
}

async function resolveRevision(context, revision) {
  const { runGitText } = await import('./process.js');
  try {
    return await runGitText(context.repositoryRoot, [
      'rev-parse',
      '--verify',
      '--end-of-options',
      `${revision}^{commit}`,
    ]);
  } catch (error) {
    throw new GenesisError('INVALID_GIT_BASE', `Git revision cannot be resolved: ${revision}`, {
      revision,
      cause: error.message,
    });
  }
}

async function assertGitContextUnchanged(discovery) {
  const observed = await gitContext(discovery.projectRoot);
  if (!gitContextsEqual(discovery.context, observed)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git worktree or branch changed during synchronization.',
      {
        expected: {
          repositoryRoot: discovery.context.repositoryRoot,
          subtree: discovery.context.subtree,
          gitDirectory: discovery.context.gitDirectory,
          head: discovery.context.head,
          branch: discovery.context.branch,
        },
        observed: {
          repositoryRoot: observed.repositoryRoot,
          subtree: observed.subtree,
          gitDirectory: observed.gitDirectory,
          head: observed.head,
          branch: observed.branch,
        },
      },
    );
  }
}

function ownershipClaims(project, implementationPath) {
  return project.ownership.claims.get(implementationPath) || [];
}

function ownershipConflict(implementationPath, owners, expectedGenesisFile = undefined) {
  const details = { path: implementationPath, owners };
  if (expectedGenesisFile !== undefined) details.expectedGenesisFile = expectedGenesisFile;
  throw new GenesisError(
    'OWNERSHIP_CONFLICT',
    `Implementation file does not have one unambiguous Genesis owner: ${implementationPath}`,
    details,
  );
}

function matchingTargetModule(project, implementationPath) {
  return project.modules.find((module) => module.target.targetFile === implementationPath);
}

function modulesWhoseAuxiliaryRootContains(project, implementationPath) {
  return project.modules.filter((module) => (
    module.target.auxiliaryRoot
    && implementationPath.startsWith(module.target.auxiliaryRoot)
  ));
}

function supportedLocalImplementation(file) {
  return /\.(?:cjs|html|js|mjs|py|vue)$/u.test(file);
}

function packageNameFromSpecifier(specifier) {
  if (specifier.startsWith('@')) {
    const [scope, name] = specifier.split('/');
    return scope && name ? `${scope}/${name}` : null;
  }
  const [name] = specifier.split('/');
  return name || null;
}

function declaredPackageNames(packageContext) {
  const manifest = packageContext?.manifest || {};
  return new Set([
    ...Object.keys(manifest.dependencies || {}),
    ...Object.keys(manifest.devDependencies || {}),
    ...Object.keys(manifest.optionalDependencies || {}),
    ...Object.keys(manifest.peerDependencies || {}),
  ]);
}

function knownExternalSpecifier(specifier, packages) {
  if (isBuiltin(specifier)) return true;
  if (/^(?:https?|data|blob):/u.test(specifier)) return true;
  const packageName = packageNameFromSpecifier(specifier);
  return packageName !== null && packages.has(packageName);
}

function missingPublicImports(module, imported) {
  const provided = new Set(
    module.parsed.provides
      .filter(provideIsModuleExport)
      .map((provide) => provideImplementationName(provide)),
  );
  return (imported.names || [])
    .map((name) => name.imported)
    .filter((name) => name !== '*' && !provided.has(name));
}

async function assertClosedSingleFileImport(projectRoot, pair, project) {
  const auxiliaryEntries = await listRegularFiles(projectRoot, pair.auxiliaryRoot);
  const sourceFacts = await sourceFactsForFile(projectRoot, pair.implementationPath);
  const packageContext = await nearestPackageContext(
    projectRoot,
    pair.implementationPath,
  );
  const packages = declaredPackageNames(packageContext);
  const unresolvedDependencies = [];
  for (const imported of sourceFacts.imports || []) {
    if (!imported.source.startsWith('.')) {
      if (!knownExternalSpecifier(imported.source, packages)) {
        unresolvedDependencies.push({
          specifier: imported.source,
          reason: 'non-relative dependency is not a runtime builtin or declared package',
        });
      }
      continue;
    }
    const target = await resolveRelativeInput(
      projectRoot,
      pair.implementationPath,
      imported.source,
    );
    if (!target) {
      unresolvedDependencies.push({
        specifier: imported.source,
        reason: 'relative dependency does not resolve to a regular project file',
      });
      continue;
    }
    if (!supportedLocalImplementation(target) || target === pair.implementationPath) continue;
    const claims = ownershipClaims(project, target);
    if (claims.length > 1) ownershipConflict(target, claims);
    if (claims.length === 1) {
      const [claim] = claims;
      if (claim.role === 'primary') {
        const provider = project.modules.find(
          (module) => module.programPath === claim.genesisFile,
        );
        const missing = provider ? missingPublicImports(provider, imported) : [];
        if (missing.length === 0) continue;
        unresolvedDependencies.push({
          specifier: imported.source,
          target,
          reason: 'dependency imports symbols absent from its public Genesis surface',
          owner: claim.genesisFile,
          missingSymbols: missing,
        });
        continue;
      }
      unresolvedDependencies.push({
        specifier: imported.source,
        target,
        reason: 'dependency is private implementation owned by another Genesis module',
        owner: claim.genesisFile,
        manifestPath: claim.manifestPath,
      });
      continue;
    }
    const provider = matchingTargetModule(project, target);
    if (provider) {
      const missing = missingPublicImports(provider, imported);
      if (missing.length === 0) continue;
      unresolvedDependencies.push({
        specifier: imported.source,
        target,
        reason: 'dependency imports symbols absent from its public Genesis surface',
        owner: provider.programPath,
        missingSymbols: missing,
      });
      continue;
    }
    unresolvedDependencies.push({
      specifier: imported.source,
      target,
      reason: 'dependency is another unowned implementation file',
    });
  }
  const sourceDiagnostics = (sourceFacts.diagnostics || []).map((item) => ({
    code: item.code,
    message: item.message,
    details: item.details,
  }));
  if (
    auxiliaryEntries.length === 0
    && unresolvedDependencies.length === 0
    && sourceDiagnostics.length === 0
  ) return;
  throw new GenesisError(
    'SINGLE_FILE_CONVERSION_REQUIRED',
    `Single-file import cannot establish a closed module boundary for ${pair.implementationPath}.`,
    {
      inputPath: pair.implementationPath,
      auxiliaryRoot: pair.auxiliaryRoot,
      existingAuxiliaryPaths: auxiliaryEntries.map((entry) => entry.path),
      unresolvedDependencies,
      sourceDiagnostics,
      guidance: 'Use genesis convert with an appropriate project scope so ownership can be planned.',
    },
  );
}

export async function resolveSynchronizationInput(projectRoot, inputPath, operation) {
  const selectedPath = relativeInside(projectRoot, inputPath);
  const selectedProgram = selectedPath.startsWith('genesis/')
    && selectedPath.endsWith('.md');
  if (operation === 'import' && selectedProgram) {
    throw new GenesisError(
      'OPERATION_DIRECTION_MISMATCH',
      `Import requires an implementation path, but received ${selectedPath}.`,
      { operation, inputPath: selectedPath, requiredSide: 'implementation' },
    );
  }
  if (operation === 'compile' && !selectedProgram) {
    throw new GenesisError(
      'OPERATION_DIRECTION_MISMATCH',
      `Compile requires a Program path, but received ${selectedPath}.`,
      { operation, inputPath: selectedPath, requiredSide: 'program' },
    );
  }
  const resolved = await resolveRealizationInput({
    allowImport: operation === 'import',
    inputPath: selectedPath,
    projectRoot,
  });
  const { pair, project, role } = resolved;
  if (role === 'auxiliary') {
    throw new GenesisError(
      'IMPLEMENTATION_OWNED_AS_AUXILIARY',
      `Implementation is private auxiliary state owned by ${pair.programPath}: ${selectedPath}`,
      {
        inputPath: selectedPath,
        ownerGenesisFile: pair.programPath,
        ownershipManifest: pair.realizationPath,
        role,
        guidance: `Run genesis sync ${pair.programPath}.`,
      },
    );
  }
  if (role === 'resource') {
    throw new GenesisError(
      'IMPLEMENTATION_OWNED_AS_RESOURCE',
      `Machine resource is immutable evidence owned by ${pair.programPath}: ${selectedPath}`,
      {
        inputPath: selectedPath,
        ownerGenesisFile: pair.programPath,
        ownershipManifest: pair.realizationPath,
        role,
        guidance: `Run genesis sync ${pair.programPath}; resources cannot be synchronized independently.`,
      },
    );
  }
  if (role === 'unowned') {
    await assertClosedSingleFileImport(projectRoot, pair, project);
  }
  const code = role === 'program'
    ? 'PROGRAM_MODULE_SELECTED'
    : role === 'unowned'
      ? 'EXPLICIT_MODULE_IMPORT'
      : resolved.implicit
        ? 'INCOMPLETE_MODULE_RESOLVED'
        : 'IMPLEMENTATION_OWNER_RESOLVED';
  const message = role === 'program'
    ? `Selected Genesis module ${pair.programPath}.`
    : role === 'unowned'
      ? `Explicitly importing ${selectedPath} as a new Genesis module.`
      : resolved.implicit
        ? `Resolved ${selectedPath} through its existing Genesis counterpart despite missing realization metadata.`
        : `Resolved implementation primary ${selectedPath} to ${pair.programPath}.`;
  return {
    pair,
    binding: resolved.manifest?.value || null,
    project,
    selectedPath,
    explicitModuleImport: role === 'unowned',
    resolution: discoveryRecord(
      code,
      message,
      {
        stage: 'ownership',
        inputPath: selectedPath,
        programPath: pair.programPath,
        environment: pair.environment,
        bindingPath: pair.realizationPath,
        targetAdapter: pair.target.adapter,
        ...(resolved.implicit ? { missingOwnership: true } : {}),
      },
    ),
  };
}

async function provenBindingChanges(projectRoot, resolved, current) {
  const provenance = bindingProvenance(resolved.binding);
  if (provenance.status !== 'proven') return null;
  if (!current.program.exists) {
    throw new GenesisError(
      'EXPLICIT_DELETION_REQUIRED',
      'The Program side existed at the accepted baseline and is now missing; deletion or rename must be explicit.',
      { side: 'program' },
    );
  }
  if (!current.implementation.exists) {
    throw new GenesisError(
      'EXPLICIT_DELETION_REQUIRED',
      'The implementation side existed at the accepted baseline and is now missing; deletion or rename must be explicit.',
      { side: 'implementation' },
    );
  }
  const stack = await readTechnologyStack(projectRoot);
  const expectedRevision = await expectedProgramRevisionAtRoot({
    analysis: resolved.project.program,
    environment: resolved.pair.environment,
    modules: resolved.project.modules,
    programPath: resolved.pair.programPath,
    projectRoot,
    stack,
  });
  const changedFiles = provenance.files.filter((file) => {
    const observed = file.role === 'primary'
      ? current.implementation
      : file.role === 'resource'
        ? current.resources[file.path]
        : current.auxiliaries[file.path];
    return !observed
      || !observed.exists
      || observed.symlink
      || observed.special
      || observed.hash !== file.contentHash
      || observed.mode !== file.mode;
  });
  const changedAuxiliaries = changedFiles
    .filter(({ role }) => role === 'auxiliary')
    .map(({ path: filePath }) => filePath)
    .sort();
  const primaryChanged = changedFiles.some(({ role }) => role === 'primary');
  const changedResources = changedFiles
    .filter(({ role }) => role === 'resource')
    .map(({ path: filePath }) => filePath)
    .sort();
  return Object.freeze({
    programChanged: provenance.programRevision !== expectedRevision,
    primaryChanged,
    changedAuxiliaries: Object.freeze(changedAuxiliaries),
    changedResources: Object.freeze(changedResources),
    implementationChanged: primaryChanged
      || changedAuxiliaries.length > 0
      || changedResources.length > 0,
  });
}

function machineDeslopRequired(discovery, candidateStates, modules) {
  if (discovery.changes.programChanged) return true;
  const provenance = bindingProvenance(discovery.binding);
  if (provenance.status !== 'proven') return true;
  const accepted = new Map(
    provenance.files.map((file) => [file.path, file.contentHash]),
  );
  const inspectionInputs = [
    ...machineDeslopSourcePaths(modules),
    ...modules.flatMap(({ resources = [] }) => resources),
  ];
  return [...new Set(inspectionInputs)].some((file) => {
    const current = candidateStates.get(file);
    return !current?.exists || current.hash !== accepted.get(file);
  });
}

async function machineQualityPolicyTransition(discovery) {
  if (!discovery.binding) {
    return Object.freeze({
      acceptedPolicyHash: null,
      requestedPolicyHash: null,
      required: false,
    });
  }
  const provenance = bindingProvenance(discovery.binding);
  if (provenance.status !== 'proven') {
    return Object.freeze({
      acceptedPolicyHash: null,
      requestedPolicyHash: null,
      required: false,
    });
  }
  const stack = await readTechnologyStack(discovery.projectRoot);
  const requested = await machineDeslopPolicyIdentity({
    environments: [discovery.pair.environment],
    stack,
  });
  const acceptedPolicyHash = provenance.qualityPolicyHash;
  return Object.freeze({
    acceptedPolicyHash,
    requestedPolicyHash: requested.policyHash,
    required: acceptedPolicyHash !== requested.policyHash,
  });
}

function assertOwnershipQualityPolicy(ownership, transition, quality = null) {
  if (
    transition.requestedPolicyHash !== null
    && ownership.qualityPolicyHash !== transition.requestedPolicyHash
  ) {
    throw new GenesisError(
      'SYNCHRONIZATION_QUALITY_POLICY_CHANGED',
      'The applicable Machine quality policy changed while synchronization was active.',
      {
        expectedPolicyHash: transition.requestedPolicyHash,
        observedPolicyHash: ownership.qualityPolicyHash,
      },
    );
  }
  if (
    (transition.required && quality === null)
    || (
      quality !== null
      && quality.policyHash !== ownership.qualityPolicyHash
    )
  ) {
    throw new GenesisError(
      'SYNCHRONIZATION_QUALITY_POLICY_UNPROVEN',
      'Machine ownership cannot accept a quality policy without matching completed evidence.',
      {
        required: transition.required,
        bindingPolicyHash: ownership.qualityPolicyHash,
        evidencePolicyHash: quality?.policyHash || null,
      },
    );
  }
}

async function discover(request) {
  const projectRoot = path.resolve(request.projectRoot);
  const context = await gitContext(projectRoot);
  const resolved = await resolveSynchronizationInput(
    projectRoot,
    request.inputPath,
    request.operation,
  );
  const { pair, selectedPath } = resolved;
  if (request.rebindResourcePaths?.length > 0) {
    pair.resourcePaths = [...request.rebindResourcePaths];
  }
  const current = await currentPairSnapshot(projectRoot, pair);
  for (const file of request.rebindResourcePaths || []) {
    current.resources[file] = await pathState(path.join(projectRoot, file));
  }
  const checkpoint = await applicableCheckpoint(context, pair);
  let baseline;
  let baselineKind;
  let baseCommit;
  if (request.base !== undefined) {
    baseCommit = await resolveRevision(context, request.base);
    baseline = await gitPairSnapshot(context, baseCommit, pair);
    baselineKind = 'git';
  } else if (checkpoint.applicable && checkpointSnapshot(checkpoint.module)) {
    baseline = checkpointSnapshot(checkpoint.module);
    baselineKind = 'accepted';
    baseCommit = checkpoint.module.head || undefined;
  } else {
    baseCommit = context.head;
    baseline = await gitPairSnapshot(context, context.head, pair);
    baselineKind = 'git';
  }
  for (const file of request.rebindResourcePaths || []) {
    baseline.resources ||= {};
    if (!Object.hasOwn(baseline.resources, file)) {
      baseline.resources[file] = await gitFileState(
        context,
        baseCommit || context.head,
        file,
      );
    }
  }
  const legacyChanges = snapshotChanges(baseline, current);
  const provenanceChanges = request.base === undefined
    ? await provenBindingChanges(
      projectRoot,
      resolved,
      current,
    )
    : null;
  const changes = provenanceChanges || legacyChanges;
  const requestedDependencyChanged = provenanceChanges === null
    && Boolean(request.dependencyChanged);
  const gitBaseline = await gitPairSnapshot(context, context.head, pair);
  const gitChanges = snapshotChanges(gitBaseline, current);
  const mode = selectMode(
    baseline,
    current,
    changes,
    requestedDependencyChanged,
  );
  enforceOperationDirection(request.operation || 'sync', mode);
  const discovery = [
    discoveryRecord(
      'PROJECT_RESOLVED',
      `Resolved project root ${projectRoot}.`,
      {
        stage: 'input',
        inputPath: selectedPath,
        projectRoot,
        repositoryRoot: context.repositoryRoot,
        subtree: context.subtree,
      },
    ),
    resolved.resolution,
    discoveryRecord(
      'PAIR_RESOLVED',
      `Resolved ${pair.programPath} and ${pair.implementationPath}.`,
      {
        stage: 'counterpart',
        programPath: pair.programPath,
        implementationPath: pair.implementationPath,
      },
    ),
    discoveryRecord(
      'TARGET_SELECTED',
      `Selected the ${pair.target.adapter || pair.target.kind} target adapter for ${pair.target.extension}.`,
      { stage: 'target', target: pair.target },
    ),
    discoveryRecord('BASELINE_SELECTED', `Selected the ${baselineKind} baseline.`, {
      stage: 'baseline',
      baselineKind,
      baseCommit,
      checkpoint: checkpoint.raw,
      checkpointApplicable: checkpoint.applicable,
    }),
    discoveryRecord('ACCEPTED_CHANGES_COMPARED', 'Compared the pair with accepted state.', {
      stage: 'accepted-changes',
      authority: provenanceChanges === null
        ? 'legacy-baseline'
        : resolved.binding?.schemaVersion === 6
          ? 'binding-v6'
          : 'binding-v5',
      ...changes,
    }),
    discoveryRecord('GIT_CHANGES_COMPARED', 'Compared the pair with the current Git baseline.', {
      stage: 'git-changes',
      ...gitChanges,
    }),
    discoveryRecord('OWNED_AUXILIARIES_DISCOVERED', 'Discovered the owned auxiliary files.', {
      stage: 'owned-auxiliaries',
      auxiliaryRoot: pair.auxiliaryRoot,
      paths: Object.keys(current.auxiliaries).sort(),
    }),
  ];
  return {
    projectRoot,
    context,
    pair,
    current,
    baseline,
    baselineKind,
    baseCommit,
    changes,
    gitChanges,
    mode,
    provenanceChanges,
    requestedDependencyChanged,
    binding: resolved.binding,
    project: resolved.project,
    checkpoint,
    discovery,
    explicitModuleImport: Boolean(resolved.explicitModuleImport),
  };
}

function enforceOperationDirection(operation, mode) {
  const permitted = operation === 'import'
    ? new Set(['CREATE_PROGRAM', 'IMPLEMENTATION_TO_PROGRAM', 'NO_CHANGE'])
    : operation === 'compile'
      ? new Set(['CREATE_IMPLEMENTATION', 'PROGRAM_TO_IMPLEMENTATION', 'NO_CHANGE'])
      : new Set([
        'CREATE_PROGRAM',
        'CREATE_IMPLEMENTATION',
        'PROGRAM_TO_IMPLEMENTATION',
        'IMPLEMENTATION_TO_PROGRAM',
        'RECONCILE_BOTH',
        'NO_CHANGE',
      ]);
  if (!permitted.has(mode)) {
    throw new GenesisError(
      'OPERATION_DIRECTION_MISMATCH',
      `Operation ${operation} cannot perform synchronization mode ${mode}.`,
      { operation, mode, permittedModes: [...permitted] },
    );
  }
}

function allowedBoundary(mode, pair, operation = 'sync', snapshot = null) {
  const ownedAuxiliaryPaths = Object.keys(snapshot?.auxiliaries || {}).sort();
  const denyPaths = Object.keys(snapshot?.resources || {}).sort();
  if (mode === 'CREATE_IMPLEMENTATION' || mode === 'PROGRAM_TO_IMPLEMENTATION') {
    return {
      allowedPaths: [pair.implementationPath, ...ownedAuxiliaryPaths],
      allowedPrefixes: [pair.auxiliaryRoot],
      denyPaths,
    };
  }
  if (mode === 'CREATE_PROGRAM' || mode === 'IMPLEMENTATION_TO_PROGRAM') {
    return {
      allowedPaths: [pair.programPath, 'genesis/types.md'],
      allowedPrefixes: [],
      denyPaths,
    };
  }
  if (mode === 'RECONCILE_BOTH') {
    enforceOperationDirection(operation, mode);
    return {
      allowedPaths: [
        pair.programPath,
        pair.implementationPath,
        'genesis/types.md',
        ...ownedAuxiliaryPaths,
      ],
      allowedPrefixes: [pair.auxiliaryRoot],
      denyPaths,
    };
  }
  return { allowedPaths: [], allowedPrefixes: [], denyPaths };
}

async function assembleDiscoveryContext(
  discovery,
  mode,
  operation,
  compilationHints = [],
) {
  const boundary = discovery.programFrozenByBlueprint
    ? allowedBoundary(
      'PROGRAM_TO_IMPLEMENTATION',
      discovery.pair,
      operation,
      discovery.current,
    )
    : allowedBoundary(
      mode,
      discovery.pair,
      operation,
      discovery.current,
    );
  return {
    boundary,
    ...await assembleContext({
      projectRoot: discovery.projectRoot,
      pair: discovery.pair,
      mode,
      baseline: discovery.baseline,
      current: discovery.current,
      allowedPaths: boundary.allowedPaths,
      allowedPrefixes: boundary.allowedPrefixes,
      compilationHints,
      explicitModuleImport: discovery.explicitModuleImport,
    }),
  };
}

function candidateAuxiliaryPolicy(discovery, writes) {
  const owned = Object.entries(discovery.current.auxiliaries || {});
  if (discovery.mode !== 'CREATE_IMPLEMENTATION') {
    return {
      includeOwnershipAuxiliaries: true,
      paths: owned.map(([file]) => file).sort(),
      preserveExistingAuxiliaries: true,
    };
  }
  const knownPaths = new Set(owned.map(([file]) => file));
  const paths = [
    ...owned
      .filter(([, state]) => state.exists)
      .map(([file]) => file),
    ...writes.changed.filter((file) => knownPaths.has(file)),
  ];
  return {
    includeOwnershipAuxiliaries: false,
    paths: [...new Set(paths)].sort(),
    preserveExistingAuxiliaries: false,
  };
}

async function assertExactAuxiliaryWrites(discovery, writes) {
  const resourcePaths = new Set(Object.keys(discovery.current.resources || {}));
  const changedResources = writes.changed.filter((file) => resourcePaths.has(file));
  if (changedResources.length > 0) {
    throw new GenesisError(
      'ATOMIC_WRITE_BOUNDARY_VIOLATION',
      'Candidate changed immutable Machine resource evidence.',
      { forbidden: changedResources, role: 'resource' },
    );
  }
  const reviewedAuxiliaries = new Set(
    Object.keys(discovery.current.auxiliaries || {}),
  );
  const forbidden = [];
  for (const file of writes.changed) {
    if (
      !file.startsWith(discovery.pair.auxiliaryRoot)
      || reviewedAuxiliaries.has(file)
    ) continue;
    const existing = await pathState(path.join(discovery.projectRoot, file));
    if (existing.exists) forbidden.push(file);
  }
  if (forbidden.length > 0) {
    throw new GenesisError(
      'ATOMIC_WRITE_BOUNDARY_VIOLATION',
      'Candidate changed existing implementation outside the module’s exact reviewed ownership.',
      { forbidden },
    );
  }
}

function validateModeWrites(mode, pair, changedFiles, report, ownedAuxiliaryPaths = []) {
  if (report.status === 'unchanged' && changedFiles.length === 0) return;
  const programChanged = changedFiles.includes(pair.programPath)
    || changedFiles.includes('genesis/types.md');
  const implementationChanged = changedFiles.includes(pair.implementationPath)
    || changedFiles.some((file) => (
      ownedAuxiliaryPaths.includes(file)
      || file.startsWith(pair.auxiliaryRoot)
    ));
  if (
    ['CREATE_PROGRAM', 'IMPLEMENTATION_TO_PROGRAM'].includes(mode)
    && !programChanged
  ) {
    throw new GenesisError(
      'IMPLEMENTATION_MODE_MISMATCH',
      `Mode ${mode} did not produce an effective Program-side change.`,
      { mode, changedFiles, requiredSide: 'program' },
    );
  }
  if (
    ['CREATE_IMPLEMENTATION', 'PROGRAM_TO_IMPLEMENTATION'].includes(mode)
    && !implementationChanged
  ) {
    throw new GenesisError(
      'IMPLEMENTATION_MODE_MISMATCH',
      `Mode ${mode} did not produce an effective implementation-side change.`,
      { mode, changedFiles, requiredSide: 'implementation' },
    );
  }
}

function resultBase(discovery, report) {
  const publicMode = discovery.programFrozenByBlueprint
    ? 'MACHINE_ASSESSMENT'
    : discovery.mode;
  const result = {
    status: report.status,
    mode: publicMode,
    pair: publicPair(discovery.pair),
    baselineKind: discovery.baselineKind,
    gitChanges: discovery.gitChanges,
    acceptedChanges: discovery.changes,
    discovery: discovery.discovery,
    diff: '',
    changedFiles: [],
    applied: false,
    checkpointed: false,
    report: publicMode === discovery.mode
      ? report
      : { ...report, mode: publicMode },
  };
  if (publicMode !== discovery.mode) result.detectedMode = discovery.mode;
  if (discovery.baseCommit) result.baseCommit = discovery.baseCommit;
  return result;
}

function statusResult(discovery, {
  diagnostics = [],
  mode = discovery.mode,
  reconciled = discovery.mode === 'NO_CHANGE',
  status = reconciled ? 'synchronized' : 'pending',
} = {}) {
  const result = {
    status,
    reconciled,
    mode,
    pair: publicPair(discovery.pair),
    baselineKind: discovery.baselineKind,
    gitChanges: discovery.gitChanges,
    acceptedChanges: discovery.changes,
    discovery: discovery.discovery,
  };
  if (mode !== discovery.mode) result.detectedMode = discovery.mode;
  if (diagnostics.length > 0) result.diagnostics = diagnostics;
  if (discovery.baseCommit) result.baseCommit = discovery.baseCommit;
  if (discovery.checkpoint.raw) result.checkpoint = discovery.checkpoint.raw;
  return result;
}

function noChangeReport(mode, verificationPerformed) {
  return {
    status: 'unchanged',
    mode,
    summary: 'The Program and managed implementation already conform.',
    programChanges: [],
    implementationChanges: [],
    preservedImplementationDetails: [],
    sharedDefinitionProposals: [],
    diagnostics: [],
    verificationPerformed,
    verificationStillRequired: [],
  };
}

function resumedQualityReport(mode, changedFiles) {
  return {
    status: changedFiles.length > 0 ? 'updated' : 'unchanged',
    mode,
    summary: 'Reused the exact preserved candidate and its completed Machine quality evidence.',
    programChanges: [],
    implementationChanges: [],
    preservedImplementationDetails: [],
    sharedDefinitionProposals: [],
    diagnostics: [],
    verificationPerformed: [
      'Matched the exact preserved candidate to its durable Machine quality identity.',
    ],
    verificationStillRequired: [],
  };
}

function blueprintUpdateReport(mode, error = null, reportedDiagnostics = []) {
  const reason = error === null
    ? 'The Machine contains product meaning that is absent from the accepted Program.'
    : `The Machine no longer conforms to the accepted Program: ${error.message}`;
  const authorityDiagnostic = `BLUEPRINT_UPDATE_REQUIRED: ${reason}`;
  const retainedDiagnostics = reportedDiagnostics.filter((diagnostic) => (
    typeof diagnostic === 'string'
    && diagnostic !== authorityDiagnostic
  )).slice(0, 4);
  return {
    status: 'blocked',
    mode,
    summary: 'Update the complete Blueprint before changing Program meaning.',
    programChanges: [],
    implementationChanges: [],
    preservedImplementationDetails: [],
    sharedDefinitionProposals: [],
    diagnostics: [
      authorityDiagnostic,
      ...retainedDiagnostics,
      'Update genesis/blueprint.md, run genesis program and accept the complete Program proposal, then synchronize the Machine from that accepted Program.',
    ],
    verificationPerformed: [],
    verificationStillRequired: [],
  };
}

function staleBlueprintAuthority(receipt) {
  if (!receipt.present) return false;
  return (
    !receipt.valid
    || receipt.programCurrent !== true
    || receipt.blueprintCurrent !== true
    || receipt.catalogCurrent === false
  );
}

function throwStaleBlueprintAuthority(receipt, mode) {
  throw new GenesisError(
    'BLUEPRINT_UPDATE_REQUIRED',
    'Synchronization cannot use a Program that is not the accepted projection of the current Blueprint.',
    {
      mode,
      programReceipt: {
        path: receipt.path,
        status: receipt.status,
        valid: receipt.valid,
        programCurrent: receipt.programCurrent,
        blueprintCurrent: receipt.blueprintCurrent,
        catalogCurrent: receipt.catalogCurrent,
      },
      guidance: 'Update genesis/blueprint.md, run genesis program and accept the complete Program proposal, then synchronize the Machine from that accepted Program.',
    },
  );
}

const BLUEPRINT_FROZEN_ASSESSMENT = `

ESTABLISHED BLUEPRINT AUTHORITY

The complete accepted Blueprint and Program are frozen for this turn. This is
an assessment and possible repair of a Machine-side change, not reverse Program
authoring.

- If the changed Machine still realizes every current Program requirement and
  adds no product meaning, preserve all files byte-for-byte and return
  \`unchanged\`.
- If the Machine violates the accepted Program because of an implementation
  defect, repair only the allowed Machine files and return \`updated\`.
- If the Machine adds or changes product behavior, data, constraints, effects,
  meaningful failures, or reasons absent from Program, return \`blocked\` with
  \`BLUEPRINT_UPDATE_REQUIRED\` and name the missing meaning concisely.
- Never edit Blueprint, Program, or shared types, and never infer a partial
  Blueprint from this one Machine module.
`;

async function prepareRealizationIndexWrite({
  expectedState,
  ownership,
  ownerships = null,
  programPath,
  projectRoot,
}) {
  const project = await readProjectIndex(projectRoot);
  const replacements = new Map((ownerships || [{ ownership, programPath }])
    .map((entry) => [
      entry.programPath,
      JSON.parse(entry.ownership.content),
    ]));
  const replaced = new Set();
  const modules = project.modules.map((module) => {
    const realization = replacements.get(module.programPath);
    if (!realization) return module;
    replaced.add(module.programPath);
    return { ...module, ownership: realization };
  });
  for (const [replacementPath, realization] of replacements) {
    if (!replaced.has(replacementPath)) {
      modules.push({ programPath: replacementPath, ownership: realization });
    }
  }
  const content = stableJson(buildRealizationIndex(modules));
  let observed = null;
  try {
    observed = (
      await readRegularFileInside(projectRoot, REALIZATION_INDEX_PATH)
    ).toString('utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }
  return {
    relative: REALIZATION_INDEX_PATH,
    content,
    mode: 0o644,
    changed: observed !== content,
    expectedState: expectedState
      || await pathState(path.join(projectRoot, REALIZATION_INDEX_PATH)),
  };
}

function preferredLegacyAuxiliaryTransfers(discovery) {
  if (bindingProvenance(discovery.binding).status !== 'unproven') return [];
  const modules = discovery.project.modules.filter((module) => (
    isOrdinaryProgramModulePath(module.programPath)
    && module.ownership
    && module.target?.targetFile
  ));
  const candidates = modules.map((module) => ({
    primary: module.target.targetFile,
    programPath: module.programPath,
  }));
  const transfers = [];
  for (const owner of modules) {
    for (const auxiliaryPath of ownershipAuxiliaryPaths(owner.ownership)) {
      const preferred = preferredAuxiliaryOwner(candidates, auxiliaryPath);
      if (
        preferred === discovery.pair.programPath
        && preferred !== owner.programPath
      ) {
        transfers.push({
          from: owner.programPath,
          path: auxiliaryPath,
          to: preferred,
        });
      }
    }
  }
  return transfers.sort((left, right) => (
    left.from.localeCompare(right.from)
    || left.path.localeCompare(right.path)
  ));
}

async function prepareLegacyAuxiliaryMigration({
  candidateRoot,
  discovery,
  realizationIndexExpected,
}) {
  const transfers = preferredLegacyAuxiliaryTransfers(discovery);
  if (transfers.length === 0) return null;
  const byProgram = new Map(discovery.project.modules.map((module) => [
    module.programPath,
    module,
  ]));
  const desired = new Map();
  const ensureDesired = (programPath) => {
    if (!desired.has(programPath)) {
      const module = byProgram.get(programPath);
      desired.set(programPath, new Set(ownershipAuxiliaryPaths(module.ownership)));
    }
    return desired.get(programPath);
  };
  for (const transfer of transfers) {
    ensureDesired(transfer.from).delete(transfer.path);
    ensureDesired(transfer.to).add(transfer.path);
  }

  const prepared = [];
  for (const programPath of [...desired.keys()].sort()) {
    const module = byProgram.get(programPath);
    const pair = pairFromRealization(
      discovery.projectRoot,
      programPath,
      module.ownership,
    );
    const auxiliaryPaths = [...desired.get(programPath)].sort();
    const boundaryEvidence = module.ownership.boundary
      && module.ownership.schemaVersion === 1
      && (module.ownership.boundaryEvidence || []).length === 0
      ? legacyBindingBoundaryEvidence(programPath)
      : module.ownership.boundaryEvidence || [];
    const ownership = await prepareOwnershipWrite({
      projectRoot: discovery.projectRoot,
      sourceRoot: discovery.projectRoot,
      pair,
      auxiliaryPaths,
      boundary: module.ownership.boundary || null,
      boundaryEvidence,
      discoverConventionalAuxiliaries: false,
      preserveExistingAuxiliaries: false,
      publicSurfaces: module.ownership.publicSurfaces || [],
    });
    await materializeGeneratedFile(candidateRoot, ownership);
    const projection = await prepareModuleProjection(
      discovery.projectRoot,
      candidateRoot,
      programPath,
      {
        realization: {
          environment: pair.environment,
          files: [
            { path: pair.implementationPath, role: 'primary' },
              ...auxiliaryPaths.map((filePath) => ({
                path: filePath,
                role: 'auxiliary',
              })),
              ...ownershipResourcePaths(module.ownership).map((filePath) => ({
                path: filePath,
                role: 'resource',
              })),
          ],
        },
      },
    );
    if (projection.changed) {
      await materializeGeneratedFile(candidateRoot, {
        ...projection,
        mode: 0o644,
      });
    }
    prepared.push({
      auxiliaryPaths,
      ownership,
      pair,
      programPath,
      projection,
    });
  }
  const realizationIndex = await prepareRealizationIndexWrite({
    expectedState: realizationIndexExpected,
    ownerships: prepared.map(({ ownership, programPath }) => ({
      ownership,
      programPath,
    })),
    projectRoot: discovery.projectRoot,
  });
  if (realizationIndex.changed) {
    await materializeGeneratedFile(candidateRoot, realizationIndex);
  }
  for (const entry of prepared) {
    await validateCandidateModule(candidateRoot, entry.pair, {
      ownedAuxiliaryPaths: entry.auxiliaryPaths,
    });
  }
  return {
    prepared,
    realizationIndex,
    transfers,
    writes: [
      ...prepared.flatMap(({ ownership, projection }) => [ownership, projection]),
      realizationIndex,
    ].filter((write) => write.changed),
  };
}

async function currentCandidateInventory(candidateRoot, boundary) {
  const paths = new Set(boundary.allowedPaths);
  for (const prefix of boundary.allowedPrefixes) {
    for (const entry of await listRegularFiles(candidateRoot, prefix)) {
      if (!entry.symlink && !entry.special) paths.add(entry.path);
    }
  }
  const values = [];
  for (const file of [...paths].sort()) {
    let source;
    try {
      source = await readRegularFileInside(
        candidateRoot,
        file,
        'INVALID_IMPLEMENTATION',
      );
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') continue;
      throw error;
    }
    const state = await pathState(path.join(candidateRoot, file));
    values.push({
      path: file,
      bytes: source.length,
      mode: state.mode === null ? null : state.mode & 0o777,
      sourceHash: sha256(source),
    });
  }
  return values;
}

async function moduleCheckpoint(
  discovery,
  snapshot,
  capsuleHash = null,
  dependencyHash = null,
  pair = discovery.pair,
) {
  const ownership = await readModuleOwnership(
    discovery.projectRoot,
    pair.programPath,
  );
  return writeCheckpoint(discovery.context, discovery.pair.programPath, {
    head: discovery.context.head,
    branch: discovery.context.branch,
    pair,
    snapshot,
    contextHash: capsuleHash,
    dependencyHash,
    ownershipHash: ownership === null
      ? null
      : sha256(stableJson(ownership.value)),
    runner: { model: 'gpt-5.6-sol', reasoningEffort: 'xhigh' },
    recordedAt: new Date().toISOString(),
  });
}

function noChangeExpectedSnapshot(snapshot, commandWrite) {
  if (!commandWrite) return snapshot;
  return {
    ...snapshot,
    implementation: {
      ...snapshot.implementation,
      mode: 0o100000 | (commandWrite.mode & 0o777),
    },
  };
}

async function validateAndCheckpointNoChange({
  discovery,
  expectedSnapshot,
  expectedDependencyHash,
  operation,
}) {
  const beforeValidation = await currentPairSnapshot(
    discovery.projectRoot,
    discovery.pair,
  );
  if (!pairSnapshotsEqual(expectedSnapshot, beforeValidation)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Program/implementation pair changed after no-change discovery.',
      { pair: discovery.pair },
    );
  }
  await validateCandidateModule(discovery.projectRoot, discovery.pair, {
    ownedAuxiliaryPaths: Object.keys(beforeValidation.auxiliaries || {}),
  });
  const afterValidation = await currentPairSnapshot(
    discovery.projectRoot,
    discovery.pair,
  );
  if (!pairSnapshotsEqual(beforeValidation, afterValidation)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Program/implementation pair changed during no-change validation.',
      { pair: discovery.pair },
    );
  }
  const boundary = allowedBoundary(
    'NO_CHANGE',
    discovery.pair,
    operation,
    afterValidation,
  );
  const { capsule } = await assembleContext({
    projectRoot: discovery.projectRoot,
    pair: discovery.pair,
    mode: 'NO_CHANGE',
    baseline: afterValidation,
    current: afterValidation,
    allowedPaths: boundary.allowedPaths,
    allowedPrefixes: boundary.allowedPrefixes,
  });
  const beforeCheckpoint = await currentPairSnapshot(
    discovery.projectRoot,
    discovery.pair,
  );
  if (!pairSnapshotsEqual(afterValidation, beforeCheckpoint)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Program/implementation pair changed before no-change checkpointing.',
      { pair: discovery.pair },
    );
  }
  if (capsule.dependencyHash !== expectedDependencyHash) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'A retained dependency changed during no-change verification.',
      {
        expectedDependencyHash,
        observedDependencyHash: capsule.dependencyHash,
      },
    );
  }
  const checkpoint = await moduleCheckpoint(
    discovery,
    beforeCheckpoint,
    capsule.contextHash,
    capsule.dependencyHash,
    discovery.pair,
  );
  return { checkpoint, installed: beforeCheckpoint };
}

async function verifyResourceRefresh({
  boundary,
  candidate,
  discovery,
  normalized,
  quality,
  writes,
}) {
  const changedResources = discovery.provenanceChanges?.changedResources || [];
  if (changedResources.length === 0) return null;
  if (quality?.status !== 'completed') {
    throw new GenesisError(
      'SYNCHRONIZATION_RESOURCE_QUALITY_REQUIRED',
      'Changed Machine resources require completed quality evidence before provenance can refresh.',
      { changedResources },
    );
  }
  await assertCandidateInputsCurrent(
    candidate,
    discovery.projectRoot,
    boundary.allowedPaths,
    boundary.allowedPrefixes,
  );
  const verificationRoot = await copyCandidateForVerification(discovery.projectRoot);
  try {
    for (const file of writes.changed) {
      const source = path.join(candidate.workspaceRoot, file);
      const destination = path.join(verificationRoot, file);
      const state = await pathState(source);
      if (!state.exists) {
        await rm(destination, { force: true });
        continue;
      }
      await mkdir(path.dirname(destination), { recursive: true });
      await writeFile(
        destination,
        await readRegularFileInside(candidate.workspaceRoot, file),
        { mode: state.mode & 0o777 },
      );
      await chmod(destination, state.mode & 0o777);
    }
    const stack = await readTechnologyStack(verificationRoot);
    return await executeStackCommands({
      projectRoot: verificationRoot,
      stack,
      kinds: ['prepare', 'verify'],
      failureCode: () => 'SYNCHRONIZATION_RESOURCE_VERIFICATION_FAILED',
      commandStarted: (command) => emit(normalized.onEvent, {
        type: 'genesis.synchronization',
        code: command.kind === 'prepare'
          ? 'SYNCHRONIZATION_RESOURCE_PREPARATION_COMMAND'
          : 'SYNCHRONIZATION_RESOURCE_VERIFICATION_COMMAND',
        message: `${command.kind === 'prepare' ? 'Preparing' : 'Verifying'} the resource-aware Machine candidate: ${command.label}.`,
        details: {
          kind: command.kind,
          label: command.label,
          argv: command.argv,
          changedResources,
        },
      }),
    });
  } finally {
    await rm(verificationRoot, { recursive: true, force: true }).catch(() => {});
  }
}

async function synchronizeRequest(request, { allowBindingChange = false } = {}) {
  const rebindAcceptedSourceChanged = allowBindingChange
    && request.rebindAcceptedSourceChanged === true;
  const rebindAcceptedResourceChanged = allowBindingChange
    && request.rebindAcceptedResourceChanged === true;
  let rebindResourcePaths = [];
  if (allowBindingChange && request.rebindResourcePaths !== undefined) {
    if (
      !Array.isArray(request.rebindResourcePaths)
      || request.rebindResourcePaths.some((file) => (
        typeof file !== 'string'
        || normalizeRelative(file) !== file
        || !file
        || file.startsWith('.git/')
        || file.startsWith('.genesis/')
      ))
    ) {
      throw new GenesisError(
        'INVALID_OPERATION',
        'Explicit rebind resources must be canonical project paths.',
      );
    }
    rebindResourcePaths = [...new Set(request.rebindResourcePaths)].sort();
  }
  const policyOnlyQuality = allowBindingChange
    && request.policyOnlyQuality === true;
  const rebindCompilerAssessment = allowBindingChange
    && request.rebindCompilerAssessment === true;
  const rebindQualityApplicability = allowBindingChange
    && request.rebindQualityApplicability === true;
  const rebindQualityPolicyChanged = allowBindingChange
    && request.rebindQualityPolicyChanged === true;
  const rebindQualityPolicyUnproven = allowBindingChange
    && request.rebindQualityPolicyUnproven === true;
  const rebindRequestedProgramRevision = allowBindingChange
    && SHA256_ID.test(request.rebindRequestedProgramRevision || '')
    ? request.rebindRequestedProgramRevision
    : null;
  if (
    allowBindingChange
    && request.rebindRequestedProgramRevision !== undefined
    && rebindRequestedProgramRevision === null
  ) {
    throw new GenesisError(
      'INVALID_OPERATION',
      'Explicit rebind compilation requires a valid requested Program revision.',
    );
  }
  const normalized = {
    ...request,
    compilationHints: normalizeCompilationHints(request.compilationHints),
    dependencyCandidate: request.dependencyCandidate === true,
    operation: request.operation || 'sync',
    dependencyChanged: Boolean(request.dependencyChanged)
      || policyOnlyQuality
      || rebindCompilerAssessment,
    forceMachineQuality: request.forceMachineQuality === true,
    policyOnlyQuality,
    rebindAcceptedSourceChanged,
    rebindAcceptedResourceChanged,
    rebindCompilerAssessment,
    rebindQualityApplicability,
    rebindQualityPolicyChanged,
    rebindQualityPolicyUnproven,
    rebindRequestedProgramRevision,
    rebindResourcePaths,
    write: request.write !== false,
  };
  if (normalized.deslopRunner !== undefined && normalized.deslopRunner !== null
    && typeof normalized.deslopRunner !== 'function') {
    throw new GenesisError(
      'INVALID_OPERATION',
      'Machine synchronization requires a valid optional Deslop runner.',
    );
  }
  if (
    normalized.onQualityCompleted !== undefined
    && normalized.onQualityCompleted !== null
    && typeof normalized.onQualityCompleted !== 'function'
  ) {
    throw new GenesisError(
      'INVALID_OPERATION',
      'Machine synchronization requires a valid optional quality checkpoint callback.',
    );
  }
  if (!['sync', 'import', 'compile'].includes(normalized.operation)) {
    throw new GenesisError('INVALID_OPERATION', `Unsupported synchronization operation: ${normalized.operation}`, {
      operation: normalized.operation,
    });
  }
  const initial = await discover(normalized);
  const lock = await acquirePairLock(initial.context, initial.pair.programPath);
  let candidate = null;
  let cancellationSignal = null;
  let preserveCandidate = false;
  try {
    const discovery = await discover(normalized);
    await lock.assertOwned();
    const qualityPolicyTransition = await machineQualityPolicyTransition(discovery);
    normalized.qualityPolicyDue = qualityPolicyTransition.required;
    if (
      (qualityPolicyTransition.required || normalized.forceMachineQuality)
      && discovery.mode === 'NO_CHANGE'
    ) {
      normalized.policyOnlyQuality = true;
      discovery.mode = 'PROGRAM_TO_IMPLEMENTATION';
      enforceOperationDirection(normalized.operation, discovery.mode);
      discovery.discovery.push(discoveryRecord(
        qualityPolicyTransition.required
          ? 'MACHINE_QUALITY_POLICY_DUE'
          : 'MACHINE_QUALITY_REQUIRED',
        qualityPolicyTransition.required
          ? 'The accepted Machine does not prove its currently applicable quality policy.'
          : 'The first Machine binding requires completed quality evidence.',
        {
          stage: 'machine-quality-policy',
          acceptedPolicyHash: qualityPolicyTransition.acceptedPolicyHash,
          requestedPolicyHash: qualityPolicyTransition.requestedPolicyHash,
        },
      ));
    }
    const realizationIndexExpected = await pathState(path.join(
      discovery.projectRoot,
      REALIZATION_INDEX_PATH,
    ));
    let emittedDiscovery = 0;
    const emitPendingDiscovery = async () => {
      while (emittedDiscovery < discovery.discovery.length) {
        await emit(normalized.onEvent, discovery.discovery[emittedDiscovery]);
        emittedDiscovery += 1;
      }
    };
    await emitPendingDiscovery();
    let noChangeContext = null;
    let noChangeInputs = null;
    let retainedDependencyChanged = false;
    let preparedContext = null;
    let preparedMode = null;
    const missingCandidateBaseline = (
      discovery.provenanceChanges === null
      && !normalized.dependencyChanged
      && normalized.dependencyCandidate
      && (
        normalized.base !== undefined
        || !discovery.checkpoint.applicable
        || !discovery.checkpoint.module?.dependencyHash
      )
    );
    const comparableDependencyCheckpoint = (
      discovery.provenanceChanges === null
      && !normalized.dependencyChanged
      && normalized.base === undefined
      && discovery.checkpoint.applicable
      && Boolean(discovery.checkpoint.module?.dependencyHash)
    );
    if (
      discovery.mode === 'NO_CHANGE'
      || missingCandidateBaseline
      || comparableDependencyCheckpoint
    ) {
      preparedMode = discovery.mode;
      preparedContext = await assembleDiscoveryContext(
        discovery,
        preparedMode,
        normalized.operation,
        preparedMode === 'NO_CHANGE' ? [] : normalized.compilationHints,
      );
    }
    const checkpointDependencyChanged = (
      comparableDependencyCheckpoint
      && discovery.checkpoint.module.dependencyHash
        !== preparedContext.capsule.dependencyHash
    );
    if (missingCandidateBaseline || checkpointDependencyChanged) {
      const initialMode = discovery.mode;
      discovery.mode = selectMode(
        discovery.baseline,
        discovery.current,
        discovery.changes,
        true,
      );
      retainedDependencyChanged = true;
      enforceOperationDirection(normalized.operation, discovery.mode);
      discovery.discovery.push(discoveryRecord(
        'DEPENDENCY_CHANGED',
        'A retained dependency changed since the accepted checkpoint.',
        {
          stage: 'dependency-change',
          previous: discovery.checkpoint.module?.dependencyHash || null,
          current: preparedContext.capsule.dependencyHash,
          conservative: missingCandidateBaseline,
        },
      ));
      if (discovery.mode !== initialMode) {
        preparedContext = null;
        preparedMode = null;
      }
    }
    if (!allowBindingChange) {
      await assertSynchronizationBindingRetained(discovery);
    }
    const programReceipt = await readProgramReceipt(discovery.projectRoot);
    if (staleBlueprintAuthority(programReceipt)) {
      throwStaleBlueprintAuthority(programReceipt, discovery.mode);
    }
    if (
      discovery.mode === 'CREATE_PROGRAM'
      || (
        !programReceipt.present
        && [
          'IMPLEMENTATION_TO_PROGRAM',
          'RECONCILE_BOTH',
        ].includes(discovery.mode)
      )
    ) {
      discovery.discovery.push(discoveryRecord(
        'BLUEPRINT_BOOTSTRAP_REQUIRES_CONVERT',
        'Module synchronization cannot bootstrap or revise the complete application Blueprint safely.',
        {
          stage: 'authority',
          inputPath: normalized.inputPath,
          mode: discovery.mode,
          guidance: 'Use genesis convert with the complete application or feature scope so one reviewed plan can create the full Blueprint and complete Program together.',
        },
      ));
      await emitPendingDiscovery();
      const report = blueprintUpdateReport(discovery.mode);
      const result = resultBase(discovery, report);
      await emit(normalized.onEvent, {
        type: 'complete',
        status: result.status,
        changedFiles: [],
      });
      return result;
    }
    if (discovery.mode === 'RECONCILE_BOTH' && programReceipt.present) {
      discovery.mode = 'PROGRAM_TO_IMPLEMENTATION';
      discovery.discovery.push(discoveryRecord(
        'BLUEPRINT_PROGRAM_AUTHORITY_SELECTED',
        'Both sides changed, so the accepted Program will be realized without rewriting it from Machine state.',
        {
          stage: 'authority',
          mode: discovery.mode,
          programReceipt: programReceipt.path,
        },
      ));
      preparedContext = null;
      preparedMode = null;
    }
    if (discovery.mode === 'IMPLEMENTATION_TO_PROGRAM' && programReceipt.present) {
      discovery.programFrozenByBlueprint = true;
      preparedContext = null;
      preparedMode = null;
      discovery.discovery.push(discoveryRecord(
        'BLUEPRINT_PROGRAM_AUTHORITY_RETAINED',
        'The accepted Blueprint and Program are frozen while Machine-only changes are assessed.',
        {
          stage: 'authority',
          mode: discovery.mode,
          programPath: discovery.pair.programPath,
          programReceipt: programReceipt.path,
        },
      ));
    }
    if (discovery.mode === 'NO_CHANGE') {
      ({
        capsule: noChangeContext,
        candidateInputs: noChangeInputs,
      } = preparedContext);
      discovery.discovery.push(contextDiscoveryRecord(noChangeContext));
      discovery.discovery.push(modeDiscoveryRecord(
        discovery,
        normalized.operation,
        false,
      ));
      await emitPendingDiscovery();
    }
    if (discovery.mode === 'NO_CHANGE') {
      const transfers = preferredLegacyAuxiliaryTransfers(discovery);
      if (transfers.length > 0) {
        candidate = await createCandidate(
          discovery.projectRoot,
          noChangeContext,
          noChangeInputs,
        );
        const migration = await prepareLegacyAuxiliaryMigration({
          candidateRoot: candidate.workspaceRoot,
          discovery,
          realizationIndexExpected,
        });
        const diff = await candidateDiff(candidate);
        if (normalized.write) {
          await guardedInstall({
            projectRoot: discovery.projectRoot,
            candidateRoot: discovery.projectRoot,
            pair: discovery.pair,
            changedFiles: [],
            expectedSnapshot: discovery.current,
            expectedSharedType: null,
            generatedWrites: migration.writes,
            onPrepared: normalized.onInstallPrepared,
            preflight: async () => {
              await lock.assertOwned();
              await assertGitContextUnchanged(discovery);
            },
            finalize: async ({ transientPaths }) => {
              await lock.assertOwned();
              const checked = await checkProgramTree({
                ignoredPaths: new Set(transientPaths),
                projectRoot: discovery.projectRoot,
                writeProjections: false,
              });
              if (checked.status !== 'ok') {
                throw new GenesisError(
                  'OWNERSHIP_MIGRATION_INVALID',
                  'The installed auxiliary ownership migration failed the complete Program check.',
                  {
                    diagnostics: [
                      ...(checked.diagnostics || []),
                      ...checked.files.flatMap((file) => file.diagnostics),
                    ],
                  },
                );
              }
            },
          });
          await checkpointVerifiedRealization({
            projectRoot: discovery.projectRoot,
            programPaths: migration.prepared.map(({ programPath }) => programPath),
          });
        }
        const report = noChangeReport(discovery.mode, [
          'Parsed the complete Program and implementation.',
          'Transferred only strong path-local legacy auxiliaries to their nearest Program primary.',
          'Validated every affected module and exact private import after the ownership migration.',
          'Preserved all Machine source bytes and public surfaces.',
        ]);
        report.summary = 'The Machine already conforms; legacy private auxiliaries were rebound to their path-local Program owner.';
        const result = resultBase(discovery, report);
        result.diff = diff;
        result.changedFiles = migration.writes.map(({ relative }) => relative).sort();
        result.applied = normalized.write && result.changedFiles.length > 0;
        result.checkpointed = normalized.write;
        result.migratedAuxiliaries = migration.transfers;
        await emit(normalized.onEvent, {
          type: 'complete',
          status: result.status,
          changedFiles: result.changedFiles,
        });
        return result;
      }
      const parsed = await validateCandidateModule(discovery.projectRoot, discovery.pair, {
        ownedAuxiliaryPaths: Object.keys(discovery.current.auxiliaries || {}),
      });
      const projection = await prepareModuleProjection(
        discovery.projectRoot,
        discovery.projectRoot,
        discovery.pair.programPath,
        {
          realization: {
            environment: discovery.pair.environment,
            files: [
              {
                path: discovery.pair.implementationPath,
                role: 'primary',
              },
              ...Object.keys(discovery.current.auxiliaries || {}).map((file) => ({
                path: file,
                role: 'auxiliary',
              })),
              ...Object.keys(discovery.current.resources || {}).map((file) => ({
                path: file,
                role: 'resource',
              })),
            ],
          },
        },
      );
      const commandChanged = normalized.operation !== 'import'
        && parsed.provides.some((provide) => provide.kind === 'command')
        && discovery.current.implementation.mode !== 0o100755;
      const commandWrite = commandChanged
        ? {
          relative: discovery.pair.implementationPath,
          content: await readRegularFileInside(
            discovery.projectRoot,
            discovery.pair.implementationPath,
          ),
          mode: 0o755,
          changed: true,
          expectedState: discovery.current.implementation,
        }
        : null;
      if (commandWrite) {
        candidate = await createCandidate(
          discovery.projectRoot,
          noChangeContext,
          noChangeInputs,
        );
        await materializeGeneratedFile(candidate.workspaceRoot, commandWrite);
      }
      const ownership = await prepareOwnershipWrite({
        projectRoot: discovery.projectRoot,
        sourceRoot: candidate?.workspaceRoot || discovery.projectRoot,
        pair: discovery.pair,
      });
      assertOwnershipQualityPolicy(
        ownership,
        qualityPolicyTransition,
      );
      const realizationIndex = await prepareRealizationIndexWrite({
        expectedState: realizationIndexExpected,
        ownership,
        programPath: discovery.pair.programPath,
        projectRoot: discovery.projectRoot,
      });
      const expectedNoChangeSnapshot = noChangeExpectedSnapshot(
        discovery.current,
        commandWrite,
      );
      let diff = '';
      if (
        projection.changed
        || ownership.changed
        || realizationIndex.changed
        || commandWrite
      ) {
        candidate ||= await createCandidate(
          discovery.projectRoot,
          noChangeContext,
          noChangeInputs,
        );
        if (projection.changed) {
          await materializeGeneratedFile(candidate.workspaceRoot, {
            ...projection,
            mode: 0o644,
          });
        }
        if (ownership.changed) {
          await materializeGeneratedFile(candidate.workspaceRoot, ownership);
        }
        if (realizationIndex.changed) {
          await materializeGeneratedFile(
            candidate.workspaceRoot,
            realizationIndex,
          );
        }
        diff = await candidateDiff(candidate);
      }
      let finalized = null;
      if (
        normalized.write
        && (
          projection?.changed
          || ownership.changed
          || realizationIndex.changed
          || commandWrite
        )
      ) {
        finalized = await guardedInstall({
          projectRoot: discovery.projectRoot,
          candidateRoot: discovery.projectRoot,
          pair: discovery.pair,
          changedFiles: [],
          expectedSnapshot: discovery.current,
          expectedSharedType: null,
          generatedWrites: [
            projection,
            ownership,
            realizationIndex,
            commandWrite,
          ].filter(Boolean),
          onPrepared: normalized.onInstallPrepared,
          preflight: async () => {
            await lock.assertOwned();
            await assertGitContextUnchanged(discovery);
          },
          finalize: async () => {
            await lock.assertOwned();
            await assertGitContextUnchanged(discovery);
            return validateAndCheckpointNoChange({
              discovery,
              expectedSnapshot: expectedNoChangeSnapshot,
              expectedDependencyHash: noChangeContext.dependencyHash,
              operation: normalized.operation,
            });
          },
        });
      }
      const report = noChangeReport(discovery.mode, [
        'Parsed the complete Program and implementation.',
        'Confirmed the exact public surface and callable argument grouping.',
        'Validated private relative module linkage and target syntax.',
        'Compared Program, primary implementation, and owned auxiliaries to accepted state.',
      ]);
      const result = resultBase(discovery, report);
      result.diff = diff;
      if (commandChanged) result.changedFiles.push(discovery.pair.implementationPath);
      if (projection?.changed) result.changedFiles.push(projection.relative);
      if (ownership.changed) result.changedFiles.push(ownership.relative);
      if (realizationIndex.changed) {
        result.changedFiles.push(realizationIndex.relative);
      }
      result.applied = normalized.write && result.changedFiles.length > 0;
      await lock.assertOwned();
      if (normalized.write) {
        if (finalized) result.checkpoint = finalized.checkpoint;
        else {
          await lock.assertOwned();
          await assertGitContextUnchanged(discovery);
          const checkpointed = await validateAndCheckpointNoChange({
            discovery,
            expectedSnapshot: expectedNoChangeSnapshot,
            expectedDependencyHash: noChangeContext.dependencyHash,
            operation: normalized.operation,
          });
          result.checkpoint = checkpointed.checkpoint;
        }
        result.checkpointed = true;
      }
      await emit(normalized.onEvent, {
        type: 'complete',
        status: result.status,
        changedFiles: result.changedFiles,
      });
      return result;
    }

    if (!preparedContext || preparedMode !== discovery.mode) {
      preparedMode = discovery.mode;
      preparedContext = await assembleDiscoveryContext(
        discovery,
        preparedMode,
        normalized.operation,
        normalized.compilationHints,
      );
    }
    const { boundary } = preparedContext;
    const sharedTypeExpected = boundary.allowedPaths.includes('genesis/types.md')
      ? await pathState(path.join(discovery.projectRoot, 'genesis/types.md'))
      : null;
    const projectionExpected = await pathState(path.join(
      discovery.projectRoot,
      projectionPathFor(discovery.pair.programPath),
    ));
    const { capsule, compilerAssets, candidateInputs } = preparedContext;
    discovery.discovery.push(contextDiscoveryRecord(capsule));
    discovery.discovery.push(modeDiscoveryRecord(
      discovery,
      normalized.operation,
      discovery.requestedDependencyChanged || retainedDependencyChanged,
    ));
    await emitPendingDiscovery();
    const synchronizationRun = await prepareSynchronizationRun(
      discovery,
      capsule,
      normalized.operation,
    );
    candidate = await createCandidate(
      discovery.projectRoot,
      capsule,
      candidateInputs,
      { persistentDirectory: synchronizationRun.directory },
    );
    let sessionId = synchronizationRun.state.sessionId;
    let report;
    let writes;
    let candidateParsed;
    let acceptedAuxiliaryPolicy;
    const requestedQuality = normalized.activeQuality ?? null;
    if (requestedQuality !== null) {
      try {
        machineQualityIdentity(requestedQuality.quality);
      } catch (error) {
        throw new GenesisError(
          'SYNCHRONIZATION_QUALITY_STATE_INVALID',
          'Supplied completed Machine quality evidence is invalid.',
          { cause: error.code || error.message },
        );
      }
      if (requestedQuality.candidateIdentity !== requestedQuality.quality.afterIdentity) {
        throw new GenesisError(
          'SYNCHRONIZATION_QUALITY_STATE_INVALID',
          'Supplied Machine quality evidence lacks its exact candidate identity.',
        );
      }
    }
    const storedQuality = synchronizationRun.state.quality == null
      ? null
      : {
        quality: synchronizationRun.state.quality,
        candidateIdentity: synchronizationRun.state.qualityCandidateIdentity,
      };
    if (
      requestedQuality !== null
      && storedQuality !== null
      && stableJson(requestedQuality) !== stableJson(storedQuality)
    ) {
      throw new GenesisError(
        'SYNCHRONIZATION_QUALITY_STATE_CHANGED',
        'Conversion and synchronization disagree about the preserved Machine quality evidence.',
      );
    }
    const resumedQuality = requestedQuality || storedQuality;
    let quality = resumedQuality?.quality || null;
    let qualityCandidateIdentity = resumedQuality?.candidateIdentity || null;
    let resourceVerification = null;
    let commandWrite = null;
    const retryDiagnostics = synchronizationRun.state.diagnosticReplayVersion === 1
      ? synchronizationRun.state.diagnostics.slice(-1)
      : [];
    const synchronizationState = () => ({
      schemaVersion: SYNCHRONIZATION_RUN_STATE_VERSION,
      contextHash: capsule.contextHash,
      mode: discovery.mode,
      operation: normalized.operation,
      sessionId,
      diagnosticReplayVersion: 1,
      diagnostics: retryDiagnostics.slice(-1),
      quality,
      qualityCandidateIdentity,
    });
    await writeSynchronizationRunState(
      synchronizationRun.directory,
      synchronizationState(),
    );
    if (candidate.reused) {
      await emit(normalized.onEvent, {
        type: 'genesis.synchronization',
        code: 'SYNCHRONIZATION_CANDIDATE_RESUMED',
        message: `Resuming the preserved candidate for ${discovery.pair.programPath}.`,
        details: {
          candidateDirectory: candidate.persistentDirectory,
          programPath: discovery.pair.programPath,
          sessionId,
        },
      });
    }
    const runnerEvent = async (record) => {
      if (
        record?.code === 'CODEX_THREAD_STARTED'
        && typeof record.details?.threadId === 'string'
        && record.details.threadId !== sessionId
      ) {
        sessionId = record.details.threadId;
        await writeSynchronizationRunState(
          synchronizationRun.directory,
          synchronizationState(),
        );
      }
      await emit(normalized.onEvent, record);
    };
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (quality !== null) {
        writes = await inspectCandidateWrites(
          candidate,
          boundary.allowedPaths,
          boundary.allowedPrefixes,
        );
        await assertExactAuxiliaryWrites(discovery, writes);
        const observedIdentity = machineQualityStateIdentity(writes.current);
        if (
          qualityCandidateIdentity !== quality.afterIdentity
          || observedIdentity !== qualityCandidateIdentity
        ) {
          throw new GenesisError(
            'SYNCHRONIZATION_QUALITY_STATE_CHANGED',
            'The preserved synchronization candidate no longer matches its completed Machine quality evidence.',
            {
              expectedIdentity: qualityCandidateIdentity,
              observedIdentity,
            },
          );
        }
        report = resumedQualityReport(discovery.mode, writes.changed);
        await normalized.onQualityCompleted?.(quality);
      } else if (
        normalized.policyOnlyQuality
        && discovery.mode === 'PROGRAM_TO_IMPLEMENTATION'
        && !discovery.changes.programChanged
        && !discovery.changes.implementationChanged
      ) {
        report = noChangeReport(discovery.mode, [
          'Kept the accepted Program and Machine source as the semantic baseline.',
          'Selected the newly applicable Machine quality policy without invoking the compiler.',
        ]);
      } else {
        while (true) {
          const rejectedCandidate = retryDiagnostics.length > 0
            ? await currentCandidateInventory(candidate.workspaceRoot, boundary)
            : [];
          const frozenAuthority = discovery.programFrozenByBlueprint
            ? {
              allowedPaths: boundary.allowedPaths,
              allowedPathPrefixes: boundary.allowedPrefixes,
              denyPaths: boundary.denyPaths,
              authority: 'Blueprint -> Program -> Machine',
              instruction: 'Assess Machine conformance and repair implementation defects only within the allowed Machine boundary; never edit Blueprint or Program.',
            }
            : null;
          const prompt = synchronizationPrompt(
            capsule,
            compilerAssets,
            discovery.pair.targetKind,
            retryDiagnostics,
            rejectedCandidate,
            frozenAuthority,
          ) + (frozenAuthority ? BLUEPRINT_FROZEN_ASSESSMENT : '');
          try {
            report = await invokeRunner(normalized.runner, {
              artifactDirectory: path.join(synchronizationRun.directory, 'artifacts'),
              workspaceRoot: candidate.workspaceRoot,
              prompt,
              mode: discovery.mode,
              allowedPaths: boundary.allowedPaths,
              allowedPathPrefixes: boundary.allowedPrefixes,
              denyPaths: boundary.denyPaths,
              persistent: true,
              sessionId,
              onEvent: runnerEvent,
            });
            sessionId = report.runner?.sessionId || sessionId;
            retryDiagnostics.length = 0;
            await writeSynchronizationRunState(
              synchronizationRun.directory,
              synchronizationState(),
            );
            break;
          } catch (error) {
            sessionId = error?.details?.sessionId || sessionId;
            retryDiagnostics.length = 0;
            const unavailableSession = Boolean(
              sessionId
              && error?.code === 'CODEX_EXEC_FAILED'
              && typeof error?.details?.stderr === 'string'
              && error.details.stderr.includes(
                `no rollout found for thread id ${sessionId}`,
              )
            );
            if (unavailableSession) {
              const unavailableSessionId = sessionId;
              sessionId = null;
              await writeSynchronizationRunState(
                synchronizationRun.directory,
                synchronizationState(),
              );
              await emit(normalized.onEvent, {
                type: 'genesis.synchronization',
                code: 'SYNCHRONIZATION_SESSION_ROLLED_OVER',
                message: `Starting a fresh Codex session for ${discovery.pair.programPath} without discarding its candidate.`,
                details: {
                  candidateDirectory: candidate.persistentDirectory,
                  programPath: discovery.pair.programPath,
                  reason: 'session-unavailable',
                  unavailableSessionId,
                },
              });
              continue;
            }
            if (error?.code === 'CODEX_CONTEXT_EXHAUSTED' && sessionId) {
              const exhaustedSessionId = sessionId;
              sessionId = null;
              await writeSynchronizationRunState(
                synchronizationRun.directory,
                synchronizationState(),
              );
              await emit(normalized.onEvent, {
                type: 'genesis.synchronization',
                code: 'SYNCHRONIZATION_SESSION_ROLLED_OVER',
                message: `Starting a fresh Codex session for ${discovery.pair.programPath} without discarding its candidate.`,
                details: {
                  candidateDirectory: candidate.persistentDirectory,
                  exhaustedSessionId,
                  programPath: discovery.pair.programPath,
                },
              });
              continue;
            }
            await writeSynchronizationRunState(
              synchronizationRun.directory,
              synchronizationState(),
            );
            throw error;
          }
        }
      }
      await lock.assertOwned();
      try {
        writes = await inspectCandidateWrites(
          candidate,
          boundary.allowedPaths,
          boundary.allowedPrefixes,
        );
        await assertExactAuxiliaryWrites(discovery, writes);
        if (report.status === 'blocked') {
          if (writes.changed.length) {
            throw new GenesisError(
              'IMPLEMENTATION_MODE_MISMATCH',
              'A blocked candidate must not retain file changes.',
              { changedFiles: writes.changed },
            );
          }
          return resultBase(
            discovery,
            discovery.programFrozenByBlueprint
              ? blueprintUpdateReport(
                discovery.mode,
                null,
                report.diagnostics,
              )
              : report,
          );
        }
        // Account for the implementation role's report before controller-owned
        // normalization (notably executable command modes) changes the candidate.
        // Later Machine quality changes carry their own exact changed-file evidence.
        if (writes.changed.length === 0 && report.status !== 'unchanged') {
          throw new GenesisError(
            'IMPLEMENTATION_MODE_MISMATCH',
            'Atomic runner reported an update without an effective candidate change.',
            { mode: discovery.mode, status: report.status },
          );
        }
        if (writes.changed.length > 0 && report.status !== 'updated') {
          throw new GenesisError(
            'IMPLEMENTATION_MODE_MISMATCH',
            'Atomic runner changed candidate files but did not report updated.',
            { status: report.status, changedFiles: writes.changed },
          );
        }
        if (writes.changed.includes('genesis/types.md')) {
          await validateSharedTypeEdits(
            discovery.projectRoot,
            candidate.workspaceRoot,
            discovery.pair,
          );
        }
        acceptedAuxiliaryPolicy = candidateAuxiliaryPolicy(discovery, writes);
        candidateParsed = await validateCandidateModule(
          candidate.workspaceRoot,
          discovery.pair,
          {
            includeOwnershipAuxiliaries:
              acceptedAuxiliaryPolicy.includeOwnershipAuxiliaries,
            ownedAuxiliaryPaths: acceptedAuxiliaryPolicy.paths,
          },
        );
        if (
          normalized.operation !== 'import'
          && boundary.allowedPaths.includes(discovery.pair.implementationPath)
          && candidateParsed.provides.some((provide) => provide.kind === 'command')
        ) {
          const candidateImplementation = path.join(
            candidate.workspaceRoot,
            discovery.pair.implementationPath,
          );
          if ((await pathState(candidateImplementation)).mode !== 0o100755) {
            await chmod(candidateImplementation, 0o755);
            writes = await inspectCandidateWrites(
              candidate,
              boundary.allowedPaths,
              boundary.allowedPrefixes,
            );
          }
        }
        const machineDirection = discovery.programFrozenByBlueprint
          || ['CREATE_IMPLEMENTATION', 'PROGRAM_TO_IMPLEMENTATION', 'RECONCILE_BOTH']
            .includes(discovery.mode);
        const qualityModules = [{
          programPath: discovery.pair.programPath,
          environment: discovery.pair.environment,
          primary: discovery.pair.implementationPath,
          auxiliaries: acceptedAuxiliaryPolicy.paths,
          resources: Object.keys(discovery.current.resources || {}).sort(),
        }];
        if (
          quality === null
          && machineDirection
          && (
            normalized.rebindQualityPolicyChanged
            || normalized.rebindQualityPolicyUnproven
            || normalized.qualityPolicyDue
            || normalized.forceMachineQuality
            || normalized.rebindAcceptedSourceChanged
            || normalized.rebindAcceptedResourceChanged
            || (
              normalized.rebindQualityApplicability
                ? machineDeslopSourcePaths(qualityModules).some((filePath) => {
                  const before = filePath === discovery.pair.implementationPath
                    ? discovery.current.implementation
                    : discovery.current.auxiliaries[filePath];
                  const after = writes.current.get(filePath);
                  return before?.hash !== after?.hash;
                })
                : machineDeslopRequired(discovery, writes.current, qualityModules)
            )
          )
        ) {
          const stack = await readTechnologyStack(discovery.projectRoot);
          const program = discovery.project.modules.find(({ programPath }) => (
            programPath === discovery.pair.programPath
          ));
          quality = await runMachineDeslop({
            authority: {
              program: program ? [{
                path: program.programPath,
                source: program.source,
              }] : [],
              ...(normalized.rebindRequestedProgramRevision
                || discovery.binding
                ? {
                  programRevision: normalized.rebindRequestedProgramRevision
                    || bindingProvenance(discovery.binding).programRevision,
                }
                : {}),
            },
            modules: qualityModules,
            captureState: async () => (
              await inspectCandidateWrites(
                candidate,
                boundary.allowedPaths,
                boundary.allowedPrefixes,
              )
            ).current,
            onEvent: normalized.onEvent,
            onCompleted: async (completedQuality) => {
              quality = completedQuality;
              qualityCandidateIdentity = completedQuality.afterIdentity;
              await writeSynchronizationRunState(
                synchronizationRun.directory,
                synchronizationState(),
              );
              await normalized.onQualityCompleted?.(completedQuality);
            },
            runId: `${capsule.contextHash}:attempt-${attempt}`,
            runner: normalized.deslopRunner || null,
            stack,
            workspaceRoot: candidate.workspaceRoot,
          });
          writes = await inspectCandidateWrites(
            candidate,
            boundary.allowedPaths,
            boundary.allowedPrefixes,
          );
          await assertExactAuxiliaryWrites(discovery, writes);
          acceptedAuxiliaryPolicy = candidateAuxiliaryPolicy(discovery, writes);
          candidateParsed = await validateCandidateModule(
            candidate.workspaceRoot,
            discovery.pair,
            {
              includeOwnershipAuxiliaries:
                acceptedAuxiliaryPolicy.includeOwnershipAuxiliaries,
              ownedAuxiliaryPaths: acceptedAuxiliaryPolicy.paths,
            },
          );
          if (quality.changedFiles.length > 0 && report.status === 'unchanged') {
            report = {
              ...report,
              status: 'updated',
              implementationChanges: [
                ...report.implementationChanges,
                `Completed the mandatory Machine Deslop pass for ${discovery.pair.programPath}.`,
              ],
            };
          }
        }
        validateModeWrites(
          discovery.programFrozenByBlueprint
            ? 'PROGRAM_TO_IMPLEMENTATION'
            : discovery.mode,
          discovery.pair,
          writes.changed,
          report,
          Object.keys(discovery.current.auxiliaries || {}),
        );
        break;
      } catch (error) {
        if (quality !== null) {
          throw new GenesisError(
            'SYNCHRONIZATION_QUALITY_VALIDATION_FAILED',
            'The exact candidate failed mechanical validation after its completed Machine quality pass.',
            {
              cause: error.code || error.message,
              diagnostic: asDiagnostic(error),
            },
          );
        }
        const diagnostic = asDiagnostic(error);
        retryDiagnostics.length = 0;
        if (repairableCodes.has(error?.code)) retryDiagnostics.push(diagnostic);
        await writeSynchronizationRunState(
          synchronizationRun.directory,
          synchronizationState(),
        );
        if (!repairableCodes.has(error?.code) || attempt === 3) throw error;
        await emit(normalized.onEvent, {
          type: 'repair',
          attempt: attempt + 1,
          diagnostic,
        });
      }
    }
    if (
      normalized.operation !== 'import'
      && candidateParsed.provides.some((provide) => provide.kind === 'command')
    ) {
      const candidateImplementation = path.join(
        candidate.workspaceRoot,
        discovery.pair.implementationPath,
      );
      const candidateState = await pathState(candidateImplementation);
      if (candidateState.mode !== 0o100755) {
        await chmod(candidateImplementation, 0o755);
        if (boundary.allowedPaths.includes(discovery.pair.implementationPath)) {
          if (!writes.changed.includes(discovery.pair.implementationPath)) {
            writes.changed.push(discovery.pair.implementationPath);
            writes.changed.sort();
          }
        } else {
          commandWrite = {
            relative: discovery.pair.implementationPath,
            content: await readRegularFileInside(
              candidate.workspaceRoot,
              discovery.pair.implementationPath,
              'INVALID_IMPLEMENTATION',
            ),
            mode: 0o755,
            changed: true,
            expectedState: discovery.current.implementation,
          };
        }
      }
    }
    if (quality !== null) {
      const observedIdentity = machineQualityStateIdentity(writes.current);
      if (quality.afterIdentity !== observedIdentity) {
        throw new GenesisError(
          'SYNCHRONIZATION_QUALITY_STATE_CHANGED',
          'The final Machine candidate differs from its completed quality evidence.',
          {
            expectedIdentity: quality.afterIdentity,
            observedIdentity,
          },
        );
      }
    }
    resourceVerification = await verifyResourceRefresh({
      boundary,
      candidate,
      discovery,
      normalized,
      quality,
      writes,
    });
    const projection = await prepareModuleProjection(
      discovery.projectRoot,
      candidate.workspaceRoot,
      discovery.pair.programPath,
      {
        realization: {
          environment: discovery.pair.environment,
          files: [
            {
              path: discovery.pair.implementationPath,
              role: 'primary',
            },
            ...acceptedAuxiliaryPolicy.paths.map((file) => ({
              path: file,
              role: 'auxiliary',
            })),
            ...Object.keys(discovery.current.resources || {}).map((file) => ({
              path: file,
              role: 'resource',
            })),
          ],
        },
      },
    );
    projection.expectedState = projectionExpected;
    if (projection.changed) {
      await materializeGeneratedFile(candidate.workspaceRoot, {
        ...projection,
        mode: 0o644,
      });
    }
    const ownership = await prepareOwnershipWrite({
      projectRoot: discovery.projectRoot,
      sourceRoot: candidate.workspaceRoot,
      pair: discovery.pair,
      changedFiles: writes.changed,
      auxiliaryPaths: acceptedAuxiliaryPolicy.paths,
      resourcePaths: normalized.rebindResourcePaths,
      preserveExistingAuxiliaries:
        acceptedAuxiliaryPolicy.preserveExistingAuxiliaries,
    });
    assertOwnershipQualityPolicy(
      ownership,
      qualityPolicyTransition,
      quality,
    );
    if (ownership.changed) {
      await materializeGeneratedFile(candidate.workspaceRoot, ownership);
    }
    const realizationIndex = await prepareRealizationIndexWrite({
      expectedState: realizationIndexExpected,
      ownership,
      programPath: discovery.pair.programPath,
      projectRoot: discovery.projectRoot,
    });
    if (realizationIndex.changed) {
      await materializeGeneratedFile(
        candidate.workspaceRoot,
        realizationIndex,
      );
    }
    const diff = await candidateDiff(candidate);
    const result = resultBase(discovery, report);
    result.quality = quality;
    if (resourceVerification !== null) {
      result.resourceVerification = resourceVerification;
    }
    result.diff = diff;
    result.changedFiles = [...writes.changed];
    if (commandWrite && !result.changedFiles.includes(commandWrite.relative)) {
      result.changedFiles.push(commandWrite.relative);
      result.changedFiles.sort();
    }
    if (projection.changed && !result.changedFiles.includes(projection.relative)) {
      result.changedFiles.push(projection.relative);
      result.changedFiles.sort();
    }
    if (ownership.changed && !result.changedFiles.includes(ownership.relative)) {
      result.changedFiles.push(ownership.relative);
      result.changedFiles.sort();
    }
    if (
      realizationIndex.changed
      && !result.changedFiles.includes(realizationIndex.relative)
    ) {
      result.changedFiles.push(realizationIndex.relative);
      result.changedFiles.sort();
    }
    if (!normalized.write) {
      await lock.assertOwned();
      return result;
    }

    const finalized = await guardedInstall({
      projectRoot: discovery.projectRoot,
      candidateRoot: candidate.workspaceRoot,
      pair: discovery.pair,
      changedFiles: writes.changed,
      expectedSnapshot: discovery.current,
      expectedSharedType: sharedTypeExpected,
      generatedWrites: [
        projection,
        ownership,
        realizationIndex,
        commandWrite,
      ].filter(Boolean),
      onPrepared: normalized.onInstallPrepared
        ? (prepared) => normalized.onInstallPrepared({ ...prepared, quality })
        : null,
      preflight: async () => {
        await lock.assertOwned();
        await assertGitContextUnchanged(discovery);
        await assertCandidateInputsCurrent(
          candidate,
          discovery.projectRoot,
          boundary.allowedPaths,
          boundary.allowedPrefixes,
          [projection.relative],
        );
        const { capsule: observedContext } = await assembleContext({
          projectRoot: discovery.projectRoot,
          pair: discovery.pair,
          mode: discovery.mode,
          baseline: discovery.baseline,
          current: discovery.current,
          allowedPaths: boundary.allowedPaths,
          allowedPrefixes: boundary.allowedPrefixes,
          compilationHints: normalized.compilationHints,
          explicitModuleImport: discovery.explicitModuleImport,
        });
        if (observedContext.contextHash !== capsule.contextHash) {
          throw new GenesisError(
            'CONCURRENT_PROJECT_CHANGE',
            'A synchronization input or dependency changed while the candidate was generated.',
            {
              expectedContextHash: capsule.contextHash,
              observedContextHash: observedContext.contextHash,
            },
          );
        }
      },
      finalize: async () => {
        await lock.assertOwned();
        await assertGitContextUnchanged(discovery);
        await assertCandidateInputsCurrent(
          candidate,
          discovery.projectRoot,
          boundary.allowedPaths,
          boundary.allowedPrefixes,
          [projection.relative],
        );
        await validateCandidateModule(
          discovery.projectRoot,
          discovery.pair,
          discovery.mode === 'CREATE_IMPLEMENTATION'
            ? {}
            : {
              ownedAuxiliaryPaths: Object.keys(
                discovery.current.auxiliaries || {},
              ),
            },
        );
        const installedOwnership = await readModuleOwnership(
          discovery.projectRoot,
          discovery.pair.programPath,
        );
        const installedPair = installedOwnership
          ? pairFromRealization(
            discovery.projectRoot,
            discovery.pair.programPath,
            installedOwnership.value,
          )
          : discovery.pair;
        const installed = await currentPairSnapshot(
          discovery.projectRoot,
          installedPair,
        );
        const postBoundary = allowedBoundary(
          'NO_CHANGE',
          installedPair,
          normalized.operation,
          installed,
        );
        const { capsule: postContext } = await assembleContext({
          projectRoot: discovery.projectRoot,
          pair: installedPair,
          mode: 'NO_CHANGE',
          baseline: installed,
          current: installed,
          allowedPaths: postBoundary.allowedPaths,
          allowedPrefixes: postBoundary.allowedPrefixes,
        });
        const checkpoint = await moduleCheckpoint(
          discovery,
          installed,
          postContext.contextHash,
          postContext.dependencyHash,
          installedPair,
        );
        return { checkpoint, installed };
      },
    });
    result.applied = writes.changed.length > 0
      || projection.changed
      || ownership.changed
      || realizationIndex.changed
      || Boolean(commandWrite);
    result.checkpoint = finalized.checkpoint;
    result.checkpointed = true;
    await emit(normalized.onEvent, {
      type: 'complete',
      status: result.status,
      changedFiles: result.changedFiles,
    });
    return result;
  } catch (error) {
    if (candidate?.persistentDirectory) {
      preserveCandidate = true;
      error.details = {
        ...(error?.details || {}),
        candidateDirectory: candidate.persistentDirectory,
        guidance: 'Run the same synchronization command again to resume this preserved candidate.',
      };
    }
    if (
      error?.code === 'PROCESS_CANCELLED'
      && (error?.details?.signal === 'SIGINT' || error?.details?.signal === 'SIGTERM')
    ) {
      cancellationSignal = error.details.signal;
    }
    throw error;
  } finally {
    try {
      if (candidate && !preserveCandidate) {
        await removeCandidate(candidate).catch(() => {});
      }
      await lock.release();
    } finally {
      if (cancellationSignal) process.kill(process.pid, cancellationSignal);
    }
  }
}

export async function synchronize(request) {
  return synchronizeRequest(request);
}

/**
 * Compiles an exact binding transition already materialized inside a private
 * rebind candidate. This internal orchestration seam bypasses only ordinary
 * synchronization's accepted-binding guard because the owning rebind
 * transaction validates the complete candidate before exposing a proposal.
 */
export async function compileExplicitRebindCandidate({
  compilationHints,
  deslopRunner,
  inputPath,
  onEvent,
  policyOnlyQuality = false,
  projectRoot,
  rebindAcceptedResourceChanged = false,
  rebindAcceptedSourceChanged = false,
  rebindCompilerAssessment = false,
  rebindQualityPolicyChanged = false,
  rebindQualityPolicyUnproven = false,
  rebindRequestedProgramRevision = null,
  rebindResourcePaths = [],
  runner,
}) {
  return synchronizeRequest({
    compilationHints,
    deslopRunner,
    dependencyChanged: policyOnlyQuality,
    inputPath,
    onEvent,
    operation: 'compile',
    policyOnlyQuality,
    projectRoot,
    rebindAcceptedResourceChanged,
    rebindAcceptedSourceChanged,
    rebindCompilerAssessment,
    rebindQualityApplicability: true,
    rebindQualityPolicyChanged,
    rebindQualityPolicyUnproven,
    rebindRequestedProgramRevision,
    rebindResourcePaths,
    runner,
    write: true,
  }, { allowBindingChange: true });
}

/**
 * Records a fully installed whole-realization transaction as the accepted
 * structural baseline without invoking an implementation role. This function
 * revalidates each exact pair and dependency capsule before advancing the
 * private checkpoint ref once for the batch.
 */
export async function checkpointVerifiedRealization({ projectRoot, programPaths }) {
  if (
    typeof projectRoot !== 'string'
    || !projectRoot.trim()
    || !Array.isArray(programPaths)
    || programPaths.length === 0
    || programPaths.some((programPath) => !isOrdinaryProgramModulePath(programPath))
  ) {
    throw new GenesisError(
      'REALIZATION_CHECKPOINT_INVALID',
      'Verified realization checkpointing requires one project root and canonical Program modules.',
    );
  }
  const selected = [...new Set(programPaths)].sort();
  if (selected.length !== programPaths.length) {
    throw new GenesisError(
      'REALIZATION_CHECKPOINT_INVALID',
      'Verified realization checkpointing cannot repeat a Program module.',
    );
  }
  const prepared = [];
  let acceptedContext = null;
  for (const programPath of selected) {
    const discovery = await discover({
      projectRoot: path.resolve(projectRoot),
      inputPath: programPath,
      operation: 'sync',
    });
    if (
      acceptedContext
      && !gitContextsEqual(acceptedContext, discovery.context)
    ) {
      throw new GenesisError(
        'CONCURRENT_PROJECT_CHANGE',
        'The Git identity changed while verified realization checkpoints were prepared.',
        { programPath },
      );
    }
    acceptedContext ||= discovery.context;
    await validateCandidateModule(discovery.projectRoot, discovery.pair, {
      ownedAuxiliaryPaths: Object.keys(discovery.current.auxiliaries || {}),
    });
    const before = await currentPairSnapshot(discovery.projectRoot, discovery.pair);
    if (!pairSnapshotsEqual(before, discovery.current)) {
      throw new GenesisError(
        'CONCURRENT_PROJECT_CHANGE',
        'A verified Program/implementation pair changed before checkpoint preparation.',
        { programPath },
      );
    }
    const boundary = allowedBoundary('NO_CHANGE', discovery.pair, 'sync', before);
    const { capsule } = await assembleContext({
      projectRoot: discovery.projectRoot,
      pair: discovery.pair,
      mode: 'NO_CHANGE',
      baseline: before,
      current: before,
      allowedPaths: boundary.allowedPaths,
      allowedPrefixes: boundary.allowedPrefixes,
    });
    const after = await currentPairSnapshot(discovery.projectRoot, discovery.pair);
    if (!pairSnapshotsEqual(before, after)) {
      throw new GenesisError(
        'CONCURRENT_PROJECT_CHANGE',
        'A verified Program/implementation pair changed while its checkpoint was prepared.',
        { programPath },
      );
    }
    const checkpointOwnership = await readModuleOwnership(
      discovery.projectRoot,
      discovery.pair.programPath,
    );
    prepared.push({
      programPath,
      moduleState: {
        head: discovery.context.head,
        branch: discovery.context.branch,
        pair: discovery.pair,
        snapshot: after,
        contextHash: capsule.contextHash,
        dependencyHash: capsule.dependencyHash,
        ownershipHash: checkpointOwnership === null
          ? null
          : sha256(stableJson(checkpointOwnership.value)),
        runner: { model: 'gpt-5.6-sol', reasoningEffort: 'xhigh' },
        recordedAt: new Date().toISOString(),
      },
    });
  }
  const currentContext = await gitContext(path.resolve(projectRoot));
  if (!gitContextsEqual(acceptedContext, currentContext)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git identity changed before verified realization checkpoint installation.',
    );
  }
  const checkpoint = await writeCheckpoints(acceptedContext, prepared);
  return Object.freeze({
    checkpoint,
    programPaths: Object.freeze(selected),
  });
}

export async function status(request) {
  const discovery = await discover({ ...request, dependencyChanged: false, operation: 'sync' });
  const qualityPolicyTransition = await machineQualityPolicyTransition(discovery);
  if (qualityPolicyTransition.required) {
    if (discovery.mode === 'NO_CHANGE') {
      discovery.mode = 'PROGRAM_TO_IMPLEMENTATION';
    }
    discovery.discovery.push(discoveryRecord(
      'MACHINE_QUALITY_POLICY_DUE',
      'The accepted Machine does not prove its currently applicable quality policy.',
      {
        stage: 'machine-quality-policy',
        acceptedPolicyHash: qualityPolicyTransition.acceptedPolicyHash,
        requestedPolicyHash: qualityPolicyTransition.requestedPolicyHash,
      },
    ));
  }
  let context = await assembleDiscoveryContext(discovery, discovery.mode, 'sync');
  let dependencyChanged = false;
  if (
    discovery.provenanceChanges === null
    && request.base === undefined
    && discovery.checkpoint.applicable
    && discovery.checkpoint.module?.dependencyHash
    && discovery.checkpoint.module.dependencyHash !== context.capsule.dependencyHash
  ) {
    const initialMode = discovery.mode;
    discovery.mode = selectMode(
      discovery.baseline,
      discovery.current,
      discovery.changes,
      true,
    );
    dependencyChanged = true;
    discovery.discovery.push(discoveryRecord(
      'DEPENDENCY_CHANGED',
      'A retained dependency changed since the accepted checkpoint.',
      {
        stage: 'dependency-change',
        previous: discovery.checkpoint.module.dependencyHash,
        current: context.capsule.dependencyHash,
      },
    ));
    if (discovery.mode !== initialMode) {
      context = await assembleDiscoveryContext(discovery, discovery.mode, 'sync');
    }
  }
  const programReceipt = await readProgramReceipt(discovery.projectRoot);
  if (staleBlueprintAuthority(programReceipt)) {
    discovery.discovery.push(modeDiscoveryRecord(discovery, 'sync', dependencyChanged));
    discovery.discovery.push(discoveryRecord(
      'BLUEPRINT_UPDATE_REQUIRED',
      'The Program is not the accepted projection of the current Blueprint.',
      {
        stage: 'authority',
        detectedMode: discovery.mode,
        programReceipt: {
          path: programReceipt.path,
          status: programReceipt.status,
          valid: programReceipt.valid,
          programCurrent: programReceipt.programCurrent,
          blueprintCurrent: programReceipt.blueprintCurrent,
          catalogCurrent: programReceipt.catalogCurrent,
        },
        guidance: 'Update genesis/blueprint.md, run genesis program and accept the complete Program proposal, then synchronize the Machine from that accepted Program.',
      },
    ));
    return statusResult(discovery, {
      diagnostics: [
        'BLUEPRINT_UPDATE_REQUIRED: the Program is not accepted from the current complete Blueprint.',
      ],
      mode: 'BLUEPRINT_UPDATE_REQUIRED',
      reconciled: false,
      status: 'blocked',
    });
  }
  if (
    discovery.mode === 'CREATE_PROGRAM'
    || (
      !programReceipt.present
      && [
        'IMPLEMENTATION_TO_PROGRAM',
        'RECONCILE_BOTH',
      ].includes(discovery.mode)
    )
  ) {
    discovery.discovery.push(modeDiscoveryRecord(discovery, 'sync', dependencyChanged));
    discovery.discovery.push(discoveryRecord(
      'BLUEPRINT_BOOTSTRAP_REQUIRES_CONVERT',
      'Module synchronization cannot bootstrap or revise the complete application Blueprint safely.',
      {
        stage: 'authority',
        detectedMode: discovery.mode,
        guidance: 'Use genesis convert with the complete application or feature scope so one reviewed plan can create the full Blueprint and complete Program together.',
      },
    ));
    return statusResult(discovery, {
      diagnostics: [
        'BLUEPRINT_UPDATE_REQUIRED: the complete Blueprint and Program do not authorize Program creation by module synchronization.',
      ],
      mode: 'BLUEPRINT_UPDATE_REQUIRED',
      reconciled: false,
      status: 'blocked',
    });
  }
  let publicMode = discovery.mode;
  let authorityRecord = null;
  if (discovery.mode === 'RECONCILE_BOTH' && programReceipt.present) {
    discovery.mode = 'PROGRAM_TO_IMPLEMENTATION';
    publicMode = discovery.mode;
    context = await assembleDiscoveryContext(discovery, discovery.mode, 'sync');
    authorityRecord = discoveryRecord(
      'BLUEPRINT_PROGRAM_AUTHORITY_SELECTED',
      'Both sides changed, so status reports the accepted Program as the source for Machine realization.',
      {
        stage: 'authority',
        mode: discovery.mode,
        programReceipt: programReceipt.path,
      },
    );
  } else if (
    discovery.mode === 'IMPLEMENTATION_TO_PROGRAM'
    && programReceipt.present
  ) {
    discovery.programFrozenByBlueprint = true;
    context = await assembleDiscoveryContext(discovery, discovery.mode, 'sync');
    publicMode = 'MACHINE_ASSESSMENT';
    authorityRecord = discoveryRecord(
      'BLUEPRINT_PROGRAM_AUTHORITY_RETAINED',
      'Status reports Machine assessment; the accepted Blueprint and Program remain read-only.',
      {
        stage: 'authority',
        detectedMode: discovery.mode,
        programPath: discovery.pair.programPath,
        programReceipt: programReceipt.path,
      },
    );
  }
  discovery.discovery.push(contextDiscoveryRecord(context.capsule));
  discovery.discovery.push(modeDiscoveryRecord(discovery, 'sync', dependencyChanged));
  if (authorityRecord) discovery.discovery.push(authorityRecord);
  return statusResult(discovery, { mode: publicMode });
}

async function directPairsForPath(file, projectRoot, project, technologyStack) {
  const { modules } = project;
  const pairs = [];
  const schedule = async (inputPath) => {
    const resolved = await resolveRealizationInput({
      inputPath,
      project,
      projectRoot,
      stack: technologyStack,
    });
    pairs.push({
      inputPath: resolved.pair.programPath,
      ...resolved.pair,
      dependencyCandidate: false,
      dependencyChanged: false,
    });
  };
  const claims = ownershipClaims(project, file);
  if (claims.length > 1) ownershipConflict(file, claims);
  if (claims.length === 1) {
    await schedule(file);
    return { pairs, unowned: null };
  }
  if (file.startsWith('genesis/') && file.endsWith('.md')) {
    const module = modules.find((candidate) => candidate.programPath === file);
    if (module && isOrdinaryProgramModulePath(file)) await schedule(file);
  } else if (
    targetAdapterForPath(file)
    && !file.startsWith('.genesis/')
    && !isProgramTest(file)
  ) {
    const module = matchingTargetModule(project, file);
    if (module) {
      await schedule(file);
    } else {
      return { pairs, unowned: file };
    }
  }
  return { pairs, unowned: null };
}

async function scheduledPairForProgram({
  dependencyCandidate = false,
  dependencyChanged = false,
  programPath,
  project,
  projectRoot,
  technologyStack,
}) {
  const resolved = await resolveRealizationInput({
    inputPath: programPath,
    project,
    projectRoot,
    stack: technologyStack,
  });
  return {
    inputPath: resolved.pair.programPath,
    ...resolved.pair,
    dependencyCandidate,
    dependencyChanged,
  };
}

function nextScheduledPair(queued, processed, project) {
  const pending = [...queued.values()]
    .filter((candidate) => !processed.has(candidate.programPath))
    .sort((left, right) => left.programPath.localeCompare(right.programPath));
  const pendingPaths = new Set(pending.map((candidate) => candidate.programPath));
  return pending.find((candidate) => {
    const module = project.modules.find((entry) => (
      entry.programPath === candidate.programPath
    ));
    if (!module) return true;
    return !module.parsed.uses.some((use) => {
      const providerPath = project.program.providers.get(
        use.provider,
      )?.module.programPath;
      return providerPath && pendingPaths.has(providerPath);
    });
  }) || pending[0] || null;
}

export async function synchronizeChanged(request) {
  const projectRoot = path.resolve(request.projectRoot);
  const context = await gitContext(projectRoot);
  const baseCommit = request.base === undefined
    ? context.head
    : await resolveRevision(context, request.base);
  const changedPaths = (await changedGitPaths(context, baseCommit))
    .filter((file) => !file.startsWith('.genesis/index/'));
  const project = await readProjectIndex(projectRoot);
  const technologyStack = await readTechnologyStack(projectRoot);
  const stackContextPaths = new Set(
    technologyStack.contextFiles.map((file) => file.path),
  );
  const { modules } = project;
  const analysis = project.program;
  const queued = new Map();
  const enqueue = (pair) => {
    const existing = queued.get(pair.programPath);
    if (existing) {
      existing.dependencyCandidate = existing.dependencyCandidate
        || pair.dependencyCandidate;
      existing.dependencyChanged = existing.dependencyChanged || pair.dependencyChanged;
      return existing;
    }
    queued.set(pair.programPath, pair);
    return pair;
  };
  const coveredPaths = new Set();
  const changedPrograms = new Set();
  const unownedImplementations = [];
  for (const file of changedPaths) {
    const direct = await directPairsForPath(
      file,
      projectRoot,
      project,
      technologyStack,
    );
    if (direct.unowned && !stackContextPaths.has(file)) {
      unownedImplementations.push(direct.unowned);
    }
    for (const pair of direct.pairs) {
      enqueue(pair);
      coveredPaths.add(file);
      if (file === pair.programPath) changedPrograms.add(pair.programPath);
    }
    if (stackContextPaths.has(file)) coveredPaths.add(file);
  }
  if (unownedImplementations.length > 0) {
    throw new GenesisError(
      'BLUEPRINT_UPDATE_REQUIRED',
      'Changed Machine files introduce boundaries that are absent from the accepted Blueprint and Program.',
      {
        paths: [...new Set(unownedImplementations)].sort(),
        guidance: 'Use genesis convert with the complete feature scope to propose one reviewed update to the full Blueprint and Program.',
      },
    );
  }
  if (changedPaths.includes('genesis/types.md')) {
    const directTypeConsumers = new Set(
      modules
        .filter((candidate) => (
          candidate.target.targetFile && candidate.parsed.typeReferences.length > 0
        ))
        .map((candidate) => candidate.programPath),
    );
    const potentialTypeConsumers = transitiveConsumers(
      directTypeConsumers,
      modules,
      analysis,
    );
    for (const programPath of potentialTypeConsumers) {
      const module = modules.find((candidate) => candidate.programPath === programPath);
      if (!module?.target.targetFile) continue;
      enqueue(await scheduledPairForProgram({
        programPath,
        project,
        projectRoot,
        technologyStack,
        dependencyCandidate: true,
      }));
    }
    coveredPaths.add('genesis/types.md');
  }
  const stackChanged = changedPaths.includes(STACK_PATH);
  const changedStackContextPaths = changedPaths.filter((file) => (
    stackContextPaths.has(file)
  ));
  if (stackChanged || changedStackContextPaths.length > 0) {
    for (const module of modules.filter((candidate) => candidate.target.targetFile)) {
      const applicableContextPaths = new Set(
        technologyStackContext(
          technologyStack,
          module.environment,
        ).contextFiles.map((file) => file.path),
      );
      if (
        !stackChanged
        && !changedStackContextPaths.some((file) => applicableContextPaths.has(file))
      ) {
        continue;
      }
      enqueue(await scheduledPairForProgram({
        programPath: module.programPath,
        project,
        projectRoot,
        technologyStack,
        dependencyChanged: true,
      }));
    }
    if (stackChanged) coveredPaths.add(STACK_PATH);
    for (const contextPath of changedStackContextPaths) coveredPaths.add(contextPath);
  }
  const changedPackageManifests = new Set(
    changedPaths.filter((file) => file === 'package.json' || file.endsWith('/package.json')),
  );
  for (const module of modules) {
    if (!module.target.targetFile) continue;
    const pair = await scheduledPairForProgram({
      programPath: module.programPath,
      project,
      projectRoot,
      technologyStack,
    });
    const assetChanged = module.parsed.uses.some((use) => (
      use.provider.startsWith('asset:')
      && changedPaths.includes(use.provider.slice('asset:'.length))
    ));
    const packageContext = await nearestPackageContext(
      projectRoot,
      pair.implementationPath,
    );
    const packageManifest = packageContext
      ? toPosix(path.relative(projectRoot, packageContext.manifestPath))
      : null;
    const targetDirectory = path.posix.dirname(pair.implementationPath);
    const currentPackageDirectory = packageManifest
      ? path.posix.dirname(packageManifest)
      : null;
    const matchedPackageChanges = [...changedPackageManifests].filter((manifestPath) => {
      const changedDirectory = path.posix.dirname(manifestPath);
      const targetWithinChangedPackage = targetDirectory === changedDirectory
        || targetDirectory.startsWith(`${changedDirectory}/`)
        || changedDirectory === '.';
      if (!targetWithinChangedPackage) return false;
      if (currentPackageDirectory === null) return true;
      return changedDirectory === currentPackageDirectory
        || currentPackageDirectory === '.'
        || changedDirectory.startsWith(`${currentPackageDirectory}/`);
    });
    const packageChanged = matchedPackageChanges.length > 0;
    if (assetChanged || packageChanged) {
      enqueue({
        ...pair,
        dependencyChanged: true,
      });
      for (const use of module.parsed.uses) {
        if (use.provider.startsWith('asset:')) coveredPaths.add(use.provider.slice('asset:'.length));
      }
      for (const manifestPath of matchedPackageChanges) coveredPaths.add(manifestPath);
    }
  }
  const affected = transitiveConsumers(changedPrograms, modules, analysis);
  for (const programPath of affected) {
    const module = modules.find((candidate) => candidate.programPath === programPath);
    if (!module?.target.targetFile) continue;
    if (changedPrograms.has(programPath)) continue;
    enqueue(await scheduledPairForProgram({
      programPath,
      project,
      projectRoot,
      technologyStack,
      dependencyChanged: true,
    }));
  }
  for (const module of modules) {
    const queuedPair = queued.get(module.programPath);
    if (!queuedPair) continue;
    const dependsOnChangedProvider = module.parsed.uses.some((use) => {
      const providerPath = analysis.providers.get(use.provider)?.module.programPath;
      return (
        providerPath
        && providerPath !== module.programPath
        && affected.has(providerPath)
      );
    });
    if (dependsOnChangedProvider) queuedPair.dependencyChanged = true;
  }
  const results = [];
  const processed = new Set();
  let schedulingProject = project;
  while (true) {
    const pair = nextScheduledPair(queued, processed, schedulingProject);
    if (!pair) break;
    processed.add(pair.programPath);
    const result = await synchronize({
      projectRoot,
      inputPath: pair.inputPath,
      base: request.base,
      dependencyCandidate: pair.dependencyCandidate,
      dependencyChanged: pair.dependencyChanged,
      deslopRunner: request.deslopRunner,
      runner: request.runner,
      onEvent: request.onEvent,
      write: request.write !== false,
      operation: 'sync',
    });
    results.push(result);
    if (result.status === 'blocked') break;
    if (!result.changedFiles.includes(pair.programPath)) continue;
    const refreshedProject = request.write === false
      ? project
      : await readProjectIndex(projectRoot);
    schedulingProject = refreshedProject;
    const refreshedModules = refreshedProject.modules;
    const refreshedAnalysis = refreshedProject.program;
    const newConsumers = transitiveConsumers(
      new Set([pair.programPath]),
      refreshedModules,
      refreshedAnalysis,
    );
    for (const consumerPath of newConsumers) {
      if (consumerPath === pair.programPath || processed.has(consumerPath)) continue;
      const consumer = refreshedModules.find((module) => module.programPath === consumerPath);
      if (!consumer?.target.targetFile) continue;
      enqueue(await scheduledPairForProgram({
        programPath: consumerPath,
        project: refreshedProject,
        projectRoot,
        technologyStack,
        dependencyChanged: true,
      }));
    }
  }
  const skippedPaths = changedPaths.filter((file) => !coveredPaths.has(file));
  const overall = results.some((result) => result.status === 'blocked')
    ? 'blocked'
    : results.some((result) => result.status === 'updated')
      ? 'updated'
      : 'unchanged';
  return {
    status: overall,
    baseCommit,
    results,
    skippedPaths,
  };
}
