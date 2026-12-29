import path from 'node:path';

import { readInstalledAsset } from './assets.js';
import { inspectProjectSkills, renderAgentSkillCatalog } from './agent-skills.js';
import { MACHINE_CITY_PATH, PROGRAM_CITY_PATH, stackIndexers } from './code-index.js';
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
import { inspectionRoot } from './git.js';
import { inspectProgram } from './program.js';
import { inspectVerification } from './project-state.js';
import { stackResourceInputs } from './stack-preflight.js';
import { spokenList, stableJson } from './utils.js';
import { classifyProjectKind } from './project-files.js';
import { inspectProjectFormatAtRoot } from './project-format.js';
import { inspectProject } from './project-inspection.js';
import { masterPassSection, masterSelection } from './master-pass.js';
import { isProjectContentPath } from './paths.js';
import { subsystemOwning } from './subsystems.js';
import { SHOT_THEMES, SHOT_WIDTHS } from './screenshots.js';
import { baseRequest, MASTER_PASS, PASSES, runRequest } from './passes.js';
import { inHeadHistory, inspectPassRecord, passRecordStart, passRecordStarts } from './pass-record.js';
import { passCommandName, passHostName } from './pass-state.js';
import { changedSince, connectedSourceNames, sourceLinesOf, sourceSize } from './source-size.js';
import { gitOrEmpty, runGitText } from './process.js';

