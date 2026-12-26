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
import { asDiagnostic, GenesisError } from './errors.js';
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
import { baseRequest, earlierRunRequest, MASTER_PASS, PASSES, runRequest } from './passes.js';
import {
  inHeadHistory, inspectPassRecord, oldRecordMessage, passRecordStart, passRecordStarts, uncommittedRecordMessage,
  unknownRecordMessage,
} from './pass-record.js';
import { projectPassSupport } from './pass-support.js';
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

// The runs a pass offers, each with the request Genesis writes for it: the whole app, always; and, while the commit of
// the pass's last completed run is in HEAD's history, the changes since that commit judged against the whole app. Both
// read every file of their scope, and both are the pass, recorded once declared finished, so a whole run followed by
// runs since the last one covers every change.
function passRuns(pass, since) {
  return [
    { id: 'whole', label: 'Whole app', request: runRequest(pass) },
    ...(since ? [sinceRun(since, runRequest(pass, since.commit))] : []),
  ];
}

// A pass's own runs, whose requests make a prompt the pass: its runs, from where its run since its last completed one
// starts (`since`), and, once a Master pass has completed, its run over the changes since the commit the Master pass
// counts from (`masterStart`), with the request form of the pass's own run since a commit, which a Master pass begun
// by an earlier Genesis gave a pass with no record of its own (one now gives such a pass its whole run).
function ownPassRuns(pass, since, masterStart) {
  return [
    ...passRuns(pass, since),
    ...(masterStart ? [{ id: 'master-since', request: runRequest(pass, masterStart.commit), commit: masterStart.commit }] : []),
  ];
}

// The Master pass's runs: the whole app, and the changes since its last completed run, each with the request for every
// pass it offers and, as `selectedRequest`, the request for the passes a person chooses, `{passes}` standing for their
// names separated by commas. In a listing each is sized: the whole app's own source, or the files the changes touch.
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

// The commit the Master pass counts from, and the commits since it, or null.
function masterSince(root, record) {
  return passRecordStart(root, MASTER_PASS.task, record[MASTER_PASS.task] ?? null);
}

// What a prompt or a listing says about the pass record: the entries holding only a time, with their fix,
// and the entries a newer Genesis wrote.
function recordWarnings({ old, unknown }) {
  return [
    ...(old.length ? [asDiagnostic(new GenesisError('PASS_RECORD_OLD', oldRecordMessage(old)))] : []),
    ...(unknown.length ? [asDiagnostic(new GenesisError('PASS_RECORD_UNKNOWN', unknownRecordMessage(unknown)))] : []),
  ];
}

// A request's last paragraph: a host may frame Genesis's request with its own paragraphs before it.
function lastParagraph(request) {
  return request.trim().split(/\n[ \t]*\n/u).at(-1).trim();
}

// A request's last paragraph with the commit of a pass's run since a commit named by Git's short id, as the runs
// Genesis lists name it: a host filling a run's `{base}` may give the commit's full hash, or any length of it.
async function shortCommitRequest(root, pass, request) {
  const last = lastParagraph(request);
  for (const template of [runRequest(pass, '{base}'), earlierRunRequest(pass, '{base}')]) {
    const [before, after] = template.split('{base}');
    if (!last.startsWith(before) || !last.endsWith(after) || last.length <= before.length + after.length) continue;
    const commit = last.slice(before.length, last.length - after.length);
    const short = /^[0-9a-f]{7,64}$/u.test(commit)
      && await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', '--short', `${commit}^{commit}`]);
    return short ? `${before}${short}${after}` : last;
  }
  return last;
}

// The run a request asks for: one of the pass's runs whose request it is, as Genesis writes it now or wrote it before
// 1.10.63, alone or as the last paragraph after a host's own framing. Genesis wrote those requests, so nothing is read
// into other wording: any other request, such as one commit or the agent's own changes, runs the task and is never
// the pass.
function requestedRun(runs, request, pass) {
  const last = lastParagraph(request);
  return runs.find((run) => run.request === last || earlierRunRequest(pass, run.commit ?? null) === last) ?? null;
}

