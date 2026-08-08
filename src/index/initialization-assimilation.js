import { checkProgramTree } from './check.js';
import { convert } from './convert.js';
import {
  emitInitializationEvent,
} from './initialization-constants.js';
import { GenesisError } from './errors.js';
import { readProjectIndex } from './project-index.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import {
  initializationArtifactDirectory,
  updateInitializationRun,
} from './initialization-run.js';
import { invokeRunner } from './runner.js';
import { resolveTechnologyStack } from './stack-resolution.js';

const MAXIMUM_STACK_ENRICHMENTS = 3;

function conversionCanResume(assimilation) {
  return assimilation?.result?.journal?.status === 'running';
}

async function applyReviewedConversion({
  workspaceRoot,
  runner,
  onEvent,
  resume,
  allowDirtyStart = false,
}) {
  try {
    return await convert({
      projectRoot: workspaceRoot,
      paths: [],
      write: true,
      resume,
      allowDirtyStart,
      runner,
      onEvent,
    });
  } catch (error) {
    if (!resume || error?.code !== 'CONVERSION_JOURNAL_REQUIRED') throw error;
    return convert({
      projectRoot: workspaceRoot,
      paths: [],
      write: true,
      resume: false,
      allowDirtyStart,
      runner,
      onEvent,
    });
  }
}

async function defaultAssimilator({
  workspaceRoot,
  runner,
  onEvent,
  resume,
  onPlanAccepted,
}) {
  let plan = null;
  const planConversion = async () => {
    const observedStackHashes = new Set();
    for (
      let enrichment = 0;
      enrichment <= MAXIMUM_STACK_ENRICHMENTS;
      enrichment += 1
    ) {
      try {
        plan = await convert({
          projectRoot: workspaceRoot,
          paths: [],
          write: false,
          resume: false,
          runner,
          onEvent,
        });
        break;
      } catch (error) {
        if (
          error?.code !== 'CONVERSION_STACK_UPDATE_REQUIRED'
          || enrichment === MAXIMUM_STACK_ENRICHMENTS
        ) {
          throw error;
        }
        const reasons = Array.isArray(error.details?.reasons)
          ? error.details.reasons
          : [];
        const resolution = await resolveTechnologyStack({
          projectRoot: workspaceRoot,
          operation: 'convert',
          runner,
          onEvent,
          reasons,
          force: true,
          write: true,
        });
        const sourceHash = resolution.stack?.sourceHash;
        if (
          !resolution.changedFiles.includes('genesis/stack.md')
          || typeof sourceHash !== 'string'
          || observedStackHashes.has(sourceHash)
        ) {
          throw error;
        }
        observedStackHashes.add(sourceHash);
      }
    }
    if (!plan) {
      throw new GenesisError(
        'CONVERSION_STACK_UPDATE_REQUIRED',
        'Initialization could not obtain a conversion plan after bounded stack enrichment.',
      );
    }
    if (plan.status === 'blocked') {
      return {
        status: 'blocked',
        plan,
        result: null,
      };
    }
    if (plan.status === 'converged') {
      throw new GenesisError(
        'INIT_ASSIMILATION_EMPTY',
        'The constructed project has no supported implementation requiring Program assimilation.',
      );
    }
    await onPlanAccepted(plan);
    return null;
  };
  if (!resume) {
    const terminal = await planConversion();
    if (terminal) return terminal;
  }
  let result;
  try {
    result = await applyReviewedConversion({
      workspaceRoot,
      runner,
      onEvent,
      resume,
    });
  } catch (error) {
    if (!resume || error?.code !== 'CONVERSION_PLAN_CONFLICT') throw error;
    await emitInitializationEvent(
      onEvent,
      'INIT_ASSIMILATION_REPLANNING',
      'The preserved conversion plan conflicts with its source graph; creating a corrected plan without reconstructing the native project.',
      {
        diagnostic: {
          code: error.code,
          message: error.message,
          details: error.details,
        },
      },
    );
    const terminal = await planConversion();
    if (terminal) return terminal;
    result = await applyReviewedConversion({
      workspaceRoot,
      runner,
      onEvent,
      resume: false,
      allowDirtyStart: true,
    });
  }
  return {
    status: result.status,
    plan,
    result,
  };
}

