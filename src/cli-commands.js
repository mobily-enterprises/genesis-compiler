import process from 'node:process';

import { GenesisError } from './index/errors.js';
import {
  addStack,
  adoptProject,
  applyTemplate,
  check,
  generatePrompt,
  getContext,
  indexCodebase,
  initialize,
  inspectCollaboration,
  inspectEngineering,
  inspectEnvironment,
  inspectStackSection,
  inspectSubsystems,
  inspectPasses,
  inspectTests,
  inspectChanges,
  applyBreak,
  revertBreak,
  breakStatus,
  runWithBreak,
  screenshotPath,
  listScreenshots,
  pruneScreenshots,
  addScreen,
  listScreens,
  takeScreenshots,
  changedScreenshots,
  markViewed,
  handoverScreenshots,
  inspectPassRun,
  logPassRunEvent,
  startPass,
  passStatus,
  tickPassFiles,
  setPassFiles,
  addPassFinding,
  checkPassFinding,
  dismissPassFinding,
  writePassStep,
  verifyPass,
  passReviewPrompt,
  finishPass,
  abandonPass,
  passQueueAdd,
  passQueue,
  passQueueNext,
  passQueueClear,
  recordPassDone,
  inspectProject,
  inspectSkills,
  installCodex,
  listEngineeringProfiles,
  listStackPieces,
  listTemplates,
  listParsers,
  installParsers,
  verifyParsers,
  migrate,
  setCollaboration,
  setEngineeringProfile,
  syncSkills,
  verify,
} from './index.js';
import {
  codexAdoptionRecommendation,
} from './index/codex-hooks.js';
import { engineeringProfile, readEngineeringBaseline } from './index/engineering.js';
import { fail } from './index/errors.js';
import { projectSessionContext } from './index/session-context.js';
import { installedFirstPartyStackPackages, stackCatalogRoot } from './index/stack-catalog.js';
import { readStack } from './index/stack.js';
import { withParserCancellation } from './index/code-indexers/parsers.js';

// The CLI's commands, which load every project operation. cli.js imports this module for every command except
// `genesis hook turn`, which runs on every agent turn and composes only the host's context.

// The project's own Stack, found as `rootMode` finds the project, decides whether the first-party catalogue bootstraps.
async function cliStackPackages(projectRoot, rootMode, supplied) {
  if (supplied.length > 0) return supplied;
  let root;
  try {
    root = await stackCatalogRoot({ projectRoot, rootMode });
    const stack = await readStack(root);
    if (stack.stackPackages.length > 0) return [];
  } catch (error) {
    if (error?.code !== 'STACK_REQUIRED') return [];
  }
  return installedFirstPartyStackPackages({ projectRoot: root });
}

// A `pass` command's operation, given its own options. `at` is the project and the pass state every one takes.
async function runPass({ form, ...options }, operands, at, stackPackages) {
  const { by, pass, reason } = options;
  const forms = {
    start: () => startPass({
      ...at, stackPackages, pass: operands[0], request: options.request, since: options.since,
      scope: options.whole ? 'whole' : options.sinceLast ? 'since-last' : 'since',
    }),
    status: () => passStatus({ ...at, pass: operands[0] ?? null }),
    tick: () => tickPassFiles({ ...at, pass, files: operands, by }),
    add: () => setPassFiles({ ...at, pass, action: 'add', files: operands, by }),
    'leave-out': () => setPassFiles({ ...at, pass, action: 'leave-out', files: operands, reason, by }),
    'fix add': () => addPassFinding({
      ...at, stackPackages, summary: operands[0], tests: options.test, files: options.file ?? [], kind: options.kind, breakPatch: options.break,
    }),
    'fix check': () => checkPassFinding({
      ...at, stackPackages, n: Number(operands[0]), commit: options.commit, command: options.command,
      redExit: options.redExit, redRef: options.redRef, greenExit: options.greenExit, greenRef: options.greenRef,
      results: options.results, by,
    }),
    'fix dismiss': () => dismissPassFinding({ ...at, n: Number(operands[0]), reason }),
    'step fixed': () => writePassStep({ ...at, step: 'fixed' }),
    'step reviewed': () => writePassStep({ ...at, step: 'reviewed', through: options.through }),
    'step verified': () => writePassStep({
      ...at, step: 'verified', head: options.head, tree: options.tree, exit: options.exit, ref: options.ref, by,
      checkpoint: Boolean(options.checkpoint),
    }),
    review: () => passReviewPrompt({ ...at, stackPackages }),
    verify: () => verifyPass({ ...at, stackPackages }),
    finish: () => finishPass({ ...at, stackPackages, noNext: Boolean(options.noNext) }),
    abandon: () => abandonPass({ ...at, pass: operands[0], reason }),
    // The queue, or null with none: one JSON object either way, as status gives it.
    queue: async () => ({ queue: await passQueue(at) }),
    'queue add': () => passQueueAdd({
      ...at, passes: operands, scope: options.whole ? 'whole' : 'since-last', verify: options.verify, request: options.request,
    }),
    'queue next': () => passQueueNext({ ...at, stackPackages }),
    'queue clear': () => passQueueClear(at),
  };
  return forms[form]();
}