// A run over the changes since a commit other than the pass's recorded one, which is never recorded: the pass's run
// since that commit (`since`), such as one before its recorded commit, when the Genesis that serves the project runs
// the pass (`runs`), in the form Genesis writes now or wrote before 1.10.63 (with "deeply", or "since base commit"); or the
// lighter run over a base a host chooses (`base`). The commit is a hash in place of `{base}`, the request alone or the
// last paragraph after a host's own framing. A commit that is not one of this repository is refused, so the run never
// starts from nothing, and so is one outside HEAD's history for the pass's run since it, whose changes `inspect changes`
// lists only for such a commit. A pass that runs only when named has no run over a base a host chooses, so those requests are
// refused for it.
async function sinceCommitRun(root, pass, request, runs) {
  const last = lastParagraph(request);
  const earlierBase = `${pass.title} deeply: the changes since base commit {base}, judged against the whole app.`;
  const templates = [
    ...(runs ? [['since', runRequest(pass, '{base}')], ['since', earlierRunRequest(pass, '{base}')]] : []),
    ['base', baseRequest(pass)],
    ...(runs || pass.onlyWhenNamed ? [['earlier-base', earlierBase]] : []),
  ];
  for (const [kind, template] of templates) {
    const [before, after] = template.split('{base}');
    if (!last.startsWith(before) || !last.endsWith(after) || last.length < before.length + after.length) continue;
    const id = kind === 'base' ? 'base' : 'since';
    if (pass.onlyWhenNamed && kind !== 'since') {
      throw new GenesisError('PASS_REQUEST_INVALID', `The ${pass.title} runs only when a person asks for it by name, so it `
        + 'has no run over a base a host chooses; ask for it over the whole app, a section or named changes.', { pass: pass.task });
    }
    const commit = last.slice(before.length, last.length - after.length);
    const found = /^[0-9a-f]{7,64}$/u.test(commit) && await gitOrEmpty(root, ['rev-parse', '--verify', '--quiet', `${commit}^{commit}`]);
    if (!found) {
      throw new GenesisError('PASS_REQUEST_INVALID', `The ${pass.title} cannot start from "${commit}": `
        + 'name a commit of this repository by its hash.', { pass: pass.task });
    }
    // A run that reads every changed range starts from `inspect changes --since`, which takes only a commit in HEAD's
    // history; the lighter run reads `git diff`, which takes any.
    if (id === 'since' && !await inHeadHistory(root, found)) {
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

// What a pass run covers, for every pass alike; `connected` names the repositories the app is built from. Every run
// works through its scope item by item as PASS LEDGER says, but the lighter run over a base a host chooses (`base`).
// The review's changed ranges leave out the declared test files, so its listing is `--pass review`, as PASS LEDGER says.
function passRunScope(title, run, connected = [], task = null) {
  if (run.id === 'whole') {
    return `This request is a ${title} run over the whole app: the project's own source in every subsystem`
      + `${builtFrom(connected)}, whoever changed it and whenever, worked through item by item as PASS LEDGER says. `
      + OWN_SOURCE;
  }
  const from = {
    'since-last': 'the commit of its last completed run',
    'master-since': `the commit of the last completed ${MASTER_PASS.title}`,
    base: 'the base its request names',
    since: 'the commit its request names',
  }[run.id];
  if (run.id !== 'base') {
    return `This request is a ${title} run over the changes since commit `
      + `${run.commit}, ${from}, judged against the whole app and worked through item by item as PASS LEDGER says. `
      + `Start from those changes: the ranges the Genesis \`inspect changes --since ${run.commit}`
      + `${task === 'review' ? ' --pass review' : ''}\` operation lists, `
      + `each read with its context, or the whole app where it reports the fallback. ${OWN_SOURCE}`;
  }
  return `This request is a ${title} run over the changes since commit ${run.commit}, ${from}, judged against the `
    + `whole app. Start from those changes: \`git diff ${run.commit}\` and the files it touches. `
    + 'Then judge them against the rest of the project\'s own source, because what they duplicate, what they should '
    + 'reuse and the checks they lack show only there, and fix what they need wherever the fix lands: the diff is '
    + 'where the run starts, and what those changes neither touch nor cause is outside this scope. '
    + `${OWN_SOURCE}`;
}

// Where a pass keeps its own files: in Git's own directory for this worktree, which is never committed or pushed, so
// they survive an interrupted run and are found again when it continues. `<name>.md` is a run's checklist where the
// host keeps no plan of its own, or a Master pass's ledger; the folder `<name>` holds a run's working files.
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

// How a pass's run reads every file of its scope, for every pass alike: where its checklist and working files live,
// then the guidance written once in prompts/pass-ledger.txt; each pass's skill adds only its lens's checklist items.
// The ledger of what the pass reads, its findings and its steps are the pass's own state, kept through the pass
// command (`{passCommand}`: `genesis pass`, or the one a host names in GENESIS_PASS_COMMAND); the checklist of its
// lens's items is its checklist file, whose first line, `Request: ` and the run's request, a host can match to the run.
async function ledgerGuidance(root, task, request) {
  const [folder, guidance] = await Promise.all([passPath(root, task), readInstalledAsset('pass-ledger')]);
  return `This run's checklist is the file \`${folder}.md\`, and no other. Its working files, such as the measurements and output `
    + `it keeps, always stay in the folder \`${folder}\`. So does everything the run or its helper agents write and read `
    + 'again (briefs, findings, notes, logs, locks between agents, scripts, drafts, copies of files), and every helper '
    + 'agent\'s brief names that folder: never `/tmp`, `$TMPDIR` or another folder, which a restart wipes or other work '
    + `shares. Only a throwaway file nothing reads again may go in \`$TMPDIR\`.\n\n${withPassCommand(guidance.trim()).replaceAll('{pass}', task).replace('{request}', () => request)}`;
}

// A pass task's selected Stack prose under its own heading, the pass run its request asks for with its PASS LEDGER
// guidance, the shared screenshot rules for a pass that takes screenshots, and what every report of the pass states
// (whatever its scope, so no report overstates its coverage).
// Null for other tasks. A pass's run ends with its report: the person, or the host on their behalf, records the pass
// once they declare it finished, so no prompt asks the agent to record it.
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

/**
 * The passes a run request ran, recognised as a prompt recognises them: one of a pass's own runs (its whole run, its
 * run since its last completed one, or its run since the Master pass's) gives that pass; one of the Master pass's runs
 * gives the Master pass with the passes its request selects, in the Master order. Null for any other request, such as
 * a narrowed pass or a run since any other commit, which is never recorded as the pass.
 * @returns {Promise<{ master: boolean, passes: string[] } | null>}
 */
export async function requestedPasses({ projectRoot, request, rootMode = 'repository' }) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Pass record' });
  const [support, { record }] = await Promise.all([projectPassSupport(root), inspectPassRecord(root)]);
  const offered = PASSES.filter((pass) => support.unavailableFor(pass) === null);
  const starts = await passRecordStarts(root, [MASTER_PASS, ...offered].map(({ task }) => [task, record[task] ?? null]));
  const masterStart = starts.get(MASTER_PASS.task);
  if (support.unavailableFor(MASTER_PASS) === null) {
    const selected = masterSelection(lastParagraph(request), masterRuns(masterStart), masterOffered(support));
    if (selected) return { master: true, passes: selected.passes.map(({ task }) => task) };
  }
  for (const pass of offered) {
    const runs = ownPassRuns(pass, starts.get(pass.task), masterStart);
    if (requestedRun(runs, await shortCommitRequest(root, pass, request), pass)) return { master: false, passes: [pass.task] };
  }
  return null;
}

// The passes a Master pass runs: every pass the Genesis that serves the project runs, in the Master order.
function masterOffered(support) {
  return MASTER_PASS.order
    .map((task) => PASSES.find((pass) => pass.task === task))
    .filter((pass) => support.unavailableFor(pass) === null);
}

// A Master pass's prompt: the passes its request selects, in order, each with its own run's request, and the ledger
// that lets an interrupted Master pass continue; `connectedRoots`, checked as a pass's prompt checks them and given to
// each pass's line, reach each pass's own run. A request that is not one of its runs, or names a pass the project does
// not offer, is refused here, before anything else is read.
async function masterPromptGuidance({ root, request, support, connectedRoots = [] }) {
  connectedSourceNames(root, connectedRoots);
  const inspected = await inspectPassRecord(root);
  const offered = masterOffered(support);
  const runs = masterRuns(await masterSince(root, inspected.record));
  const selected = masterSelection(lastParagraph(request), runs, offered);
  if (!selected) {
    throw new GenesisError('PASS_REQUEST_INVALID', `A ${MASTER_PASS.title} request is ${runs.map(({ request: text }) => `"${text}"`).join(' or ')}, `
      + `naming the passes to run, if not all, in brackets after "${MASTER_PASS.title}", such as "${MASTER_PASS.title} (security, data, deslop) the whole app."`);
  }
  const { run, passes, left, named } = selected;
  // Over the changes, each pass runs since the commit it was recorded at, so it reads what every later pass changed.
  const starts = run.commit ? await passRecordStarts(root, passes.map(({ task }) => [task, inspected.record[task] ?? null])) : new Map();
  const since = new Map([...starts].filter(([, start]) => start).map(([task, start]) => [task, start.commit]));
  return {
    commit: run.commit ?? null,
    master: masterPassSection({ run, passes, left, named, since, connectedRoots, ledger: `${await passPath(root, MASTER_PASS.task)}.md` }),
    warnings: recordWarnings(inspected),
  };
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
 * a one-line description, a recommendation hint the host interprets itself, the pass's own request (the whole app),
 * its workflow skill, whether the selected Stack adds its own guidance to it, when it last finished (`lastRun`, a UTC
 * time from the pass record, or null), why the Genesis that serves the project cannot run it (`unavailable`, or
 * null) and the runs it offers (`runs`, none when unavailable), each with a label and the request a host
 * sends for it as written: the whole app, and the changes since its last completed run, both reading every file of
 * their scope. `sinceBase` holds the requests of a run over the changes since a base commit the host
 * chooses, `{base}` standing for the commit: `request`, and `deep` when the Genesis that serves the project runs the
 * pass (or null); those runs are never recorded. It is null for a pass that runs only when a person names it (recommended
 * `on-request`), which a host never runs over a base, and when the pass cannot run there, except for a self-contained
 * pass, whose prompt needs nothing from that Genesis. The top-level `unavailable` says why that Genesis runs no pass at
 * all, or is null.
 * `master` is the Master pass: the passes it runs, in its order, when its request names none; the passes it runs only
 * when its request names them (`onlyWhenNamed`); when it last finished and with which passes, why it cannot run, and
 * its runs, each with the request for every pass and `selectedRequest` for the passes a person chooses.
 * `connectedRoots`, as for a prompt, are the repositories the app is built from, checked as a prompt checks them. A
 * whole run is unsized, so a listing costs the same whatever the number of files; the Master pass's run since its last
 * one is sized by the source files its changes touch.
 * The default `rootMode: 'repository'` discovers the enclosing Git worktree; `'directory'` takes an explicit absolute
 * directory the caller knows is the root of a Git worktree, without asking Git for it.
 */
export async function inspectProjectPasses({ projectRoot, rootMode = 'repository', stackPackages = [], connectedRoots = [] } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Pass inspection' });
  connectedSourceNames(root, connectedRoots);
  const [stack, inspected, support] = await Promise.all([
    readStack(root, { stackPackages }),
    inspectPassRecord(root),
    projectPassSupport(root),
  ]);
  const { record } = inspected;
  const masterUnavailable = support.unavailableFor(MASTER_PASS);
  const masterRecord = record[MASTER_PASS.task] ?? null;
  // Each pass's run since its last completed one starts from the commit its entry names, or the one that carries it.
  const entries = [
    ...PASSES.filter((pass) => !support.unavailableFor(pass)).map((pass) => [pass.task, record[pass.task] ?? null]),
    ...(masterUnavailable ? [] : [[MASTER_PASS.task, masterRecord]]),
  ];
  const commits = await passRecordStarts(root, entries);
  // An entry holding no commit that no commit carries yet offers no run since it, which the listing says.
  const uncommitted = entries.filter(([id, entry]) => entry && !Object.hasOwn(entry, 'commit') && !commits.get(id)).map(([id]) => id);
  const since = commits.get(MASTER_PASS.task) ?? null;
  // A whole run is offered unsized, so a listing never costs what the codebase costs; the Master pass's run since its
  // last one is sized by the source files its changes touch, read once each.
  const changed = since && !support.unavailable ? sourceSize(await sourceLinesOf(root, stack, await changedSince(root, since.commit))) : null;
  return {
    contract: GENESIS_CONTRACTS.passes,
    unavailable: support.unavailable,
    warnings: [
      ...recordWarnings(inspected),
      ...(uncommitted.length ? [asDiagnostic(new GenesisError('PASS_RECORD_UNCOMMITTED', uncommittedRecordMessage(uncommitted)))] : []),
    ],
    passes: PASSES.map((pass) => {
      const lastRun = record[pass.task]?.lastRun ?? null;
      const unavailable = support.unavailableFor(pass);
      return {
        id: pass.task,
        title: pass.title,
        description: pass.description,
        recommend: { ...pass.recommend },
        request: pass.request,
        skill: `genesis-${pass.task}`,
        stackGuidance: Boolean(stack[pass.field]),
        screenshots: Boolean(pass.screenshots),
        lastRun,
        unavailable,
        runs: unavailable ? [] : passRuns(pass, commits.get(pass.task)),
        sinceBase: pass.onlyWhenNamed || (unavailable && !pass.selfContained) ? null : {
          request: baseRequest(pass),
          deep: unavailable ? null : runRequest(pass, '{base}'),
        },
      };
    }),
    master: {
      id: MASTER_PASS.task,
      title: MASTER_PASS.title,
      description: MASTER_PASS.description,
      request: MASTER_PASS.request,
      skill: `genesis-${MASTER_PASS.task}`,
      lastRun: masterRecord?.lastRun ?? null,
      lastPasses: masterRecord?.passes ?? null,
      unavailable: masterUnavailable,
      passes: masterUnavailable ? [] : masterOffered(support).filter((pass) => !pass.onlyWhenNamed).map(({ task }) => task),
      onlyWhenNamed: masterUnavailable ? [] : masterOffered(support).filter((pass) => pass.onlyWhenNamed).map(({ task }) => task),
      runs: masterUnavailable ? [] : masterRuns(since, changed),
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
  // A pass task's prompt sends the agent to the serving Genesis's skill for it, so that Genesis must have it; a
  // Master pass runs other passes through that Genesis, so it must run them too. A self-contained pass's prompt
  // needs no skill, so without it the task still runs, with no run of its own but one over a base.
  const pass = PASSES.find((entry) => entry.task === task);
  const master = task === MASTER_PASS.task;
  const passSupport = pass || master ? await projectPassSupport(root) : null;
  if (pass && !passSupport.has(pass) && !pass.selfContained) {
    throw new GenesisError('PASS_UNAVAILABLE', passSupport.unavailableFor(pass), { pass: task });
  }
  if (master && passSupport.unavailableFor(MASTER_PASS)) {
    throw new GenesisError('PASS_UNAVAILABLE', passSupport.unavailableFor(MASTER_PASS), { pass: task });
  }
  // The pass's runs, where the Genesis that serves the project runs the pass, to recognise one of their requests; a
  // malformed record leaves only the whole run, with a warning. A Master pass since its last completed run runs each
  // pass over the same changes, with the request form of the pass's own run since a commit, so that request is the
  // pass's too. Any other request may be a run over a base the host chose.
  const ownRuns = Boolean(pass) && passSupport.unavailableFor(pass) === null;
  const passWarnings = [];
  let runs = ownRuns ? passRuns(pass, null) : [];
  if (ownRuns) {
    try {
      const inspected = await inspectPassRecord(root);
      const { record } = inspected;
      passWarnings.push(...recordWarnings(inspected));
      runs = ownPassRuns(pass, await passRecordStart(root, task, record[task] ?? null), await masterSince(root, record));
    } catch (error) {
      if (error?.code !== 'PASS_RECORD_INVALID') throw error;
      passWarnings.push(asDiagnostic(error));
    }
  }
  const run = pass
    ? requestedRun(runs, await shortCommitRequest(root, pass, userRequest), pass) ?? await sinceCommitRun(root, pass, userRequest, ownRuns)
    : null;
  const masterGuidance = master
    ? await masterPromptGuidance({ root, request: userRequest, support: passSupport, connectedRoots })
    : null;
  const openingInspection = task === 'start' ? await inspectProject({ projectRoot: root, rootMode: 'directory', stackPackages }) : null;
  if (openingInspection) {
    const inspection = openingInspection;
    if (inspection.state === 'attention') {
      return { status: 'ready', task: 'start',
        prompt: `This existing Genesis project needs attention. Preserve source and history; never offer a seed. Explain the reported issue and the exact next action. Do not run application verification on startup.\n\n${JSON.stringify(inspection, null, 2)}\n\nUSER REQUEST\n${userRequest}\n`,
        warnings: inspection.diagnostics, verificationCommands: [] };
    }
  }
  // A self-contained pass's prompt runs without its skill, but where the serving Genesis ships the skill, the prompt
  // sends the agent to it: the skill holds the pass's PASS LEDGER lens, which its own prompt does not repeat.
  const [instructions, collaboration, engineering, passReport, ledger, screenshotGuidance] = await Promise.all([
    readInstalledAsset(task).then(withPassCommand).then((text) => (ownRuns && pass.selfContained
      ? `Read and follow \`.agents/skills/genesis-${task}/SKILL.md\` completely.\n\n${text}`
      : text)),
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
    ...passWarnings,
    ...(masterGuidance?.warnings ?? []),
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
