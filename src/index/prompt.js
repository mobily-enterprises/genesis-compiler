import { readInstalledAsset } from './assets.js';
import { inspectProjectSkills, renderAgentSkillCatalog } from './agent-skills.js';
import { buildProjectIndex, MACHINE_CITY_PATH, PROGRAM_CITY_PATH } from './code-index.js';
import { BLUEPRINT_SKELETON_SOURCE, readBlueprint } from './blueprint.js';
import { defaultCollaboration, readCollaboration } from './collaboration.js';
import {
  engineeringPromptContext,
  listEngineeringProfileCatalog,
  readEngineering,
} from './engineering.js';
import { readStack, stackPromptContext } from './stack.js';
import { listStackCatalogPieces } from './stack-catalog.js';
import { normalizeStackPieceId } from './stack-piece.js';
import { GENESIS_CONTRACTS } from './contracts.js';
import { GenesisError } from './errors.js';
import { gitContext } from './git.js';
import { inspectProgram } from './program.js';
import { inspectVerification } from './project-state.js';
import { missingStackResources } from './stack-preflight.js';
import { withStackEnvironmentDefaults } from './stack-environment-defaults.js';
import { stableJson } from './utils.js';
import { classifyProjectKind } from './project-files.js';
import { inspectProjectFormatAtRoot } from './project-format.js';
import { inspectProject } from './project-inspection.js';
import { PASSES } from './passes.js';
import { PASS_RECORD_PATH, readPassRecord } from './pass-record.js';

const TASKS = new Set(['start', 'adopt', 'work', ...PASSES.map(({ task }) => task), 'program', 'blueprint', 'describe', 'review']);
const DEFAULT_REQUEST = {
  start: 'Start a conversation about this project.',
  adopt: 'Import the existing project into a truthful Genesis project contract.',
  work: 'Implement the product intent expressed by the current Blueprint.',
  ...Object.fromEntries(PASSES.map(({ task, request }) => [task, request])),
  program: 'Refresh the complete useful Program for the code that exists now.',
  describe: 'Create or refresh the complete Blueprint and useful Program for the codebase that exists now.',
  review: 'Review the complete useful relationship between Blueprint, code, Program, and tests.',
};

function stackCatalogContext(pieces = [], hiddenStackPieces = []) {
  const hidden = new Set(hiddenStackPieces.map(normalizeStackPieceId));
  return pieces
    .filter(({ id }) => !hidden.has(id))
    .map(({ id, description, requires, conflicts }) => ({
      id,
      description,
      requires,
      conflicts,
    }));
}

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
    subsystemMap: program.subsystemMap,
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

function startProgramContext(program) {
  return {
    status: program.status,
    subsystems: program.subsystems,
    moduleCount: program.modules.length,
    subsystemMapStatus: program.subsystemMap?.status,
    ...(program.diagnostic ? { diagnostic: program.diagnostic } : {}),
  };
}

function startStackContext(stack) {
  return {
    components: stack.components.map(({ id, description }) => ({ id, description })),
  };
}

async function startInstructions(instructions, projectKind) {
  const specific = await readInstalledAsset(`start-${projectKind}`);
  return `${instructions.trim()}\n\n${specific.trim()}`;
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
    query: 'Genesis index operation: <function-or-path...>',
  };
}

function renderPrompt({
  instructions,
  request,
  context,
  skills = '',
  guidance = '',
  passGuidance = null,
  postChange = '',
  adoption = '',
  collaborationGuidance = '',
  engineeringGuidance = '',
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
    ...(engineeringGuidance ? ['', 'ENGINEERING APPROACH', '', engineeringGuidance] : []),
    ...(collaborationGuidance ? ['', 'COLLABORATION APPROACH', '', collaborationGuidance] : []),
    ...(guidance ? ['', 'SELECTED STACK GUIDANCE', '', guidance] : []),
    ...(adoption ? ['', 'SELECTED STACK ADOPTION GUIDANCE', '', adoption] : []),
    ...(skills ? ['', 'AVAILABLE AGENT SKILLS', '', skills] : []),
    ...(postChange ? ['', 'SELECTED STACK POST-CHANGE GUIDANCE', '', postChange] : []),
    ...(passGuidance?.text ? ['', passGuidance.heading, '', passGuidance.text] : []),
    ...(passGuidance ? ['', 'PASS RECORD', '', passRecordStep(passGuidance.task)] : []),
    '',
  ].join('\n');
}

// A pass task's selected Stack prose under its own heading; null for every other task.
function passPromptGuidance(task, stack) {
  const pass = PASSES.find((entry) => entry.task === task);
  return pass ? { task, heading: pass.heading, text: stack[pass.field] } : null;
}

