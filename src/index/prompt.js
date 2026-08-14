import { readInstalledAsset } from './assets.js';
import { BLUEPRINT_SKELETON_SOURCE, readBlueprint } from './blueprint.js';
import { readStack, stackPromptContext } from './stack.js';
import { GenesisError } from './errors.js';
import { gitContext } from './git.js';
import { inspectProgram } from './program.js';
import { inspectVerification } from './project-state.js';
import { renderStackKnowledge, resolveStackKnowledge } from './stack-knowledge.js';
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

function renderPrompt({ instructions, request, context, knowledge = '', cleanup = '' }) {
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
    ...(knowledge ? ['', 'SELECTED STACK KNOWLEDGE', '', knowledge] : []),
    ...(cleanup ? ['', 'SELECTED STACK CLEANUP GUIDANCE', '', cleanup] : []),
    '',
  ].join('\n');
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
  const root = (await gitContext(projectRoot)).projectRoot;
  const userRequest = requestText(request, task);
  const instructions = await readInstalledAsset(task);

  if (task === 'blueprint') {
    const blueprint = await readBlueprint(root);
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
    });
    return {
      status: 'ready',
      task,
      prompt,
      warnings: [],
      verificationCommands: [],
    };
  }

  const program = await observeProgram(root);
  if (task === 'describe') {
    const blueprint = await readBlueprint(root, { required: true });
    const prompt = renderPrompt({
      instructions,
      request: userRequest,
      context: {
        task,
        projectRoot: root,
        blueprint: { path: blueprint.path, source: blueprint.source },
        program: programContext(program),
      },
    });
    return {
      status: 'ready',
      task,
      prompt,
      warnings: program.diagnostic ? [program.diagnostic] : [],
      verificationCommands: [],
    };
  }

  const blueprint = await readBlueprint(root, { required: true, requireDescription: true });
  if (task === 'program') {
    const prompt = renderPrompt({
      instructions,
      request: userRequest,
      context: {
        task,
        projectRoot: root,
        blueprint: { path: blueprint.path, description: blueprint.description },
        program: programContext(program),
      },
    });
    return {
      status: 'ready',
      task,
      prompt,
      warnings: program.diagnostic ? [program.diagnostic] : [],
      verificationCommands: [],
    };
  }

  const stack = await readStack(root);
  const missing = missingStackResources({ environment, resources: stack.resources });
  const warnings = [
    ...(program.diagnostic ? [program.diagnostic] : []),
    ...missing,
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
  };
  if (task === 'review') {
    const verification = await inspectVerification({ projectRoot: root, stack });
    context.verificationEvidence = { status: verification.status };
  }
  const knowledge = task === 'work' ? renderStackKnowledge(await resolveStackKnowledge(stack)) : '';
  const prompt = renderPrompt({
    instructions,
    request: userRequest,
    context,
    knowledge,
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
