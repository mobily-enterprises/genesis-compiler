import process from 'node:process';
import { parseArgs } from 'node:util';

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
import { asDiagnostic, fail } from './index/errors.js';
import {
  HOST_CONTEXT_INPUT_ENV,
  HOST_CONTEXT_RESOLVER_ENV,
  SESSION_CONTEXT_INSTALLED_ENV,
  resolveConfiguredHostContext,
} from './index/host-context-resolver.js';
import {
  inspectProjectFormat,
  projectFormatDiagnostic,
} from './index/project-format.js';
import { projectSessionContext, projectTurnContext } from './index/session-context.js';
import { installedFirstPartyStackPackages } from './index/stack-catalog.js';
import { readStack } from './index/stack.js';
import { withParserCancellation } from './index/code-indexers/parsers.js';

const USAGE = `Usage:
  genesis init
  genesis adopt [product guidance...]
  genesis codex install
  genesis collaboration show
  genesis collaboration set <tone> <response-length> <experience> <explanation-style> <long-checks> [project requirements...]
  genesis engineering list
  genesis engineering show [profile]
  genesis engineering set <profile>
  genesis stack list
  genesis stack add <piece...>
  genesis skills sync
  genesis templates list
  genesis templates apply <catalogue:technology/variant>
  genesis context <path...>
  genesis index [--call-web] [function-or-path...]
  genesis parsers list
  genesis parsers install <language...> | --all
  genesis parsers verify <language...> | --all
  genesis migrate
  genesis inspect subsystems
  genesis inspect environment
  genesis inspect project
  genesis inspect skills
  genesis inspect section <name>
  genesis prompt [request...]
  genesis prompt --task <start|adopt|work|deslop|ui-pass|program|blueprint|describe|review> [request...]
  genesis verify
  genesis check

Options:
  --project-root <path>  Set the project root (default: current directory)
  --stack-package <name> Add an installed external Stack package (repeatable)
  --template-source <namespace=repository[#branch]> Add a template catalogue (repeatable)
  --task <task>          Select the prompt task (default: work)
  --directory <path>     Parser cache directory (parsers commands only)
  --all                  Select every parser (parsers install/verify only)
  --call-web             Also build .genesis/call-web.json (index only)
  --json                 Emit one machine-readable result
  --claude-part <1-4>    Emit one bounded Claude session-hook part
  -h, --help             Show this help

Genesis generates prompts; it never starts or manages an AI agent. Give the
prompt to the agent you already use. Review all edits through the ordinary Git
diff, then run genesis verify for the Stack's concrete checks.
`;

const COMMANDS = new Set(['adopt', 'check', 'codex', 'collaboration', 'context', 'engineering', 'hook', 'index', 'init', 'inspect', 'migrate', 'parsers', 'prompt', 'skills', 'stack', 'templates', 'verify']);

