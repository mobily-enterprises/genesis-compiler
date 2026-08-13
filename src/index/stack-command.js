import path from 'node:path';

import { GenesisError } from './errors.js';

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

export function parseStackCommandLines(lines, {
  path: stackPath,
  requireCommands = false,
} = {}) {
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
    const matches = [...tokenSource.matchAll(/`([^`\r\n]+)`/gu)];
    if (
      matches.length === 0
      || matches.map((match) => match[0]).join(' ') !== tokenSource
    ) {
      commandDiagnostic(
        stackPath,
        'Every command and argument must be one separate non-empty backticked value.',
        line,
        { observed: source },
      );
    }

    const argv = matches.map((match) => match[1]);
    const command = argv[0];
    if (
      command.includes('\0')
      || /\s/u.test(command)
      || path.isAbsolute(command)
      || command.split(/[\\/]/u).includes('..')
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

  if (requireCommands && commands.length === 0) {
    commandDiagnostic(
      stackPath,
      'The Commands section must contain at least one command.',
    );
  }
  return commands;
}
