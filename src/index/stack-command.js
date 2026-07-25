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
  lineOffset = 0,
  allowComponentHeadings = false,
  requireCommands = false,
} = {}) {
  const commands = [];
  let component = null;

  for (let index = 0; index < lines.length; index += 1) {
    const source = lines[index];
    const line = lineOffset + index + 1;
    if (!source.trim()) continue;

    if (allowComponentHeadings) {
      const componentHeading = source.match(/^### (`([a-z0-9]+(?:-[a-z0-9]+)*)`|Project)[ \t]*$/u);
      if (componentHeading) {
        component = componentHeading[2] || 'project';
        continue;
      }
    }

    const entry = source.match(
      /^- (Prepare|Develop|Verify) `([^`\r\n]+)`:[ \t]+(.+)$/u,
    );
    if (!entry) {
      commandDiagnostic(
        stackPath,
        'Every Commands entry must use `- Prepare|Develop|Verify `label`: `command` `argument`...`.',
        line,
        { observed: source },
      );
    }

    const tokenSource = entry[3].trim();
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
      kind: entry[1].toLowerCase(),
      label: entry[2],
      argv,
      line,
      ...(component === null ? {} : { component }),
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
