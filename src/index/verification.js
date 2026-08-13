import { runProcess } from './process.js';

function verificationRecord(command) {
  return {
    label: command.label,
    argv: command.argv,
  };
}

export async function executeStackCommands({
  commandCompleted,
  commandStarted,
  failureCode,
  projectRoot,
  processRunner = runProcess,
  stack,
}) {
  const records = [];
  for (const command of stack.commands) {
    if (commandStarted) await commandStarted(command);
    await processRunner(command.argv[0], command.argv.slice(1), {
      cwd: projectRoot,
      maxBytes: 32 * 1024 * 1024,
      code: failureCode(command),
    });
    if (commandCompleted) await commandCompleted(command);
    records.push(verificationRecord(command));
  }
  return records;
}