// Every pass prompt ends with recording the pass, so the record lands in the pass's own commit.
function passRecordStep(task) {
  return [
    'Only once this pass has finished, make your last step the Genesis',
    `\`passes done ${task}\` operation, invoked as`,
    `\`.agents/skills/genesis-${task}/SKILL.md\` says. It records the time in`,
    `\`${PASS_RECORD_PATH}\`; leave that change uncommitted with the pass's other`,
    'changes, so the record lands in the same commit. Do not run it for a pass that',
    'stopped early, was abandoned, or still has failing checks.',
  ].join('\n');
}

function collaborationPromptContext(collaboration) {
  return {
    path: collaboration.path,
    status: collaboration.status,
    tone: collaboration.tone,
    responseLength: collaboration.responseLength,
    experience: collaboration.experience,
    explanationStyle: collaboration.explanationStyle,
    longChecks: collaboration.longChecks || 'unset',
    requirements: collaboration.requirements || 'Nothing.',
  };
}

function stableSessionPromptParts({ collaboration, engineering, installed }) {
  return installed
    ? { context: {}, collaborationGuidance: '', engineeringGuidance: '' }
    : {
        context: {
          collaboration: collaborationPromptContext(collaboration),
          engineering: engineeringPromptContext(engineering),
        },
        collaborationGuidance: collaboration.guidance,
        engineeringGuidance: engineering.guidance,
      };
}

async function collaborationForPrompt(projectRoot) {
  try {
    return await readCollaboration(projectRoot);
  } catch (error) {
    if (error?.code !== 'COLLABORATION_REQUIRED') throw error;
    const format = await inspectProjectFormatAtRoot(projectRoot);
    if (format.status !== 'uninitialized') throw error;
    return defaultCollaboration();
  }
}

async function generateAdoptionPrompt({ environment, instructions, program, request, root, sessionPrompt, stackPackages }) {
  const blueprint = await readBlueprint(root, { required: true });
  const stack = await readStack(root, { stackPackages });
  const availableStackPackages = [...new Set([...stack.stackPackages, ...stackPackages])];
  const [index, catalog] = await Promise.all([
    buildProjectIndex({ projectRoot: root, stackPackages, write: false }),
    listStackCatalogPieces({ projectRoot: root, stackPackages: availableStackPackages }),
  ]);
  const projectSkills = await inspectProjectSkills({ projectRoot: root, stack });
  const missing = missingStackResources({
    environment: withStackEnvironmentDefaults(environment, stack.environmentDefaults),
    resources: stack.resources,
  });
  return {
    status: 'ready',
    task: 'adopt',
    prompt: renderPrompt({
      instructions,
      request,
      context: {
        task: 'adopt',
        projectRoot: root,
        projectKind: 'existing',
        blueprint: { path: blueprint.path, source: blueprint.source },
        ...sessionPrompt.context,
        stack: stackPromptContext(stack),
        availableStackPieces: stackCatalogContext(catalog),
        program: programContext(program),
        resourceInputs: missing.length > 0
          ? { status: 'missing', diagnostics: missing }
          : { status: 'present' },
        codeIndex: codeIndexContext(index),
      },
      collaborationGuidance: sessionPrompt.collaborationGuidance,
      engineeringGuidance: sessionPrompt.engineeringGuidance,
      guidance: stack.guidance,
      adoption: stack.adoption,
      skills: renderAgentSkillCatalog(projectSkills.skills),
    }),
    warnings: [
      ...(program.diagnostic ? [program.diagnostic] : []),
      ...missing,
      ...projectSkills.diagnostics,
      ...index.diagnostics,
    ],
    verificationCommands: [],
  };
}