const TASKS = new Set([
  'start', 'adopt', 'work', ...PASSES.map(({ task }) => task), MASTER_PASS.task, 'program', 'blueprint', 'describe',
]);
/** Every prompt task Genesis renders, the passes' tasks among them. */
export const PROMPT_TASKS = Object.freeze([...TASKS]);
// Each task's request when none is given. A pass task asked for bare runs as its pass, over the whole app, except
// Deslop and the UI pass, which bare work on the agent's own changes for the current task, and the review, which keeps
// its own; their passes, like every pass, cover the whole app.
const DEFAULT_REQUEST = {
  start: 'Start a conversation about this project.',
  adopt: 'Import the existing project into a truthful Genesis project contract.',
  work: 'Implement the product intent expressed by the current Blueprint.',
  ...Object.fromEntries(PASSES.map((pass) => [pass.task, runRequest(pass)])),
  deslop: 'Deslop your own changes for the current task.',
  'ui-pass': 'UI pass your own changes for the current task.',
  [MASTER_PASS.task]: MASTER_PASS.request,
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

async function observeProgram(projectRoot, stackPackages) {
  try {
    return await inspectProgram(projectRoot, { stackPackages });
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

// A run over the changes since a commit gives in full only the subsystems and Program modules those changes touch, and
// names every other one by its directory or path, so its prompt carries what the changes need and loses nothing. A
// module is touched when the changes touch its Program file or a source it cites; a subsystem when they touch a file
// of the project's own source in its directory, or one of its modules.
function scopedProgramContext(program, commit, changed) {
  const context = programContext(program);
  const map = program.subsystemMap;
  if (!map?.subsystems?.length) return context;
  const files = new Set(changed);
  const modules = new Set(program.modules
    .filter((module) => files.has(module.path) || module.sources.some((source) => files.has(source)))
    .map(({ path: modulePath }) => modulePath));
  const subsystems = new Set([
    ...changed.filter(isProjectContentPath).map((file) => subsystemOwning(map.subsystems, file)?.id),
    ...program.modules.filter((module) => modules.has(module.path)).map(({ subsystem }) => subsystem),
  ].filter(Boolean));
  return {
    ...context,
    scope: `The changes since commit ${commit} touch ${subsystems.size} of `
      + `${map.subsystems.length} subsystems and ${modules.size} of ${program.modules.length} Program modules, given here `
      + 'in full; every other subsystem is named only by its id and directory, and every other module only by its path '
      + `and subsystem. Read one in \`${map.path}\` or at its path when the work reaches it.`,
    subsystemMap: {
      ...map,
      subsystems: map.subsystems.map((entry) => (subsystems.has(entry.id)
        ? entry
        : { id: entry.id, sourceRoot: entry.sourceRoot })),
    },
    modules: context.modules.map((module) => (modules.has(module.path)
      ? module
      : { path: module.path, subsystem: module.subsystem })),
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

// Where the Cities are, which indexers Machine City uses and the Program City's operations, from the Stack and the
// Program the prompt already read. A prompt never builds or reads the code index, so composing one does not grow with
// the codebase; the index operation searches and refreshes it and reports its diagnostics.
function codeIndexContext(stack, program) {
  return {
    machineCity: {
      path: MACHINE_CITY_PATH,
      indexers: stackIndexers(stack),
    },
    programCity: {
      path: PROGRAM_CITY_PATH,
      status: program.status,
      operations: program.modules.length,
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
    ...(passGuidance?.run ? ['', 'PASS RUN', '', passRunScope(passGuidance.title, passGuidance.run, passGuidance.connected, passGuidance.task)] : []),
    ...(passGuidance?.ledger ? ['', 'PASS LEDGER', '', passGuidance.ledger] : []),
    ...(passGuidance?.screenshots ? ['', 'SCREENSHOTS', '', passGuidance.screenshots.trim()] : []),
    ...(passGuidance?.master ? ['', 'MASTER PASS', '', passGuidance.master] : []),
    ...(passGuidance?.report ? ['', 'PASS REPORT', '', passGuidance.report.trim()] : []),
    '',
  ].join('\n');
}

// A run's label with its size, in the files and lines its changes touch, for a person to see what it takes.
function sized(label, size) {
  if (!size) return label;
  const text = `${size.files.toLocaleString('en-US')} files, ${size.lines.toLocaleString('en-US')} lines`;
  return label.endsWith(')') ? `${label.slice(0, -1)}; ${text})` : `${label} (${text})`;
}

// A run since the last completed one: the commit it starts from, while that commit is in HEAD's history, and the
// commits since it.
function sinceRun(since, request) {
  return {
    id: 'since-last',
    label: `Since last completed (${since.commit}, ${since.commitsSince} ${since.commitsSince === 1 ? 'commit' : 'commits'})`,
    request,
    commit: since.commit,
    commitsSince: since.commitsSince,
  };
}

// The runs a pass offers: the whole app, and, while the commit of its last completed run is in HEAD's history, the
// changes since that commit.
function passRuns(pass, since) {
  return [
    { id: 'whole', label: 'Whole app', request: runRequest(pass) },
    ...(since ? [sinceRun(since, runRequest(pass, since.commit))] : []),
  ];
}

// The Master pass's runs: the whole app, and the changes since its last completed run, each with the request for every
// pass and, as `selectedRequest`, the request for the passes a person chooses, `{passes}` standing for their names
// separated by commas. In a listing the run since the last one is sized by the files its changes touch (`changed`).
function masterRuns(since, changed = null) {
  return [
    { id: 'whole', label: 'Whole app', request: MASTER_PASS.request },
    ...(since ? [sinceRun(since, `${MASTER_PASS.title}: the changes since commit ${since.commit}, judged against the whole app.`)] : []),
  ].map((run) => {
    const size = run.id === 'whole' ? null : changed;
    return {
      ...run,
      label: sized(run.label, size),
      selectedRequest: run.request.replace(MASTER_PASS.title, `${MASTER_PASS.title} ({passes})`),
      ...size,
    };
  });
}

// A request's last paragraph: a host may frame Genesis's request with its own paragraphs before it.
function lastParagraph(request) {
  return request.trim().split(/\n[ \t]*\n/u).at(-1).trim();
}

// The pass run a request asks for, alone or as the last paragraph after a host's own framing: the whole app, the
// changes since a commit in HEAD's history (runRequest), or, for the review and Deslop alone, the diff since a base
// commit, which they read for a pass run's own changes (baseRequest). Null for any other request, which runs the task
// without a pass run.
async function requestedRun(root, pass, request) {
  const last = lastParagraph(request);
  if (last === runRequest(pass)) return { id: 'whole', request: last };
  // Only the review and Deslop of a pass run's own changes run over a base: no other pass skips its ledger.
  const forms = [['since', runRequest(pass, '{base}')], ...(['review', 'deslop'].includes(pass.task) ? [['base', baseRequest(pass)]] : [])];
  for (const [id, template] of forms) {
    const [before, after] = template.split('{base}');
    if (!last.startsWith(before) || !last.endsWith(after) || last.length <= before.length + after.length) continue;
    const commit = last.slice(before.length, last.length - after.length);
    const found = /^[0-9a-f]{7,64}$/u.test(commit) && await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);
    if (!found || (id === 'since' && !await inHeadHistory(root, found))) {
      throw new GenesisError('PASS_REQUEST_INVALID', `The ${pass.title} cannot start from "${commit}": `
        + 'name a commit in HEAD\'s history by its hash.', { pass: pass.task });
    }
    return { id, request: last, commit };
  }
  return null;
}

const OWN_SOURCE = 'Generated output, build artifacts, vendored or copied third-party code, dependency directories and '
  + 'lockfiles are never part of it. This scope replaces the task\'s default scope.';

// The repositories the app is built from beside the project's own, which a run over the whole app covers too.
function builtFrom(connected = []) {
  if (!connected.length) return '';
  const named = connected.map((name) => `\`${name}\``);
  return `, and the source of the ${named.length > 1 ? 'repositories' : 'repository'} it is built from, ${spokenList(named)}, `
    + 'every file of it the app takes';
}

// What a pass run covers; `connected` names the repositories the app is built from. The review's changed ranges
// leave out the declared test files, so its listing is `--pass review`.
function passRunScope(title, run, connected = [], task = null) {
  if (run.id === 'whole') {
    return `This request is a ${title} run over the whole app: the project's own source in every subsystem`
      + `${builtFrom(connected)}, whoever changed it and whenever, read file by file as PASS LEDGER says. ${OWN_SOURCE}`;
  }
  if (run.id === 'since') {
    return `This request is a ${title} run over the changes since commit ${run.commit}, judged against the whole app `
      + `and read range by range as PASS LEDGER says: the ranges the Genesis \`inspect changes --since ${run.commit}`
      + `${task === 'review' ? ' --pass review' : ''}\` operation lists, each read with its context, or the whole app `
      + `where it reports the fallback. ${OWN_SOURCE}`;
  }
  return `This request is a ${title} run over the changes since commit ${run.commit}, judged against the whole app. `
    + `Start from \`git diff ${run.commit}\` and the files it touches, then judge them against the rest of the `
    + 'project\'s own source, where what they duplicate, should reuse or lack shows, and fix what they need wherever '
    + 'the fix lands; what those changes neither touch nor cause is outside this scope. '
    + `${OWN_SOURCE}`;
}

// Where a pass keeps its own files: in Git's own directory for this worktree, never committed or pushed, so they
// survive an interrupted run.
async function passPath(root, name) {
  return path.resolve(root, await runGitText(root, ['rev-parse', '--git-path', `genesis/passes/${name}`]));
}

// A prompt's text for who runs a pass's steps: each `[standalone]` block, up to its `[host]` and `[end]` lines, where
// the agent runs them all, or its `[host]` block where a host does (GENESIS_PASS_HOST); the marker lines go. The
// command that runs the procedure stands in for `{passCommand}`, and the host's name for `{passHost}`.
function withPassCommand(text) {
  const host = passHostName();
  const kept = text.replace(/^\[standalone\]\n([\s\S]*?)(?:^\[host\]\n([\s\S]*?))?^\[end\]\n/gmu, (_, alone, hosted = '') => (host ? hosted : alone))
    .replace(/^\[host\]\n([\s\S]*?)^\[end\]\n/gmu, (_, hosted) => (host ? hosted : ''));
  return kept.replaceAll('{passCommand}', passCommandName()).replaceAll('{passHost}', host ?? '');
}

// The shared screenshot rules, with the one width and theme set every screenshot pass shoots.
async function sharedScreenshotRules() {
  return (await readInstalledAsset('pass-screenshots'))
    .replace('{widths}', spokenList(SHOT_WIDTHS)).replace('{themes}', spokenList(SHOT_THEMES));
}

// A pass run's PASS LEDGER: where its checklist and working files live, then prompts/pass-ledger.txt.
async function ledgerGuidance(root, task, request) {
  const [folder, guidance] = await Promise.all([passPath(root, task), readInstalledAsset('pass-ledger')]);
  return `This run's checklist is the file \`${folder}.md\`. Everything the run or its helper agents write and read `
    + `again stays in the folder \`${folder}\`, which every helper's brief names: never \`/tmp\`, \`$TMPDIR\` or another `
    + `folder.\n\n${withPassCommand(guidance.trim()).replaceAll('{pass}', task).replace('{request}', () => request)}`;
}

// A pass task's selected Stack prose under its own heading, its run with its PASS LEDGER, the shared screenshot rules
// for a pass that takes screenshots, and its PASS REPORT. Null for other tasks.
function passPromptGuidance({ pass, stack, run, report, ledger, screenshots, connected }) {
  if (!pass) return null;
  return {
    task: pass.task,
    title: pass.title,
    heading: pass.heading,
    text: stack[pass.field],
    run,
    connected,
    ledger,
    screenshots,
    report,
  };
}

// The passes a Master pass runs: every pass, in the Master order.
const MASTER_OFFERED = MASTER_PASS.order.map((task) => PASSES.find((pass) => pass.task === task));

// A Master pass's prompt: the passes its request selects, in order, and the queue that runs them. A request that is
// not one of its runs, or names no pass Genesis has, is refused here, before anything else is read.
async function masterPromptGuidance({ root, request, connectedRoots = [] }) {
  connectedSourceNames(root, connectedRoots);
  const { record } = await inspectPassRecord(root);
  const runs = masterRuns(await passRecordStart(root, MASTER_PASS.task, record[MASTER_PASS.task] ?? null));
  const selected = masterSelection(lastParagraph(request), runs, MASTER_OFFERED);
  if (!selected) {
    throw new GenesisError('PASS_REQUEST_INVALID', `A ${MASTER_PASS.title} request is ${runs.map(({ request: text }) => `"${text}"`).join(' or ')}, `
      + `naming the passes to run, if not all, in brackets after "${MASTER_PASS.title}", such as "${MASTER_PASS.title} (security, data, deslop) the whole app."`);
  }
  return { commit: selected.run.commit ?? null, master: masterPassSection({ ...selected, connectedRoots }) };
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

// The declared resources' Env inputs, checked against the Env the host passes as the one the project's commands
// receive. Without it Genesis cannot see that Env (its own process's is not it), so the inputs are unknown, never
// missing. A resource the host names as not created yet, created at the session's first command, has no inputs in
// that Env until then: it is pending, never missing.
function resourceInputs(environment, stack, pendingResources) {
  const { status, missing: unmet } = stackResourceInputs({ environment, stack });
  if (status === 'unknown') return { context: { status, reason: 'Env not visible to Genesis' }, missing: unmet };
  const created = new Set(pendingResources.map(({ component, id }) => `${component}\0${id}`));
  const isPending = ({ details }) => created.has(`${details.component}\0${details.resource}`);
  const missing = unmet.filter((diagnostic) => !isPending(diagnostic));
  const pending = unmet.filter(isPending).map(({ details: { component, resource } }) => ({
    component,
    resource,
    message: `The Stack's ${resource} resource is created at the session's first command, which then receives its inputs.`,
  }));
  const context = missing.length > 0
    ? { status: 'missing', diagnostics: missing }
    : { status: pending.length > 0 ? 'pending' : 'present' };
  return { context: pending.length > 0 ? { ...context, pending } : context, missing };
}

async function generateAdoptionPrompt({
  environment, instructions, pendingResources, program, request, root, sessionPrompt, stackPackages,
}) {
  const blueprint = await readBlueprint(root, { required: true });
  const stack = await readStack(root, { stackPackages });
  const availableStackPackages = [...new Set([...stack.stackPackages, ...stackPackages])];
  const catalog = await listStackCatalogPieces({ projectRoot: root, stackPackages: availableStackPackages });
  const projectSkills = await inspectProjectSkills({ projectRoot: root, stack });
  const { context: inputs, missing } = resourceInputs(environment, stack, pendingResources);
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
        resourceInputs: inputs,
        codeIndex: codeIndexContext(stack, program),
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
    ],
    verificationCommands: [],
  };
}

async function generateExplanationPrompt({ instructions, program, request, root, sessionPrompt, stackPackages, task }) {
  const blueprint = await readBlueprint(root, {
    required: true,
    requireDescription: task === 'program',
  });
  const stack = await readStack(root, { stackPackages });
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
        codeIndex: codeIndexContext(stack, program),
      },
      collaborationGuidance: sessionPrompt.collaborationGuidance,
      engineeringGuidance: sessionPrompt.engineeringGuidance,
      guidance: stack.guidance,
      skills: renderAgentSkillCatalog(projectSkills.skills),
    }),
    warnings: [
      ...(program.diagnostic ? [program.diagnostic] : []),
      ...projectSkills.diagnostics,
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
  inspection ??= await inspectProject({ projectRoot: root, rootMode: 'directory', stackPackages });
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
export async function inspectProjectPromptTasks({ projectRoot, stackPackages = [], rootMode = 'repository' } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Prompt tasks' });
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
 * a one-line description, a recommendation hint the host interprets itself, its request over the whole app, its
 * workflow skill, whether the selected Stack guides it, whether it takes screenshots, when it last finished
 * (`lastRun`, a UTC time from the pass record, or null) and the runs it offers (`runs`), each with a label and its
 * request: the whole app, and the changes since its last completed run.
 * `master` is the Master pass: the passes it runs, in its order, when its request names none; those it runs only when
 * named (`onlyWhenNamed`); when it last finished and with which passes; and its runs, each with the request for every
 * pass and `selectedRequest` for the passes a person chooses. Only its run since its last one is sized, by the source
 * files its changes touch, so a listing costs the same whatever the number of files.
 * `connectedRoots`, as for a prompt, are the repositories the app is built from, checked as a prompt checks them.
 * The default `rootMode: 'repository'` discovers the enclosing Git worktree; `'directory'` takes an explicit absolute
 * directory the caller knows is the root of a Git worktree, without asking Git for it.
 */
export async function inspectProjectPasses({ projectRoot, rootMode = 'repository', stackPackages = [], connectedRoots = [] } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Pass inspection' });
  connectedSourceNames(root, connectedRoots);
  const [stack, { record }] = await Promise.all([readStack(root, { stackPackages }), inspectPassRecord(root)]);
  const starts = await passRecordStarts(root, [...PASSES, MASTER_PASS].map(({ task }) => [task, record[task] ?? null]));
  const since = starts.get(MASTER_PASS.task) ?? null;
  const changed = since && sourceSize(await sourceLinesOf(root, stack, await changedSince(root, since.commit)));
  const masterRecord = record[MASTER_PASS.task] ?? null;
  return {
    contract: GENESIS_CONTRACTS.passes,
    passes: PASSES.map((pass) => ({
      id: pass.task,
      title: pass.title,
      description: pass.description,
      recommend: { ...pass.recommend },
      request: pass.request,
      skill: `genesis-${pass.task}`,
      stackGuidance: Boolean(stack[pass.field]),
      screenshots: Boolean(pass.screenshots),
      lastRun: record[pass.task]?.lastRun ?? null,
      notApplicable: record[pass.task]?.notApplicable ? { reason: record[pass.task].notApplicable, decidedAt: record[pass.task].decidedAt } : null,
      runs: record[pass.task]?.notApplicable ? [] : passRuns(pass, starts.get(pass.task)),
    })),
    master: {
      id: MASTER_PASS.task,
      title: MASTER_PASS.title,
      description: MASTER_PASS.description,
      request: MASTER_PASS.request,
      skill: `genesis-${MASTER_PASS.task}`,
      lastRun: masterRecord?.lastRun ?? null,
      lastPasses: masterRecord?.passes ?? null,
      passes: MASTER_OFFERED.filter((pass) => !pass.onlyWhenNamed && !record[pass.task]?.notApplicable).map(({ task }) => task),
      notApplicable: MASTER_OFFERED.filter((pass) => record[pass.task]?.notApplicable).map(({ task }) => task),
      onlyWhenNamed: MASTER_OFFERED.filter((pass) => pass.onlyWhenNamed).map(({ task }) => task),
      runs: masterRuns(since, changed),
    },
  };
}

/**
 * A task's prompt. `environment` is the Env the project's commands receive, which only the caller knows: the CLI's own
 * environment, or the one a host gives a session's commands. The declared resource inputs are checked against it, and
 * reported unknown without it. `pendingResources` names the declared resources ({ component, id }) the host has not
 * created yet and creates at the session's first command: their inputs are pending, not missing. `connectedRoots` are
 * the absolute roots of the repositories the app is built from beside the project's own (a host's copies of its
 * connected repositories): a pass's run over the whole app covers their source too.
 */
export async function generateProjectPrompt({
  connectedRoots = [],
  environment = null,
  pendingResources = [],
  hiddenStackPieces = [],
  projectRoot,
  request = '',
  sessionContextInstalled = false,
  stackPackages = [],
  task = 'work',
  rootMode = 'repository',
} = {}) {
  if (!TASKS.has(task)) {
    throw new GenesisError('PROMPT_TASK_INVALID', `Prompt task must be one of: ${[...TASKS].join(', ')}.`);
  }
  if (!Array.isArray(pendingResources)
    || pendingResources.some((entry) => typeof entry?.component !== 'string' || typeof entry?.id !== 'string')) {
    throw new TypeError('pendingResources lists the resources the host creates later, each as { component, id }.');
  }
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Prompt' });
  const userRequest = requestText(request, task);
  const pass = PASSES.find((entry) => entry.task === task);
  const master = task === MASTER_PASS.task;
  const run = pass ? await requestedRun(root, pass, userRequest) : null;
  const masterGuidance = master ? await masterPromptGuidance({ root, request: userRequest, connectedRoots }) : null;
  const openingInspection = task === 'start' ? await inspectProject({ projectRoot: root, rootMode: 'directory', stackPackages }) : null;
  if (openingInspection) {
    const inspection = openingInspection;
    if (inspection.state === 'attention') {
      return { status: 'ready', task: 'start',
        prompt: `This existing Genesis project needs attention. Preserve source and history; never offer a seed. Explain the reported issue and the exact next action. Do not run application verification on startup.\n\n${JSON.stringify(inspection, null, 2)}\n\nUSER REQUEST\n${userRequest}\n`,
        warnings: inspection.diagnostics, verificationCommands: [] };
    }
  }
  const [instructions, collaboration, engineering, passReport, ledger, screenshotGuidance] = await Promise.all([
    readInstalledAsset(task).then(withPassCommand),
    collaborationForPrompt(root),
    readEngineering(root),
    pass || master ? readInstalledAsset('pass-report').then(withPassCommand) : '',
    run && run.id !== 'base' ? ledgerGuidance(root, task, run.request) : '',
    pass?.screenshots ? sharedScreenshotRules() : '',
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

  const program = await observeProgram(root, stackPackages);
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
      pendingResources,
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
  const projectSkills = await inspectProjectSkills({ projectRoot: root, stack });
  const { context: inputs, missing } = resourceInputs(environment, stack, pendingResources);
  // A run over the changes since a commit, a pass's or a Master pass's, carries only the Program they touch.
  const changesSince = run?.commit ?? masterGuidance?.commit ?? null;
  const warnings = [
    ...(program.diagnostic ? [program.diagnostic] : []),
    ...missing,
    ...projectSkills.diagnostics,
  ];
  const context = {
    task,
    projectRoot: root,
    blueprint: { path: blueprint.path, description: blueprint.description },
    ...sessionPrompt.context,
    stack: stackPromptContext(stack),
    program: changesSince
      ? scopedProgramContext(program, changesSince, await changedSince(root, changesSince))
      : programContext(program),
    resourceInputs: inputs,
    verificationCommands: stack.verificationCommands.map(({ label, argv }) => ({ label, argv })),
    agentSkills: { status: projectSkills.status },
    codeIndex: codeIndexContext(stack, program),
  };
  if (task === 'review') {
    const verification = await inspectVerification({ projectRoot: root, rootMode: 'directory', stack });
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
    passGuidance: masterGuidance ? { ...masterGuidance, report: passReport } : passPromptGuidance({
      pass,
      stack,
      run,
      report: passReport,
      ledger,
      screenshots: screenshotGuidance,
      connected: connectedSourceNames(root, connectedRoots),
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
