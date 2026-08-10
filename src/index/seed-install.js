import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  gitContext,
  gitContextsEqual,
} from './git.js';
import { guardedInstall } from './install.js';
import { acquirePairLock } from './lock.js';
import { SEED_PATH } from './program-paths.js';
import { SEED_SKELETON_SOURCE } from './seed.js';
import {
  pathState,
  readRegularFileInside,
} from './utils.js';

const SEED_WRITE_LOCK = SEED_PATH;
const GUIDANCE = 'Describe the product request under ## Provided; Program authoring is a separate next step.';

async function currentText(projectRoot) {
  try {
    return (await readRegularFileInside(
      projectRoot,
      SEED_PATH,
      'SEED_INVALID',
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
      'The Git repository, branch, base, or project root changed while seed initialization was prepared.',
      { expected, observed },
    );
  }
}

async function emitInitialized(onEvent, summary) {
  if (!onEvent) return;
  await onEvent({
    type: 'genesis.seed',
    code: 'SEED_INITIALIZED',
    message: summary,
    details: { path: SEED_PATH },
  });
}

export async function initializeSeedFile({
  onEvent,
  projectRoot,
  write = true,
}) {
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  const lock = await acquirePairLock(context, SEED_WRITE_LOCK);
  try {
    await lock.assertOwned();
    const expectedState = await pathState(path.join(root, SEED_PATH));
    if (expectedState.exists) {
      if (
        !expectedState.symlink
        && !expectedState.special
        && await currentText(root) === SEED_SKELETON_SOURCE
      ) {
        return {
          status: 'unchanged',
          mode: 'INITIALIZE_SEED',
          summary: `${SEED_PATH} already contains the empty seed skeleton.`,
          applied: false,
          seedPath: SEED_PATH,
          changedFiles: [],
          guidance: GUIDANCE,
        };
      }
      throw new GenesisError(
        'SEED_ALREADY_EXISTS',
        `${SEED_PATH} already exists; seed init never overwrites it.`,
        { path: SEED_PATH },
      );
    }

    const result = {
      status: 'updated',
      mode: 'INITIALIZE_SEED',
      summary: write
        ? `Created ${SEED_PATH}.`
        : `Would create ${SEED_PATH}.`,
      applied: write,
      seedPath: SEED_PATH,
      changedFiles: [SEED_PATH],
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
        relative: SEED_PATH,
        content: SEED_SKELETON_SOURCE,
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
        if (await currentText(root) !== SEED_SKELETON_SOURCE) {
          throw new GenesisError(
            'CONCURRENT_PROJECT_CHANGE',
            `${SEED_PATH} changed while its skeleton was installed.`,
            { path: SEED_PATH },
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
