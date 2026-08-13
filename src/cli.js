import process from 'node:process';
import { parseArgs } from 'node:util';

import {
  addStack,
  check,
  generatePrompt,
  initializeBlueprint,
  listStackPieces,
  verify,
} from './index.js';
import { asDiagnostic, GenesisError } from './index/errors.js';

const USAGE = `Usage:
  genesis blueprint init
  genesis stack list
  genesis stack add <piece...>
  genesis prompt [request...]
  genesis prompt --task <work|deslop|program|blueprint|review> [request...]
  genesis verify
  genesis check

Options:
  --project-root <path>  Set the project root (default: current directory)
  --task <task>          Select the prompt task (default: work)
  --json                 Emit one machine-readable result
  -h, --help             Show this help

Genesis generates prompts; it never starts or manages an AI agent. Give the
prompt to the agent you already use. Review all edits through the ordinary Git
diff, then run genesis verify for the Stack's concrete checks.
`;

const COMMANDS = new Set(['blueprint', 'check', 'prompt', 'stack', 'verify']);

function fail(code, message, details) {
  throw new GenesisError(code, message, details);
}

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
        task: { type: 'string' },
      },
    });
  } catch (error) {
    fail('CLI_ARGUMENT_INVALID', error.message);
  }
  const options = {
    json: parsed.values.json,
    projectRoot: parsed.values['project-root'],
    task: parsed.values.task,
  };
  const operands = parsed.positionals;
  if (options.task !== undefined && command !== 'prompt') {
    fail('CLI_OPTION_NOT_APPLICABLE', `Option --task is not applicable to ${command}.`);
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
      fail('CLI_EXTRA_ARGUMENT', 'Command stack list accepts no extra arguments.');
    }
  } else if (!['blueprint', 'prompt'].includes(command) && operands.length > 0) {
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
  line(process.stdout, `Blueprint: ${result.blueprint}`);
  line(process.stdout, `Stack: ${result.stack}`);
  line(process.stdout, `Program: ${result.program}`);
  line(process.stdout, `Resource inputs: ${result.resources}`);
  line(process.stdout, `Verification: ${result.verification}`);
  namedItems('Program files', result.programFiles);
  namedItems('Subsystems', result.subsystems);
  for (const item of result.diagnostics) line(process.stdout, `${item.code}: ${item.message}`);
  if (result.guidance) line(process.stdout, result.guidance);
  line(process.stdout, `Check: ${result.status}`);
}

function writeResult(command, result) {
  if (command === 'prompt') {
    process.stdout.write(result.prompt.endsWith('\n') ? result.prompt : `${result.prompt}\n`);
    return;
  }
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
  namedItems('Commands', result.commands?.map(({ label, argv }) => `${label}: ${argv.join(' ')}`));
  for (const item of result.diagnostics || []) {
    line(process.stdout, `${item.code}: ${item.message}`);
    for (const field of ['stdout', 'stderr']) {
      const output = item.details?.[field]?.trim();
      if (output) line(process.stdout, output);
    }
  }
  line(process.stdout, `${command}: ${result.status}`);
}

async function execute({ command, operands, options }) {
  const projectRoot = options.projectRoot || process.cwd();
  if (command === 'blueprint') return initializeBlueprint({ projectRoot });
  if (command === 'stack') {
    if (operands[0] === 'list') return { status: 'ok', pieces: await listStackPieces() };
    return addStack({ pieces: operands.slice(1), projectRoot });
  }
  if (command === 'prompt') {
    return generatePrompt({
      projectRoot,
      task: options.task || 'work',
      request: operands.join(' '),
    });
  }
  if (command === 'verify') {
    return verify({
      projectRoot,
      onEvent: (event) => {
        if (!options.json) line(process.stderr, event.message);
      },
    });
  }
  if (command === 'check') return check({ projectRoot });
  fail('CLI_UNKNOWN_COMMAND', `Unknown command: ${command}`);
}

export async function runCli(argv = process.argv.slice(2)) {
  let options = {};
  try {
    const parsed = parseCommand(argv);
    if (parsed.command === 'help') {
      process.stdout.write(USAGE);
      return 0;
    }
    options = parsed.options;
    const result = await execute(parsed);
    if (options.json) line(process.stdout, JSON.stringify(result));
    else writeResult(parsed.command, result);
    return ['blocked', 'failed', 'invalid'].includes(result?.status) ? 2 : 0;
  } catch (error) {
    const diagnostic = asDiagnostic(error);
    if (options.json) line(process.stderr, JSON.stringify(diagnostic));
    else line(process.stderr, `${diagnostic.code}: ${diagnostic.message}`);
    return 1;
  }
}
