import process from 'node:process';

import {
  addStack,
  check,
  createProjectAppServerRunner,
  initializeBlueprint,
  interruptProjectActiveRun,
  listStackPieces,
  realizeProject,
  refreshProgram,
  swayProjectActiveRun,
} from './index.js';
import { connectSharedCodexAppServer } from './index/shared-codex-app-server.js';
import { createStdinSteering } from './index/stdin-steering.js';

const USAGE = `Usage:
  genesis blueprint init
  genesis stack list
  genesis stack add <piece...>
  genesis realize
  genesis realize --abort
  genesis program
  genesis check
  genesis sway <guidance...>
  genesis interrupt

Options:
  --project-root <path>  Set the project root (default: current directory)
  --codex-app-server <unix://...>
                         Reuse an existing Codex app-server
  --codex-session <thread-id>
                         Resume one idle existing Codex thread for the first phase
  --json                 Emit one machine-readable result
  --jsonl                Stream events and the final result as JSON lines
  -h, --help             Show this help

Genesis works directly in the local Git worktree. Review its ordinary Git diff.
During a model turn, type guidance and press Enter. Use genesis sway only from
another process.
`;

const COMMANDS = new Set([
  'blueprint',
  'check',
  'interrupt',
  'program',
  'realize',
  'stack',
  'sway',
]);
const MODEL_COMMANDS = new Set(['program', 'realize']);
const VALUE_OPTIONS = new Set(['--project-root', '--codex-app-server', '--codex-session']);

class CliDiagnostic extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'CliDiagnostic';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

function fail(code, message, details = undefined) {
  throw new CliDiagnostic(code, message, details);
}

