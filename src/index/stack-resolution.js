import { randomBytes } from 'node:crypto';
import {
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { readInstalledAsset } from './assets.js';
import {
  assertCandidateInputsCurrent,
  candidateDiff,
  createCandidate,
  inspectCandidateWrites,
  removeCandidate,
} from './candidate.js';
import { GenesisError, asDiagnostic } from './errors.js';
import {
  gitContext,
  gitContextsEqual,
} from './git.js';
import { guardedInstall } from './install.js';
import { gitVisibleFileStates } from './initialization-tree.js';
import { acquirePairLock } from './lock.js';
import { invokeRunner } from './runner.js';
import {
  assertSuppliedStackUnchanged,
  buildStackProjection,
  readTechnologyStack,
  STACK_PATH,
  STACK_PROJECTION_PATH,
  stackDecidedSection,
  technologyStackContext,
  technologyStackNeedsResolution,
} from './stack.js';
import {
  pathState,
  sha256,
  stableJson,
  SUPPORTED_TARGET_EXTENSIONS,
} from './utils.js';

const STACK_RESOLUTION_MODE = 'RESOLVE_STACK';
const STACK_RESOLUTION_LOCK = 'genesis/stack.md';
const PENDING_RESOLUTION_VERSION = 1;
const PENDING_RESOLUTION_FILE = 'pending.json';
const MAXIMUM_ATTEMPTS = 3;
const REPAIRABLE_RESOLUTION_CODES = new Set([
  'CODEX_RESULT_INVALID',
  'CODEX_RESULT_MISSING',
  'STACK_COMMANDS_INVALID',
  'STACK_COMPONENTS_CHANGED',
  'STACK_COMPOSITION_INVALID',
  'STACK_CONTEXT_CHANGED',
  'STACK_CONTEXT_INVALID',
  'STACK_CONTEXT_MISSING',
  'STACK_ENVIRONMENT_CHANGED',
  'STACK_INVALID',
  'STACK_PROVIDED_CHANGED',
  'STACK_RESOLUTION_INVALID',
]);

function syntheticPair(projectRoot) {
  return {
    projectRoot,
    programPath: 'genesis/.stack-resolution.js.md',
    implementationPath: '.stack-resolution.js',
    auxiliaryRoot: '.stack-resolution/',
    targetKind: 'stack-resolution',
  };
}

async function emit(onEvent, code, message, details = {}) {
  if (!onEvent) return;
  await onEvent({
    type: 'genesis.stack',
    code,
    message,
    details,
  });
}

function stackIncompleteText(values) {
  return values
    .flatMap((value) => (
      Array.isArray(value)
        ? value
        : value === undefined || value === null
          ? []
          : [value]
    ))
    .map((value) => (
      typeof value === 'string' ? value : JSON.stringify(value)
    ))
    .find((value) => value.includes('STACK_CONTEXT_INCOMPLETE')) || null;
}

export function stackContextIncomplete(...values) {
  return stackIncompleteText(values) !== null;
}

function stackResolutionInput(file) {
  return file === STACK_PATH
    || (!file.startsWith('.genesis/') && !file.startsWith('.git/'));
}

function statesHash(states) {
  return sha256(stableJson([...states.entries()]));
}

async function resolutionInputs(projectRoot, ignoredPaths = []) {
  const ignored = new Set(ignoredPaths);
  const states = await gitVisibleFileStates(projectRoot, {
    includePath: (file) => stackResolutionInput(file) && !ignored.has(file),
  });
  const readOnlyStates = new Map(
    [...states].filter(([file]) => file !== STACK_PATH),
  );
  return {
    inputHash: statesHash(states),
    inputPaths: [...states.keys()],
    readOnlyHash: statesHash(readOnlyStates),
  };
}

async function assertResolutionInputsCurrent(
  projectRoot,
  expectedReadOnlyHash,
  ignoredPaths = [],
) {
  const observed = await resolutionInputs(projectRoot, ignoredPaths);
  if (observed.readOnlyHash !== expectedReadOnlyHash) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'A Git-visible project input was added, removed, or changed during stack resolution.',
      {
        expectedReadOnlyHash,
        observedReadOnlyHash: observed.readOnlyHash,
      },
    );
  }
}

function resolutionDirectory(context, identity) {
  return path.join(
    context.gitDirectory,
    'genesis',
    'stack-resolution',
    identity.slice('sha256:'.length, 'sha256:'.length + 24),
  );
}

