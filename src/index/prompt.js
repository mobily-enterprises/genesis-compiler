import { readInstalledAsset } from './assets.js';
import { inspectProjectSkills, renderAgentSkillCatalog } from './agent-skills.js';
import { buildProjectIndex, MACHINE_CITY_PATH, PROGRAM_CITY_PATH } from './code-index.js';
import { BLUEPRINT_SKELETON_SOURCE, readBlueprint } from './blueprint.js';
import { readStack, stackPromptContext } from './stack.js';
import { GenesisError } from './errors.js';
import { gitContext } from './git.js';
import { inspectProgram } from './program.js';
import { inspectVerification } from './project-state.js';
import { missingStackResources } from './stack-preflight.js';
import { stableJson } from './utils.js';

const TASKS = new Set(['work', 'deslop', 'program', 'blueprint', 'describe', 'review']);
const DEFAULT_REQUEST = {
  work: 'Implement the product intent expressed by the current Blueprint.',
  deslop: 'Simplify the current Git-visible work without making unrelated changes.',
  program: 'Refresh the complete useful Program for the code that exists now.',
  describe: 'Create or refresh the complete Blueprint and useful Program for the codebase that exists now.',
  review: 'Review the complete useful relationship between Blueprint, code, Program, and tests.',
};

function requestText(value, task) {
  const request = String(value ?? '').trim();
  if (Buffer.byteLength(request, 'utf8') > 64 * 1024) {
    throw new GenesisError('PROMPT_REQUEST_INVALID', 'Prompt request exceeds 64 KiB.');
  }
  if (task === 'blueprint' && !request) {
    throw new GenesisError('PROMPT_REQUEST_REQUIRED', 'Blueprint prompt generation requires explicit user intent.');
  }
  return request || DEFAULT_REQUEST[task];
}

async function observeProgram(projectRoot) {
  try {
    return await inspectProgram(projectRoot);
  } catch (error) {
    return {
      status: 'invalid',
      files: [],
      modules: [],
      subsystems: [],
      diagnostic: { code: error.code || 'PROGRAM_INVALID', message: error.message },
    };
  }
}

function programContext(program) {
  return {
    status: program.status,
    files: program.files,
    subsystems: program.subsystems,
    modules: program.modules.map(({ path, name, sources, subsystem }) => ({
      path,
      name,
      sources,
      subsystem,
    })),
    ...(program.diagnostic ? { diagnostic: program.diagnostic } : {}),
  };
}

function codeIndexContext(index) {
  return {
    machineCity: {
      path: MACHINE_CITY_PATH,
      status: index.machine.status,
      files: index.fileCount,
      functions: index.functionCount,
    },
    programCity: {
      path: PROGRAM_CITY_PATH,
      status: index.program.status,
      operations: index.operationCount,
    },
    query: 'genesis index <function-or-path...>',
  };
}

function renderPrompt({
  instructions,
  request,
  context,
  skills = '',
  guidance = '',
  cleanup = '',
}) {
  return [
    instructions.trim(),
    '',
    'USER REQUEST',
    '',
    request,
    '',
    'GENESIS CONTEXT',
    '',
    '```json',
    stableJson(context).trimEnd(),
    '```',
    ...(guidance ? ['', 'SELECTED STACK GUIDANCE', '', guidance] : []),
    ...(skills ? ['', 'AVAILABLE AGENT SKILLS', '', skills] : []),
    ...(cleanup ? ['', 'SELECTED STACK CLEANUP GUIDANCE', '', cleanup] : []),
    '',
  ].join('\n');
}

async function generateExplanationPrompt({ instructions, program, request, root, task }) {
  const blueprint = await readBlueprint(root, {
    required: true,
    requireDescription: task === 'program',
  });
  const [stack, index] = await Promise.all([
    readStack(root),
    buildProjectIndex({ projectRoot: root, write: false }),
  ]);
  const projectSkills = await inspectProjectSkills({ projectRoot: root, stack });
  const blueprintContext = task === 'describe'
    ? { path: blueprint.path, source: blueprint.source }
    : { path: blueprint.path, description: blueprint.description };
  return {
    status: 'ready',
    task,
    prompt: renderPrompt({
      instructions,
      request,
      context: {
        task,
        projectRoot: root,
        blueprint: blueprintContext,
        stack: stackPromptContext(stack),
        program: programContext(program),
        codeIndex: codeIndexContext(index),
      },
      guidance: stack.guidance,
      skills: renderAgentSkillCatalog(projectSkills.skills),
    }),
    warnings: [
      ...(program.diagnostic ? [program.diagnostic] : []),
      ...projectSkills.diagnostics,
      ...index.diagnostics,
    ],
    verificationCommands: [],
  };
}

export async function generateProjectPrompt({
  environment = process.env,
  projectRoot,
  request = '',
  task = 'work',
} = {}) {
  if (!TASKS.has(task)) {
    throw new GenesisError('PROMPT_TASK_INVALID', `Prompt task must be one of: ${[...TASKS].join(', ')}.`);
  }
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const userRequest = requestText(request, task);
  const instructions = await readInstalledAsset(task);

  if (task === 'blueprint') {
    const blueprint = await readBlueprint(root);
    const projectSkills = await inspectProjectSkills({ projectRoot: root, stack: null });
    const prompt = renderPrompt({
      instructions,
      request: userRequest,
      context: {
        task,
        projectRoot: root,
        blueprint: {
          path: 'genesis/blueprint.md',
          source: blueprint?.source || BLUEPRINT_SKELETON_SOURCE,
        },
      },
      skills: renderAgentSkillCatalog(projectSkills.skills),
    });
    return {
      status: 'ready',
      task,
      prompt,
      warnings: projectSkills.diagnostics,
      verificationCommands: [],
    };
  }

  const program = await observeProgram(root);
  if (['describe', 'program'].includes(task)) {
    return generateExplanationPrompt({
      instructions,
      program,
      request: userRequest,
      root,
      task,
    });
  }

  const blueprint = await readBlueprint(root, { required: true, requireDescription: true });
  const stack = await readStack(root);
  const [index, projectSkills] = await Promise.all([
    buildProjectIndex({ projectRoot: root, write: false }),
    inspectProjectSkills({ projectRoot: root, stack }),
  ]);
  const missing = missingStackResources({ environment, resources: stack.resources });
  const warnings = [
    ...(program.diagnostic ? [program.diagnostic] : []),
    ...missing,
    ...projectSkills.diagnostics,
    ...index.diagnostics,
  ];
  const context = {
    task,
    projectRoot: root,
    blueprint: { path: blueprint.path, description: blueprint.description },
    stack: stackPromptContext(stack),
    program: programContext(program),
    resourceInputs: missing.length > 0
      ? { status: 'missing', diagnostics: missing }
      : { status: 'present' },
    verificationCommands: stack.commands.map(({ label, argv }) => ({ label, argv })),
    agentSkills: { status: projectSkills.status },
    codeIndex: codeIndexContext(index),
  };
  if (task === 'review') {
    const verification = await inspectVerification({ projectRoot: root, stack });
    context.verificationEvidence = { status: verification.status };
  }
  const prompt = renderPrompt({
    instructions,
    request: userRequest,
    context,
    guidance: stack.guidance,
    skills: renderAgentSkillCatalog(projectSkills.skills),
    cleanup: task === 'deslop' ? stack.deslop : '',
  });
  return {
    status: 'ready',
    task,
    prompt,
    warnings,
    verificationCommands: context.verificationCommands,
  };
}
