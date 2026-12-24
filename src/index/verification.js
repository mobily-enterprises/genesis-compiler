import { runProcess } from './process.js';
import { asDiagnostic } from './errors.js';
import { inspectionRoot } from './git.js';
import { clearVerification, codebaseHash, writeVerification } from './project-state.js';
import { withStackEnvironmentDefaults } from './stack-environment-defaults.js';
import { missingStackResources } from './stack-preflight.js';
import { readStack } from './stack.js';
import { GENESIS_CONTRACTS } from './contracts.js';

const DEFAULT_FINITE_COMMAND_TIMEOUT_MS = 30 * 60 * 1_000;

/** A section's wall time: tenths of a second under a minute, whole minutes and seconds past it. */
export function wallTime(ms) {
  const tenths = Math.round(ms / 100);
  if (tenths < 600) return `${(tenths / 10).toFixed(1)} s`;
  const seconds = Math.round(ms / 1_000);
  return `${Math.floor(seconds / 60)} min ${seconds % 60} s`;
}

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
  rootMode = 'repository',
} = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Verification' });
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
  // The code the commands run on: an edit made while they run (by another agent in this worktree) is never verified.
  const codeHash = await codebaseHash(root);
  // Each section's wall time, reported as it passes, in the summary, and for the section that fails.
  const commands = [];
  let running = null;
  let started = 0;
  try {
    for (const command of stack.verificationCommands) {
      await emit(onEvent, {
        type: 'genesis.verification',
        code: 'VERIFICATION_STARTED',
        message: `Verifying: ${command.label}.`,
        details: { label: command.label, argv: command.argv },
      });
      running = command.label;
      started = performance.now();
      await processRunner(command.argv[0], command.argv.slice(1), {
        cwd: root,
        env: resolvedEnvironment,
        maxBytes: 32 * 1024 * 1024,
        code: 'VERIFICATION_FAILED',
        signal,
        timeoutMs,
      });
      const durationMs = Math.round(performance.now() - started);
      running = null;
      await emit(onEvent, {
        type: 'genesis.verification',
        code: 'VERIFICATION_COMPLETED',
        message: `Verification passed: ${command.label} in ${wallTime(durationMs)}.`,
        details: { label: command.label, argv: command.argv, durationMs },
      });
      commands.push({ label: command.label, argv: command.argv, durationMs });
    }
    const total = commands.reduce((sum, { durationMs }) => sum + durationMs, 0);
    const summary = `Passed ${commands.length} declared verification command${commands.length === 1 ? '' : 's'} in `
      + `${wallTime(total)}: ${commands.map(({ label, durationMs }) => `${label} ${wallTime(durationMs)}`).join(', ')}.`;
    if (await codebaseHash(root) !== codeHash) {
      const changed = {
        code: 'VERIFICATION_CODE_CHANGED',
        message: 'The code changed while verification ran, so no evidence was recorded; run genesis verify again once '
          + 'nothing edits the project (or the commands themselves write files Git sees).',
      };
      return {
        contract: GENESIS_CONTRACTS.verification,
        status: 'passed',
        summary: `${summary} ${changed.message}`,
        commands,
        diagnostics: [changed],
      };
    }
    const evidence = await writeVerification({ projectRoot: root, stack, codeHash });
    return {
      contract: GENESIS_CONTRACTS.verification,
      status: 'passed',
      summary,
      commands,
      evidence,
      diagnostics: [],
    };
  } catch (error) {
    const passed = commands.map(({ label, durationMs }) => `${label} passed in ${wallTime(durationMs)}`).join(', ');
    return {
      contract: GENESIS_CONTRACTS.verification,
      status: 'failed',
      summary: running === null
        ? error.message
        : `\`${running}\` failed after ${wallTime(performance.now() - started)}${passed ? ` (${passed})` : ''}: ${error.message}`,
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