function parseArguments(argv) {
  const args = [...argv];
  if (args.length === 0 || args.includes('--help') || args.includes('-h') || args[0] === 'help') {
    return { command: 'help', operands: [], options: {} };
  }
  const command = args.shift();
  if (!COMMANDS.has(command)) fail('CLI_UNKNOWN_COMMAND', `Unknown command: ${command}`);
  const options = { json: false, jsonl: false };
  const operands = [];
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (!argument.startsWith('-')) {
      operands.push(argument);
      continue;
    }
    if (['--json', '--jsonl', '--abort'].includes(argument)) {
      const name = argument.slice(2).replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase());
      options[name] = true;
      continue;
    }
    if (VALUE_OPTIONS.has(argument)) {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('-')) {
        fail('CLI_MISSING_OPTION_VALUE', `Option ${argument} requires a value.`, { argument });
      }
      const name = argument.slice(2).replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase());
      options[name] = value;
      index += 1;
      continue;
    }
    fail('CLI_UNKNOWN_OPTION', `Unknown option: ${argument}`, { argument });
  }
  if (options.json && options.jsonl) {
    fail('CLI_CONFLICTING_OPTIONS', 'Options --json and --jsonl cannot be combined.');
  }
  if (options.codexSession && !options.codexAppServer) {
    fail(
      'CLI_CODEX_SESSION_REQUIRES_APP_SERVER',
      'Option --codex-session requires --codex-app-server.',
    );
  }
  if (!MODEL_COMMANDS.has(command) && (options.codexAppServer || options.codexSession)) {
    fail('CLI_OPTION_NOT_APPLICABLE', `Codex app-server options are not applicable to ${command}.`);
  }
  if (options.abort && command !== 'realize') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --abort is not applicable to ${command}.`);
  }
  if (command === 'blueprint' && (operands.length !== 1 || operands[0] !== 'init')) {
    fail('CLI_BLUEPRINT_ACTION_REQUIRED', 'Command blueprint requires exactly: blueprint init.');
  }
  if (command === 'stack') {
    if (!['list', 'add'].includes(operands[0])) {
      fail('CLI_STACK_ACTION_REQUIRED', 'Command stack requires list or add.');
    }
    if (operands[0] === 'add' && operands.length < 2) {
      fail('CLI_STACK_PIECE_REQUIRED', 'Command stack add requires at least one piece.');
    }
    if (operands[0] === 'list' && operands.length !== 1) {
      fail('CLI_EXTRA_ARGUMENT', `Command stack ${operands[0]} accepts no extra arguments.`);
    }
  } else if (command === 'sway') {
    if (operands.length === 0) fail('CLI_MISSING_GUIDANCE', 'Command sway requires guidance.');
  } else if (command !== 'blueprint' && operands.length > 0) {
    fail('CLI_EXTRA_ARGUMENT', `Command ${command} accepts no arguments.`);
  }
  return { command, operands, options };
}

function line(stream, value = '') {
  stream.write(`${String(value).replace(/\n$/u, '')}\n`);
}

function diagnostic(error) {
  return {
    code: typeof error?.code === 'string' ? error.code : 'CLI_EXECUTION_FAILED',
    message: error instanceof Error ? error.message : String(error),
    ...(error?.details === undefined ? {} : { details: error.details }),
  };
}

function progressText(event) {
  const message = event?.message || event?.summary || event?.type || String(event);
  if (event?.code !== 'CODEX_REASONING_SUMMARY') return message;
  return String(message)
    .replace(/\*\*/gu, '')
    .split(/\r?\n/u)
    .filter((entry) => /\S/u.test(entry))
    .map((entry) => `• ${entry.trim()}`)
    .join('\n');
}

function progressWriter(options) {
  if (options.json) return undefined;
  if (options.jsonl) return (event) => line(process.stdout, JSON.stringify(event));
  return (event) => line(process.stderr, progressText(event));
}

function namedItems(label, values) {
  if (!Array.isArray(values) || values.length === 0) return;
  line(process.stdout, `${label}:`);
  for (const value of values) line(process.stdout, `  - ${value}`);
}

function writeCheck(result) {
  line(process.stdout, `Blueprint: ${result.blueprint}`);
  line(process.stdout, `Stack: ${result.stack}`);
  line(process.stdout, `Program: ${result.program}`);
  line(process.stdout, `Codebase: ${result.codebase}`);
  if (result.run) {
    line(process.stdout, `Saved run: ${result.run.status} at ${result.run.phase}`);
    if (result.run.diagnostic) line(process.stdout, `  ${result.run.diagnostic}`);
  }
  namedItems('Subsystems', result.subsystems);
  namedItems(
    'Last passed verification',
    result.verification?.map(({ label, argv }) => `${label}: ${argv.join(' ')}`),
  );
  if (result.guidance) line(process.stdout, result.guidance);
  line(process.stdout, `Check: ${result.status}`);
}

function writeResult(command, result) {
  if (command === 'check') {
    writeCheck(result);
    return;
  }
  if (command === 'stack' && Array.isArray(result.pieces)) {
    for (const piece of result.pieces) {
      line(process.stdout, `${piece.id}: ${piece.description}`);
      if (piece.requires.length > 0) line(process.stdout, `  requires: ${piece.requires.join(', ')}`);
    }
    return;
  }
  if (result.summary) line(process.stdout, result.summary);
  if (result.phase) line(process.stdout, `Phase: ${result.phase}`);
  namedItems('Changed files', result.changedFiles);
  namedItems('Program files', result.programFiles);
  namedItems('Subsystems', result.subsystems);
  if (Array.isArray(result.diagnostics)) {
    for (const item of result.diagnostics) line(process.stdout, `${item.code}: ${item.message}`);
  }
  if (result.guidance) line(process.stdout, result.guidance);
  line(process.stdout, `${command}: ${result.status}`);
}

function writeSteeringResult(result, options) {
  if (options.jsonl) line(process.stdout, JSON.stringify({ type: 'genesis.steering', ...result }));
  else if (!options.json) line(process.stderr, result.message);
}

async function execute(parsed, stdinSteering) {
  const { command, operands, options } = parsed;
  const projectRoot = options.projectRoot || process.cwd();
  const onEvent = progressWriter(options);
  let projectRunner;
  const runner = () => {
    projectRunner ||= createProjectAppServerRunner({
      projectRoot,
      ...(stdinSteering ? { onRun: stdinSteering.onRun } : {}),
      ...(options.codexAppServer ? {
        appServer: {
          mode: 'shared',
          connect: () => connectSharedCodexAppServer({ endpoint: options.codexAppServer }),
        },
      } : {}),
      ...(options.codexSession ? { sessionId: options.codexSession } : {}),
    });
    return projectRunner;
  };
  if (command === 'blueprint') {
    return initializeBlueprint({ onEvent, projectRoot });
  }
  if (command === 'stack') {
    if (operands[0] === 'list') {
      return { status: 'ok', pieces: await listStackPieces() };
    }
    return addStack({ pieces: operands.slice(1), projectRoot });
  }
  if (command === 'check') return check({ projectRoot });
  if (command === 'program') return refreshProgram({ onEvent, projectRoot, runner: runner() });
  if (command === 'realize') {
    return realizeProject({
      abort: options.abort,
      onEvent,
      projectRoot,
      ...(options.abort ? {} : { runner: runner() }),
    });
  }
  if (command === 'sway') {
    return swayProjectActiveRun({ projectRoot, text: operands.join(' ') });
  }
  if (command === 'interrupt') return interruptProjectActiveRun({ projectRoot });
  throw new CliDiagnostic('CLI_UNKNOWN_COMMAND', `Unknown command: ${command}`);
}

export async function runCli(argv = process.argv.slice(2)) {
  let options = {};
  try {
    const parsed = parseArguments(argv);
    if (parsed.command === 'help') {
      process.stdout.write(USAGE);
      return 0;
    }
    options = parsed.options;
    const stdinSteering = MODEL_COMMANDS.has(parsed.command)
      ? createStdinSteering({
        input: process.stdin,
        onResult: (result) => writeSteeringResult(result, options),
      })
      : null;
    let result;
    try {
      result = await execute(parsed, stdinSteering);
    } finally {
      await stdinSteering?.close();
    }
    if (options.json) line(process.stdout, JSON.stringify(result));
    else if (options.jsonl) {
      line(process.stdout, JSON.stringify({ type: 'genesis.result', command: parsed.command, result }));
    } else writeResult(parsed.command, result);
    return result?.status === 'blocked' || result?.status === 'invalid' ? 2 : 0;
  } catch (error) {
    const value = diagnostic(error);
    if (options.jsonl) line(process.stdout, JSON.stringify({ type: 'genesis.error', diagnostic: value }));
    else if (options.json) line(process.stderr, JSON.stringify(value));
    else line(process.stderr, `${value.code}: ${value.message}`);
    return 1;
  }
}
