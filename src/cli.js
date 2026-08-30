import process from 'node:process';
import { parseArgs } from 'node:util';

import {
  addStack,
  adoptProject,
  check,
  generatePrompt,
  getContext,
  indexCodebase,
  initialize,
  inspectEngineering,
  inspectEnvironment,
  inspectStackSection,
  installCodex,
  listEngineeringProfiles,
  listStackPieces,
  migrate,
  setEngineeringProfile,
  verify,
} from './index.js';
import {
  authorizeCodexTurn,
  codexAdoptionRecommendation,
  codexSessionContext,
  completeCodexTurn,
  discardCodexTurn,
  recordCodexTurn,
} from './index/codex-hooks.js';
import { engineeringProfile, readEngineeringBaseline } from './index/engineering.js';
import { asDiagnostic, fail } from './index/errors.js';
import {
  inspectProjectFormat,
  projectFormatDiagnostic,
} from './index/project-format.js';

const USAGE = `Usage:
  genesis init
  genesis adopt [product guidance...]
  genesis codex install
  genesis engineering list
  genesis engineering show [profile]
  genesis engineering set <profile>
  genesis stack list
  genesis stack add <piece...>
  genesis context <path...>
  genesis index [function-or-path...]
  genesis migrate
  genesis inspect environment
  genesis inspect section <name>
  genesis prompt [request...]
  genesis prompt --task <start|adopt|work|deslop|program|blueprint|describe|review> [request...]
  genesis verify
  genesis check

Options:
  --project-root <path>  Set the project root (default: current directory)
  --stack-package <name> Add an installed external Stack package (repeatable)
  --task <task>          Select the prompt task (default: work)
  --json                 Emit one machine-readable result
  -h, --help             Show this help

Genesis generates prompts; it never starts or manages an AI agent. Give the
prompt to the agent you already use. Review all edits through the ordinary Git
diff, then run genesis verify for the Stack's concrete checks.
`;

