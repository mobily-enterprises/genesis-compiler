import { GenesisError } from './errors.js';
import { isSafeProcessExecutable, parseBacktickedArguments } from './stack-process.js';

function commandDiagnostic(stackPath, message, line, details = {}) {
  throw new GenesisError(
    'STACK_COMMANDS_INVALID',
    message,
    {
      path: stackPath,
      ...(line === undefined ? {} : { line }),
      ...details,
    },
  );
}

export function parseStackCommandLines(lines, { path: stackPath } = {}) {
  const commands = [];

  for (let index = 0; index < lines.length; index += 1) {
    const source = lines[index];
    const line = index + 1;
    if (!source.trim()) continue;
    const entry = source.match(/^- Verify `([^`\r\n]+)`:[ \t]+(.+)$/u);
    if (!entry) {
      commandDiagnostic(
        stackPath,
        'Every Commands entry must use `- Verify `label`: `command` `argument`...`.',
        line,
        { observed: source },
      );
    }

    const tokenSource = entry[2].trim();
    const argv = parseBacktickedArguments(tokenSource);
    if (!argv) {
      commandDiagnostic(
        stackPath,
        'Every command and argument must be one separate non-empty backticked value.',
        line,
        { observed: source },
      );
    }

    const command = argv[0];
    if (
      argv.some((value) => value.includes('\0'))
      || !isSafeProcessExecutable(command)
    ) {
      commandDiagnostic(
        stackPath,
        'A stack command executable must be a PATH name or project-relative path without traversal.',
        line,
        { command },
      );
    }

    commands.push({
      label: entry[1],
      argv,
      line,
    });
  }

  return commands;
}
