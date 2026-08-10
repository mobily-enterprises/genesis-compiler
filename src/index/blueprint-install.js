import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  gitContext,
  gitContextsEqual,
} from './git.js';
import { guardedInstall } from './install.js';
import { acquirePairLock } from './lock.js';
import { BLUEPRINT_SKELETON_SOURCE } from './blueprint.js';
import { BLUEPRINT_PATH } from './program-paths.js';
import {
  pathState,
  readRegularFileInside,
} from './utils.js';

const BLUEPRINT_WRITE_LOCK = BLUEPRINT_PATH;
const GUIDANCE = 'Describe the complete current product after the title; Program authoring is a separate next step.';

async function currentText(projectRoot) {
  try {
    return (await readRegularFileInside(
      projectRoot,
      BLUEPRINT_PATH,
      'BLUEPRINT_INVALID',
    )).toString('utf8');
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
      'The Git repository, branch, base, or project root changed while Blueprint initialization was prepared.',
      { expected, observed },
    );
  }
}

async function emitInitialized(onEvent, summary) {
  if (!onEvent) return;
  await onEvent({
    type: 'genesis.blueprint',
    code: 'BLUEPRINT_INITIALIZED',
    message: summary,
    details: { path: BLUEPRINT_PATH },
  });
}

export async function initializeBlueprintFile({
  onEvent,
  projectRoot,
  write = true,
}) {
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  const lock = await acquirePairLock(context, BLUEPRINT_WRITE_LOCK);
  try {
    await lock.assertOwned();
    const expectedState = await pathState(path.join(root, BLUEPRINT_PATH));
    if (expectedState.exists) {
      if (
        !expectedState.symlink
        && !expectedState.special
        && await currentText(root) === BLUEPRINT_SKELETON_SOURCE
      ) {
        return {
          status: 'unchanged',
          mode: 'INITIALIZE_BLUEPRINT',
          summary: `${BLUEPRINT_PATH} already contains the empty Blueprint skeleton.`,
          applied: false,
          blueprintPath: BLUEPRINT_PATH,
          changedFiles: [],
          guidance: GUIDANCE,
        };
      }
      throw new GenesisError(
        'BLUEPRINT_ALREADY_EXISTS',
        `${BLUEPRINT_PATH} already exists; Blueprint initialization never overwrites it.`,
        { path: BLUEPRINT_PATH },
      );
    }

    const result = {
      status: 'updated',
      mode: 'INITIALIZE_BLUEPRINT',
      summary: write
        ? `Created ${BLUEPRINT_PATH}.`
        : `Would create ${BLUEPRINT_PATH}.`,
      applied: write,
      blueprintPath: BLUEPRINT_PATH,
      changedFiles: [BLUEPRINT_PATH],
      guidance: GUIDANCE,
    };
    if (!write) return result;

    await guardedInstall({
      projectRoot: root,
      candidateRoot: root,
      pair: null,
      changedFiles: [],
      expectedSnapshot: null,
      expectedSharedType: null,
      generatedWrites: [{
        relative: BLUEPRINT_PATH,
        content: BLUEPRINT_SKELETON_SOURCE,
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
        if (await currentText(root) !== BLUEPRINT_SKELETON_SOURCE) {
          throw new GenesisError(
            'CONCURRENT_PROJECT_CHANGE',
            `${BLUEPRINT_PATH} changed while its skeleton was installed.`,
            { path: BLUEPRINT_PATH },
          );
        }
      },
    });
    await emitInitialized(onEvent, result.summary);
    return result;
  } finally {
    await lock.release();
  }
}
