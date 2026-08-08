import path from 'node:path';

import { checkProgramTree } from './check.js';
import {
  assertInitializationContextCurrent,
  assertInitializationInputsCurrent,
  assertInitializationResultCurrent,
  createInitializationCandidate,
  initializationCandidateDiff,
  loadInitializationInputStates,
} from './initialization-candidate.js';
import { assimilateNativeProject } from './initialization-assimilation.js';
import {
  emitInitializationEvent,
  INITIALIZATION_LOCK,
  INITIALIZATION_MODE,
} from './initialization-constants.js';
import { constructNativeProject } from './initialization-construction.js';
import { GenesisError, asDiagnostic } from './errors.js';
import { gitContext, writeCheckpoints } from './git.js';
import { readProgramGraph } from './graph.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import { readProjectIndex } from './project-index.js';
import { pairFromRealization } from './realization.js';
import {
  abortInitializationRun,
  completeInitializationRun,
  createInitializationRun,
  initializationRunDetails,
  loadInitializationRun,
  updateInitializationRun,
} from './initialization-run.js';
import {
  compareFileStates,
  gitVisibleFileStates,
} from './initialization-tree.js';
import { guardedInstall } from './install.js';
import { acquirePairLock } from './lock.js';
import { currentPairSnapshot } from './snapshot.js';
import {
  readTechnologyStack,
  STACK_PATH,
  STACK_PROJECTION_PATH,
} from './stack.js';
import { materializeStackIntent } from './stack-intent.js';
import {
  isSupportedTargetPath,
  listRegularFiles,
  pathState,
} from './utils.js';

const SYNTHETIC_PROGRAM = 'genesis/.genesis-init.js.md';
const SYNTHETIC_IMPLEMENTATION = '.genesis-init.js';
const SYNTHETIC_AUXILIARY_ROOT = '.genesis-init/';
const CONSTRUCTED_PHASES = new Set([
  'construction-accepted',
  'assimilation-applying',
  'assimilation-blocked',
  'assimilated',
  'ready',
]);
const ASSIMILATED_PHASES = new Set([
  'assimilated',
  'ready',
]);

function syntheticPair(projectRoot) {
  return {
    projectRoot,
    programPath: SYNTHETIC_PROGRAM,
    implementationPath: SYNTHETIC_IMPLEMENTATION,
    auxiliaryRoot: SYNTHETIC_AUXILIARY_ROOT,
    targetKind: 'initialization',
  };
}

async function writeInitializationCheckpoints(projectRoot, context, modules) {
  const updates = [];
  for (const module of modules) {
    if (
      !isOrdinaryProgramModulePath(module.programPath)
      || !module.ownership
      || !module.target.targetFile
    ) continue;
    const pair = pairFromRealization(
      projectRoot,
      module.programPath,
      module.ownership,
    );
    updates.push({
      programPath: pair.programPath,
      moduleState: {
        head: context.head,
        branch: context.branch,
        pair,
        snapshot: await currentPairSnapshot(projectRoot, pair),
        contextHash: null,
        dependencyHash: null,
        runner: {
          model: 'gpt-5.6-sol',
          reasoningEffort: 'xhigh',
        },
        recordedAt: new Date().toISOString(),
      },
    });
  }
  return writeCheckpoints(context, updates);
}

async function assertCanInitialize(projectRoot) {
  const stack = await readTechnologyStack(projectRoot);
  const modules = await readProgramGraph(projectRoot);
  const programFiles = modules
    .filter((module) => isOrdinaryProgramModulePath(module.programPath))
    .map((module) => module.programPath);
  const files = await listRegularFiles(projectRoot);
  const operationalFiles = files
    .filter((entry) => (
      entry.path.startsWith('.genesis/')
      && entry.path !== STACK_PROJECTION_PATH
    ))
    .map((entry) => entry.path);
  if (programFiles.length > 0 || operationalFiles.length > 0) {
    throw new GenesisError(
      'INIT_ALREADY_ESTABLISHED',
      'Genesis initialization requires a project with no established Program modules or operational metadata.',
      {
        programFiles,
        operationalFiles,
        guidance: 'Use genesis sync for an established module or genesis convert for an existing codebase.',
      },
    );
  }

  const implementationFiles = files
    .map((entry) => entry.path)
    .filter((file) => (
      !file.startsWith('genesis/')
      && !file.startsWith('.genesis/')
      && isSupportedTargetPath(file)
    ));
  if (implementationFiles.length > 0) {
    throw new GenesisError(
      'INIT_EXISTING_IMPLEMENTATION',
      'Genesis initialization will not reinterpret an existing implementation tree.',
      {
        implementationFiles,
        guidance: 'Use genesis import for one closed module or genesis convert for an existing codebase.',
      },
    );
  }
  return stack;
}

function implementationFilesFor(modules) {
  const files = new Set();
  for (const module of modules) {
    if (module.target.targetFile) files.add(module.target.targetFile);
    for (const owned of module.ownership?.files || []) files.add(owned.path);
  }
  return [...files].sort();
}

