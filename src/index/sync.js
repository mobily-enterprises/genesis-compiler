import {
  chmod,
  mkdir,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import {
  assertCandidateInputsCurrent,
  createCandidate,
  candidateDiff,
  inspectCandidateWrites,
  removeCandidate,
} from './candidate.js';
import { prepareModuleProjection, projectionPathFor } from './check.js';
import { assembleContext, synchronizationPrompt } from './context.js';
import { GenesisError, asDiagnostic } from './errors.js';
import {
  applicableCheckpoint,
  changedGitPaths,
  gitContext,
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
  pairFromInput,
  listRegularFiles,
  pathState,
  readRegularFileInside,
  relativeInside,
  targetDetails,
  toPosix,
} from './utils.js';

const repairableCodes = new Set([
  'INVALID_IMPLEMENTATION',
  'INVALID_PROGRAM',
  'IMPLEMENTATION_MODE_MISMATCH',
  'PAIR_SURFACE_MISMATCH',
  'UNSUPPORTED_VUE_SCRIPT',
]);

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
  if (
    observed.repositoryRoot !== discovery.context.repositoryRoot
    || observed.subtree !== discovery.context.subtree
    || observed.gitDirectory !== discovery.context.gitDirectory
    || observed.head !== discovery.context.head
    || observed.branch !== discovery.context.branch
  ) {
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

async function discover(request) {
  const projectRoot = path.resolve(request.projectRoot);
  const context = await gitContext(projectRoot);
  const pair = pairFromInput(projectRoot, request.inputPath);
  const selectedPath = relativeInside(projectRoot, request.inputPath);
  if (request.operation === 'import' && selectedPath !== pair.implementationPath) {
    throw new GenesisError(
      'OPERATION_DIRECTION_MISMATCH',
      `Import requires an implementation path, but received ${selectedPath}.`,
      { operation: request.operation, inputPath: selectedPath, requiredSide: 'implementation' },
    );
  }
  if (request.operation === 'compile' && selectedPath !== pair.programPath) {
    throw new GenesisError(
      'OPERATION_DIRECTION_MISMATCH',
      `Compile requires a Program path, but received ${selectedPath}.`,
      { operation: request.operation, inputPath: selectedPath, requiredSide: 'program' },
    );
  }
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

function allowedBoundary(mode, pair, operation = 'sync') {
  if (mode === 'CREATE_IMPLEMENTATION' || mode === 'PROGRAM_TO_IMPLEMENTATION') {
    return { allowedPaths: [pair.implementationPath], allowedPrefixes: [pair.auxiliaryRoot] };
  }
  if (mode === 'CREATE_PROGRAM' || mode === 'IMPLEMENTATION_TO_PROGRAM') {
    return { allowedPaths: [pair.programPath, 'genesis/types.md'], allowedPrefixes: [] };
  }
  if (mode === 'RECONCILE_BOTH') {
    enforceOperationDirection(operation, mode);
    return {
      allowedPaths: [pair.programPath, pair.implementationPath, 'genesis/types.md'],
      allowedPrefixes: [pair.auxiliaryRoot],
    };
  }
  return { allowedPaths: [], allowedPrefixes: [] };
}

function validateModeWrites(mode, pair, changedFiles, report) {
  if (report.status === 'unchanged' && changedFiles.length === 0) return;
  const programChanged = changedFiles.includes(pair.programPath)
    || changedFiles.includes('genesis/types.md');
  const implementationChanged = changedFiles.includes(pair.implementationPath)
    || changedFiles.some((file) => file.startsWith(pair.auxiliaryRoot));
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
      mode: commandWrite.mode,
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
  await validateCandidateModule(discovery.projectRoot, discovery.pair);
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
  const boundary = allowedBoundary('NO_CHANGE', discovery.pair, operation);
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
  const lock = await acquirePairLock(initial.context, initial.pair.programPath);
  let candidate = null;
  let cancellationSignal = null;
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
      const parsed = await validateCandidateModule(discovery.projectRoot, discovery.pair);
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
    });
    discovery.discovery.push(contextDiscoveryRecord(capsule));
    discovery.discovery.push(modeDiscoveryRecord(
      discovery,
      normalized.operation,
      Boolean(normalized.dependencyChanged) || retainedDependencyChanged,
    ));
    await emitPendingDiscovery();
    candidate = await createCandidate(
      discovery.projectRoot,
      capsule,
      candidateInputs,
    );
    let report;
    let writes;
    let candidateParsed;
    const retryDiagnostics = [];
    for (let attempt = 1; attempt <= 3; attempt += 1) {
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
      report = await invokeRunner(normalized.runner, {
        workspaceRoot: candidate.workspaceRoot,
        prompt,
        mode: discovery.mode,
        allowedPaths: boundary.allowedPaths,
        allowedPathPrefixes: boundary.allowedPrefixes,
        onEvent: normalized.onEvent,
      });
      await lock.assertOwned();
      try {
        writes = await inspectCandidateWrites(
          candidate,
          boundary.allowedPaths,
          boundary.allowedPrefixes,
        );
        if (report.status === 'blocked') {
          if (writes.changed.length) {
            throw new GenesisError(
              'IMPLEMENTATION_MODE_MISMATCH',
              'A blocked candidate must not retain file changes.',
              { changedFiles: writes.changed },
            );
          }
          const result = resultBase(discovery, report);
          return result;
        }
        if (writes.changed.includes('genesis/types.md')) {
          await validateSharedTypeEdits(
            discovery.projectRoot,
            candidate.workspaceRoot,
            discovery.pair,
          );
        }
        candidateParsed = await validateCandidateModule(candidate.workspaceRoot, discovery.pair);
        validateModeWrites(
          discovery.mode,
          discovery.pair,
          writes.changed,
          report,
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
        if (!repairableCodes.has(error?.code) || attempt === 3) throw error;
        retryDiagnostics.push(asDiagnostic(error));
        await emit(normalized.onEvent, {
          type: 'repair',
          attempt: attempt + 1,
          diagnostic: asDiagnostic(error),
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
        await validateCandidateModule(discovery.projectRoot, discovery.pair);
        await readModuleOwnership(discovery.projectRoot, discovery.pair.programPath);
        const installed = await currentPairSnapshot(
          discovery.projectRoot,
          discovery.pair,
        );
        const postBoundary = allowedBoundary(
          'NO_CHANGE',
          discovery.pair,
          normalized.operation,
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
    if (
      error?.code === 'PROCESS_CANCELLED'
      && (error?.details?.signal === 'SIGINT' || error?.details?.signal === 'SIGTERM')
    ) {
      cancellationSignal = error.details.signal;
    }
    throw error;
  } finally {
    try {
      if (candidate) await removeCandidate(candidate).catch(() => {});
      await lock.release();
    } finally {
      if (cancellationSignal) process.kill(process.pid, cancellationSignal);
    }
  }
}

export async function status(request) {
  const discovery = await discover({ ...request, dependencyChanged: false, operation: 'sync' });
  const boundary = allowedBoundary(discovery.mode, discovery.pair, 'sync');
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

function directPairsForPath(file, modules) {
  const ownsAuxiliary = (module) => {
    if (module.ownership) {
      return module.ownership.files.some((entry) => (
        entry.role === 'auxiliary' && entry.path === file
      ));
    }
    return module.target.auxiliaryRoot && file.startsWith(module.target.auxiliaryRoot);
  };
  const pairs = [];
  if (file.startsWith('genesis/') && file.endsWith('.md')) {
    const target = targetDetails(file);
    if (target.targetFile) pairs.push({
      inputPath: file,
      programPath: file,
      implementationPath: target.targetFile,
      dependencyChanged: false,
    });
  } else if (
    /\.(?:js|mjs|vue|html)$/.test(file)
    && !file.startsWith('.genesis/')
    && !modules.some(ownsAuxiliary)
  ) {
    const module = modules.find((candidate) => candidate.target.targetFile === file);
    pairs.push({
      inputPath: file,
      programPath: module?.programPath || `genesis/${file}.md`,
      implementationPath: file,
      dependencyChanged: false,
    });
  }
  for (const module of modules) {
    if (ownsAuxiliary(module)) {
      pairs.push({
        inputPath: module.programPath,
        programPath: module.programPath,
        implementationPath: module.target.targetFile,
        dependencyChanged: false,
      });
    }
  }
  return pairs;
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
  for (const file of changedPaths) {
    for (const pair of directPairsForPath(file, modules)) {
      enqueue(pair);
      coveredPaths.add(file);
      if (file === pair.programPath) changedPrograms.add(pair.programPath);
    }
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
