import path from 'node:path';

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
import { asDiagnostic, GenesisError } from './errors.js';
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
import { PASS_RECORD_PATH, passRecordCommit, readPassRecord } from './pass-record.js';
import { projectPassSupport } from './pass-support.js';
import { runGitText } from './process.js';

const TASKS = new Set(['start', 'adopt', 'work', ...PASSES.map(({ task }) => task), 'program', 'blueprint', 'describe', 'review']);
/** Every prompt task Genesis renders, the passes' tasks among them. */
export const PROMPT_TASKS = Object.freeze([...TASKS]);
// Each task's request when none is given. A pass task asked for bare runs as its pass, except Deslop and the UI pass,
// which bare work on the agent's own changes for the current task; their passes, like every pass, cover the whole app.
const DEFAULT_REQUEST = {
  start: 'Start a conversation about this project.',
  adopt: 'Import the existing project into a truthful Genesis project contract.',
  work: 'Implement the product intent expressed by the current Blueprint.',
  ...Object.fromEntries(PASSES.map(({ task, request }) => [task, request])),
  deslop: 'Deslop your own changes for the current task.',
  'ui-pass': 'UI pass your own changes for the current task.',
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
    ...(passGuidance?.run ? ['', 'PASS RUN', '', passRunScope(passGuidance.title, passGuidance.run)] : []),
    ...(passGuidance?.deep ? ['', 'DEEP RUN', '', passGuidance.deep] : []),
    ...(passGuidance?.report ? ['', 'PASS REPORT', '', passGuidance.report.trim()] : []),
    ...(passGuidance?.record ? ['', 'PASS RECORD', '', passRecordStep(passGuidance.task, Boolean(passGuidance.deep))] : []),
    '',
  ].join('\n');
}

// The runs a pass offers, each with the request Genesis writes for it: the whole app, always; while the commit of the
// pass's last completed run is in HEAD's history, the changes since that commit judged against the whole app; and,
// when the project's own Genesis runs it, the whole app deeply, item by item. Every run records the pass, so a whole
// or deep run followed by runs since the last one covers every change.
function passRuns(pass, since, deep) {
  return [
    { id: 'whole', label: 'Whole app', request: pass.request },
    ...(since ? [{
      id: 'since-last',
      label: `Since last completed (${since.commit}, ${since.commitsSince} ${since.commitsSince === 1 ? 'commit' : 'commits'})`,
      request: `${pass.title}: the changes since commit ${since.commit}, judged against the whole app.`,
      commit: since.commit,
      commitsSince: since.commitsSince,
    }] : []),
    ...(deep ? [{ id: 'deep', label: 'Deep', request: pass.request.replace(/\.$/u, ' deeply.') }] : []),
  ];
}

async function projectPassRuns(root, pass, lastRun, deep) {
  return passRuns(pass, await passRecordCommit(root, pass.task, lastRun), deep);
}

// The run a request asks for: one of the pass's runs whose request it is, alone or as the last paragraph after a host's
// own framing. Genesis wrote those requests, so nothing is read into other wording: any other request, such as one
// commit or the agent's own changes, runs the task and is never the pass.
function requestedRun(runs, request) {
  const last = request.trim().split(/\n[ \t]*\n/u).at(-1).trim();
  return runs.find((run) => run.request === last) ?? null;
}

const OWN_SOURCE = 'Generated output, build artifacts, vendored or copied third-party code, dependency directories and '
  + 'lockfiles are never part of it. This scope replaces the task\'s default scope.';

// What a pass run covers, for every pass alike.
function passRunScope(title, run) {
  if (run.id === 'whole') {
    return `This request is a ${title} run over the whole app: the project's own source in every subsystem, whoever `
      + `changed it and whenever. ${OWN_SOURCE}`;
  }
  if (run.id === 'deep') {
    return `This request is a deep ${title} run over the whole app: the project's own source in every subsystem, `
      + `whoever changed it and whenever, worked through item by item as DEEP RUN says. ${OWN_SOURCE}`;
  }
  return `This request is a ${title} run over the changes since commit ${run.commit}, the commit of its last completed `
    + `run, judged against the whole app. Start from those changes: \`git diff ${run.commit}\` and the files it touches. `
    + 'Then judge them against the rest of the project\'s own source, because what they duplicate, what they should '
    + 'reuse and the checks they lack show only there, and make the pass\'s changes wherever that leads: the diff is '
    + `where the run starts, not its limit. ${OWN_SOURCE}`;
}

// How a deep run works, for every pass alike, written once in prompts/pass-deep.txt; each pass's skill adds only its
// lens's checklist items. The run keeps its checklist in Git's own directory for this worktree, which is never
// committed or pushed, so it survives an interrupted run and is found again when the run continues.
async function deepRunGuidance(root, task) {
  const [checklist, guidance] = await Promise.all([
    runGitText(root, ['rev-parse', '--git-path', `genesis/passes/${task}.md`]),
    readInstalledAsset('pass-deep'),
  ]);
  return `Keep this run's checklist at \`${path.resolve(root, checklist)}\`.\n\n${guidance.trim()}`;
}