function generatedInitializationPath(file) {
  return (
    file === STACK_PROJECTION_PATH
    || file.startsWith('.genesis/index/')
  );
}

function staleProjectionPaths(checked) {
  return [
    ...(
      checked.stack && !checked.stack.projectionCurrent
        ? [checked.stack.projectionPath]
        : []
    ),
    ...(
      checked.realizationIndex && !checked.realizationIndex.current
        ? [checked.realizationIndex.path]
        : []
    ),
    ...checked.files
      .filter((file) => !file.projectionCurrent)
      .map((file) => file.projectionPath),
    ...(checked.orphanedProjectionPaths || []),
  ].sort();
}

async function buildReadyResult({
  run,
  initial,
  assimilation,
  construction,
}) {
  const current = await gitVisibleFileStates(run.workspaceRoot);
  const changes = compareFileStates(initial, current);
  if (changes.deleted.length > 0) {
    throw new GenesisError(
      'INIT_CANDIDATE_INVALID',
      'Initialization unexpectedly deleted supplied project files.',
      { deleted: changes.deleted },
    );
  }

  const { modules } = await readProjectIndex(run.workspaceRoot);
  const programFiles = modules.map((module) => module.programPath).sort();
  const implementationFiles = implementationFilesFor(modules);
  const programSet = new Set(programFiles);
  const implementationSet = new Set(implementationFiles);
  const retainedFiles = [...current]
    .filter(([file, state]) => (
      state.exists
      && !programSet.has(file)
      && !implementationSet.has(file)
      && file !== STACK_PATH
      && !file.startsWith('.genesis/')
    ))
    .map(([file]) => file)
    .sort();

  return {
    status: 'updated',
    mode: INITIALIZATION_MODE,
    summary: 'Constructed, verified, reviewed, and assimilated the minimum Genesis application.',
    applied: false,
    runId: run.state.runId,
    runDirectory: run.directory,
    stackPath: STACK_PATH,
    programFiles,
    implementationFiles,
    retainedFiles,
    changedFiles: changes.changed,
    diff: await initializationCandidateDiff(run),
    constructionReport: construction.report,
    constructionReviewReport: construction.review,
    assimilation,
    verification: construction.verification,
    assimilationVerification: assimilation?.result?.verification || [],
  };
}

async function installReadyCandidate({
  root,
  context,
  run,
  initial,
  result,
  lock,
}) {
  const pair = syntheticPair(root);
  const expectedSnapshot = await currentPairSnapshot(root, pair);
  const candidate = await gitVisibleFileStates(run.workspaceRoot);
  const changes = compareFileStates(initial, candidate);
  const expectedFiles = await Promise.all(changes.changed.map(async (file) => ({
    path: file,
    state: initial.get(file) || (
      generatedInitializationPath(file)
        ? await pathState(path.join(root, file), false)
        : {
          exists: false,
          hash: null,
          mode: null,
        }
    ),
  })));

  await guardedInstall({
    projectRoot: root,
    candidateRoot: run.workspaceRoot,
    pair,
    changedFiles: changes.changed,
    expectedSnapshot,
    expectedSharedType: null,
    expectedFiles,
    preflight: async () => {
      await lock.assertOwned();
      await assertInitializationContextCurrent(context, root);
      await assertInitializationInputsCurrent(root, initial);
    },
    finalize: async ({ transientPaths }) => {
      await lock.assertOwned();
      await assertInitializationContextCurrent(context, root);
      await assertInitializationResultCurrent(
        root,
        candidate,
        new Set(transientPaths),
      );
      await readTechnologyStack(root);
      const checked = await checkProgramTree({
        projectRoot: root,
        writeProjections: false,
      });
      const stale = staleProjectionPaths(checked);
      if (checked.status !== 'ok' || stale.length > 0) {
        throw new GenesisError(
          'INIT_PROGRAM_CHECK_FAILED',
          'The installed initialization candidate failed the complete Program check.',
          {
            staleProjectionPaths: stale,
            diagnostics: [
              ...(checked.diagnostics || []),
              ...checked.files.flatMap((file) => file.diagnostics),
            ],
          },
        );
      }
      await writeInitializationCheckpoints(
        root,
        context,
        (await readProjectIndex(root)).modules,
      );
    },
  });
  result.applied = true;
}

function blockedResult(run, summary, values = {}) {
  return {
    status: 'blocked',
    mode: INITIALIZATION_MODE,
    summary,
    applied: false,
    changedFiles: [],
    ...initializationRunDetails(run),
    ...values,
  };
}

function sameDiagnostic(left, right) {
  return left?.code === right?.code
    && left?.message === right?.message
    && JSON.stringify(left?.details) === JSON.stringify(right?.details);
}

async function recordInitializationFailure(run, error) {
  const diagnostic = asDiagnostic(error);
  const diagnostics = [...(run.state.diagnostics || [])];
  if (!sameDiagnostic(diagnostics.at(-1), diagnostic)) {
    diagnostics.push(diagnostic);
  }
  await updateInitializationRun(run, {
    status: 'failed',
    diagnostic,
    diagnostics,
  });
}

