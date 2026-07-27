import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  gitContext,
  gitContextsEqual,
} from './git.js';
import { guardedInstall } from './install.js';
import { acquirePairLock } from './lock.js';
import { currentPairSnapshot } from './snapshot.js';
import {
  buildStackProjection,
  parseStackSource,
  readTechnologyStack,
  STACK_PATH,
  STACK_PROJECTION_PATH,
  STACK_SKELETON_SOURCE,
} from './stack.js';
import {
  pathState,
  stableJson,
  statesEqual,
} from './utils.js';

const STACK_WRITE_LOCK = 'genesis/stack.md';

async function emit(onEvent, code, message, details = {}) {
  if (!onEvent) return;
  await onEvent({
    type: 'genesis.stack',
    code,
    message,
    details,
  });
}

function syntheticPair(projectRoot) {
  return {
    projectRoot,
    programPath: 'genesis/.stack-write.js.md',
    implementationPath: '.stack-write.js',
    auxiliaryRoot: '.stack-write/',
    targetKind: 'stack-write',
  };
}

async function currentText(projectRoot, relative) {
  try {
    return await readFile(path.join(projectRoot, relative), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
}

async function assertGitCurrent(expected, projectRoot) {
  const observed = await gitContext(projectRoot);
  if (!gitContextsEqual(expected, observed)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git repository, branch, base, or project root changed while the stack update was prepared.',
      { expected, observed },
    );
  }
}

export async function initializeStackFile({
  onEvent,
  projectRoot,
  write = true,
}) {
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  const lock = await acquirePairLock(context, STACK_WRITE_LOCK);
  try {
    await lock.assertOwned();
    const expectedState = await pathState(path.join(root, STACK_PATH));
    if (expectedState.exists) {
      if (
        !expectedState.symlink
        && !expectedState.special
        && await currentText(root, STACK_PATH) === STACK_SKELETON_SOURCE
      ) {
        return {
          status: 'unchanged',
          mode: 'INITIALIZE_STACK',
          summary: `${STACK_PATH} already contains the empty stack skeleton.`,
          applied: false,
          stackPath: STACK_PATH,
          changedFiles: [],
          guidance: 'Describe the application under ## Provided, then run `genesis init`; use `genesis stack add <piece...>` only to choose registered pieces explicitly.',
        };
      }
      throw new GenesisError(
        'STACK_ALREADY_EXISTS',
        `${STACK_PATH} already exists; stack init never overwrites it.`,
        { path: STACK_PATH },
      );
    }

    const result = {
      status: 'updated',
      mode: 'INITIALIZE_STACK',
      summary: write
        ? `Created ${STACK_PATH}.`
        : `Would create ${STACK_PATH}.`,
      applied: write,
      stackPath: STACK_PATH,
      changedFiles: [STACK_PATH],
      guidance: 'Describe the application under ## Provided, then run `genesis init`; use `genesis stack add <piece...>` only to choose registered pieces explicitly.',
    };
    if (!write) return result;

    const pair = syntheticPair(root);
    const expectedSnapshot = await currentPairSnapshot(root, pair);
    await guardedInstall({
      projectRoot: root,
      candidateRoot: root,
      pair,
      changedFiles: [],
      expectedSnapshot,
      expectedSharedType: null,
      generatedWrites: [{
        relative: STACK_PATH,
        content: STACK_SKELETON_SOURCE,
        mode: 0o644,
        changed: true,
        expectedState,
      }],
      preflight: async () => {
        await lock.assertOwned();
        await assertGitCurrent(context, root);
      },
      finalize: async () => {
        await lock.assertOwned();
        await assertGitCurrent(context, root);
        if (await currentText(root, STACK_PATH) !== STACK_SKELETON_SOURCE) {
          throw new GenesisError(
            'CONCURRENT_PROJECT_CHANGE',
            `${STACK_PATH} changed while its skeleton was installed.`,
            { path: STACK_PATH },
          );
        }
      },
    });
    await emit(
      onEvent,
      'STACK_INITIALIZED',
      result.summary,
      { path: STACK_PATH },
    );
    return result;
  } finally {
    await lock.release();
  }
}

export async function installStackSource({
  projectRoot,
  source,
  write = true,
}) {
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  const lock = await acquirePairLock(context, STACK_WRITE_LOCK);
  try {
    await lock.assertOwned();
    const original = await readTechnologyStack(root);
    const expectedStackState = await pathState(path.join(root, STACK_PATH));
    const expectedProjectionState = await pathState(
      path.join(root, STACK_PROJECTION_PATH),
    );
    const candidate = parseStackSource(source);
    const stackChanged = candidate.source !== original.source;
    const projectionContent = stableJson(buildStackProjection(candidate));
    const projectionChanged = (
      await currentText(root, STACK_PROJECTION_PATH)
    ) !== projectionContent;
    const changedFiles = [
      ...(stackChanged ? [STACK_PATH] : []),
      ...(projectionChanged ? [STACK_PROJECTION_PATH] : []),
    ];

    if (!write || changedFiles.length === 0) {
      return {
        status: stackChanged ? 'updated' : 'unchanged',
        applied: false,
        stack: candidate,
        changedFiles,
      };
    }

    const pair = syntheticPair(root);
    const expectedSnapshot = await currentPairSnapshot(root, pair);
    await guardedInstall({
      projectRoot: root,
      candidateRoot: root,
      pair,
      changedFiles: [],
      expectedSnapshot,
      expectedSharedType: null,
      generatedWrites: [
        {
          relative: STACK_PATH,
          content: candidate.source,
          mode: expectedStackState.exists
            ? expectedStackState.mode & 0o777
            : 0o644,
          changed: stackChanged,
          expectedState: expectedStackState,
        },
        {
          relative: STACK_PROJECTION_PATH,
          content: projectionContent,
          mode: 0o644,
          changed: projectionChanged,
          expectedState: expectedProjectionState,
        },
      ],
      preflight: async () => {
        await lock.assertOwned();
        await assertGitCurrent(context, root);
        const currentStack = await pathState(path.join(root, STACK_PATH));
        if (!statesEqual(expectedStackState, currentStack)) {
          throw new GenesisError(
            'CONCURRENT_PROJECT_CHANGE',
            `${STACK_PATH} changed while its update was prepared.`,
            { path: STACK_PATH },
          );
        }
      },
      finalize: async () => {
        await lock.assertOwned();
        await assertGitCurrent(context, root);
        return readTechnologyStack(root);
      },
    });
    return {
      status: stackChanged ? 'updated' : 'unchanged',
      applied: true,
      stack: await readTechnologyStack(root),
      changedFiles,
    };
  } finally {
    await lock.release();
  }
}