async function execute({ command, operands, options }, { signal, hostContext = null, progress }) {
  if (command === 'parsers') {
    const parserOptions = {
      languages: operands.slice(1), all: options.all, directory: options.directory, signal,
      onProgress: progress,
    };
    return { list: listParsers, install: installParsers, verify: verifyParsers }[operands[0]](parserOptions);
  }
  const projectRoot = options.projectRoot || process.cwd();
  // `directory` takes projectRoot itself as the project, such as one nested inside another's repository.
  const rootMode = options.rootMode;
  const stackPackages = await cliStackPackages(projectRoot, rootMode, options.stackPackages || []);
  if (command === 'pass') return runPass(options, operands, { projectRoot, rootMode, stateDir: options.stateDir }, stackPackages);
  if (command === 'init') return initialize({ projectRoot, rootMode, stackPackages });
  if (command === 'templates') {
    const templateOptions = { projectRoot, rootMode, stackPackages, templateSources: options.templateSources };
    return operands[0] === 'list' ? listTemplates(templateOptions) : applyTemplate({ ...templateOptions, templateId: operands[1] });
  }
  if (command === 'migrate') return migrate({ environment: process.env, projectRoot, rootMode, stackPackages });
  if (command === 'skills') return syncSkills({ projectRoot, rootMode, stackPackages });
  if (command === 'break') {
    const shape = 'The break is one JSON object, {"id":"…","file":"…","find":"…","replace":"…"}, or for break run an array of them.';
    // A break's JSON gives the swap alone: any other key, such as projectRoot or pass, is refused, never taken.
    const swap = (value) => {
      const extra = value && typeof value === 'object' && !Array.isArray(value)
        ? Object.keys(value).filter((key) => !['id', 'file', 'find', 'replace'].includes(key)) : null;
      if (!extra) throw new GenesisError('BREAK_INVALID', shape);
      if (extra.length) throw new GenesisError('BREAK_INVALID', `A break has only id, file, find and replace, not ${extra.join(', ')}. ${shape}`);
      return { id: value.id, file: value.file, find: value.find, replace: value.replace };
    };
    const parsedBreak = (text) => {
      try { return JSON.parse(text); } catch {
        throw new GenesisError('BREAK_INVALID', shape);
      }
    };
    if (operands[0] === 'status') return breakStatus({ projectRoot, rootMode });
    if (operands[0] === 'revert') return { action: 'reverted', entry: await revertBreak({ projectRoot, rootMode, id: operands[1] }) };
    if (operands[0] === 'apply') return { action: 'applied', entry: await applyBreak({ ...swap(parsedBreak(operands[2])), projectRoot, rootMode, pass: operands[1] }) };
    const breaks = [parsedBreak(operands[2])].flat().map(swap);
    // With --json, standard output carries the one result, so the command's own output goes to standard error.
    const stdout = options.json ? { stdout: process.stderr } : {};
    return { commandStatus: await runWithBreak({ projectRoot, rootMode, pass: operands[1], breaks, command: operands.slice(3), ...stdout }) };
  }
  if (command === 'shots') {
    if (operands[0] === 'path') {
      const { screen, state, width, theme, role } = options;
      return screenshotPath({ projectRoot, rootMode, screen, state, width, theme, role });
    }
    if (operands[0] === 'list') return listScreenshots({ projectRoot, rootMode });
    if (operands[0] === 'screens') {
      if (operands[1] === 'list') return listScreens({ projectRoot, rootMode });
      const [, , name, screenPath] = operands;
      return addScreen({ projectRoot, rootMode, name, path: screenPath, state: options.state, role: options.role });
    }
    const { pass } = options;
    if (operands[0] === 'take') return takeScreenshots({ projectRoot, rootMode, pass, camera: operands.slice(1) });
    if (operands[0] === 'changed') return changedScreenshots({ projectRoot, rootMode, pass });
    if (operands[0] === 'viewed') return markViewed({ projectRoot, rootMode, names: operands.slice(1) });
    if (operands[0] === 'handover') return handoverScreenshots({ projectRoot, rootMode, pass });
    return pruneScreenshots({ projectRoot, rootMode, stale: options.stale, pass, all: options.all });
  }
  if (command === 'passes' && operands[0] === 'log') {
    let event;
    try { event = JSON.parse(operands[2]); } catch {
      throw new GenesisError('PASS_RUN_EVENT_INVALID', 'The event is one JSON object, such as \'{"kind":"settled","pass":"review","seenThrough":"abc1234"}\'.');
    }
    return logPassRunEvent({ projectRoot, rootMode, run: operands[1], event });
  }
  if (command === 'passes') {
    // `done master-pass <pass...>` records a Master pass that ran those passes; `done <pass...>`, each pass.
    const master = operands[1] === 'master-pass';
    return recordPassDone({
      projectRoot,
      rootMode,
      ...(options.request === undefined ? { master, passes: operands.slice(master ? 2 : 1) } : { request: options.request }),
      at: options.at ?? null,
      seen: options.seen?.length ? Object.fromEntries(options.seen.map((entry) => entry.split('='))) : null,
      commitRecord: options.commit,
    });
  }
  // adopt, prompt, check, migrate and inspect environment check resource inputs against the CLI's own environment: it
  // runs in the shell whose commands they are about, so that is the Env those commands receive.
  if (command === 'adopt') {
    return adoptProject({ environment: process.env, projectRoot, rootMode, request: operands.join(' '), stackPackages });
  }
  if (command === 'codex') return installCodex();
  if (command === 'collaboration') {
    if (operands[0] === 'show') {
      return { action: 'show', ...await inspectCollaboration({ projectRoot, rootMode }) };
    }
    return {
      action: 'set',
      ...await setCollaboration({
        projectRoot,
        rootMode,
        tone: operands[1],
        responseLength: operands[2],
        experience: operands[3],
        explanationStyle: operands[4],
        longChecks: operands[5],
        ...(operands.length > 6 ? { requirements: operands.slice(6).join(' ') } : {}),
      }),
    };
  }
  if (command === 'engineering') {
    if (operands[0] === 'list') {
      return { action: 'list', status: 'ok', profiles: await listEngineeringProfiles() };
    }
    if (operands[0] === 'show') {
      if (!operands[1]) return { action: 'show', ...await inspectEngineering({ projectRoot, rootMode }) };
      const [baseline, profile] = await Promise.all([
        readEngineeringBaseline(),
        engineeringProfile(operands[1]),
      ]);
      return {
        action: 'show',
        status: 'ready',
        profile,
        guidance: [
          '## Universal complexity gate',
          '',
          baseline,
          '',
          '## Profile guidance',
          '',
          profile.guidance,
        ].join('\n'),
      };
    }
    return {
      action: 'set',
      ...await setEngineeringProfile({ profile: operands[1], projectRoot, rootMode }),
    };
  }
  if (command === 'stack') {
    if (operands[0] === 'list') {
      return { status: 'ok', pieces: await listStackPieces({ projectRoot, rootMode, stackPackages }) };
    }
    return addStack({ pieces: operands.slice(1), projectRoot, rootMode, stackPackages });
  }
  if (command === 'prompt') {
    return generatePrompt({
      connectedRoots: options.connectedRoots || [],
      environment: process.env,
      projectRoot,
      rootMode,
      task: options.task || 'work',
      request: operands.join(' '),
      stackPackages,
    });
  }
  if (command === 'context') return getContext({ paths: operands, projectRoot, rootMode, stackPackages });
  if (command === 'index') return indexCodebase({ projectRoot, rootMode, queries: operands, stackPackages, callWeb: options.callWeb });
  if (command === 'inspect') {
    if (operands[0] === 'section') {
      return {
        inspection: 'section',
        ...await inspectStackSection({
          name: operands.slice(1).join(' '),
          projectRoot,
          rootMode,
          stackPackages,
        }),
      };
    }
    const inspections = {
      subsystems: inspectSubsystems,
      environment: (options) => inspectEnvironment({ ...options, environment: process.env }),
      project: inspectProject,
      skills: inspectSkills,
      passes: inspectPasses,
      tests: inspectTests,
      run: (inspection) => inspectPassRun({ ...inspection, run: options.run }),
      changes: (inspection) => inspectChanges({ ...inspection, since: options.since, pass: options.pass ?? null }),
    };
    return {
      inspection: operands[0],
      ...await inspections[operands[0]]({ projectRoot, rootMode, stackPackages }),
    };
  }
  if (command === 'hook') {
    if (operands[0] === 'discover') {
      return { kind: 'discover', ...await codexAdoptionRecommendation({ projectRoot, rootMode }) };
    }
    return {
      kind: 'session',
      ...await projectSessionContext({
        ...(hostContext === null ? {} : {
          hostDriver: () => hostContext.text,
          hostDriverInput: { scope: 'session' },
        }),
        projectRoot,
        rootMode,
        stackPackages,
      }),
    };
  }
  if (command === 'verify') {
    return verify({
      projectRoot,
      rootMode,
      signal,
      stackPackages,
      onEvent: (event) => {
        if (!options.json) progress(event.message);
      },
    });
  }
  if (command === 'check') return check({ environment: process.env, projectRoot, rootMode, stackPackages });
  fail('CLI_UNKNOWN_COMMAND', `Unknown command: ${command}`);
}

/**
 * Runs a parsed CLI command other than the turn hook. `progress` writes one line of progress for the person.
 * @returns {Promise<object>} The command's result.
 */
export function runCommand(parsed, { signal, hostContext = null, progress }) {
  return withParserCancellation(signal, () => execute(parsed, { signal, hostContext, progress }));
}