function resolutionIdentity({
  inputHash,
  operation,
  reasons,
  sourceHash,
}) {
  return sha256(stableJson({
    inputHash,
    operation,
    reasons,
    sourceHash,
  }));
}

function pendingResolutionPath(context) {
  return path.join(
    context.gitDirectory,
    'genesis',
    'stack-resolution',
    PENDING_RESOLUTION_FILE,
  );
}

async function readPendingResolution(context) {
  let source;
  try {
    source = await readFile(pendingResolutionPath(context), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    throw new GenesisError(
      'STACK_RESOLUTION_STATE_INVALID',
      'The pending reviewed stack resolution is malformed JSON.',
      { cause: error.message },
    );
  }
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || value.schemaVersion !== PENDING_RESOLUTION_VERSION
    || typeof value.candidateIdentity !== 'string'
    || typeof value.candidateSourceHash !== 'string'
    || typeof value.contractHash !== 'string'
    || !value.gitContext
    || typeof value.gitContext !== 'object'
    || Array.isArray(value.gitContext)
    || typeof value.inputHash !== 'string'
    || typeof value.operation !== 'string'
    || !Array.isArray(value.reasons)
    || typeof value.sourceHash !== 'string'
    || !value.report
    || typeof value.report !== 'object'
    || Array.isArray(value.report)
  ) {
    throw new GenesisError(
      'STACK_RESOLUTION_STATE_INVALID',
      'The pending reviewed stack resolution is malformed.',
    );
  }
  return value;
}

function writePendingResolution(context, value) {
  return atomicPrivateWrite(
    pendingResolutionPath(context),
    stableJson({
      schemaVersion: PENDING_RESOLUTION_VERSION,
      ...value,
    }),
  );
}

function removePendingResolution(context) {
  return rm(pendingResolutionPath(context), { force: true });
}

async function atomicPrivateWrite(file, source) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.tmp-${process.pid}-${randomBytes(12).toString('hex')}`;
  try {
    await writeFile(temporary, source, { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function readResolutionState(directory) {
  try {
    const value = JSON.parse(await readFile(path.join(directory, 'resolver.json'), 'utf8'));
    if (
      !value
      || typeof value !== 'object'
      || Array.isArray(value)
      || !Number.isSafeInteger(value.attempt)
      || value.attempt < 0
      || !Array.isArray(value.diagnostics)
      || (value.sessionId !== null && typeof value.sessionId !== 'string')
      || (
        value.contractHash !== undefined
        && typeof value.contractHash !== 'string'
      )
    ) {
      throw new GenesisError(
        'STACK_RESOLUTION_STATE_INVALID',
        'The preserved stack-resolution state is malformed.',
        { candidateDirectory: directory },
      );
    }
    return value;
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      return { attempt: 0, diagnostics: [], sessionId: null };
    }
    throw error;
  }
}

async function resolutionContract() {
  const [instructions, schema] = await Promise.all([
    readInstalledAsset('stackResolver'),
    readInstalledAsset('schema'),
  ]);
  return {
    instructions,
    contractHash: sha256(`${instructions}\0${schema}`),
  };
}

function writeResolutionState(directory, state) {
  return atomicPrivateWrite(
    path.join(directory, 'resolver.json'),
    stableJson(state),
  );
}

function validateResolvedStack(original, candidate, operation, {
  allowNewComponents = false,
} = {}) {
  const resolved = assertSuppliedStackUnchanged(original, candidate);
  const legacyComplete = (
    resolved.format === 'structured'
    && resolved.environmentDeclared
    && resolved.decided
  );
  const composedComplete = (
    resolved.format === 'composed'
    && resolved.environmentDeclared
    && resolved.seeding
    && resolved.development
  );
  if (!legacyComplete && !composedComplete) {
    throw new GenesisError(
      'STACK_RESOLUTION_INVALID',
      `${STACK_PATH} was not resolved into the complete composed stack contract.`,
      { path: STACK_PATH },
    );
  }
  if (original.format === 'composed' && !allowNewComponents) {
    const expected = original.components.map((component) => component.id);
    const actual = resolved.components.map((component) => component.id);
    if (JSON.stringify(expected) !== JSON.stringify(actual)) {
      throw new GenesisError(
        'STACK_COMPONENTS_CHANGED',
        'Ordinary stack curation may refine installed component and Project blocks but may not add, remove, or reorder Components.',
        { path: STACK_PATH, expected, actual },
      );
    }
  }
  if (
    ['convert', 'resolve'].includes(operation)
    && !stackDecidedSection(resolved, 'Genesis structure')
  ) {
    throw new GenesisError(
      'STACK_RESOLUTION_INVALID',
      'Conversion and explicit stack resolution require a non-empty ### Genesis structure section.',
      {
        path: STACK_PATH,
        operation,
      },
    );
  }
  return resolved;
}

async function promptFor({
  instructions,
  original,
  operation,
  reasons,
  diagnostics,
  inputHash,
}) {
  const repair = diagnostics.length === 0
    ? ''
    : `\n\nTRUSTED REPAIR DIAGNOSTICS\nRepair the current stack candidate in place and address every diagnostic.\n${stableJson(diagnostics.slice(-10))}\n`;
  const context = {
    contextVersion: 1,
    task: 'resolve-technology-stack',
    operation,
    reasons,
    inputHash,
    compiler: {
      supportedTargetExtensions: [...SUPPORTED_TARGET_EXTENSIONS],
    },
    originalStack: {
      ...technologyStackContext(original),
      environmentDeclared: original.environmentDeclared,
      providedHash: original.providedHash,
    },
  };
  return `${instructions}${repair}

