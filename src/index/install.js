import {
  chmod,
  mkdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { currentPairSnapshot, pairSnapshotsEqual } from './snapshot.js';
import {
  ensureNoSymlink,
  pathState,
  readRegularFileInside,
  stateIdentity,
  statesEqual,
} from './utils.js';

function expectedTargetState(
  relative,
  pair,
  expectedSnapshot,
  expectedSharedType,
  expectedFiles,
) {
  if (expectedFiles.has(relative)) return expectedFiles.get(relative);
  if (pair && relative === pair.programPath) return expectedSnapshot.program;
  if (pair && relative === pair.implementationPath) {
    return expectedSnapshot.implementation;
  }
  if (relative === 'genesis/types.md') return expectedSharedType;
  if (Object.hasOwn(expectedSnapshot?.auxiliaries || {}, relative)) {
    return expectedSnapshot.auxiliaries[relative];
  }
  if (pair?.auxiliaryRoot && relative.startsWith(pair.auxiliaryRoot)) {
    return expectedSnapshot.auxiliaries?.[relative] || { exists: false };
  }
  return null;
}

export async function guardedInstall({
  projectRoot,
  candidateRoot,
  pair,
  changedFiles,
  deletedFiles = [],
  expectedSnapshot,
  expectedSharedType,
  expectedFiles = [],
  generatedWrites = [],
  onPrepared,
  preflight,
  finalize,
}) {
  const expectedFileStates = new Map(expectedFiles.map((entry) => [entry.path, entry.state]));
  if (preflight) await preflight();
  if (pair || expectedSnapshot) {
    if (!pair || !expectedSnapshot) {
      throw new TypeError('guardedInstall requires pair and expectedSnapshot together.');
    }
    const observed = await currentPairSnapshot(projectRoot, pair);
    if (!pairSnapshotsEqual(expectedSnapshot, observed)) {
      throw new GenesisError(
        'CONCURRENT_PROJECT_CHANGE',
        'The selected Program/implementation pair changed while its candidate was generated.',
        { pair },
      );
    }
  }
  if (expectedSharedType) {
    const observedType = await pathState(path.join(projectRoot, 'genesis/types.md'));
    if (!statesEqual(expectedSharedType, observedType)) {
      throw new GenesisError(
        'CONCURRENT_PROJECT_CHANGE',
        'Writable shared types changed while the candidate was generated.',
        { path: 'genesis/types.md' },
      );
    }
  }
  for (const generated of generatedWrites) {
    const observedGenerated = await pathState(path.join(projectRoot, generated.relative));
    if (!statesEqual(generated.expectedState, observedGenerated)) {
      throw new GenesisError(
        'CONCURRENT_PROJECT_CHANGE',
        'A generated projection changed while the candidate was prepared.',
        { path: generated.relative },
      );
    }
  }
  const transaction = `${process.pid}-${randomBytes(12).toString('hex')}`;
  const staged = [];
  const recoveryPaths = [];
  let finalizeResult;
  try {
    for (const relative of changedFiles) {
      await ensureNoSymlink(projectRoot, relative);
      const target = path.join(projectRoot, relative);
      const source = path.join(candidateRoot, relative);
      const candidateState = await pathState(source);
      if (!candidateState.exists || candidateState.symlink) {
        throw new GenesisError('INVALID_IMPLEMENTATION', `Candidate target is not a regular file: ${relative}`, {
          path: relative,
        });
      }
      await mkdir(path.dirname(target), { recursive: true });
      await ensureNoSymlink(projectRoot, relative);
      const stage = `${target}.genesis-stage-${transaction}`;
      const backup = `${target}.genesis-backup-${transaction}`;
      const originalState = await pathState(target);
      const expectedState = expectedTargetState(
        relative,
        pair,
        expectedSnapshot,
        expectedSharedType,
        expectedFileStates,
      );
      if (expectedState && !statesEqual(expectedState, originalState)) {
        throw new GenesisError(
          'CONCURRENT_PROJECT_CHANGE',
          `Installation target changed while its candidate was prepared: ${relative}`,
          { path: relative },
        );
      }
      try {
        await writeFile(stage, await readRegularFileInside(
          candidateRoot,
          relative,
          'INVALID_IMPLEMENTATION',
        ), {
          flag: 'wx',
          mode: candidateState.mode & 0o777,
        });
        await chmod(stage, candidateState.mode & 0o777);
      } catch (error) {
        await rm(stage, { force: true }).catch(() => {});
        throw error;
      }
      staged.push({
        relative,
        target,
        stage,
        backup,
        candidateState,
        originalState,
        hadOriginal: originalState.exists,
        installed: false,
        backupCreated: false,
        deletion: false,
      });
    }
    for (const relative of deletedFiles) {
      await ensureNoSymlink(projectRoot, relative);
      const target = path.join(projectRoot, relative);
      const originalState = await pathState(target);
      const expectedState = expectedTargetState(
        relative,
        pair,
        expectedSnapshot,
        expectedSharedType,
        expectedFileStates,
      );
      if (!originalState.exists || originalState.symlink || originalState.special) {
        throw new GenesisError(
          'INVALID_IMPLEMENTATION',
          `Candidate deletion target is not a regular file: ${relative}`,
          { path: relative },
        );
      }
      if (expectedState && !statesEqual(expectedState, originalState)) {
        throw new GenesisError(
          'CONCURRENT_PROJECT_CHANGE',
          `Deletion target changed while its candidate was prepared: ${relative}`,
          { path: relative },
        );
      }
      staged.push({
        relative,
        target,
        stage: null,
        backup: `${target}.genesis-backup-${transaction}`,
        candidateState: { exists: false, hash: null, mode: null },
        originalState,
        hadOriginal: true,
        installed: false,
        backupCreated: false,
        deletion: true,
      });
    }
    for (const generated of generatedWrites.filter((item) => item.changed)) {
      const relative = generated.relative;
      await ensureNoSymlink(projectRoot, relative);
      const target = path.join(projectRoot, relative);
      await mkdir(path.dirname(target), { recursive: true });
      await ensureNoSymlink(projectRoot, relative);
      const stage = `${target}.genesis-stage-${transaction}`;
      const backup = `${target}.genesis-backup-${transaction}`;
      const generatedMode = generated.mode ?? 0o644;
      const originalState = await pathState(target);
      if (!statesEqual(generated.expectedState, originalState)) {
        throw new GenesisError(
          'CONCURRENT_PROJECT_CHANGE',
          `Installation target changed while its generated write was prepared: ${relative}`,
          { path: relative },
        );
      }
      try {
        await writeFile(stage, generated.content, { flag: 'wx', mode: generatedMode });
        await chmod(stage, generatedMode);
      } catch (error) {
        await rm(stage, { force: true }).catch(() => {});
        throw error;
      }
      const candidateState = await pathState(stage);
      staged.push({
        relative,
        target,
        stage,
        backup,
        candidateState,
        originalState,
        hadOriginal: originalState.exists,
        installed: false,
        backupCreated: false,
        deletion: false,
      });
    }
    for (const item of staged) {
      const beforeInstallation = await pathState(item.target);
      if (!statesEqual(item.originalState, beforeInstallation)) {
        throw new GenesisError(
          'CONCURRENT_PROJECT_CHANGE',
          `Installation target changed before installation began: ${item.relative}`,
          { path: item.relative },
        );
      }
    }
    if (onPrepared) {
      await onPrepared({
        writes: staged.map((item) => ({
          path: item.relative,
          before: stateIdentity(item.originalState),
          after: stateIdentity(item.candidateState),
        })),
      });
    }
    for (const item of staged) {
      const immediatelyBefore = await pathState(item.target);
      if (!statesEqual(item.originalState, immediatelyBefore)) {
        throw new GenesisError(
          'CONCURRENT_PROJECT_CHANGE',
          `Installation target changed before it could be replaced: ${item.relative}`,
          { path: item.relative },
        );
      }
      if (item.hadOriginal) {
        try {
          await writeFile(item.backup, await readRegularFileInside(
            projectRoot,
            item.relative,
          ), {
            flag: 'wx',
            mode: item.originalState.mode & 0o777,
          });
          item.backupCreated = true;
          await chmod(item.backup, item.originalState.mode & 0o777);
        } catch (error) {
          await rm(item.backup, { force: true }).catch(() => {});
          item.backupCreated = false;
          throw error;
        }
        const backupState = await pathState(item.backup);
        const beforeReplacement = await pathState(item.target);
        if (
          !statesEqual(item.originalState, backupState)
          || !statesEqual(item.originalState, beforeReplacement)
        ) {
          throw new GenesisError(
            'CONCURRENT_PROJECT_CHANGE',
            `Installation target changed while its recovery copy was prepared: ${item.relative}`,
            { path: item.relative },
          );
        }
      }
      if (item.deletion) await rm(item.target);
      else await rename(item.stage, item.target);
      item.installed = true;
    }
    for (const item of staged) {
      const installedState = await pathState(item.target);
      if (!statesEqual(installedState, item.candidateState)) {
        throw new GenesisError(
          'CONCURRENT_PROJECT_CHANGE',
          `Installation target changed before the guarded operation completed: ${item.relative}`,
          { path: item.relative },
        );
      }
    }
    if (finalize) {
      finalizeResult = await finalize({
        transientPaths: staged
          .filter((item) => item.backupCreated)
          .map((item) => `${item.relative}.genesis-backup-${transaction}`),
      });
    }
  } catch (failure) {
    for (const item of [...staged].reverse()) {
      try {
        const targetState = await pathState(item.target);
        if (item.installed && targetState.exists && statesEqual(targetState, item.candidateState)) {
          if (item.backupCreated) {
            const backupState = await pathState(item.backup);
            if (!statesEqual(backupState, item.originalState)) {
              recoveryPaths.push(item.backup);
              continue;
            }
            await rename(item.backup, item.target);
            item.backupCreated = false;
          } else {
            await rm(item.target);
          }
        } else if (item.installed && targetState.exists) {
          if (item.backupCreated) {
            const recovery = `${item.target}.genesis-recovery-${transaction}`;
            await rename(item.backup, recovery);
            item.backupCreated = false;
            recoveryPaths.push(recovery);
          }
          continue;
        }
        if (item.installed && !targetState.exists && item.backupCreated) {
          const backupState = await pathState(item.backup);
          if (statesEqual(backupState, item.originalState)) {
            await rename(item.backup, item.target);
            item.backupCreated = false;
          } else recoveryPaths.push(item.backup);
        } else if (!item.installed && item.backupCreated) {
          await rm(item.backup, { force: true });
          item.backupCreated = false;
        }
      } catch (recoveryError) {
        recoveryPaths.push(item.backup);
        void recoveryError;
      }
    }
    for (const item of staged) {
      if (item.stage) await rm(item.stage, { force: true }).catch(() => {});
    }
    if (failure instanceof GenesisError && recoveryPaths.length === 0) {
      throw failure;
    }
    throw new GenesisError(
      recoveryPaths.length ? 'INCOMPLETE_INSTALLATION_RECOVERY' : 'INSTALLATION_FAILED',
      recoveryPaths.length
        ? 'Candidate installation failed and original files require manual recovery.'
        : 'Candidate installation failed; displaced files were restored.',
      { cause: failure.message, recoveryPaths },
    );
  }
  for (const item of staged) {
    await rm(item.backup, { force: true }).catch(() => {});
    if (item.stage) await rm(item.stage, { force: true }).catch(() => {});
  }
  return finalizeResult;
}
