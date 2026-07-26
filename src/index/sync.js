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
import { prepareModuleProjection, projectionPathFor } from './check.js';
import {
  assembleContext,
  resolveRelativeInput,
  synchronizationPrompt,
} from './context.js';
import { GenesisError, asDiagnostic } from './errors.js';
import {
  applicableCheckpoint,
  changedGitPaths,
  gitContext,
  gitContextsEqual,
  writeCheckpoint,
} from './git.js';
import {
  analyzeProgramGraph,
  nearestPackageContext,
  readProgramGraph,
  transitiveConsumers,
} from './graph.js';
import { guardedInstall } from './install.js';
import { acquirePairLock } from './lock.js';
import { prepareOwnershipWrite, readModuleOwnership } from './ownership.js';
import { invokeRunner } from './runner.js';
import { readProjectIndex } from './project-index.js';
import { sourceFactsForFile } from './source.js';
import {
  resolveTechnologyStack,
  stackContextIncomplete,
} from './stack-resolution.js';
import { readTechnologyStack, STACK_PATH } from './stack.js';
import {
  checkpointSnapshot,
  currentPairSnapshot,
  gitPairSnapshot,
  pairSnapshotsEqual,
  selectMode,
  snapshotChanges,
} from './snapshot.js';
import { validateCandidateModule, validateSharedTypeEdits } from './validate.js';
import {
  ensureNoSymlink,
  isSupportedTargetPath,
  isProgramTest,
  listRegularFiles,
  pairFromInput,
  pathState,
  provideImplementationName,
  provideIsModuleExport,
  readRegularFileInside,
  relativeInside,
  sha256,
  stableJson,
  targetDetails,
  toPosix,
} from './utils.js';

