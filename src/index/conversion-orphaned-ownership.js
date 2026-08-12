import path from 'node:path';

import { GenesisError } from './errors.js';
import { gitContextsEqual } from './git.js';
import { guardedInstall } from './install.js';
import { readModuleOwnership } from './ownership.js';
import {
  pathState,
  stableJson,
  statesEqual,
} from './utils.js';

function inputStateMap(discovery) {
  return new Map(
    (discovery.inputStates || []).map((entry) => [entry.path, entry.state]),
  );
}

function reviewedPathDispositions(discovery, proposal) {
  const dispositions = new Map();
  const account = (file, disposition) => {
    if (!dispositions.has(file)) dispositions.set(file, []);
    dispositions.get(file).push(disposition);
  };

  for (const module of proposal?.modules || []) {
    for (const file of module.files || []) {
      account(file.source, {
        kind: 'planned-module-ownership',
        genesisFile: module.genesisFile,
        target: file.target,
        role: file.role,
      });
    }
  }
  for (const file of [
    ...(discovery.inventory?.ownedPrimaries || []),
    ...(discovery.inventory?.ownedAuxiliaries || []),
  ]) {
    account(file.path, {
      kind: 'installed-module-ownership',
      genesisFile: file.genesisFile,
      target: file.path,
    });
  }
  for (const artifact of proposal?.finalArtifacts || []) {
    account(artifact.path, { kind: 'reviewed-final-artifact' });
  }
  for (const artifact of discovery.inventory?.finalArtifacts || []) {
    account(artifact.path, {
      kind: 'inventory-final-artifact',
      reason: artifact.reason,
    });
  }
  for (const expansion of proposal?.anchorExpansion || []) {
    if (expansion.disposition !== 'retained-evidence') continue;
    account(expansion.path, {
      kind: 'reviewed-unowned',
      classification: 'retained-evidence',
    });
  }
  for (const unrelated of proposal?.unrelatedPaths || []) {
    account(unrelated.path, {
      kind: 'reviewed-unowned',
      classification: 'unrelated',
    });
  }
  return dispositions;
}

function regularState(state) {
  return state?.exists === true
    && state.symlink !== true
    && state.special !== true
    && typeof state.hash === 'string'
    && Number.isInteger(state.mode);
}

/**
 * Derive metadata retirement only from exact, already-reviewed path
 * dispositions. This function does not decide architecture: the semantic
 * proposal (or an already installed new owner) must account for every source
 * path named by the old manifest.
 */
export function deriveOrphanedOwnershipRetirements(discovery, proposal) {
  const orphaned = discovery.inventory?.orphanedOwnershipManifests || [];
  if (orphaned.length === 0 || proposal?.status === 'blocked') return [];

  const states = inputStateMap(discovery);
  const dispositions = reviewedPathDispositions(discovery, proposal);
  const retirements = [];
  const unsafe = [];

  for (const orphan of orphaned) {
    const manifestState = states.get(orphan.manifestPath);
    const programState = states.get(orphan.programFile);
    const files = [];
    const unaccountedFiles = [];

    for (const file of orphan.files || []) {
      const options = dispositions.get(file.path) || [];
      const sourceState = states.get(file.path);
      if (options.length !== 1 || !regularState(sourceState)) {
        unaccountedFiles.push({
          path: file.path,
          role: file.role,
          reason: options.length === 0
            ? 'no explicit reviewed disposition'
            : options.length > 1
              ? 'more than one reviewed disposition'
              : 'formerly owned source is not a preserved regular file at planning time',
          dispositions: options,
        });
        continue;
      }
      files.push({
        path: file.path,
        role: file.role,
        sourceState,
        disposition: options[0],
      });
    }

    if (
      !regularState(manifestState)
      || programState?.exists !== false
      || files.length !== (orphan.files || []).length
    ) {
      unsafe.push({
        manifestPath: orphan.manifestPath,
        programFile: orphan.programFile,
        manifestState: manifestState || null,
        programState: programState || null,
        unaccountedFiles,
      });
      continue;
    }

    retirements.push({
      manifestPath: orphan.manifestPath,
      programFile: orphan.programFile,
      manifestState,
      programState,
      files,
    });
  }

  if (unsafe.length > 0 && proposal?.status === 'ready') {
    throw new GenesisError(
      'CONVERSION_PROPOSAL_INVALID',
      'Ready conversion cannot safely retire orphaned ownership metadata because formerly owned source is not completely accounted for.',
      {
        orphanedOwnership: unsafe,
        guidance: 'Assign every formerly owned source path to one reviewed new module, a reviewed final artifact, or an explicit retained/unrelated unowned classification. Restore missing source or the old Program instead of deleting uncertain ownership metadata.',
      },
    );
  }

  return retirements.sort((left, right) => (
    left.manifestPath.localeCompare(right.manifestPath)
  ));
}

