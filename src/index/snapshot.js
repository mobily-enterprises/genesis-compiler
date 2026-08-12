import path from 'node:path';

import { fail } from './errors.js';
import { gitAuxiliaryStates, gitFileState } from './git.js';
import {
  ownershipResourcePaths,
  readModuleOwnership,
} from './ownership.js';
import {
  ensureNoSymlink,
  listRegularFiles,
  pathState,
  statesEqual,
} from './utils.js';

export async function currentPairSnapshot(projectRoot, pair) {
  await ensureNoSymlink(projectRoot, pair.programPath);
  await ensureNoSymlink(projectRoot, pair.implementationPath);
  await ensureNoSymlink(projectRoot, pair.auxiliaryRoot);
  const auxiliaries = {};
  const resources = {};
  const ownership = await readModuleOwnership(projectRoot, pair.programPath);
  if (ownership) {
    for (const file of ownership.value.files.filter((entry) => entry.role === 'auxiliary')) {
      await ensureNoSymlink(projectRoot, file.path);
      auxiliaries[file.path] = await pathState(path.join(projectRoot, file.path));
    }
  } else {
    for (const entry of await listRegularFiles(projectRoot, pair.auxiliaryRoot)) {
      if (entry.symlink || entry.special) {
        fail('SYMLINKED_PROJECT_PATH', `Owned auxiliary path is not a regular file: ${entry.path}`, {
          path: entry.path,
        });
      }
      auxiliaries[entry.path] = await pathState(path.join(projectRoot, entry.path));
    }
  }
  const resourcePaths = [...new Set([
    ...(ownership ? ownershipResourcePaths(ownership) : []),
    ...(pair.resourcePaths || []),
  ])].sort();
  for (const file of resourcePaths) {
    await ensureNoSymlink(projectRoot, file);
    resources[file] = await pathState(path.join(projectRoot, file));
  }
  const program = await pathState(path.join(projectRoot, pair.programPath));
  const implementation = await pathState(path.join(projectRoot, pair.implementationPath));
  for (const [side, state, selectedPath] of [
    ['Program', program, pair.programPath],
    ['implementation', implementation, pair.implementationPath],
  ]) {
    if (state.special) {
      fail('SYMLINKED_PROJECT_PATH', `Selected ${side} path is not a regular file: ${selectedPath}`, {
        path: selectedPath,
      });
    }
  }
  return {
    program,
    implementation,
    auxiliaries,
    resources,
  };
}

export async function gitPairSnapshot(context, revision, pair) {
  const ownership = await readModuleOwnership(context.projectRoot, pair.programPath);
  let auxiliaries;
  let resourcePaths;
  if (ownership) {
    auxiliaries = {};
    for (const file of ownership.value.files.filter((entry) => entry.role === 'auxiliary')) {
      auxiliaries[file.path] = await gitFileState(context, revision, file.path);
    }
    resourcePaths = [...new Set([
      ...ownershipResourcePaths(ownership),
      ...(pair.resourcePaths || []),
    ])].sort();
  } else {
    auxiliaries = await gitAuxiliaryStates(context, revision, pair.auxiliaryRoot);
    resourcePaths = [...new Set(pair.resourcePaths || [])].sort();
  }
  const resources = {};
  for (const file of resourcePaths) {
    resources[file] = await gitFileState(context, revision, file);
  }
  return {
    program: await gitFileState(context, revision, pair.programPath),
    implementation: await gitFileState(context, revision, pair.implementationPath),
    auxiliaries,
    resources,
  };
}

export function snapshotChanges(baseline, current) {
  const programChanged = !statesEqual(baseline.program, current.program);
  const primaryChanged = !statesEqual(baseline.implementation, current.implementation);
  const auxiliaryPaths = [...new Set([
    ...Object.keys(baseline.auxiliaries || {}),
    ...Object.keys(current.auxiliaries || {}),
  ])].sort();
  const changedAuxiliaries = auxiliaryPaths.filter((file) => (
    !statesEqual(
      baseline.auxiliaries?.[file] || { exists: false },
      current.auxiliaries?.[file] || { exists: false },
    )
  ));
  const resourcePaths = [...new Set([
    ...Object.keys(baseline.resources || {}),
    ...Object.keys(current.resources || {}),
  ])].sort();
  const changedResources = resourcePaths.filter((file) => (
    !statesEqual(
      baseline.resources?.[file] || { exists: false },
      current.resources?.[file] || { exists: false },
    )
  ));
  return {
    programChanged,
    primaryChanged,
    changedAuxiliaries,
    changedResources,
    implementationChanged: primaryChanged
      || changedAuxiliaries.length > 0
      || changedResources.length > 0,
  };
}

export function pairSnapshotsEqual(left, right) {
  if (!statesEqual(left.program, right.program)) return false;
  if (!statesEqual(left.implementation, right.implementation)) return false;
  const files = [...new Set([
    ...Object.keys(left.auxiliaries || {}),
    ...Object.keys(right.auxiliaries || {}),
  ])];
  return files.every((file) => statesEqual(
    left.auxiliaries?.[file] || { exists: false },
    right.auxiliaries?.[file] || { exists: false },
  )) && [...new Set([
    ...Object.keys(left.resources || {}),
    ...Object.keys(right.resources || {}),
  ])].every((file) => statesEqual(
    left.resources?.[file] || { exists: false },
    right.resources?.[file] || { exists: false },
  ));
}

export function selectMode(baseline, current, changes, dependencyChanged = false) {
  if (baseline.program?.exists && !current.program?.exists) {
    fail(
      'EXPLICIT_DELETION_REQUIRED',
      'The Program side existed at the baseline and is now missing; deletion or rename must be explicit.',
      { side: 'program' },
    );
  }
  if (baseline.implementation?.exists && !current.implementation?.exists) {
    fail(
      'EXPLICIT_DELETION_REQUIRED',
      'The implementation side existed at the baseline and is now missing; deletion or rename must be explicit.',
      { side: 'implementation' },
    );
  }
  if (current.program?.exists && !current.implementation?.exists) return 'CREATE_IMPLEMENTATION';
  if (!current.program?.exists && current.implementation?.exists) return 'CREATE_PROGRAM';
  if (!current.program?.exists && !current.implementation?.exists) {
    fail('PAIR_NOT_FOUND', 'Neither the Program nor implementation side exists.');
  }
  if (changes.implementationChanged && (changes.programChanged || dependencyChanged)) {
    return 'RECONCILE_BOTH';
  }
  if (changes.programChanged || dependencyChanged) return 'PROGRAM_TO_IMPLEMENTATION';
  if (changes.implementationChanged) return 'IMPLEMENTATION_TO_PROGRAM';
  return 'NO_CHANGE';
}

export function checkpointSnapshot(module) {
  if (!module?.snapshot) return null;
  return module.snapshot;
}