const SYNCHRONIZATION_RUN_STATE_VERSION = 1;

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
    && Array.isArray(value.diagnostics)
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
      diagnostics: [],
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
  return /\.(?:cjs|html|js|mjs|vue)$/u.test(file);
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
  await ensureNoSymlink(projectRoot, selectedPath);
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
  const project = await readProjectIndex(projectRoot);
  if (selectedProgram) {
    const mechanicalPair = pairFromInput(projectRoot, selectedPath);
    const claims = ownershipClaims(project, mechanicalPair.implementationPath);
    if (
      claims.length > 1
      || (
        claims.length === 1
        && (
          claims[0].genesisFile !== mechanicalPair.programPath
          || claims[0].role !== 'primary'
        )
      )
    ) {
      ownershipConflict(
        mechanicalPair.implementationPath,
        claims,
        mechanicalPair.programPath,
      );
    }
    return {
      pair: mechanicalPair,
      selectedPath,
      resolution: discoveryRecord(
        'PROGRAM_MODULE_SELECTED',
        `Selected Genesis module ${mechanicalPair.programPath}.`,
        {
          stage: 'ownership',
          inputPath: selectedPath,
          programPath: mechanicalPair.programPath,
        },
      ),
    };
  }

  const claims = ownershipClaims(project, selectedPath);
  if (claims.length > 1) ownershipConflict(selectedPath, claims);
  if (claims.length === 1) {
    const [claim] = claims;
    if (claim.role === 'auxiliary') {
      throw new GenesisError(
        'IMPLEMENTATION_OWNED_AS_AUXILIARY',
        `Implementation is private auxiliary state owned by ${claim.genesisFile}: ${selectedPath}`,
        {
          inputPath: selectedPath,
          ownerGenesisFile: claim.genesisFile,
          ownershipManifest: claim.manifestPath,
          role: claim.role,
          guidance: `Run genesis sync ${claim.genesisFile}.`,
        },
      );
    }
    return {
      pair: pairFromInput(projectRoot, claim.genesisFile),
      selectedPath,
      resolution: discoveryRecord(
        'IMPLEMENTATION_OWNER_RESOLVED',
        `Resolved implementation primary ${selectedPath} to ${claim.genesisFile}.`,
        {
          stage: 'ownership',
          inputPath: selectedPath,
          programPath: claim.genesisFile,
          ownershipManifest: claim.manifestPath,
        },
      ),
    };
  }

  const mechanicalPair = pairFromInput(projectRoot, selectedPath);
  const existingModule = matchingTargetModule(project, selectedPath);
  if (existingModule) {
    return {
      pair: pairFromInput(projectRoot, existingModule.programPath),
      selectedPath,
      resolution: discoveryRecord(
        'INCOMPLETE_MODULE_RESOLVED',
        `Resolved ${selectedPath} through its existing Genesis counterpart despite missing ownership.`,
        {
          stage: 'ownership',
          inputPath: selectedPath,
          programPath: existingModule.programPath,
          missingOwnership: true,
        },
      ),
    };
  }

  const containingModules = modulesWhoseAuxiliaryRootContains(project, selectedPath);
  if (containingModules.length > 0) {
    throw new GenesisError(
      'SINGLE_FILE_CONVERSION_REQUIRED',
      `Unowned implementation lies within an existing module's private auxiliary root: ${selectedPath}`,
      {
        inputPath: selectedPath,
        possibleOwners: containingModules.map((module) => module.programPath).sort(),
        guidance: 'Synchronize the owning module or use genesis convert to review ownership.',
      },
    );
  }

  if (operation !== 'import') {
    throw new GenesisError(
      'UNOWNED_IMPLEMENTATION',
      `Implementation has no established Genesis module: ${selectedPath}`,
      {
        inputPath: selectedPath,
        mechanicalProgramPath: mechanicalPair.programPath,
        guidance: `Run genesis import ${selectedPath} to declare a new module, or use genesis convert.`,
      },
    );
  }

  await assertClosedSingleFileImport(projectRoot, mechanicalPair, project);
  return {
    pair: mechanicalPair,
    selectedPath,
    explicitModuleImport: true,
    resolution: discoveryRecord(
      'EXPLICIT_MODULE_IMPORT',
      `Explicitly importing ${selectedPath} as a new Genesis module.`,
      {
        stage: 'ownership',
        inputPath: selectedPath,
        programPath: mechanicalPair.programPath,
      },
    ),
  };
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
  const current = await currentPairSnapshot(projectRoot, pair);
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
  const changes = snapshotChanges(baseline, current);
  const gitBaseline = await gitPairSnapshot(context, context.head, pair);
  const gitChanges = snapshotChanges(gitBaseline, current);
  const mode = selectMode(
    baseline,
    current,
    changes,
    Boolean(request.dependencyChanged),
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
      `Selected the ${pair.target.kind} translator for ${pair.target.extension}.`,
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
  if (mode === 'CREATE_IMPLEMENTATION' || mode === 'PROGRAM_TO_IMPLEMENTATION') {
    return {
      allowedPaths: [pair.implementationPath, ...ownedAuxiliaryPaths],
      allowedPrefixes: [pair.auxiliaryRoot],
    };
  }
  if (mode === 'CREATE_PROGRAM' || mode === 'IMPLEMENTATION_TO_PROGRAM') {
    return { allowedPaths: [pair.programPath, 'genesis/types.md'], allowedPrefixes: [] };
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
    };
  }
  return { allowedPaths: [], allowedPrefixes: [] };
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
  const result = {
    status: report.status,
    mode: discovery.mode,
    pair: discovery.pair,
    baselineKind: discovery.baselineKind,
    gitChanges: discovery.gitChanges,
    acceptedChanges: discovery.changes,
    discovery: discovery.discovery,
    diff: '',
    changedFiles: [],
    applied: false,
    checkpointed: false,
    report,
  };
  if (discovery.baseCommit) result.baseCommit = discovery.baseCommit;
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

async function materializeGeneratedWrite(root, generated) {
  const absolute = path.join(root, generated.relative);
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, generated.content);
  await chmod(absolute, generated.mode ?? 0o644);
}

