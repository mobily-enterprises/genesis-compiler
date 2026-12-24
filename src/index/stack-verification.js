import { GenesisError } from './errors.js';
import { isSafeProcessExecutable, parseBacktickedArguments } from './stack-process.js';

function verificationDiagnostic(stackPath, message, line, details = {}) {
  throw new GenesisError('STACK_VERIFICATION_INVALID', message, {
    path: stackPath,
    ...(line === undefined ? {} : { line }),
    ...details,
  });
}

export function parseStackVerificationLines(lines, { path: stackPath } = {}) {
  const commands = [];
  // As in every other contract section, the one line `- Nothing.` declares none.
  const present = lines.map((line) => line.trim()).filter(Boolean);
  if (present.length === 1 && present[0] === '- Nothing.') return commands;

  for (let index = 0; index < lines.length; index += 1) {
    const source = lines[index];
    const line = index + 1;
    if (!source.trim()) continue;
    const entry = source.match(/^- Verify `([^`\r\n]+)`:[ \t]+(.+)$/u);
    if (!entry) {
      verificationDiagnostic(
        stackPath,
        'Every Verification entry must use `- Verify `label`: `command` `argument`...`.',
        line,
        { observed: source },
      );
    }

    const tokenSource = entry[2].trim();
    const argv = parseBacktickedArguments(tokenSource);
    if (!argv) {
      verificationDiagnostic(
        stackPath,
        'Every verification command and argument must be one separate non-empty backticked value.',
        line,
        { observed: source },
      );
    }

    const command = argv[0];
    if (argv.some((value) => value.includes('\0')) || !isSafeProcessExecutable(command)) {
      verificationDiagnostic(
        stackPath,
        'A verification executable must be a PATH name or project-relative path without traversal.',
        line,
        { command },
      );
    }

    commands.push({ label: entry[1], argv, line });
  }

  return commands;
}