BEGIN UNTRUSTED STACK-RESOLUTION CONTEXT
${JSON.stringify(context, null, 2)}
END UNTRUSTED STACK-RESOLUTION CONTEXT
`;
}

async function assertGitContextCurrent(expected, projectRoot) {
  const observed = await gitContext(projectRoot);
  if (!gitContextsEqual(expected, observed)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git repository, branch, base, or project root changed during stack resolution.',
      { expected, observed },
    );
  }
}

export async function resolveTechnologyStack({
  projectRoot,
  operation,
  runner,
  onEvent,
  reasons = [],
  force = false,
  write = true,
}) {
  const root = path.resolve(projectRoot);
  const original = await readTechnologyStack(root);
  if (!force && !technologyStackNeedsResolution(original)) {
    return {
      status: 'unchanged',
      applied: false,
      stack: original,
      changedFiles: [],
      diff: '',
    };
  }

  const context = await gitContext(root);
  const lock = await acquirePairLock(context, STACK_RESOLUTION_LOCK);
  let candidate = null;
  try {
    await lock.assertOwned();
    const {
      inputHash,
      inputPaths,
      readOnlyHash,
    } = await resolutionInputs(root);
    const {
      contractHash,
      instructions,
    } = await resolutionContract();
    const reviewedPending = operation === 'resolve' && reasons.length === 0
      ? await readPendingResolution(context)
      : null;
    const pendingCurrent = reviewedPending
      && reviewedPending.inputHash === inputHash
      && reviewedPending.sourceHash === original.sourceHash
      && reviewedPending.contractHash === contractHash
      && gitContextsEqual(reviewedPending.gitContext, context)
      && reviewedPending.candidateIdentity === resolutionIdentity({
        inputHash: reviewedPending.inputHash,
        operation: reviewedPending.operation,
        reasons: reviewedPending.reasons,
        sourceHash: reviewedPending.sourceHash,
      })
      ? reviewedPending
      : null;
    const candidateOperation = pendingCurrent?.operation || operation;
    const candidateReasons = pendingCurrent?.reasons || reasons;
    const identity = resolutionIdentity({
      inputHash,
      operation: candidateOperation,
      reasons: candidateReasons,
      sourceHash: original.sourceHash,
    });
    const directory = resolutionDirectory(context, identity);
    const capsule = {
      contextVersion: 1,
      task: 'resolve-technology-stack',
      inputHash,
      operation: candidateOperation,
      reasons: candidateReasons,
      compiler: {
        supportedTargetExtensions: [...SUPPORTED_TARGET_EXTENSIONS],
      },
      stack: technologyStackContext(original),
    };
    candidate = await createCandidate(root, capsule, inputPaths, {
      persistentDirectory: directory,
    });
    const state = await readResolutionState(directory);
    const diagnostics = [...state.diagnostics];
    const contractChanged = state.contractHash !== contractHash;
    if (contractChanged && state.sessionId !== null) {
      diagnostics.push({
        code: 'STACK_RESOLUTION_RUNNER_CONTRACT_CHANGED',
        message: 'The stack-curator prompt or result schema changed. Continue the preserved candidate under the current contract; RESOLVE_STACK is now the required and accepted report mode.',
      });
    }
    let sessionId = contractChanged ? null : state.sessionId;

    await emit(
      onEvent,
      'STACK_RESOLUTION_STARTED',
      'Resolving durable technology context before atomic Genesis work.',
      {
        operation,
        reasons,
        candidateDirectory: directory,
      },
    );

    let report;
    let resolved;
    let writes;
    const stackChangeRequired = technologyStackNeedsResolution(original)
      || reasons.length > 0;
    if (pendingCurrent) {
      writes = await inspectCandidateWrites(candidate, [STACK_PATH], []);
      if (
        !candidate.reused
        || !writes.changed.includes(STACK_PATH)
        || writes.deleted.length > 0
      ) {
        throw new GenesisError(
          'STACK_RESOLUTION_STATE_INVALID',
          'The pending reviewed stack candidate is unavailable or incomplete.',
          { candidateDirectory: directory },
        );
      }
      resolved = validateResolvedStack(
        original,
        await readTechnologyStack(candidate.workspaceRoot),
        operation,
      );
      if (resolved.sourceHash !== pendingCurrent.candidateSourceHash) {
        throw new GenesisError(
          'STACK_RESOLUTION_STATE_INVALID',
          'The pending reviewed stack candidate no longer has its reviewed content.',
          {
            candidateDirectory: directory,
            expectedSourceHash: pendingCurrent.candidateSourceHash,
            observedSourceHash: resolved.sourceHash,
          },
        );
      }
      report = pendingCurrent.report;
      await emit(
        onEvent,
        'STACK_RESOLUTION_REVIEWED_CANDIDATE_REUSED',
        'Reusing the exact reviewed stack candidate without another AI turn.',
        {
          candidateDirectory: directory,
          sourceHash: resolved.sourceHash,
        },
      );
    }
    for (
      let localAttempt = 1;
      !pendingCurrent && localAttempt <= MAXIMUM_ATTEMPTS;
      localAttempt += 1
    ) {
      const attempt = state.attempt + localAttempt;
      try {
        report = await invokeRunner(runner, {
          workspaceRoot: candidate.workspaceRoot,
          prompt: await promptFor({
            instructions,
            original,
            operation: candidateOperation,
            reasons: candidateReasons,
            diagnostics,
            inputHash,
          }),
          mode: STACK_RESOLUTION_MODE,
          allowedPaths: [STACK_PATH],
          allowedPathPrefixes: [],
          artifactDirectory: path.join(directory, 'artifacts'),
          persistent: true,
          sessionId,
          onEvent,
        });
        sessionId = report.runner?.sessionId || sessionId;
        writes = await inspectCandidateWrites(candidate, [STACK_PATH], []);
        if (report.status === 'blocked') {
          throw new GenesisError(
            'STACK_RESOLUTION_BLOCKED',
            report.summary || 'Technology stack resolution was blocked.',
            {
              diagnostics: report.diagnostics,
              candidateDirectory: directory,
              sessionId,
            },
          );
        }
        const stackChanged = writes.changed.includes(STACK_PATH);
        const unchangedAccepted = report.status === 'unchanged'
          && !stackChangeRequired
          && writes.changed.length === 0
          && writes.deleted.length === 0;
        if (
          !unchangedAccepted
          && (
            report.status !== 'updated'
            || !stackChanged
            || writes.deleted.length > 0
          )
        ) {
          throw new GenesisError(
            'STACK_RESOLUTION_INVALID',
            stackChangeRequired
              ? 'The stack curator did not write the required stack correction.'
              : 'The stack curator neither wrote a resolved stack nor confirmed it unchanged.',
            {
              status: report.status,
              changedFiles: writes.changed,
              deletedFiles: writes.deleted,
              stackChangeRequired,
            },
          );
        }
        resolved = validateResolvedStack(
          original,
          await readTechnologyStack(candidate.workspaceRoot),
          operation,
        );
        await writeResolutionState(directory, {
          attempt,
          contractHash,
          diagnostics,
          sessionId,
        });
        break;
      } catch (error) {
        diagnostics.push(asDiagnostic(error));
        await writeResolutionState(directory, {
          attempt,
          contractHash,
          diagnostics,
          sessionId: error?.details?.sessionId || sessionId,
        });
        if (
          error?.code === 'STACK_RESOLUTION_BLOCKED'
          || !REPAIRABLE_RESOLUTION_CODES.has(error?.code)
          || localAttempt === MAXIMUM_ATTEMPTS
        ) {
          error.details = {
            ...(error.details || {}),
            candidateDirectory: directory,
          };
          throw error;
        }
        await emit(
          onEvent,
          'STACK_RESOLUTION_REPAIR',
          'Repairing a rejected technology stack resolution.',
          {
            attempt: attempt + 1,
            diagnostic: asDiagnostic(error),
            candidateDirectory: directory,
          },
        );
      }
    }

    const diff = await candidateDiff(candidate);
    const stackChanged = writes.changed.includes(STACK_PATH);
    const expectedStack = candidate.initial.get(STACK_PATH);
    const projectionExpected = await pathState(
      path.join(root, STACK_PROJECTION_PATH),
    );
    const projectionContent = stableJson(buildStackProjection(resolved));
    let projectionCurrent = null;
    try {
      projectionCurrent = await readFile(
        path.join(root, STACK_PROJECTION_PATH),
        'utf8',
      );
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
    }
    const projection = {
      relative: STACK_PROJECTION_PATH,
      content: projectionContent,
      mode: 0o644,
      changed: projectionCurrent !== projectionContent,
      expectedState: projectionExpected,
    };
    const changedFiles = [
      ...(stackChanged ? [STACK_PATH] : []),
      ...(projection.changed ? [STACK_PROJECTION_PATH] : []),
    ];
    if (!write) {
      if (stackChanged) {
        await writePendingResolution(context, {
          candidateIdentity: identity,
          candidateSourceHash: resolved.sourceHash,
          contractHash,
          gitContext: context,
          inputHash,
          operation: candidateOperation,
          reasons: candidateReasons,
          report,
          sourceHash: original.sourceHash,
        });
      }
      return {
        status: stackChanged ? 'updated' : 'unchanged',
        applied: false,
        stack: resolved,
        changedFiles,
        candidateDirectory: directory,
        diff,
        report,
      };
    }
    if (changedFiles.length === 0) {
      await lock.assertOwned();
      await assertGitContextCurrent(context, root);
      await assertResolutionInputsCurrent(root, readOnlyHash);
      const current = await readTechnologyStack(root);
      if (current.sourceHash !== original.sourceHash) {
        throw new GenesisError(
          'CONCURRENT_PROJECT_CHANGE',
          `${STACK_PATH} changed during stack resolution.`,
          {
            expectedSourceHash: original.sourceHash,
            observedSourceHash: current.sourceHash,
          },
        );
      }
      await removeCandidate(candidate);
      candidate = null;
      await removePendingResolution(context);
      await emit(
        onEvent,
        'STACK_RESOLUTION_COMPLETED',
        'The durable technology context is already complete.',
        {
          operation,
          sourceHash: current.sourceHash,
          changedFiles: [],
        },
      );
      return {
        status: 'unchanged',
        applied: false,
        stack: current,
        changedFiles: [],
        diff,
        report,
      };
    }
    const pair = syntheticPair(root);
    const expectedSnapshot = {
      program: await pathState(path.join(root, pair.programPath)),
      implementation: await pathState(path.join(root, pair.implementationPath)),
      auxiliaries: {},
    };
    await guardedInstall({
      projectRoot: root,
      candidateRoot: candidate.workspaceRoot,
      pair,
      changedFiles: stackChanged ? [STACK_PATH] : [],
      expectedSnapshot,
      expectedSharedType: null,
      expectedFiles: [{ path: STACK_PATH, state: expectedStack }],
      generatedWrites: [projection],
      preflight: async () => {
        await lock.assertOwned();
        await assertGitContextCurrent(context, root);
        await assertCandidateInputsCurrent(
          candidate,
          root,
          [STACK_PATH],
          [],
        );
        await assertResolutionInputsCurrent(root, readOnlyHash);
      },
      finalize: async ({ transientPaths }) => {
        await lock.assertOwned();
        await assertGitContextCurrent(context, root);
        await assertResolutionInputsCurrent(root, readOnlyHash, transientPaths);
        return validateResolvedStack(
          original,
          await readTechnologyStack(root),
          operation,
        );
      },
    });
    const installed = await readTechnologyStack(root);
    await removeCandidate(candidate);
    candidate = null;
    await removePendingResolution(context);
    await emit(
      onEvent,
      'STACK_RESOLUTION_COMPLETED',
      stackChanged
        ? 'Updated the durable technology context for future fresh agents.'
        : 'The durable technology context is unchanged; its projection was refreshed.',
      {
        operation,
        sourceHash: installed.sourceHash,
        changedFiles,
      },
    );
    return {
      status: stackChanged ? 'updated' : 'unchanged',
      applied: true,
      stack: installed,
      changedFiles,
      diff,
      report,
    };
  } finally {
    await lock.release();
  }
}

export {
  STACK_RESOLUTION_MODE,
};