async function currentCandidateWrites(candidateRoot, boundary) {
  const paths = new Set(boundary.allowedPaths);
  for (const prefix of boundary.allowedPrefixes) {
    for (const entry of await listRegularFiles(candidateRoot, prefix)) {
      if (!entry.symlink && !entry.special) paths.add(entry.path);
    }
  }
  const values = [];
  let totalBytes = 0;
  const maximumBytes = 16 * 1024 * 1024;
  for (const file of [...paths].sort()) {
    let source;
    try {
      source = await readRegularFileInside(
        candidateRoot,
        file,
        'INVALID_IMPLEMENTATION',
        maximumBytes,
      );
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') continue;
      throw error;
    }
    totalBytes += source.length;
    if (totalBytes > maximumBytes) {
      throw new GenesisError(
        'SYNCHRONIZATION_CONTEXT_TOO_LARGE',
        'The rejected candidate exceeds the bounded embedded-source limit.',
        { maximumBytes, observedBytes: totalBytes },
      );
    }
    values.push({ path: file, source: source.toString('utf8') });
  }
  return values;
}

async function moduleCheckpoint(
  discovery,
  snapshot,
  capsuleHash = null,
  dependencyHash = null,
) {
  return writeCheckpoint(discovery.context, discovery.pair.programPath, {
    head: discovery.context.head,
    branch: discovery.context.branch,
    pair: discovery.pair,
    snapshot,
    contextHash: capsuleHash,
    dependencyHash,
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
  );
  return { checkpoint, installed: beforeCheckpoint };
}

export async function synchronize(request) {
  const normalized = {
    ...request,
    operation: request.operation || 'sync',
    dependencyChanged: request.dependencyChanged || false,
    write: request.write !== false,
  };
  if (!['sync', 'import', 'compile'].includes(normalized.operation)) {
    throw new GenesisError('INVALID_OPERATION', `Unsupported synchronization operation: ${normalized.operation}`, {
      operation: normalized.operation,
    });
  }
  const initial = await discover(normalized);
  if (normalized.write) {
    await resolveTechnologyStack({
      projectRoot: normalized.projectRoot,
      operation: normalized.operation,
      runner: normalized.runner,
      onEvent: normalized.onEvent,
      write: true,
    });
  }
  const lock = await acquirePairLock(initial.context, initial.pair.programPath);
  let candidate = null;
  let cancellationSignal = null;
  let preserveCandidate = false;
  try {
    const discovery = await discover(normalized);
    await lock.assertOwned();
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
    if (discovery.mode === 'NO_CHANGE') {
      const noChangeBoundary = allowedBoundary(
        'NO_CHANGE',
        discovery.pair,
        normalized.operation,
        discovery.current,
      );
      ({
        capsule: noChangeContext,
        candidateInputs: noChangeInputs,
      } = await assembleContext({
        projectRoot: discovery.projectRoot,
        pair: discovery.pair,
        mode: 'NO_CHANGE',
        baseline: discovery.baseline,
        current: discovery.current,
        allowedPaths: noChangeBoundary.allowedPaths,
        allowedPrefixes: noChangeBoundary.allowedPrefixes,
      }));
      if (
        normalized.base === undefined
        && discovery.checkpoint.applicable
        && discovery.checkpoint.module?.dependencyHash
        && discovery.checkpoint.module.dependencyHash !== noChangeContext.dependencyHash
      ) {
        discovery.mode = 'PROGRAM_TO_IMPLEMENTATION';
        retainedDependencyChanged = true;
        enforceOperationDirection(normalized.operation, discovery.mode);
        discovery.discovery.push(discoveryRecord(
          'DEPENDENCY_CHANGED',
          'A retained dependency changed since the accepted checkpoint.',
          {
            stage: 'dependency-change',
            previous: discovery.checkpoint.module.dependencyHash,
            current: noChangeContext.dependencyHash,
          },
        ));
      }
      if (discovery.mode === 'NO_CHANGE') {
        discovery.discovery.push(contextDiscoveryRecord(noChangeContext));
        discovery.discovery.push(modeDiscoveryRecord(
          discovery,
          normalized.operation,
          false,
        ));
        await emitPendingDiscovery();
      }
    }
    if (discovery.mode === 'NO_CHANGE') {
      const parsed = await validateCandidateModule(discovery.projectRoot, discovery.pair, {
        ownedAuxiliaryPaths: Object.keys(discovery.current.auxiliaries || {}),
      });
      const projection = await prepareModuleProjection(
        discovery.projectRoot,
        discovery.projectRoot,
        discovery.pair.programPath,
      );
      const ownership = await prepareOwnershipWrite({
        projectRoot: discovery.projectRoot,
        sourceRoot: discovery.projectRoot,
        pair: discovery.pair,
      });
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
      const expectedNoChangeSnapshot = noChangeExpectedSnapshot(
        discovery.current,
        commandWrite,
      );
      let diff = '';
      if (projection.changed || ownership.changed || commandWrite) {
        candidate = await createCandidate(
          discovery.projectRoot,
          noChangeContext,
          noChangeInputs,
        );
        if (projection.changed) {
          await materializeGeneratedWrite(candidate.workspaceRoot, {
            ...projection,
            mode: 0o644,
          });
        }
        if (ownership.changed) {
          await materializeGeneratedWrite(candidate.workspaceRoot, ownership);
        }
        if (commandWrite) {
          await materializeGeneratedWrite(candidate.workspaceRoot, commandWrite);
        }
        diff = await candidateDiff(candidate);
      }
      let finalized = null;
      if (normalized.write && (projection?.changed || ownership.changed || commandWrite)) {
        finalized = await guardedInstall({
          projectRoot: discovery.projectRoot,
          candidateRoot: discovery.projectRoot,
          pair: discovery.pair,
          changedFiles: [],
          expectedSnapshot: discovery.current,
          expectedSharedType: null,
          generatedWrites: [projection, ownership, commandWrite].filter(Boolean),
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
      const report = noChangeReport('NO_CHANGE', [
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

    const boundary = allowedBoundary(
      discovery.mode,
      discovery.pair,
      normalized.operation,
      discovery.current,
    );
    const sharedTypeExpected = boundary.allowedPaths.includes('genesis/types.md')
      ? await pathState(path.join(discovery.projectRoot, 'genesis/types.md'))
      : null;
    const projectionExpected = await pathState(path.join(
      discovery.projectRoot,
      projectionPathFor(discovery.pair.programPath),
    ));
    const { capsule, compilerAssets, candidateInputs } = await assembleContext({
      projectRoot: discovery.projectRoot,
      pair: discovery.pair,
      mode: discovery.mode,
      baseline: discovery.baseline,
      current: discovery.current,
      allowedPaths: boundary.allowedPaths,
      allowedPrefixes: boundary.allowedPrefixes,
      explicitModuleImport: discovery.explicitModuleImport,
    });
    discovery.discovery.push(contextDiscoveryRecord(capsule));
    discovery.discovery.push(modeDiscoveryRecord(
      discovery,
      normalized.operation,
      Boolean(normalized.dependencyChanged) || retainedDependencyChanged,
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
    const retryDiagnostics = [...synchronizationRun.state.diagnostics];
    const synchronizationState = () => ({
      schemaVersion: SYNCHRONIZATION_RUN_STATE_VERSION,
      contextHash: capsule.contextHash,
      mode: discovery.mode,
      operation: normalized.operation,
      sessionId,
      diagnostics: retryDiagnostics.slice(-10),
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
      while (true) {
        const rejectedCandidate = retryDiagnostics.length > 0
          ? await currentCandidateWrites(candidate.workspaceRoot, boundary)
          : [];
        const prompt = synchronizationPrompt(
          capsule,
          compilerAssets,
          discovery.pair.targetKind,
          retryDiagnostics,
          rejectedCandidate,
        );
        try {
          report = await invokeRunner(normalized.runner, {
            artifactDirectory: path.join(synchronizationRun.directory, 'artifacts'),
            workspaceRoot: candidate.workspaceRoot,
            prompt,
            mode: discovery.mode,
            allowedPaths: boundary.allowedPaths,
            allowedPathPrefixes: boundary.allowedPrefixes,
            persistent: true,
            sessionId,
            onEvent: runnerEvent,
          });
          sessionId = report.runner?.sessionId || sessionId;
          await writeSynchronizationRunState(
            synchronizationRun.directory,
            synchronizationState(),
          );
          break;
        } catch (error) {
          sessionId = error?.details?.sessionId || sessionId;
          const diagnostic = asDiagnostic(error);
          if (
            stableJson(retryDiagnostics.at(-1) || null)
            !== stableJson(diagnostic)
          ) retryDiagnostics.push(diagnostic);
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
          const result = resultBase(discovery, report);
          if (stackContextIncomplete(report.summary, report.diagnostics)) {
            const stackResolution = await resolveTechnologyStack({
              projectRoot: discovery.projectRoot,
              operation: normalized.operation,
              runner: normalized.runner,
              onEvent: normalized.onEvent,
              reasons: [
                report.summary,
                ...(report.diagnostics || []),
              ].filter(Boolean),
              force: true,
              write: normalized.write,
            });
            result.stackResolution = {
              applied: stackResolution.applied,
              changedFiles: stackResolution.changedFiles,
              sourceHash: stackResolution.stack.sourceHash,
            };
            result.guidance = normalized.write
              ? 'The durable stack was enriched. Run the same synchronization command again.'
              : 'Review the proposed stack resolution and rerun without --dry-run to install it.';
          }
          return result;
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
        validateModeWrites(
          discovery.mode,
          discovery.pair,
          writes.changed,
          report,
          Object.keys(discovery.current.auxiliaries || {}),
        );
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
        break;
      } catch (error) {
        const diagnostic = asDiagnostic(error);
        if (
          stableJson(retryDiagnostics.at(-1) || null)
          !== stableJson(diagnostic)
        ) retryDiagnostics.push(diagnostic);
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
    let commandWrite = null;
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
        if (boundary.allowedPaths.includes(discovery.pair.implementationPath)) {
          await chmod(candidateImplementation, 0o755);
          if (!writes.changed.includes(discovery.pair.implementationPath)) {
            writes.changed.push(discovery.pair.implementationPath);
            writes.changed.sort();
          }
        } else {
          await chmod(candidateImplementation, 0o755);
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
    const projection = await prepareModuleProjection(
      discovery.projectRoot,
      candidate.workspaceRoot,
      discovery.pair.programPath,
    );
    projection.expectedState = projectionExpected;
    if (projection.changed) {
      await materializeGeneratedWrite(candidate.workspaceRoot, {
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
      preserveExistingAuxiliaries:
        acceptedAuxiliaryPolicy.preserveExistingAuxiliaries,
    });
    if (ownership.changed) {
      await materializeGeneratedWrite(candidate.workspaceRoot, ownership);
    }
    const diff = await candidateDiff(candidate);
    const result = resultBase(discovery, report);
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
      generatedWrites: [projection, ownership, commandWrite].filter(Boolean),
      onPrepared: normalized.onInstallPrepared,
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
        await readModuleOwnership(discovery.projectRoot, discovery.pair.programPath);
        const installed = await currentPairSnapshot(
          discovery.projectRoot,
          discovery.pair,
        );
        const postBoundary = allowedBoundary(
          'NO_CHANGE',
          discovery.pair,
          normalized.operation,
          installed,
        );
        const { capsule: postContext } = await assembleContext({
          projectRoot: discovery.projectRoot,
          pair: discovery.pair,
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
        );
        return { checkpoint, installed };
      },
    });
    result.applied = writes.changed.length > 0
      || projection.changed
      || ownership.changed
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

export async function status(request) {
  const discovery = await discover({ ...request, dependencyChanged: false, operation: 'sync' });
  const boundary = allowedBoundary(
    discovery.mode,
    discovery.pair,
    'sync',
    discovery.current,
  );
  const { capsule } = await assembleContext({
    projectRoot: discovery.projectRoot,
    pair: discovery.pair,
    mode: discovery.mode,
    baseline: discovery.baseline,
    current: discovery.current,
    allowedPaths: boundary.allowedPaths,
    allowedPrefixes: boundary.allowedPrefixes,
  });
  discovery.discovery.push(contextDiscoveryRecord(capsule));
  let dependencyChanged = false;
  if (
    request.base === undefined
    && discovery.mode === 'NO_CHANGE'
    && discovery.checkpoint.applicable
    && discovery.checkpoint.module?.dependencyHash
    && discovery.checkpoint.module.dependencyHash !== capsule.dependencyHash
  ) {
    discovery.mode = 'PROGRAM_TO_IMPLEMENTATION';
    dependencyChanged = true;
    discovery.discovery.push(discoveryRecord(
      'DEPENDENCY_CHANGED',
      'A retained dependency changed since the accepted checkpoint.',
      {
        stage: 'dependency-change',
        previous: discovery.checkpoint.module.dependencyHash,
        current: capsule.dependencyHash,
      },
    ));
  }
  discovery.discovery.push(modeDiscoveryRecord(discovery, 'sync', dependencyChanged));
  const result = {
    status: discovery.mode === 'NO_CHANGE' ? 'synchronized' : 'pending',
    reconciled: discovery.mode === 'NO_CHANGE',
    mode: discovery.mode,
    pair: discovery.pair,
    baselineKind: discovery.baselineKind,
    gitChanges: discovery.gitChanges,
    acceptedChanges: discovery.changes,
    discovery: discovery.discovery,
  };
  if (discovery.baseCommit) result.baseCommit = discovery.baseCommit;
  if (discovery.checkpoint.raw) result.checkpoint = discovery.checkpoint.raw;
  return result;
}

function directPairsForPath(file, project) {
  const { modules } = project;
  const pairs = [];
  const claims = ownershipClaims(project, file);
  if (claims.length > 1) ownershipConflict(file, claims);
  if (claims.length === 1) {
    const owner = modules.find((module) => module.programPath === claims[0].genesisFile);
    if (!owner?.target.targetFile) ownershipConflict(file, claims);
    pairs.push({
      inputPath: owner.programPath,
      programPath: owner.programPath,
      implementationPath: owner.target.targetFile,
      dependencyChanged: false,
    });
    return { pairs, unowned: null };
  }
  if (file.startsWith('genesis/') && file.endsWith('.md')) {
    const target = targetDetails(file);
    if (target.targetFile) pairs.push({
      inputPath: file,
      programPath: file,
      implementationPath: target.targetFile,
      dependencyChanged: false,
    });
  } else if (
    isSupportedTargetPath(file)
    && !file.startsWith('.genesis/')
    && !isProgramTest(file)
  ) {
    const module = matchingTargetModule(project, file);
    if (module) {
      pairs.push({
        inputPath: module.programPath,
        programPath: module.programPath,
        implementationPath: module.target.targetFile,
        dependencyChanged: false,
      });
    } else {
      return { pairs, unowned: file };
    }
  }
  return { pairs, unowned: null };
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
    const direct = directPairsForPath(file, project);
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
      'UNOWNED_IMPLEMENTATION',
      'Changed implementation files have no established Genesis modules.',
      {
        paths: [...new Set(unownedImplementations)].sort(),
        guidance: 'Import each intentional standalone module explicitly or use genesis convert.',
      },
    );
  }
  if (changedPaths.includes('genesis/types.md')) {
    for (const module of modules.filter((candidate) => (
      candidate.target.targetFile && candidate.parsed.typeReferences.length > 0
    ))) {
      enqueue({
        inputPath: module.programPath,
        programPath: module.programPath,
        implementationPath: module.target.targetFile,
        dependencyChanged: true,
      });
    }
    coveredPaths.add('genesis/types.md');
  }
  const sharedStackContextChanged = changedPaths.includes(STACK_PATH)
    || changedPaths.some((file) => stackContextPaths.has(file));
  if (sharedStackContextChanged) {
    for (const module of modules.filter((candidate) => candidate.target.targetFile)) {
      enqueue({
        inputPath: module.programPath,
        programPath: module.programPath,
        implementationPath: module.target.targetFile,
        dependencyChanged: true,
      });
    }
    if (changedPaths.includes(STACK_PATH)) coveredPaths.add(STACK_PATH);
    for (const contextPath of stackContextPaths) {
      if (changedPaths.includes(contextPath)) coveredPaths.add(contextPath);
    }
  }
  const changedPackageManifests = new Set(
    changedPaths.filter((file) => file === 'package.json' || file.endsWith('/package.json')),
  );
  for (const module of modules) {
    const assetChanged = module.parsed.uses.some((use) => (
      use.provider.startsWith('asset:')
      && changedPaths.includes(use.provider.slice('asset:'.length))
    ));
    const packageContext = module.target.targetFile
      ? await nearestPackageContext(projectRoot, module.target.targetFile)
      : null;
    const packageManifest = packageContext
      ? toPosix(path.relative(projectRoot, packageContext.manifestPath))
      : null;
    const targetDirectory = path.posix.dirname(module.target.targetFile || '');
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
    if ((assetChanged || packageChanged) && module.target.targetFile) {
      enqueue({
        inputPath: module.programPath,
        programPath: module.programPath,
        implementationPath: module.target.targetFile,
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
    enqueue({
      inputPath: programPath,
      programPath,
      implementationPath: module.target.targetFile,
      dependencyChanged: true,
    });
  }
  for (const module of modules) {
    const queuedPair = queued.get(module.programPath);
    if (!queuedPair) continue;
    const dependsOnChangedProvider = module.parsed.uses.some((use) => {
      if (!use.provider.startsWith('@/')) return false;
      const providerPath = `genesis/${use.provider.slice(2).split('#')[0]}`;
      return providerPath !== module.programPath && affected.has(providerPath);
    });
    if (dependsOnChangedProvider) queuedPair.dependencyChanged = true;
  }
  const results = [];
  const processed = new Set();
  while (true) {
    const pair = [...queued.values()]
      .filter((candidate) => !processed.has(candidate.programPath))
      .sort((left, right) => left.programPath.localeCompare(right.programPath))[0];
    if (!pair) break;
    processed.add(pair.programPath);
    const result = await synchronize({
      projectRoot,
      inputPath: pair.inputPath,
      base: request.base,
      dependencyChanged: pair.dependencyChanged,
      runner: request.runner,
      onEvent: request.onEvent,
      write: request.write !== false,
      operation: 'sync',
    });
    results.push(result);
    if (result.status === 'blocked') break;
    if (!result.changedFiles.includes(pair.programPath)) continue;
    const refreshedModules = request.write === false
      ? modules
      : await readProgramGraph(projectRoot);
    const refreshedAnalysis = request.write === false
      ? analysis
      : await analyzeProgramGraph(projectRoot, refreshedModules);
    const newConsumers = transitiveConsumers(
      new Set([pair.programPath]),
      refreshedModules,
      refreshedAnalysis,
    );
    for (const consumerPath of newConsumers) {
      if (consumerPath === pair.programPath || processed.has(consumerPath)) continue;
      const consumer = refreshedModules.find((module) => module.programPath === consumerPath);
      if (!consumer?.target.targetFile) continue;
      enqueue({
        inputPath: consumerPath,
        programPath: consumerPath,
        implementationPath: consumer.target.targetFile,
        dependencyChanged: true,
      });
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
