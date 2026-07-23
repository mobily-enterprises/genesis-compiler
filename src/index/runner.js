import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { installedAssetPath } from './assets.js';
import { ProgSyncError } from './errors.js';
import { cleanGitEnvironment } from './process.js';
import { readRegularFileInside } from './utils.js';

const resultKeys = [
  'status',
  'mode',
  'summary',
  'programChanges',
  'implementationChanges',
  'preservedImplementationDetails',
  'sharedDefinitionProposals',
  'diagnostics',
  'verificationPerformed',
  'verificationStillRequired',
];

export function validateRunnerReport(value, mode) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ProgSyncError('CODEX_RESULT_INVALID', 'Atomic runner returned a non-object report.');
  }
  const keys = Object.keys(value).sort();
  const expected = [...resultKeys].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    throw new ProgSyncError('CODEX_RESULT_INVALID', 'Atomic runner report has an invalid field set.', {
      expected,
      actual: keys,
    });
  }
  if (!['updated', 'unchanged', 'blocked'].includes(value.status) || value.mode !== mode) {
    throw new ProgSyncError('CODEX_RESULT_INVALID', 'Atomic runner report has an invalid status or mode.', {
      expectedMode: mode,
      actualMode: value.mode,
      status: value.status,
    });
  }
  if (typeof value.summary !== 'string') {
    throw new ProgSyncError('CODEX_RESULT_INVALID', 'Atomic runner report summary must be text.');
  }
  for (const key of resultKeys.slice(3)) {
    if (!Array.isArray(value[key]) || value[key].some((entry) => typeof entry !== 'string')) {
      throw new ProgSyncError('CODEX_RESULT_INVALID', `Atomic runner report ${key} must be a text list.`);
    }
  }
  return value;
}

function killGroup(child) {
  try {
    if (process.platform !== 'win32' && Number.isInteger(child.pid)) {
      process.kill(-child.pid, 'SIGKILL');
    }
    else child.kill('SIGKILL');
  } catch (error) {
    if (error?.code !== 'ESRCH') throw error;
  }
}

export async function isolatedCodexRunner({
  workspaceRoot,
  prompt,
  mode,
  onEvent,
}) {
  const reportPath = path.join(
    workspaceRoot,
    '.progsync',
    `report-${process.pid}-${randomBytes(8).toString('hex')}.json`,
  );
  const disabled = [
    'shell_tool',
    'web_search',
    'apps',
    'multi_agent',
    'goals',
    'hooks',
    'memories',
    'remote_plugin',
    'shell_snapshot',
  ];
  const args = [
    'exec',
    '--model', 'gpt-5.6-sol',
    '--config', 'model_reasoning_effort="xhigh"',
    '--ephemeral',
    '--ignore-user-config',
    '--ignore-rules',
    '--dangerously-bypass-approvals-and-sandbox',
  ];
  for (const capability of disabled) args.push('--disable', capability);
  args.push(
    '--config', 'web_search="disabled"',
    '--color', 'never',
    '--json',
    '--output-schema', installedAssetPath('schema'),
    '--output-last-message', reportPath,
    '--cd', workspaceRoot,
    '-',
  );
  if (onEvent) {
    await onEvent({
      type: 'progsync.codex',
      code: 'CODEX_STARTED',
      message: `Codex candidate generation started for ${mode}.`,
      details: { mode },
    });
  }
  let child;
  try {
    await new Promise((resolve, reject) => {
    child = spawn('codex', args, {
      cwd: workspaceRoot,
      env: cleanGitEnvironment({
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      }),
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let bytes = 0;
    let overflow = false;
    let timedOut = false;
    let parentSignal = null;
    let stderr = '';
    let inputError = null;
    const onData = (chunk) => {
      bytes += chunk.length;
      if (bytes > 16 * 1024 * 1024 && !overflow) {
        overflow = true;
        killGroup(child);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (chunk) => {
      onData(chunk);
      if (stderr.length < 16_384) stderr += chunk.toString('utf8');
    });
    const signalHandler = (signal) => {
      if (parentSignal) return;
      parentSignal = signal;
      killGroup(child);
    };
    const onSigint = () => signalHandler('SIGINT');
    const onSigterm = () => signalHandler('SIGTERM');
    process.once('SIGINT', onSigint);
    process.once('SIGTERM', onSigterm);
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child);
    }, 60 * 60 * 1000);
    const cleanup = () => {
      clearTimeout(timer);
      process.removeListener('SIGINT', onSigint);
      process.removeListener('SIGTERM', onSigterm);
    };
    child.on('error', (error) => {
      cleanup();
      reject(new ProgSyncError('CODEX_EXEC_FAILED', `Codex could not be started: ${error.message}`, {
        cause: error.code,
      }));
    });
    child.on('close', (status, signal) => {
      cleanup();
      if (parentSignal) {
        reject(new ProgSyncError(
          'PROCESS_CANCELLED',
          `Codex was cancelled by ${parentSignal}.`,
          { signal: parentSignal },
        ));
        return;
      }
      if (timedOut) {
        reject(new ProgSyncError('CODEX_TIMEOUT', 'Codex exceeded the sixty-minute limit.'));
      } else if (overflow || inputError || status !== 0) {
        reject(new ProgSyncError('CODEX_EXEC_FAILED', 'Codex execution failed.', {
          status,
          signal,
          overflow,
          inputError: inputError?.message,
          stderr: stderr.slice(0, 16_384),
        }));
      } else resolve();
    });
    child.stdin.on('error', (error) => {
      inputError = error;
      killGroup(child);
    });
    child.stdin.end(prompt);
    });
  } catch (error) {
    if (onEvent) {
      await onEvent({
        type: 'progsync.codex',
        code: 'CODEX_FAILED',
        message: `Codex candidate generation failed for ${mode}.`,
        details: { mode, diagnostic: error.code || error.message },
      });
    }
    throw error;
  }
  let source;
  try {
    const content = await readRegularFileInside(
      workspaceRoot,
      path.relative(workspaceRoot, reportPath),
      'CODEX_RESULT_INVALID',
      16 * 1024 * 1024,
    );
    source = content.toString('utf8');
  } catch (error) {
    if (error instanceof ProgSyncError) throw error;
    throw new ProgSyncError('CODEX_RESULT_MISSING', 'Codex did not produce its final structured report.', {
      cause: error.code,
    });
  } finally {
    await rm(reportPath, { force: true }).catch(() => {});
  }
  let report;
  try {
    report = JSON.parse(source);
  } catch (error) {
    throw new ProgSyncError('CODEX_RESULT_INVALID', 'Codex final report is malformed JSON.', {
      cause: error.message,
    });
  }
  const validated = validateRunnerReport(report, mode);
  if (onEvent) {
    await onEvent({
      type: 'progsync.codex',
      code: 'CODEX_COMPLETED',
      message: `Codex candidate generation completed for ${mode}.`,
      details: { mode },
    });
  }
  return validated;
}

export async function invokeRunner(runner, request) {
  const selected = runner || isolatedCodexRunner;
  const report = await selected(request);
  return validateRunnerReport(report, request.mode);
}
