import { checkProgramTree } from './check.js';
import { convert } from './convert.js';
import {
  emitInitializationEvent,
} from './initialization-constants.js';
import { GenesisError } from './errors.js';
import { readProgramGraph } from './graph.js';
import {
  initializationArtifactDirectory,
  updateInitializationRun,
} from './initialization-run.js';
import { invokeRunner } from './runner.js';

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
    plan = await convert({
      projectRoot: workspaceRoot,
      paths: [],
      write: false,
      resume: false,
      runner,
      onEvent,
    });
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
  const modules = await readProgramGraph(workspaceRoot);
  if (!modules.some((module) => module.target.targetFile)) {
    throw new GenesisError(
      'INIT_ASSIMILATION_EMPTY',
      'Whole-project assimilation produced no target-bound Genesis module.',
    );
  }
  return modules;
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