async function validateAssimilatedProgram(workspaceRoot) {
  const checked = await checkProgramTree({ projectRoot: workspaceRoot });
  if (checked.status !== 'ok') {
    throw new GenesisError(
      'INIT_PROGRAM_CHECK_FAILED',
      'The assimilated candidate failed the complete Program check.',
      {
        diagnostics: [
          ...(checked.diagnostics || []),
          ...checked.files.flatMap((file) => file.diagnostics),
        ],
      },
    );
  }
  const project = await readProjectIndex(workspaceRoot);
  const modules = project.modules.filter((module) => (
    isOrdinaryProgramModulePath(module.programPath)
  ));
  if (modules.length === 0) {
    throw new GenesisError(
      'INIT_ASSIMILATION_EMPTY',
      'Whole-project assimilation produced no realized Genesis module.',
      {
        guidance: 'The reviewed architecture must bind at least one public module through an installed target adapter; unbound source remains retained.',
      },
    );
  }
  const incomplete = modules.filter((module) => (
    !module.ownership
    || module.ownership.schemaVersion !== 3
    || !module.target.targetFile
    || !module.target.targetAdapter
  ));
  if (incomplete.length > 0) {
    throw new GenesisError(
      'INIT_PROGRAM_CHECK_FAILED',
      'Whole-project assimilation did not create complete explicit realization bindings.',
      {
        modules: incomplete.map((module) => ({
          programFile: module.programPath,
          environment: module.environment,
          primary: module.target.targetFile,
          targetAdapter: module.target.targetAdapter,
          realizationSchemaVersion: module.ownership?.schemaVersion || null,
        })),
      },
    );
  }
  return project.modules;
}

export async function assimilateNativeProject({
  run,
  runner,
  onEvent,
}) {
  const resume = run.state.phase === 'assimilation-applying'
    || (
      run.state.phase === 'assimilation-blocked'
      && run.state.assimilationCanResume === true
    );
  await emitInitializationEvent(
    onEvent,
    'INIT_ASSIMILATION_STARTED',
    resume
      ? 'Resuming whole-project assimilation of the native project.'
      : 'Selecting the minimum public Genesis architecture from the working native project.',
    { runId: run.state.runId, resume },
  );

  const durableRunner = async (request) => {
    const label = `assimilation-${String(request.mode || 'codex').toLowerCase()}`;
    const artifactDirectory = await initializationArtifactDirectory(run, label);
    return invokeRunner(runner, {
      ...request,
      artifactDirectory,
    });
  };
  const assimilation = await defaultAssimilator({
    workspaceRoot: run.workspaceRoot,
    runner: durableRunner,
    onEvent,
    resume,
    onPlanAccepted: async (plan) => {
      await updateInitializationRun(run, {
        status: 'running',
        phase: 'assimilation-applying',
        assimilationPlanId: plan.planId || null,
        diagnostic: null,
      });
    },
  });

  if (assimilation?.status === 'blocked') {
    const assimilationCanResume = conversionCanResume(assimilation);
    await updateInitializationRun(run, {
      status: 'blocked',
      phase: 'assimilation-blocked',
      assimilation,
      assimilationCanResume,
    });
    return { blocked: true, assimilation };
  }

  const modules = await validateAssimilatedProgram(run.workspaceRoot);
  const programFiles = modules.map((module) => module.programPath).sort();
  await updateInitializationRun(run, {
    status: 'running',
    phase: 'assimilated',
    assimilation,
    assimilationCanResume: false,
    programFiles,
    diagnostic: null,
  });
  await emitInitializationEvent(
    onEvent,
    'INIT_ASSIMILATION_COMPLETED',
    'Created the minimum public Program and ownership map from the verified implementation.',
    {
      runId: run.state.runId,
      programFiles,
    },
  );
  return {
    blocked: false,
    assimilation,
    modules,
  };
}