const COMMANDS = new Set(['adopt', 'check', 'codex', 'context', 'engineering', 'hook', 'index', 'init', 'inspect', 'migrate', 'prompt', 'stack', 'verify']);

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
        'project-root': { type: 'string' },
        'stack-package': { type: 'string', multiple: true, default: [] },
        task: { type: 'string' },
      },
    });
  } catch (error) {
    fail('CLI_ARGUMENT_INVALID', error.message);
  }
  const options = {
    json: parsed.values.json,
    projectRoot: parsed.values['project-root'],
    stackPackages: parsed.values['stack-package'],
    task: parsed.values.task,
  };
  const operands = parsed.positionals;
  if (options.task !== undefined && command !== 'prompt') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --task is not applicable to ${command}.`);
  }
  if (command === 'stack') {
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
  } else if (command === 'codex') {
    if (operands.length !== 1 || operands[0] !== 'install') {
      fail('CLI_CODEX_ACTION_REQUIRED', 'Command codex requires exactly: install.');
    }
  } else if (command === 'context' && operands.length === 0) {
    fail('CONTEXT_PATH_REQUIRED', 'Command context requires at least one project path.');
  } else if (command === 'inspect') {
    const ordinaryInspection = operands.length === 1 && operands[0] === 'environment';
    const sectionInspection = operands.length >= 2 && operands[0] === 'section';
    if (!ordinaryInspection && !sectionInspection) {
      fail(
        'CLI_INSPECT_TARGET_REQUIRED',
        'Command inspect requires environment or section <name>.',
      );
    }
  } else if (command === 'hook' && (operands.length !== 1 || !['authorize', 'begin', 'discover', 'end', 'session', 'stop'].includes(operands[0]))) {
    fail('CLI_HOOK_ACTION_REQUIRED', 'Command hook requires exactly one of: discover, session, begin, authorize, stop, end.');
  } else if (!['adopt', 'context', 'hook', 'index', 'inspect', 'prompt'].includes(command) && operands.length > 0) {
    fail('CLI_EXTRA_ARGUMENT', `Command ${command} accepts no arguments.`);
  }
  return { command, operands, options };
}

function line(stream, value = '') {
  stream.write(`${String(value).replace(/\n$/u, '')}\n`);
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
  if (result.inspection === 'environment') {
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
  if (command === 'context') {
    process.stdout.write(result.context.endsWith('\n') ? result.context : `${result.context}\n`);
    return;
  }
  if (command === 'index') {
    line(process.stdout, result.summary);
    line(process.stdout, `Machine City: ${result.paths.machine}`);
    line(process.stdout, `Program City: ${result.paths.program}`);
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
    if (['discover', 'session'].includes(result.kind) && result.output) line(process.stdout, result.output);
    else if (result.kind === 'authorize') line(process.stdout, `authorize: ${result.status}`);
    else if (result.kind === 'stop') line(process.stdout, JSON.stringify(result.output));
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
    for (const field of ['stdout', 'stderr']) {
      const output = item.details?.[field]?.trim();
      if (output) line(process.stdout, output);
    }
  }
  if (result.guidance) line(process.stdout, result.guidance);
  line(process.stdout, `${command}: ${result.status}`);
}

async function hookInput() {
  if (process.stdin.isTTY) fail('CODEX_HOOK_INPUT_INVALID', 'Codex hook input must be supplied on stdin.');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 1024 * 1024) fail('CODEX_HOOK_INPUT_INVALID', 'Codex hook input exceeds 1 MiB.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (error) {
    fail('CODEX_HOOK_INPUT_INVALID', `Codex hook input is invalid JSON: ${error.message}.`);
  }
}

async function execute({ command, operands, options }, { signal } = {}) {
  const projectRoot = options.projectRoot || process.cwd();
  const stackPackages = options.stackPackages || [];
  if (command === 'init') return initialize({ projectRoot, stackPackages });
  if (command === 'migrate') return migrate({ projectRoot, stackPackages });
  if (command === 'adopt') {
    return adoptProject({ projectRoot, request: operands.join(' '), stackPackages });
  }
  if (command === 'codex') return installCodex();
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
  if (command === 'index') return indexCodebase({ projectRoot, queries: operands, stackPackages });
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
    const inspections = { environment: inspectEnvironment };
    return {
      inspection: operands[0],
      ...await inspections[operands[0]]({ projectRoot, stackPackages }),
    };
  }
  if (command === 'hook') {
    if (operands[0] === 'discover') {
      return { kind: 'discover', ...await codexAdoptionRecommendation({ projectRoot }) };
    }
    if (operands[0] === 'session') {
      return { kind: 'session', ...await codexSessionContext({ projectRoot }) };
    }
    if (operands[0] === 'authorize') {
      return { kind: 'authorize', ...await authorizeCodexTurn({ projectRoot }) };
    }
    const input = await hookInput();
    if (operands[0] === 'begin') {
      return { kind: 'begin', ...await recordCodexTurn({ input, projectRoot }) };
    }
    if (operands[0] === 'end') {
      return { kind: 'end', ...await discardCodexTurn({ input, projectRoot }) };
    }
    return { kind: 'stop', status: 'ready', output: await completeCodexTurn({ input, projectRoot }) };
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
  if (['check', 'codex', 'hook', 'migrate'].includes(command)) return false;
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
    const projectFormat = await optionalProjectFormat(options.projectRoot || process.cwd());
    const formatDiagnostic = projectFormatDiagnostic(projectFormat);
    if (formatDiagnostic && !options.json) {
      line(process.stderr, `WARNING: ${formatDiagnostic.message}`);
    }
    if (formatDiagnostic && requiresCurrentProjectFormat(parsed.command, parsed.operands)) {
      fail(formatDiagnostic.code, formatDiagnostic.message, formatDiagnostic.details);
    }
    const finiteCommand = parsed.command === 'verify';
    if (finiteCommand) {
      process.once('SIGINT', abort);
      process.once('SIGTERM', abort);
    }
    const result = withProjectFormatWarning(
      await execute(parsed, { signal: controller.signal }),
      projectFormat,
      formatDiagnostic,
    );
    if (options.json) line(process.stdout, JSON.stringify(result));
    else writeResult(parsed.command, result);
    return ['blocked', 'failed', 'invalid'].includes(result?.status) ? 2 : 0;
  } catch (error) {
    const diagnostic = asDiagnostic(error);
    if (options.json) line(process.stderr, JSON.stringify(diagnostic));
    else line(process.stderr, `${diagnostic.code}: ${diagnostic.message}`);
    return 1;
  } finally {
    process.removeListener('SIGINT', abort);
    process.removeListener('SIGTERM', abort);
  }
}