async function prepareRun({
  root,
  context,
  resume,
  onEvent,
  write,
}) {
  if (resume) {
    const run = await loadInitializationRun(context);
    await emitInitializationEvent(
      onEvent,
      'INIT_RESUMED',
      `Resumed initialization run ${run.state.runId} at ${run.state.phase}.`,
      initializationRunDetails(run),
    );
    return {
      run,
      stack: await readTechnologyStack(root),
    };
  }

  const stack = await assertCanInitialize(root);
  const run = await createInitializationRun(context);
  await emitInitializationEvent(
    onEvent,
    'INIT_STARTED',
    'Started durable native project initialization.',
    {
      projectRoot: root,
      write,
      ...initializationRunDetails(run),
    },
  );
  return { run, stack };
}

export async function initialize({
  projectRoot,
  initializerRunner,
  reviewerRunner,
  runner,
  verifier,
  onEvent,
  write = true,
  resume = false,
  abort = false,
}) {
  const root = path.resolve(projectRoot);
  if (!abort && !resume) {
    const intent = await materializeStackIntent({
      onEvent,
      projectRoot: root,
      runner,
      write,
    });
    if (intent.selected && !write) {
      return {
        status: 'updated',
        mode: INITIALIZATION_MODE,
        summary: 'Initialization first requires the selected stack to be installed.',
        applied: false,
        phase: 'stack-selection',
        changedFiles: intent.changedFiles,
        selection: intent.selection,
        stackComposition: intent.composition,
        guidance: 'Review the mechanical stack composition, then run `genesis init` to install it and construct the application.',
      };
    }
  }
  const context = await gitContext(root);
  const lock = await acquirePairLock(context, INITIALIZATION_LOCK);
  let run = null;
  try {
    if (abort) {
      const result = await abortInitializationRun(context);
      await emitInitializationEvent(
        onEvent,
        'INIT_ABORTED',
        result.summary,
        { runId: result.runId },
      );
      return result;
    }

    const prepared = await prepareRun({
      root,
      context,
      resume,
      onEvent,
      write,
    });
    run = prepared.run;
    const originalStack = prepared.stack;
    const initial = run.state.phase === 'created'
      ? await createInitializationCandidate(root, run)
      : await loadInitializationInputStates(run);
    await assertInitializationInputsCurrent(root, initial);

    let construction = {
      report: run.state.constructionReport,
      review: run.state.constructionReview,
      verification: run.state.constructionVerification || [],
    };
    if (!CONSTRUCTED_PHASES.has(run.state.phase)) {
      construction = await constructNativeProject({
        run,
        constructorRunner: initializerRunner || runner,
        reviewerRunner: reviewerRunner || runner,
        verifier,
        onEvent,
        originalStack,
        initial,
      });
      if (construction.blocked) {
        return blockedResult(run, construction.report.summary, {
          report: construction.report,
        });
      }
    }

    let assimilation = run.state.assimilation;
    if (!ASSIMILATED_PHASES.has(run.state.phase)) {
      const outcome = await assimilateNativeProject({
        run,
        runner,
        onEvent,
      });
      if (outcome.blocked) {
        return blockedResult(
          run,
          'Whole-project assimilation was blocked.',
          { assimilation: outcome.assimilation },
        );
      }
      assimilation = outcome.assimilation;
    }

    const result = await buildReadyResult({
      run,
      initial,
      assimilation,
      construction,
    });
    if (run.state.phase !== 'ready') {
      await updateInitializationRun(run, {
        status: 'ready',
        phase: 'ready',
        diagnostic: null,
      });
    }
    if (!write) {
      await emitInitializationEvent(
        onEvent,
        'INIT_COMPLETED',
        'Validated and preserved the initial application without installing it.',
        {
          runId: run.state.runId,
          changedFiles: result.changedFiles,
          applied: false,
          resumeCommand: 'genesis init --resume',
        },
      );
      return result;
    }

    await installReadyCandidate({
      root,
      context,
      run,
      initial,
      result,
      lock,
    });
    await emitInitializationEvent(
      onEvent,
      'INIT_COMPLETED',
      'Installed the complete verified initial application.',
      {
        runId: run.state.runId,
        changedFiles: result.changedFiles,
        applied: true,
      },
    );
    await completeInitializationRun(context, run, result);
    return result;
  } catch (error) {
    if (!run) throw error;
    await recordInitializationFailure(run, error).catch(() => {});
    throw new GenesisError(
      error?.code || 'INIT_FAILED',
      error instanceof Error ? error.message : String(error),
      {
        ...(error?.details && typeof error.details === 'object'
          ? error.details
          : {}),
        ...initializationRunDetails(run),
        guidance: 'The candidate and complete Codex evidence were preserved. Resume with `genesis init --resume` or discard with `genesis init --abort`.',
      },
    );
  } finally {
    await lock.release();
  }
}
