import { runProcess } from './process.js';
import { asDiagnostic } from './errors.js';
import { gitContext, inspectionRoot } from './git.js';
import { clearVerification, writeVerification } from './project-state.js';
import { withStackEnvironmentDefaults } from './stack-environment-defaults.js';
import { missingStackResources } from './stack-preflight.js';
import { readStack } from './stack.js';
import { GENESIS_CONTRACTS } from './contracts.js';

const DEFAULT_FINITE_COMMAND_TIMEOUT_MS = 30 * 60 * 1_000;

async function emit(onEvent, event) {
  try { await onEvent?.(event); } catch { /* Progress observers do not control verification. */ }
}

export async function verifyProject({
  environment = process.env,
  onEvent,
  processRunner = runProcess,
  projectRoot,
  signal,
  stackPackages = [],
  timeoutMs = DEFAULT_FINITE_COMMAND_TIMEOUT_MS,
} = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const stack = await readStack(root, { stackPackages });
  const resolvedEnvironment = withStackEnvironmentDefaults(
    environment,
    stack.environmentDefaults,
  );
  const missing = missingStackResources({
    environment: resolvedEnvironment,
    resources: stack.resources,
  });
  if (missing.length > 0) {
    return {
      contract: GENESIS_CONTRACTS.verification,
      status: 'blocked',
      summary: missing.map(({ message }) => message).join(' '),
      commands: [],
      diagnostics: missing,
    };
  }
  if (stack.verificationCommands.length === 0) {
    return {
      contract: GENESIS_CONTRACTS.verification,
      status: 'unconfigured',
      summary: 'The selected Stack declares no verification commands.',
      commands: [],
      diagnostics: [],
    };
  }

  await clearVerification(root);
  try {
    const commands = [];
    for (const command of stack.verificationCommands) {
      await emit(onEvent, {
        type: 'genesis.verification',
        code: 'VERIFICATION_STARTED',
        message: `Verifying: ${command.label}.`,
        details: { label: command.label, argv: command.argv },
      });
      await processRunner(command.argv[0], command.argv.slice(1), {
        cwd: root,
        env: resolvedEnvironment,
        maxBytes: 32 * 1024 * 1024,
        code: 'VERIFICATION_FAILED',
        signal,
        timeoutMs,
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
      contract: GENESIS_CONTRACTS.verification,
      status: 'passed',
      summary: `Passed ${commands.length} declared verification command${commands.length === 1 ? '' : 's'}.`,
      commands,
      evidence,
      diagnostics: [],
    };
  } catch (error) {
    return {
      contract: GENESIS_CONTRACTS.verification,
      status: 'failed',
      summary: error.message,
      commands: [],
      diagnostics: [asDiagnostic(error)],
    };
  }
}

/**
 * The Stack's declared Verification commands, in order, and the Stack identity verify records with them, from one Stack
 * read. It runs, writes and checks nothing: a host reads it to recognise a declared check, never in place of verify.
 */
export async function inspectProjectVerification({
  projectRoot,
  rootMode = 'repository',
  stackPackages = [],
} = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Verification' });
  const stack = await readStack(root, { stackPackages });
  return {
    contract: GENESIS_CONTRACTS.verificationInspection,
    stackHash: stack.identityHash,
    commands: stack.verificationCommands.map(({ label, argv }) => ({ label, argv })),
  };
}