export function orphanedOwnershipRetirementActions(plan) {
  const expected = deriveOrphanedOwnershipRetirements(
    {
      inventory: plan.inventory || {},
      inputStates: plan.inputStates || [],
    },
    plan.semanticProposal,
  );
  const reviewed = plan.orphanedOwnershipRetirements || [];
  if (stableJson(reviewed) !== stableJson(expected)) {
    throw new GenesisError(
      'CONVERSION_PLAN_CONFLICT',
      'Reviewed orphaned ownership retirements do not match the conversion path accounting.',
      {
        planId: plan.planId || null,
        expected,
        actual: reviewed,
        guidance: 'Create and review a new conversion plan; do not add, remove, or alter metadata-retirement actions by hand.',
      },
    );
  }
  return reviewed.map((retirement) => ({
    id: `metadata:retire-orphaned-ownership:${retirement.programFile}`,
    kind: 'retire-orphaned-ownership',
    retirement,
  }));
}

async function assertInstalledOwnership(projectRoot, file) {
  const ownership = await readModuleOwnership(
    projectRoot,
    file.disposition.genesisFile,
  );
  const claimed = ownership?.value.files.some((entry) => (
    entry.path === file.disposition.target
    && (
      file.disposition.role === undefined
      || entry.role === file.disposition.role
    )
  ));
  const targetState = await pathState(
    path.join(projectRoot, file.disposition.target),
    false,
  );
  if (!claimed || !regularState(targetState)) {
    throw new GenesisError(
      'CONVERSION_ORPHANED_OWNERSHIP_UNSAFE',
      `Reviewed replacement ownership is not installed for ${file.path}.`,
      {
        path: file.path,
        target: file.disposition.target,
        genesisFile: file.disposition.genesisFile,
      },
    );
  }
}

async function assertRetainedSourceCurrent(projectRoot, file) {
  const observed = await pathState(path.join(projectRoot, file.path), false);
  if (!statesEqual(file.sourceState, observed)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      `Formerly owned source changed before its orphaned ownership metadata could be retired: ${file.path}`,
      {
        path: file.path,
        expected: file.sourceState,
        observed,
        disposition: file.disposition,
      },
    );
  }
}

async function assertRetirementCurrent(projectRoot, retirement) {
  const programState = await pathState(
    path.join(projectRoot, retirement.programFile),
    false,
  );
  if (!statesEqual(retirement.programState, programState) || programState.exists) {
    throw new GenesisError(
      'CONVERSION_ORPHANED_OWNERSHIP_UNSAFE',
      `Old Program exists or changed before its ownership metadata could be retired: ${retirement.programFile}`,
      {
        genesisFile: retirement.programFile,
        expected: retirement.programState,
        observed: programState,
      },
    );
  }

  for (const file of retirement.files) {
    if (
      file.disposition.kind === 'planned-module-ownership'
      || file.disposition.kind === 'installed-module-ownership'
    ) {
      await assertInstalledOwnership(projectRoot, file);
    } else {
      await assertRetainedSourceCurrent(projectRoot, file);
    }
  }
}

async function assertConversionContextCurrent({
  assertContextCurrent,
  context,
  observeGitContext,
}) {
  if (assertContextCurrent) await assertContextCurrent();
  if (!context || !observeGitContext) return;
  const observed = await observeGitContext();
  if (!gitContextsEqual(context, observed)) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git branch, base, worktree, or project root changed during orphaned ownership retirement.',
      {
        expected: {
          repositoryRoot: context.repositoryRoot,
          projectRoot: context.projectRoot,
          subtree: context.subtree,
          gitDirectory: context.gitDirectory,
          head: context.head,
          branch: context.branch,
        },
        observed: {
          repositoryRoot: observed.repositoryRoot,
          projectRoot: observed.projectRoot,
          subtree: observed.subtree,
          gitDirectory: observed.gitDirectory,
          head: observed.head,
          branch: observed.branch,
        },
      },
    );
  }
}

/** Delete only the reviewed orphan manifest. Formerly owned source is read
 * and checked, never changed by this action. guardedInstall supplies CAS,
 * rollback, and the prepared-write record consumed by the conversion journal.
 */
export async function applyOrphanedOwnershipRetirement({
  projectRoot,
  action,
  onInstallPrepared,
  assertContextCurrent,
  context = null,
  observeGitContext = null,
}) {
  const { retirement } = action;
  await assertRetirementCurrent(projectRoot, retirement);
  await guardedInstall({
    projectRoot,
    candidateRoot: projectRoot,
    pair: null,
    changedFiles: [],
    deletedFiles: [retirement.manifestPath],
    expectedSnapshot: null,
    expectedSharedType: null,
    expectedFiles: [{
      path: retirement.manifestPath,
      state: retirement.manifestState,
    }],
    generatedWrites: [],
    onPrepared: onInstallPrepared,
    preflight: async () => {
      await assertConversionContextCurrent({
        assertContextCurrent,
        context,
        observeGitContext,
      });
      await assertRetirementCurrent(projectRoot, retirement);
    },
    finalize: async () => {
      await assertConversionContextCurrent({
        assertContextCurrent,
        context,
        observeGitContext,
      });
      await assertRetirementCurrent(projectRoot, retirement);
    },
  });
  return {
    status: 'updated',
    changedPaths: [retirement.manifestPath],
    diff: '',
  };
}