async function generateExplanationPrompt({ instructions, program, request, root, sessionPrompt, stackPackages, task }) {
  const blueprint = await readBlueprint(root, {
    required: true,
    requireDescription: task === 'program',
  });
  const [stack, index] = await Promise.all([
    readStack(root, { stackPackages }),
    buildProjectIndex({ projectRoot: root, stackPackages, write: false }),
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
        ...sessionPrompt.context,
        stack: stackPromptContext(stack),
        program: programContext(program),
        codeIndex: codeIndexContext(index),
      },
      collaborationGuidance: sessionPrompt.collaborationGuidance,
      engineeringGuidance: sessionPrompt.engineeringGuidance,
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

async function generateStartPrompt({
  inspection,
  hiddenStackPieces,
  instructions,
  program,
  request,
  root,
  sessionPrompt,
  stackPackages,
}) {
  inspection ??= await inspectProject({ projectRoot: root, stackPackages });
  if (inspection.state === 'adoption') {
    return {
      status: 'ready', task: 'start',
      prompt: renderPrompt({
        instructions: await startInstructions(instructions, 'existing-uninitialized'), request,
        context: { task: 'start', projectRoot: root, projectKind: 'existing-uninitialized', inspection,
          genesis: { initialized: inspection.projectFormat.status === 'current' }, ...sessionPrompt.context },
        collaborationGuidance: sessionPrompt.collaborationGuidance,
        engineeringGuidance: sessionPrompt.engineeringGuidance,
      }),
      warnings: inspection.diagnostics, verificationCommands: [],
    };
  }
  let blueprint;
  let uninitializedNew = false;
  try {
    blueprint = await readBlueprint(root, { required: true });
  } catch (error) {
    if (error?.code !== 'BLUEPRINT_REQUIRED') throw error;
    if (await classifyProjectKind({ projectRoot: root }) === 'new') {
      // An empty repository that was never initialized still opens a new-project
      // conversation; the agent initializes Genesis before writing intent.
      if (inspection.projectFormat?.status !== 'uninitialized') throw error;
      uninitializedNew = true;
      blueprint = { path: 'genesis/blueprint.md', description: null };
    }
  }
  if (!blueprint) {
    return {
      status: 'ready',
      task: 'start',
      prompt: renderPrompt({
        instructions: await startInstructions(instructions, 'existing-uninitialized'),
        request,
        context: {
          task: 'start',
          projectRoot: root,
          projectKind: 'existing-uninitialized',
          genesis: { initialized: false },
          ...sessionPrompt.context,
        },
        collaborationGuidance: sessionPrompt.collaborationGuidance,
        engineeringGuidance: sessionPrompt.engineeringGuidance,
      }),
      warnings: program.diagnostic ? [program.diagnostic] : [],
      verificationCommands: [],
    };
  }
  // Initialization writes the Stack; until then the selection is empty.
  const stack = uninitializedNew
    ? { components: [], stackPackages: [], guidance: '' }
    : await readStack(root, { stackPackages });
  const projectKind = await classifyProjectKind({
    projectRoot: root,
    stackComponents: stack.components,
  });
  const availableStackPackages = [...new Set([...stack.stackPackages, ...stackPackages])];
  const [catalog, availableEngineeringProfiles, projectSkills, renderedInstructions] = await Promise.all([
    projectKind === 'new'
      ? listStackCatalogPieces({ projectRoot: root, stackPackages: availableStackPackages })
      : Promise.resolve([]),
    projectKind === 'new'
      ? listEngineeringProfileCatalog()
        .then((profiles) => profiles.map(({ id, name, description }) => ({ id, name, description })))
      : Promise.resolve([]),
    inspectProjectSkills({ projectRoot: root, stack }),
    startInstructions(instructions, projectKind).then((text) => (uninitializedNew
      ? `${text}\n\nGenesis is not initialized in this repository yet. Before writing the Blueprint\nor selecting Stack components, run the Genesis \`init\` operation. Applying a\nready-made template initializes the project itself.`
      : text)),
  ]);
  return {
    status: 'ready',
    task: 'start',
    prompt: renderPrompt({
      instructions: renderedInstructions,
      request,
      context: {
        task: 'start',
        projectRoot: root,
        projectKind,
        blueprint: {
          path: blueprint.path,
          description: blueprint.description,
        },
        ...(uninitializedNew ? { genesis: { initialized: false } } : {}),
        ...sessionPrompt.context,
        stack: startStackContext(stack),
        ...(projectKind === 'new'
          ? {
            availableEngineeringProfiles,
            availableStackPieces: stackCatalogContext(catalog, hiddenStackPieces),
          }
          : { program: startProgramContext(program) }),
      },
      collaborationGuidance: sessionPrompt.collaborationGuidance,
      engineeringGuidance: sessionPrompt.engineeringGuidance,
      guidance: stack.guidance,
    }),
    warnings: [
      ...(program.diagnostic ? [program.diagnostic] : []),
      ...projectSkills.diagnostics,
    ],
    verificationCommands: [],
  };
}

/**
 * The prompt tasks Genesis renders, each with whether the selected Stack adds its own guidance to that task (Adoption,
 * Post-change or a pass's prose). A host offers a Stack-dependent operation, such as an automatic UI pass,
 * from this answer instead of inferring it from component ids.
 */
export async function inspectProjectPromptTasks({ projectRoot, stackPackages = [] } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const stack = await readStack(root, { stackPackages });
  const lanes = {
    adopt: stack.adoption,
    work: stack.postChange,
    ...Object.fromEntries(PASSES.map(({ task, field }) => [task, stack[field]])),
  };
  return {
    contract: GENESIS_CONTRACTS.promptTasks,
    tasks: [...TASKS].map((task) => ({ task, stackGuidance: Boolean(lanes[task]) })),
  };
}

/**
 * The passes a person can run, so a host lists them without naming any: each with its prompt task as `id`, a title,
 * a one-line description, a recommendation hint the host interprets itself, the request used when none is given, its
 * workflow skill, whether the selected Stack adds its own guidance to it, and when it last finished (`lastRun`, a UTC
 * time from genesis/passes.json, or null).
 */
export async function inspectProjectPasses({ projectRoot, stackPackages = [] } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const [stack, record] = await Promise.all([readStack(root, { stackPackages }), readPassRecord(root)]);
  return {
    contract: GENESIS_CONTRACTS.passes,
    passes: PASSES.map(({ task, title, description, recommend, request, field }) => ({
      id: task,
      title,
      description,
      recommend: { ...recommend },
      request,
      skill: `genesis-${task}`,
      stackGuidance: Boolean(stack[field]),
      lastRun: record[task] ?? null,
    })),
  };
}

export async function generateProjectPrompt({
  environment = process.env,
  hiddenStackPieces = [],
  projectRoot,
  request = '',
  sessionContextInstalled = false,
  stackPackages = [],
  task = 'work',
} = {}) {
  if (!TASKS.has(task)) {
    throw new GenesisError('PROMPT_TASK_INVALID', `Prompt task must be one of: ${[...TASKS].join(', ')}.`);
  }
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const userRequest = requestText(request, task);
  const openingInspection = task === 'start' ? await inspectProject({ projectRoot: root, stackPackages }) : null;
  if (openingInspection) {
    const inspection = openingInspection;
    if (inspection.state === 'attention') {
      return { status: 'ready', task: 'start',
        prompt: `This existing Genesis project needs attention. Preserve source and history; never offer a seed. Explain the reported issue and the exact next action. Do not run application verification on startup.\n\n${JSON.stringify(inspection, null, 2)}\n\nUSER REQUEST\n${userRequest}\n`,
        warnings: inspection.diagnostics, verificationCommands: [] };
    }
  }
  const [instructions, collaboration, engineering] = await Promise.all([
    readInstalledAsset(task),
    collaborationForPrompt(root),
    readEngineering(root),
  ]);
  const sessionPrompt = stableSessionPromptParts({
    collaboration,
    engineering,
    installed: sessionContextInstalled === true,
  });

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
        ...sessionPrompt.context,
      },
      collaborationGuidance: sessionPrompt.collaborationGuidance,
      engineeringGuidance: sessionPrompt.engineeringGuidance,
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
  if (task === 'start') {
    return generateStartPrompt({
      inspection: openingInspection,
      instructions,
      hiddenStackPieces,
      program,
      request: userRequest,
      root,
      sessionPrompt,
      stackPackages,
    });
  }
  if (task === 'adopt') {
    return generateAdoptionPrompt({
      environment,
      instructions,
      program,
      request: userRequest,
      root,
      sessionPrompt,
      stackPackages,
    });
  }
  let stack;
  if (task === 'work') {
    try {
      stack = await readStack(root, { stackPackages });
    } catch (error) {
      if (error?.code !== 'STACK_REQUIRED') throw error;
      return generateStartPrompt({
        instructions: await readInstalledAsset('start'),
        hiddenStackPieces,
        program,
        request: userRequest,
        root,
        sessionPrompt,
        stackPackages,
      });
    }
    if (stack.components.length === 0) {
      return generateStartPrompt({
        instructions: await readInstalledAsset('start'),
        hiddenStackPieces,
        program,
        request: userRequest,
        root,
        sessionPrompt,
        stackPackages,
      });
    }
  }
  if (['describe', 'program'].includes(task)) {
    return generateExplanationPrompt({
      instructions,
      program,
      request: userRequest,
      root,
      sessionPrompt,
      stackPackages,
      task,
    });
  }

  const blueprint = await readBlueprint(root, { required: true, requireDescription: true });
  stack ||= await readStack(root, { stackPackages });
  const [index, projectSkills] = await Promise.all([
    buildProjectIndex({ projectRoot: root, stackPackages, write: false }),
    inspectProjectSkills({ projectRoot: root, stack }),
  ]);
  const missing = missingStackResources({
    environment: withStackEnvironmentDefaults(environment, stack.environmentDefaults),
    resources: stack.resources,
  });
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
    ...sessionPrompt.context,
    stack: stackPromptContext(stack),
    program: programContext(program),
    resourceInputs: missing.length > 0
      ? { status: 'missing', diagnostics: missing }
      : { status: 'present' },
    verificationCommands: stack.verificationCommands.map(({ label, argv }) => ({ label, argv })),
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
    collaborationGuidance: sessionPrompt.collaborationGuidance,
    engineeringGuidance: sessionPrompt.engineeringGuidance,
    guidance: stack.guidance,
    skills: renderAgentSkillCatalog(projectSkills.skills),
    postChange: task === 'work' ? stack.postChange : '',
    passGuidance: passPromptGuidance(task, stack),
  });
  return {
    status: 'ready',
    task,
    prompt,
    warnings,
    verificationCommands: context.verificationCommands,
  };
}
