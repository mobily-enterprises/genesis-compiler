import { runProcess } from './process.js';
import { asDiagnostic } from './errors.js';
import { gitContext } from './git.js';
import { clearVerification, writeVerification } from './project-state.js';
import { missingStackResources } from './stack-preflight.js';
import { readStack } from './stack.js';

async function emit(onEvent, event) {
  try { await onEvent?.(event); } catch { /* Progress observers do not control verification. */ }
}

export async function verifyProject({
  environment = process.env,
  onEvent,
  processRunner = runProcess,
  projectRoot,
} = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const stack = await readStack(root);
  const missing = missingStackResources({ environment, resources: stack.resources });
  if (missing.length > 0) {
    return {
      status: 'blocked',
      summary: missing.map(({ message }) => message).join(' '),
      commands: [],
      diagnostics: missing,
    };
  }
  if (stack.commands.length === 0) {
    return {
      status: 'unconfigured',
      summary: 'The selected Stack declares no verification commands.',
      commands: [],
      diagnostics: [],
    };
  }

  await clearVerification(root);
  try {
    const commands = [];
    for (const command of stack.commands) {
      await emit(onEvent, {
        type: 'genesis.verification',
        code: 'VERIFICATION_STARTED',
        message: `Verifying: ${command.label}.`,
        details: { label: command.label, argv: command.argv },
      });
      await processRunner(command.argv[0], command.argv.slice(1), {
        cwd: root,
        maxBytes: 32 * 1024 * 1024,
        code: 'VERIFICATION_FAILED',
      });
      await emit(onEvent, {
        type: 'genesis.verification',
        code: 'VERIFICATION_COMPLETED',
        message: `Verification passed: ${command.label}.`,
        details: { label: command.label, argv: command.argv },
      });
      commands.push({ label: command.label, argv: command.argv });
    }
    const evidence = await writeVerification({ projectRoot: root, stack });
    return {
      status: 'passed',
      summary: `Passed ${commands.length} declared verification command${commands.length === 1 ? '' : 's'}.`,
      commands,
      evidence,
      diagnostics: [],
    };
  } catch (error) {
    return {
      status: 'failed',
      summary: error.message,
      commands: [],
      diagnostics: [asDiagnostic(error)],
    };
  }
}
