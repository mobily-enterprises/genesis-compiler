import { runProcess } from './process.js';

function verificationRecord(command, result) {
  return {
    kind: command.kind,
    label: command.label,
    argv: command.argv,
    status: 'passed',
    output: [
      result.stdout.toString('utf8'),
      result.stderr.toString('utf8'),
    ].filter(Boolean).join('\n').slice(-16_384),
  };
}

export async function executeStackCommands({
  commandStarted,
  failureCode,
  kinds,
  projectRoot,
  processRunner = runProcess,
  stack,
}) {
  const selectedKinds = new Set(kinds);
  const records = [];
  for (const command of stack.commands.filter((candidate) => (
    selectedKinds.has(candidate.kind)
  ))) {
    if (commandStarted) await commandStarted(command);
    const result = await processRunner(command.argv[0], command.argv.slice(1), {
      cwd: projectRoot,
      timeout: 15 * 60 * 1000,
      maxBytes: 32 * 1024 * 1024,
      code: failureCode(command),
    });
    records.push(verificationRecord(command, result));
  }
  return records;
}
