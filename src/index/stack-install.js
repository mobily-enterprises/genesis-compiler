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
import { resolveStackKnowledge } from './stack-knowledge.js';
import {
  buildStackProjection,
  readTechnologyStack,
  readUnresolvedTechnologyStack,
  resolveTechnologyStackSource,
  LEGACY_STACK_SKELETON_SOURCE,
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

async function projectionKnowledge(stack, packageRoots) {
  if (stack.format !== 'ledger' || stack.catalogResolved !== true) return null;
  return resolveStackKnowledge(stack, { packageRoots });
}

function stackProjectionSource(stack, knowledge) {
  return stableJson(buildStackProjection(
    stack,
    knowledge === null ? {} : { knowledge },
  ));
}

async function assertKnowledgeCurrent(expected, stack, packageRoots) {
  const observed = await projectionKnowledge(stack, packageRoots);
  if ((observed?.knowledgeHash || null) !== (expected?.knowledgeHash || null)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'Selected Agent Skill or technology-profile knowledge changed while the stack update was prepared.',
      {
        expectedKnowledgeHash: expected?.knowledgeHash || null,
        observedKnowledgeHash: observed?.knowledgeHash || null,
      },
    );
  }
  return observed;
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
          && [STACK_SKELETON_SOURCE, LEGACY_STACK_SKELETON_SOURCE].includes(
            await currentText(root, STACK_PATH),
          )
      ) {
        return {
          status: 'unchanged',
          mode: 'INITIALIZE_STACK',
          summary: `${STACK_PATH} already contains the empty stack skeleton.`,
          applied: false,
          stackPath: STACK_PATH,
          changedFiles: [],
          guidance: 'Select registered components with `genesis stack add <piece...>`. Product behavior belongs in genesis/blueprint.md and Program.',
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
      guidance: 'Select registered components with `genesis stack add <piece...>`. Product behavior belongs in genesis/blueprint.md and Program.',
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
  packageRoots,
  projectRoot,
  source,
  write = true,
}) {
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  const lock = await acquirePairLock(context, STACK_WRITE_LOCK);
  try {
    await lock.assertOwned();
    const original = await readUnresolvedTechnologyStack(root, {
      required: false,
    });
    const expectedStackState = await pathState(path.join(root, STACK_PATH));
    const expectedProjectionState = await pathState(
      path.join(root, STACK_PROJECTION_PATH),
    );
    const candidate = await resolveTechnologyStackSource(source);
    const stackChanged = candidate.source !== original?.source;
    const knowledge = await projectionKnowledge(candidate, packageRoots);
    const projectionContent = stackProjectionSource(candidate, knowledge);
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
        knowledge,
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
        await assertKnowledgeCurrent(knowledge, candidate, packageRoots);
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
        const installedStack = await readTechnologyStack(root);
        const installedKnowledge = await assertKnowledgeCurrent(
          knowledge,
          installedStack,
          packageRoots,
        );
        if (
          await currentText(root, STACK_PROJECTION_PATH)
          !== stackProjectionSource(installedStack, installedKnowledge)
        ) {
          throw new GenesisError(
            'CONCURRENT_PROJECT_CHANGE',
            `${STACK_PROJECTION_PATH} does not freeze the installed stack knowledge.`,
            { path: STACK_PROJECTION_PATH },
          );
        }
        return { installedStack };
      },
    });
    return {
      status: stackChanged ? 'updated' : 'unchanged',
      applied: true,
      stack: await readTechnologyStack(root),
      knowledge,
      changedFiles,
    };
  } finally {
    await lock.release();
  }
}