// A pass task's selected Stack prose under its own heading, the pass run its request asks for with a deep run's
// guidance, what every report of the pass states (whatever its scope, so no report overstates its coverage), and
// whether its prompt records the pass: only for one of the pass's own runs, and only when the project's own Genesis
// runs and records it. Null for other tasks.
function passPromptGuidance({ pass, stack, run, support, report, deep }) {
  if (!pass) return null;
  return {
    task: pass.task,
    title: pass.title,
    heading: pass.heading,
    text: stack[pass.field],
    run,
    deep,
    report,
    record: Boolean(run) && support.unavailableFor(pass) === null,
  };
}

// A pass's prompt ends with recording the pass, so the record lands in the pass's own commit: with its other changes,
// left uncommitted, or, for a deep run, which commits its work as it goes, as the run's last commit.
function passRecordStep(task, committed) {
  return [
    'Only once this pass has finished, make your last step the Genesis',
    `\`passes done ${task}\` operation, invoked as`,
    `\`.agents/skills/genesis-${task}/SKILL.md\` says. It records the time in`,
    ...(committed ? [
      `\`${PASS_RECORD_PATH}\`; commit that change as the run's last commit, so the`,
      'record lands in the run\'s own history. Do not run it for a pass that',
    ] : [
      `\`${PASS_RECORD_PATH}\`; leave that change uncommitted with the pass's other`,
      'changes, so the record lands in the same commit. Do not run it for a pass that',
    ]),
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
 * a one-line description, a recommendation hint the host interprets itself, the pass's own request (the whole app),
 * its workflow skill, whether the selected Stack adds its own guidance to it, when it last finished (`lastRun`, a UTC
 * time from genesis/passes.json, or null), why the project's own Genesis cannot run it (`unavailable`, naming the
 * update, or null) and the runs it offers (`runs`, none when unavailable), each with a label and the request a host
 * sends for it as written. The top-level `unavailable` says why that Genesis runs no pass at all, or is null.
 */
export async function inspectProjectPasses({ projectRoot, stackPackages = [] } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const [stack, record, support] = await Promise.all([
    readStack(root, { stackPackages }),
    readPassRecord(root),
    projectPassSupport(root),
  ]);
  return {
    contract: GENESIS_CONTRACTS.passes,
    unavailable: support.unavailable,
    passes: await Promise.all(PASSES.map(async (pass) => {
      const lastRun = record[pass.task] ?? null;
      const unavailable = support.unavailableFor(pass);
      return {
        id: pass.task,
        title: pass.title,
        description: pass.description,
        recommend: { ...pass.recommend },
        request: pass.request,
        skill: `genesis-${pass.task}`,
        stackGuidance: Boolean(stack[pass.field]),
        lastRun,
        unavailable,
        runs: unavailable ? [] : await projectPassRuns(root, pass, lastRun, support.deep),
      };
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
  // A pass task's prompt sends the agent to the project's own Genesis skill for it, so that Genesis must have it.
  const pass = PASSES.find((entry) => entry.task === task);
  const passSupport = pass ? await projectPassSupport(root) : null;
  if (pass && !passSupport.has(pass)) {
    throw new GenesisError('PASS_UNAVAILABLE', passSupport.unavailableFor(pass), { pass: task });
  }
  // The pass's runs, to recognise one of their requests; a malformed record leaves only the whole run, with a warning.
  const passWarnings = [];
  let runs = pass ? passRuns(pass, null, passSupport.deep) : [];
  if (pass) {
    try {
      runs = await projectPassRuns(root, pass, (await readPassRecord(root))[task] ?? null, passSupport.deep);
    } catch (error) {
      if (error?.code !== 'PASS_RECORD_INVALID') throw error;
      passWarnings.push(asDiagnostic(error));
    }
  }
  const run = pass ? requestedRun(runs, userRequest) : null;
  const openingInspection = task === 'start' ? await inspectProject({ projectRoot: root, stackPackages }) : null;
  if (openingInspection) {
    const inspection = openingInspection;
    if (inspection.state === 'attention') {
      return { status: 'ready', task: 'start',
        prompt: `This existing Genesis project needs attention. Preserve source and history; never offer a seed. Explain the reported issue and the exact next action. Do not run application verification on startup.\n\n${JSON.stringify(inspection, null, 2)}\n\nUSER REQUEST\n${userRequest}\n`,
        warnings: inspection.diagnostics, verificationCommands: [] };
    }
  }
  const [instructions, collaboration, engineering, passReport, deepGuidance] = await Promise.all([
    readInstalledAsset(task),
    collaborationForPrompt(root),
    readEngineering(root),
    pass ? readInstalledAsset('pass-report') : '',
    run?.id === 'deep' ? deepRunGuidance(root, task) : '',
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
    ...passWarnings,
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
    passGuidance: passPromptGuidance({
      pass,
      stack,
      run,
      support: passSupport,
      report: passReport,
      deep: deepGuidance,
    }),
  });
  return {
    status: 'ready',
    task,
    prompt,
    warnings,
    verificationCommands: context.verificationCommands,
  };
}
