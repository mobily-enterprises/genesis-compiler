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
    if (!isSafeProcessExecutable(command)) {
      verificationDiagnostic(
        stackPath,
        'A verification executable must be a PATH name or project-relative path without traversal.',
        line,
        { command },
      );
    }
    // A NUL byte would cut the argument short where the command starts.
    if (argv.some((value) => value.includes('\0'))) {
      verificationDiagnostic(stackPath, 'A verification argument must not contain a NUL byte.', line, { command });
    }

    commands.push({ label: entry[1], argv, line });
  }

  return commands;
}

/**
 * A project's own Verification names each command once: `genesis verify` reports progress by label. Pieces may share a
 * label, which selection prefixes with the component id, so only the project Stack's section is held to this.
 */
export function requireDistinctVerificationLabels(commands, { path: stackPath } = {}) {
  const seen = new Set();
  for (const { label, line } of commands) {
    if (seen.has(label)) {
      verificationDiagnostic(
        stackPath,
        `Verification label \`${label}\` is declared twice; \`genesis verify\` reports each command by its label. Rename one.`,
        line,
        { label },
      );
    }
    seen.add(label);
  }
  return commands;
}