function parseCommand(argv) {
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
    return { command: 'help', operands: [], options: {} };
  }
  const [command, ...rest] = argv;
  if (!COMMANDS.has(command)) fail('CLI_UNKNOWN_COMMAND', `Unknown command: ${command}`);
  let parsed;
  try {
    parsed = parseArgs({
      args: rest,
      allowPositionals: true,
      strict: true,
      options: {
        json: { type: 'boolean', default: false },
        'claude-part': { type: 'string' },
        all: { type: 'boolean', default: false },
        'call-web': { type: 'boolean', default: false },
        directory: { type: 'string' },
        'project-root': { type: 'string' },
        'stack-package': { type: 'string', multiple: true, default: [] },
        'template-source': { type: 'string', multiple: true, default: [] },
        task: { type: 'string' },
      },
    });
  } catch (error) {
    fail('CLI_ARGUMENT_INVALID', error.message);
  }
  const options = {
    json: parsed.values.json,
    claudePart: parsed.values['claude-part'],
    all: parsed.values.all,
    callWeb: parsed.values['call-web'],
    directory: parsed.values.directory,
    projectRoot: parsed.values['project-root'],
    stackPackages: parsed.values['stack-package'],
    templateSources: parsed.values['template-source'].map((source) => {
      const separator = source.indexOf('=');
      if (separator < 1) fail('CLI_TEMPLATE_SOURCE_INVALID', 'Use --template-source namespace=repository[#branch].');
      const repositoryRef = source.slice(separator + 1);
      const hash = repositoryRef.lastIndexOf('#');
      return { namespace: source.slice(0, separator), repository: hash < 0 ? repositoryRef : repositoryRef.slice(0, hash), branch: hash < 0 ? 'main' : repositoryRef.slice(hash + 1) };
    }),
    task: parsed.values.task,
  };
  const operands = parsed.positionals;
  if (options.claudePart !== undefined && (command !== 'hook' || operands[0] !== 'session' || !/^[1-4]$/u.test(options.claudePart) || options.json)) {
    fail('CLI_OPTION_NOT_APPLICABLE', 'Option --claude-part requires hook session, a part from 1 to 4, and no --json.');
  }
  if (command !== 'parsers' && (options.all || options.directory !== undefined)) {
    fail('CLI_OPTION_NOT_APPLICABLE', 'Options --all and --directory apply only to parsers commands.');
  }
  if (options.templateSources.length && command !== 'templates') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --template-source is not applicable to ${command}.`);
  }
  if (options.callWeb && command !== 'index') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --call-web is not applicable to ${command}.`);
  }
  if (options.task !== undefined && command !== 'prompt') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --task is not applicable to ${command}.`);
  }
  if (command === 'parsers') {
    const [action, ...languages] = operands;
    if (!['list', 'install', 'verify'].includes(action)) fail('CLI_PARSER_ACTION_REQUIRED', 'Use parsers list, install, or verify.');
    if (action === 'list' && (languages.length || options.all)) fail('CLI_EXTRA_ARGUMENT', 'parsers list accepts no languages or --all.');
    if (action !== 'list' && (options.all ? languages.length : !languages.length)) {
      fail('PARSER_SELECTION_INVALID', 'Choose parser names or --all.');
    }
  } else if (command === 'templates') {
    if (!(operands[0] === 'list' && operands.length === 1) && !(operands[0] === 'apply' && operands.length === 2)) {
      fail('CLI_TEMPLATE_ACTION_REQUIRED', 'Use templates list or templates apply <catalogue:technology/variant>.');
    }
  } else if (command === 'collaboration') {
    const [action] = operands;
    if (!['show', 'set'].includes(action)) {
      fail('CLI_COLLABORATION_ACTION_REQUIRED', 'Command collaboration requires show or set.');
    }
    if (action === 'show' && operands.length !== 1) {
      fail('CLI_EXTRA_ARGUMENT', 'Command collaboration show accepts no extra arguments.');
    }
    if (action === 'set' && operands.length < 6) {
      fail(
        'CLI_COLLABORATION_VALUES_REQUIRED',
        'Command collaboration set requires tone, response length, experience, explanation style, and long checks.',
      );
    }
  } else if (command === 'stack') {
    if (!['list', 'add'].includes(operands[0])) {
      fail('CLI_STACK_ACTION_REQUIRED', 'Command stack requires list or add.');
    }
    if (operands[0] === 'add' && operands.length < 2) {
      fail('CLI_STACK_PIECE_REQUIRED', 'Command stack add requires at least one piece.');
    }
    if (operands[0] === 'list' && operands.length !== 1) {
      fail('CLI_EXTRA_ARGUMENT', 'Command stack list accepts no extra arguments.');
    }
  } else if (command === 'engineering') {
    const [action] = operands;
    if (!['list', 'show', 'set'].includes(action)) {
      fail('CLI_ENGINEERING_ACTION_REQUIRED', 'Command engineering requires list, show, or set.');
    }
    if (action === 'list' && operands.length !== 1) {
      fail('CLI_EXTRA_ARGUMENT', 'Command engineering list accepts no extra arguments.');
    }
    if (action === 'show' && operands.length > 2) {
      fail('CLI_EXTRA_ARGUMENT', 'Command engineering show accepts at most one profile.');
    }
    if (action === 'set' && operands.length !== 2) {
      fail('CLI_ENGINEERING_PROFILE_REQUIRED', 'Command engineering set requires exactly one profile.');
    }
  } else if (command === 'skills') {
    if (operands.length !== 1 || operands[0] !== 'sync') {
      fail('CLI_SKILLS_ACTION_REQUIRED', 'Command skills requires exactly: sync.');
    }
  } else if (command === 'codex') {
    if (operands.length !== 1 || operands[0] !== 'install') {
      fail('CLI_CODEX_ACTION_REQUIRED', 'Command codex requires exactly: install.');
    }
  } else if (command === 'context' && operands.length === 0) {
    fail('CONTEXT_PATH_REQUIRED', 'Command context requires at least one project path.');
  } else if (command === 'inspect') {
    const ordinaryInspection = operands.length === 1 && ['environment', 'project', 'skills', 'subsystems'].includes(operands[0]);
    const sectionInspection = operands.length >= 2 && operands[0] === 'section';
    if (!ordinaryInspection && !sectionInspection) {
      fail(
        'CLI_INSPECT_TARGET_REQUIRED',
        'Command inspect requires project, environment, skills, subsystems, or section <name>.',
      );
    }
  } else if (command === 'hook' && (operands.length !== 1 || !['discover', 'session', 'turn'].includes(operands[0]))) {
    fail('CLI_HOOK_ACTION_REQUIRED', 'Command hook requires exactly one of: discover, session, turn.');
  } else if (!['adopt', 'context', 'hook', 'index', 'inspect', 'prompt'].includes(command) && operands.length > 0) {
    fail('CLI_EXTRA_ARGUMENT', `Command ${command} accepts no arguments.`);
  }
  return { command, operands, options };
}

function line(stream, value = '') {
  stream.write(`${String(value).replace(/\n$/u, '')}\n`);
}

// A failed command's bounded output usually carries its actual reason.
function diagnosticOutput(stream, item) {
  for (const field of ['stdout', 'stderr']) {
    const output = item.details?.[field];
    if (typeof output === 'string' && output.trim()) line(stream, output.trim());
  }
}

function namedItems(label, values) {
  if (!Array.isArray(values) || values.length === 0) return;
  line(process.stdout, `${label}:`);
  for (const value of values) line(process.stdout, `  - ${value}`);
}

function writeCheck(result) {
  const format = result.projectFormat;
  const version = format.projectVersion === null ? format.status : format.projectVersion;
  line(process.stdout, `Project format: ${version} (${format.status}; CLI supports ${format.supportedVersion})`);
  line(process.stdout, `Blueprint: ${result.blueprint}`);
  line(process.stdout, `Collaboration approach: ${result.collaboration}`);
  line(process.stdout, `Engineering approach: ${result.engineering}`);
  line(process.stdout, `Stack: ${result.stack}`);
  line(process.stdout, `Agent Skills: ${result.skills}`);
  line(process.stdout, `Program: ${result.program}`);
  line(process.stdout, `Environment: ${result.environment}`);
  line(process.stdout, `Stack extensions: ${result.extensions}`);
  line(process.stdout, `Resource inputs: ${result.resources}`);
  line(process.stdout, `Verification: ${result.verification}`);
  namedItems('Program files', result.programFiles);
  namedItems('Subsystems', result.subsystems);
  for (const item of result.diagnostics) line(process.stdout, `${item.code}: ${item.message}`);
  if (result.guidance) line(process.stdout, result.guidance);
  line(process.stdout, `Check: ${result.status}`);
}

function writeCollaboration(result) {
  line(process.stdout, `Tone: ${result.tone}`);
  line(process.stdout, `Response length: ${result.responseLength}`);
  line(process.stdout, `Assumed experience: ${result.experience}`);
  line(process.stdout, `Explanation style: ${result.explanationStyle}`);
  line(process.stdout, `Long checks: ${result.longChecks || 'unset (conservative until chosen)'}`);
  if (result.requirements) {
    line(process.stdout, 'Project requirements:');
    line(process.stdout, result.requirements);
  }
  if (result.action === 'set') {
    namedItems('Changed files', result.changedFiles);
    line(process.stdout, `collaboration: ${result.status}`);
  }
}

function writeEngineering(result) {
  if (result.action === 'list') {
    for (const profile of result.profiles) {
      line(process.stdout, `${profile.id}: ${profile.name} — ${profile.description}`);
    }
    return;
  }
  if (result.profile) {
    line(process.stdout, `${result.profile.name} (${result.profile.id})`);
    line(process.stdout, result.profile.description);
  }
  if (result.guidance) {
    line(process.stdout, '');
    line(process.stdout, result.guidance);
  }
  if (result.action === 'set') {
    namedItems('Changed files', result.changedFiles);
    line(process.stdout, `engineering: ${result.status}`);
  } else if (result.status) {
    line(process.stdout, `Engineering approach: ${result.status}`);
  }
}

function writeInspection(result) {
  const title = result.inspection[0].toUpperCase() + result.inspection.slice(1);
  line(process.stdout, `${title}: ${result.status}`);
  namedItems('Components', result.components);
  namedItems('Runtimes', result.runtimeRequirements);
  if (result.inspection === 'subsystems') {
    namedItems('Subsystems', result.subsystems.map(({ id, title }) => `${id}: ${title}`));
  } else if (result.inspection === 'environment') {
    namedItems('Public defaults', result.environmentDefaults.map(({ name, value }) => `${name}=${value}`));
    namedItems('Environment files', result.files.map(({ format, path: filePath }) => `${format}: ${filePath}`));
  } else if (result.inspection === 'section') {
    if (result.source) line(process.stdout, `Source: ${result.source}`);
    if (result.content) process.stdout.write(`${result.content}\n`);
  }
  namedItems('Resources', result.resources?.map(({ component, resource }) => (
    `${resource.id} (${resource.kind}, ${component})`
  )));
  for (const item of result.diagnostics || []) line(process.stdout, `${item.code}: ${item.message}`);
}

function writeResult(command, result) {
  if (command === 'parsers') {
    line(process.stdout, `Parser directory: ${result.directory}`);
    if (result.parsers) for (const parser of result.parsers) line(process.stdout, `${parser.language}: ${parser.status}${parser.message ? ` — ${parser.message}` : ''}`);
    else line(process.stdout, `Parsers verified: ${result.languages.join(', ')}`);
    return;
  }
  if (command === 'inspect' && result.inspection === 'skills') {
    line(process.stdout, `Agent Skills: ${result.status}`);
    for (const skill of result.skills) line(process.stdout, `  - ${skill.name}: ${skill.status}`);
    for (const diagnostic of result.diagnostics) line(process.stdout, `${diagnostic.code}: ${diagnostic.message}`);
    return;
  }
  if (command === 'templates') {
    if (result.templates) for (const entry of result.templates) line(process.stdout, `${entry.id}: ${entry.name} — ${entry.description}`);
    else {
      line(process.stdout, `Applied ${result.template.id} from ${result.source.repository} (${result.source.branch} at ${result.source.revision}).`);
      namedItems('Changed files', result.changedFiles);
      line(process.stdout, result.guidance);
    }
    return;
  }
  if (command === 'inspect' && result.inspection === 'project') {
    line(process.stdout, `Project: ${result.state}; source: ${result.content.kind}; Genesis: ${result.projectFormat.status}`);
    line(process.stdout, `Next action: ${result.nextAction}. Templates: ${result.templateEligible ? 'available' : 'not applicable'}.`);
    for (const diagnostic of result.diagnostics) line(process.stdout, `${diagnostic.code}: ${diagnostic.message}`);
    return;
  }
  if (command === 'prompt') {
    process.stdout.write(result.prompt.endsWith('\n') ? result.prompt : `${result.prompt}\n`);
    return;
  }
  if (command === 'adopt') {
    if (result.summary) line(process.stdout, result.summary);
    namedItems('Changed files', result.changedFiles);
    if (result.guidance) line(process.stdout, result.guidance);
    line(process.stdout, '');
    process.stdout.write(result.prompt.endsWith('\n') ? result.prompt : `${result.prompt}\n`);
    return;
  }
  if (command === 'check') {
    writeCheck(result);
    return;
  }
  if (command === 'engineering') {
    writeEngineering(result);
    return;
  }
  if (command === 'collaboration') {
    writeCollaboration(result);
    return;
  }
  if (command === 'context') {
    process.stdout.write(result.context.endsWith('\n') ? result.context : `${result.context}\n`);
    return;
  }
  if (command === 'index') {
    line(process.stdout, result.summary);
    line(process.stdout, `Machine City: ${result.paths.machine}`);
    line(process.stdout, `Program City: ${result.paths.program}`);
    if (result.paths.callWeb) line(process.stdout, `Call web: ${result.paths.callWeb}`);
    if (result.totalMatches > 0) {
      line(process.stdout, 'Matching functions:');
      for (const entry of result.matches) {
        const signature = `${entry.qualifiedName}(${entry.parameters.join(', ')})`;
        line(process.stdout, `  - ${entry.visibility} ${signature} — ${entry.path}:${entry.line}`);
      }
      if (result.totalMatches > result.matches.length) {
        line(process.stdout, `  - ... and ${result.totalMatches - result.matches.length} more`);
      }
    }
    for (const item of result.diagnostics || []) line(process.stdout, `${item.code}: ${item.message}`);
    line(process.stdout, `index: ${result.status}`);
    return;
  }
  if (command === 'inspect') {
    writeInspection(result);
    return;
  }
  if (command === 'hook') {
    if (['discover', 'session', 'turn'].includes(result.kind) && result.output) line(process.stdout, result.output);
    return;
  }
  if (command === 'stack' && Array.isArray(result.pieces)) {
    for (const piece of result.pieces) {
      line(process.stdout, `${piece.id}: ${piece.description}`);
      if (piece.requires.length > 0) line(process.stdout, `  requires: ${piece.requires.join(', ')}`);
      if (piece.indexers.length > 0) line(process.stdout, `  indexers: ${piece.indexers.join(', ')}`);
    }
    return;
  }
  if (result.summary) line(process.stdout, result.summary);
  namedItems('Changed files', result.changedFiles);
  namedItems('Verification commands', result.commands?.map(({ label, argv }) => `${label}: ${argv.join(' ')}`));
  for (const item of result.diagnostics || []) {
    line(process.stdout, `${item.code}: ${item.message}`);
    diagnosticOutput(process.stdout, item);
  }
  if (result.guidance) line(process.stdout, result.guidance);
  if (result.prompt) {
    line(process.stdout, '');
    process.stdout.write(result.prompt.endsWith('\n') ? result.prompt : `${result.prompt}\n`);
  }
  line(process.stdout, `${command}: ${result.status}`);
}

async function hookSessionInput(environment = process.env) {
  if (!environment[HOST_CONTEXT_RESOLVER_ENV]) return {};
  let source = environment[HOST_CONTEXT_INPUT_ENV];
  if (source === undefined && !process.stdin.isTTY) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += Buffer.byteLength(chunk);
      if (bytes > 16 * 1024) {
        fail('HOST_CONTEXT_INPUT_INVALID', 'The host hook input exceeds 16 KiB.');
      }
      chunks.push(chunk);
    }
    source = Buffer.concat(chunks).toString('utf8');
  }
  if (!String(source || '').trim()) return {};
  let input;
  try {
    input = JSON.parse(source);
  } catch {
    fail('HOST_CONTEXT_INPUT_INVALID', 'The host hook input must contain JSON.');
  }
  const sessionId = input?.sessionId ?? input?.session_id;
  const parentSessionIds = input?.parentSessionIds ?? [];
  if (!Array.isArray(parentSessionIds) || parentSessionIds.length > 32 ||
      parentSessionIds.some(id => typeof id !== 'string' || !id.trim())) {
    fail('HOST_CONTEXT_INPUT_INVALID', 'Native parent session ids must be a bounded list of strings.');
  }
  return {
    providerSessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null,
    ...(parentSessionIds.length ? { parentSessionIds } : {}),
  };
}

async function cliStackPackages(projectRoot, supplied) {
  if (supplied.length > 0) return supplied;
  try {
    const stack = await readStack(projectRoot);
    if (stack.stackPackages.length > 0) return [];
  } catch (error) {
    if (error?.code !== 'STACK_REQUIRED') return [];
  }
  return installedFirstPartyStackPackages({ projectRoot });
}

async function execute({ command, operands, options }, { signal, hostContext = null } = {}) {
  if (command === 'parsers') {
    const parserOptions = {
      languages: operands.slice(1), all: options.all, directory: options.directory, signal,
      onProgress: (message) => line(process.stderr, message),
    };
    return { list: listParsers, install: installParsers, verify: verifyParsers }[operands[0]](parserOptions);
  }
  const projectRoot = options.projectRoot || process.cwd();
  const stackPackages = await cliStackPackages(projectRoot, options.stackPackages || []);
  if (command === 'init') return initialize({ projectRoot, stackPackages });
  if (command === 'templates') {
    const templateOptions = { projectRoot, stackPackages, templateSources: options.templateSources };
    return operands[0] === 'list' ? listTemplates(templateOptions) : applyTemplate({ ...templateOptions, templateId: operands[1] });
  }
  if (command === 'migrate') return migrate({ projectRoot, stackPackages });
  if (command === 'skills') return syncSkills({ projectRoot, stackPackages });
  if (command === 'adopt') {
    return adoptProject({ projectRoot, request: operands.join(' '), stackPackages });
  }
  if (command === 'codex') return installCodex();
  if (command === 'collaboration') {
    if (operands[0] === 'show') {
      return { action: 'show', ...await inspectCollaboration({ projectRoot }) };
    }
    return {
      action: 'set',
      ...await setCollaboration({
        projectRoot,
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
      if (!operands[1]) return { action: 'show', ...await inspectEngineering({ projectRoot }) };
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
      ...await setEngineeringProfile({ profile: operands[1], projectRoot }),
    };
  }
  if (command === 'stack') {
    if (operands[0] === 'list') {
      return { status: 'ok', pieces: await listStackPieces({ projectRoot, stackPackages }) };
    }
    return addStack({ pieces: operands.slice(1), projectRoot, stackPackages });
  }
  if (command === 'prompt') {
    return generatePrompt({
      projectRoot,
      task: options.task || 'work',
      request: operands.join(' '),
      stackPackages,
    });
  }
  if (command === 'context') return getContext({ paths: operands, projectRoot, stackPackages });
  if (command === 'index') return indexCodebase({ projectRoot, queries: operands, stackPackages, callWeb: options.callWeb });
  if (command === 'inspect') {
    if (operands[0] === 'section') {
      return {
        inspection: 'section',
        ...await inspectStackSection({
          name: operands.slice(1).join(' '),
          projectRoot,
          stackPackages,
        }),
      };
    }
    const inspections = { subsystems: inspectSubsystems, environment: inspectEnvironment, project: inspectProject, skills: inspectSkills };
    return {
      inspection: operands[0],
      ...await inspections[operands[0]]({ projectRoot, stackPackages }),
    };
  }
  if (command === 'hook') {
    if (operands[0] === 'discover') {
      return { kind: 'discover', ...await codexAdoptionRecommendation({ projectRoot }) };
    }
    const scope = operands[0];
    if (scope === 'turn') {
      return hostContext === null
        ? { kind: 'turn', status: 'ready', output: '' }
        : {
            kind: 'turn',
            ...await projectTurnContext({
              hostDriver: () => hostContext.text,
              hostDriverInput: { scope: 'turn' },
            }),
          };
    }
    return {
      kind: 'session',
      ...await projectSessionContext({
        ...(hostContext === null ? {} : {
          hostDriver: () => hostContext.text,
          hostDriverInput: { scope: 'session' },
        }),
        projectRoot,
        stackPackages,
      }),
    };
  }
  if (command === 'verify') {
    return verify({
      projectRoot,
      signal,
      stackPackages,
      onEvent: (event) => {
        if (!options.json) line(process.stderr, event.message);
      },
    });
  }
  if (command === 'check') return check({ projectRoot, stackPackages });
  fail('CLI_UNKNOWN_COMMAND', `Unknown command: ${command}`);
}

async function optionalProjectFormat(projectRoot) {
  try {
    return await inspectProjectFormat({ projectRoot });
  } catch (error) {
    if (error?.code === 'GIT_REPOSITORY_REQUIRED') return null;
    throw error;
  }
}

function requiresCurrentProjectFormat(command, operands) {
  if (['check', 'codex', 'hook', 'migrate', 'parsers'].includes(command)) return false;
  if (command === 'engineering') {
    return operands[0] === 'set' || (operands[0] === 'show' && operands.length === 1);
  }
  return command !== 'help';
}

function withProjectFormatWarning(result, projectFormat, diagnostic) {
  if (!diagnostic) return result;
  const warnings = [...(result.warnings || [])];
  if (!warnings.some((warning) => warning.code === diagnostic.code)) warnings.unshift(diagnostic);
  return {
    ...result,
    projectFormat: result.projectFormat || projectFormat,
    warnings,
  };
}

export async function runCli(argv = process.argv.slice(2)) {
  let options = {};
  const controller = new AbortController();
  const abort = () => controller.abort();
  try {
    const parsed = parseCommand(argv);
    if (parsed.command === 'help') {
      process.stdout.write(USAGE);
      return 0;
    }
    options = parsed.options;
    const projectRoot = options.projectRoot || process.cwd();
    let hookResult = null;
    let hostContext = null;
    if (parsed.command === 'hook' && parsed.operands[0] !== 'discover') {
      const scope = parsed.operands[0];
      if ((scope === 'turn' && process.env.GENESIS_TURN_CONTEXT_ENABLED === '0') ||
          (scope === 'session' && process.env[SESSION_CONTEXT_INSTALLED_ENV] === '1')) {
        hookResult = { kind: scope, status: 'ready', output: '' };
      } else {
        const nativeSession = await hookSessionInput();
        hostContext = await resolveConfiguredHostContext({ projectRoot, ...nativeSession, scope });
        // A validated owner supplies the complete delivery; project composition is unused.
        if (hostContext?.kind === 'delivery') {
          hookResult = { kind: 'session', status: 'ready', output: hostContext.text };
        }
      }
    }
    const projectFormat = hookResult || parsed.command === 'parsers'
      ? null : await optionalProjectFormat(projectRoot);
    const formatDiagnostic = projectFormatDiagnostic(projectFormat);
    if (formatDiagnostic && !options.json) {
      line(process.stderr, `WARNING: ${formatDiagnostic.message}`);
    }
    if (formatDiagnostic && requiresCurrentProjectFormat(parsed.command, parsed.operands)) {
      fail(formatDiagnostic.code, formatDiagnostic.message, formatDiagnostic.details);
    }
    process.once('SIGINT', abort);
    process.once('SIGTERM', abort);
    const result = withProjectFormatWarning(
      hookResult ?? await withParserCancellation(controller.signal, () => execute(parsed, { signal: controller.signal, hostContext })),
      projectFormat,
      formatDiagnostic,
    );
    if (options.claudePart !== undefined) {
      // Claude spills each hook output over 10,000 characters to a file.
      // Four native hooks deliver the exact text in bounded parts instead.
      if (result.output.length > 36000) {
        if (options.claudePart === '1') line(process.stdout,
          'GENESIS GUIDANCE UNAVAILABLE: The session guide exceeds the Claude hook capacity of 36,000 characters. The guide was not delivered. Tell the user before doing project work. Shorten the project guidance and restart the conversation to load it completely.');
        return 0;
      }
      let start = (Number(options.claudePart) - 1) * 9000;
      let end = start + 9000;
      // Keep UTF-16 surrogate pairs together at the shared part boundaries.
      if (/[\uDC00-\uDFFF]/u.test(result.output[start] || '')) start--;
      if (/[\uDC00-\uDFFF]/u.test(result.output[end] || '')) end--;
      const part = result.output.slice(start, end);
      if (part) process.stdout.write(`Genesis session guidance, part ${options.claudePart} of ${Math.ceil(result.output.length / 9000)} (read in numeric order):\n${part}`);
    } else if (options.json) line(process.stdout, JSON.stringify(result));
    else writeResult(parsed.command, result);
    if (!options.json) {
      for (const warning of result.warnings || []) {
        if (warning.code !== formatDiagnostic?.code) line(process.stderr, `WARNING: ${warning.code}: ${warning.message}`);
      }
    }
    return ['blocked', 'failed', 'invalid'].includes(result?.status) ? 2 : 0;
  } catch (error) {
    const diagnostic = asDiagnostic(error);
    if (options.json) line(process.stderr, JSON.stringify(diagnostic));
    else {
      line(process.stderr, `${diagnostic.code}: ${diagnostic.message}`);
      diagnosticOutput(process.stderr, diagnostic);
    }
    return 1;
  } finally {
    process.removeListener('SIGINT', abort);
    process.removeListener('SIGTERM', abort);
  }
}
