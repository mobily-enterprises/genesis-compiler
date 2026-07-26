import { randomBytes } from 'node:crypto';
import {
  appendFile,
  mkdir,
  rm,
} from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { installedAssetPath } from './assets.js';
import { GenesisError } from './errors.js';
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
const MAX_CODEX_OUTPUT_BYTES = 16 * 1024 * 1024;

export function validateRunnerReport(value, mode) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new GenesisError('CODEX_RESULT_INVALID', 'Atomic runner returned a non-object report.');
  }
  const keys = Object.keys(value).sort();
  const expected = [...resultKeys].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    throw new GenesisError('CODEX_RESULT_INVALID', 'Atomic runner report has an invalid field set.', {
      expected,
      actual: keys,
    });
  }
  if (!['updated', 'unchanged', 'blocked'].includes(value.status) || value.mode !== mode) {
    throw new GenesisError('CODEX_RESULT_INVALID', 'Atomic runner report has an invalid status or mode.', {
      expectedMode: mode,
      actualMode: value.mode,
      status: value.status,
    });
  }
  if (typeof value.summary !== 'string') {
    throw new GenesisError('CODEX_RESULT_INVALID', 'Atomic runner report summary must be text.');
  }
  for (const key of resultKeys.slice(3)) {
    if (!Array.isArray(value[key]) || value[key].some((entry) => typeof entry !== 'string')) {
      throw new GenesisError('CODEX_RESULT_INVALID', `Atomic runner report ${key} must be a text list.`);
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

function boundedProgressText(value) {
  if (typeof value !== 'string') return null;
  const normalized = value
    .replace(/\0/gu, '')
    .replace(/[\u0001-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, '')
    .trim();
  if (!normalized) return null;
  return normalized.length > 4_000
    ? `${normalized.slice(0, 3_997)}...`
    : normalized;
}

function progressText(value) {
  if (typeof value === 'string') return boundedProgressText(value);
  if (!Array.isArray(value)) return null;
  return boundedProgressText(value
    .map((entry) => (
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object'
          ? entry.text || entry.summary || ''
          : ''
    ))
    .filter(Boolean)
    .join('\n'));
}

function contextExhaustionMessage(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  const message = event.type === 'error'
    ? event.message
    : event.type === 'turn.failed'
      ? event.error?.message
      : null;
  if (typeof message !== 'string') return null;
  const normalized = message.toLowerCase();
  if (
    !normalized.includes('context window')
    || !(
      normalized.includes('ran out of room')
      || normalized.includes('exhaust')
      || normalized.includes('maximum')
      || normalized.includes('too long')
    )
  ) return null;
  return boundedProgressText(message);
}

function codexProgressEvent(event, mode) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return null;
  if (event.type === 'thread.started' && typeof event.thread_id === 'string') {
    return {
      type: 'genesis.codex.progress',
      code: 'CODEX_THREAD_STARTED',
      message: 'Codex created or resumed its candidate session.',
      details: { mode, threadId: event.thread_id },
    };
  }
  if (event.type === 'turn.started') {
    return {
      type: 'genesis.codex.progress',
      code: 'CODEX_TURN_STARTED',
      message: 'Codex started reasoning about the candidate.',
      details: { mode },
    };
  }
  if (event.type === 'turn.completed') {
    return {
      type: 'genesis.codex.progress',
      code: 'CODEX_TURN_COMPLETED',
      message: 'Codex completed its candidate turn.',
      details: {
        mode,
        ...(event.usage && typeof event.usage === 'object' ? { usage: event.usage } : {}),
      },
    };
  }
  if (event.type !== 'item.started' && event.type !== 'item.completed') return null;
  const item = event.item;
  if (!item || typeof item !== 'object') return null;
  if (item.type === 'reasoning') {
    const message = progressText(item.text || item.summary || item.content);
    if (!message) return null;
    return {
      type: 'genesis.codex.progress',
      code: 'CODEX_REASONING_SUMMARY',
      message,
      details: { mode },
    };
  }
  if (item.type === 'file_change' && event.type === 'item.completed') {
    const paths = Array.isArray(item.changes)
      ? item.changes
        .map((change) => change?.path)
        .filter((file) => typeof file === 'string')
        .slice(0, 100)
      : [];
    return {
      type: 'genesis.codex.progress',
      code: 'CODEX_FILE_CHANGE',
      message: paths.length > 0
        ? `Codex prepared file changes: ${paths.join(', ')}.`
        : 'Codex prepared candidate file changes.',
      details: { mode, paths },
    };
  }
  if (item.type === 'command_execution' && event.type === 'item.completed') {
    const command = boundedProgressText(item.command);
    return {
      type: 'genesis.codex.progress',
      code: 'CODEX_COMMAND_COMPLETED',
      message: command
        ? `Codex completed a candidate command: ${command}`
        : 'Codex completed a candidate command.',
      details: { mode, status: item.status || null },
    };
  }
  return null;
}

function codexArguments({
  persistent,
  reportPath,
  sessionId,
  workspaceRoot,
}) {
  const capabilitiesToDisable = [
    'apps',
    'multi_agent',
    'goals',
    'hooks',
    'memories',
    'remote_plugin',
  ];
  const options = [
    '--model', 'gpt-5.6-sol',
    '--config', 'model_reasoning_effort="xhigh"',
    '--config', 'model_reasoning_summary="detailed"',
    '--config', 'hide_agent_reasoning=false',
    '--config', 'web_search="live"',
    '--ignore-user-config',
    '--ignore-rules',
    '--dangerously-bypass-approvals-and-sandbox',
    '--json',
    '--output-schema', installedAssetPath('schema'),
    '--output-last-message', reportPath,
  ];
  if (!persistent && sessionId === null) options.push('--ephemeral');
  for (const capability of capabilitiesToDisable) {
    options.push('--disable', capability);
  }
  if (sessionId === null) {
    return [
      'exec',
      ...options,
      '--cd', workspaceRoot,
      '-',
    ];
  }
  return [
    'exec',
    'resume',
    ...options,
    sessionId,
    '-',
  ];
}

function runnerFailure(error, evidence) {
  return new GenesisError(
    error?.code || 'CODEX_EXEC_FAILED',
    error instanceof Error ? error.message : String(error),
    {
      ...(error?.details && typeof error.details === 'object'
        ? error.details
        : {}),
      ...evidence,
    },
  );
}

export async function isolatedCodexRunner({
  artifactDirectory = null,
  workspaceRoot,
  prompt,
  mode,
  onEvent,
  persistent = false,
  sessionId = null,
}) {
  const artifactRoot = artifactDirectory
    ? path.resolve(artifactDirectory)
    : path.join(workspaceRoot, '.genesis');
  const artifactId = `${process.pid}-${randomBytes(8).toString('hex')}`;
  const reportPath = path.join(artifactRoot, `report-${artifactId}.json`);
  const eventLogPath = artifactDirectory
    ? path.join(artifactRoot, `events-${artifactId}.jsonl`)
    : null;
  await mkdir(path.dirname(reportPath), { recursive: true });
  const args = codexArguments({
    persistent,
    reportPath,
    sessionId,
    workspaceRoot,
  });
  if (onEvent) {
    await onEvent({
      type: 'genesis.codex',
      code: 'CODEX_STARTED',
      message: `Codex candidate generation started for ${mode}.`,
      details: { mode },
    });
  }
  let child;
  let observedThreadId = sessionId;
  const evidence = () => ({
    artifactDirectory: artifactDirectory ? artifactRoot : null,
    eventLogPath,
    reportPath: artifactDirectory ? reportPath : null,
    sessionId: observedThreadId,
  });
  try {
    await new Promise((resolve, reject) => {
      child = spawn('codex', args, {
        cwd: workspaceRoot,
        env: cleanGitEnvironment(),
        shell: false,
        detached: process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let bytes = 0;
      let overflow = false;
      let parentSignal = null;
      let exhaustedContext = null;
      let stderr = '';
      let stdoutLine = '';
      let progressQueue = Promise.resolve();
      let progressEvents = 0;
      let lastProgress = null;
      let inputError = null;
      const countData = (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX_CODEX_OUTPUT_BYTES && !overflow) {
          overflow = true;
          killGroup(child);
        }
      };
      const queueProgress = (event) => {
        if (!onEvent || !event || progressEvents >= 256) return;
        const identity = `${event.code}\0${event.message}`;
        if (identity === lastProgress) return;
        lastProgress = identity;
        progressEvents += 1;
        progressQueue = progressQueue.then(() => onEvent(event));
      };
      const parseProgressLine = (line) => {
        if (!line.trim()) return;
        if (eventLogPath) {
          progressQueue = progressQueue.then(() => appendFile(eventLogPath, `${line}\n`));
        }
        try {
          const parsed = JSON.parse(line);
          if (
            parsed?.type === 'thread.started'
            && typeof parsed.thread_id === 'string'
          ) observedThreadId = parsed.thread_id;
          exhaustedContext ||= contextExhaustionMessage(parsed);
          queueProgress(codexProgressEvent(parsed, mode));
        } catch {
          // Codex owns stdout. Non-JSON diagnostic noise is intentionally not
          // forwarded into Genesis's structured progress channel.
        }
      };
      child.stdout.on('data', (chunk) => {
        countData(chunk);
        stdoutLine += chunk.toString('utf8');
        if (stdoutLine.length > 64 * 1024 && !stdoutLine.includes('\n')) {
          stdoutLine = '';
          return;
        }
        const lines = stdoutLine.split('\n');
        stdoutLine = lines.pop() || '';
        for (const line of lines) parseProgressLine(line);
      });
      child.stderr.on('data', (chunk) => {
        countData(chunk);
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
      const cleanup = () => {
        process.removeListener('SIGINT', onSigint);
        process.removeListener('SIGTERM', onSigterm);
      };
      child.on('error', (error) => {
        cleanup();
        reject(new GenesisError('CODEX_EXEC_FAILED', `Codex could not be started: ${error.message}`, {
          cause: error.code,
        }));
      });
      child.on('close', (status, signal) => {
        void (async () => {
          parseProgressLine(stdoutLine);
          cleanup();
          try {
            await progressQueue;
          } catch (error) {
            reject(new GenesisError(
              'PROGRESS_HANDLER_FAILED',
              `A Genesis progress handler failed: ${error.message}`,
            ));
            return;
          }
          if (parentSignal) {
            reject(new GenesisError(
              'PROCESS_CANCELLED',
              `Codex was cancelled by ${parentSignal}.`,
              { signal: parentSignal },
            ));
            return;
          }
          if (exhaustedContext && !overflow && !inputError && status !== 0) {
            reject(new GenesisError(
              'CODEX_CONTEXT_EXHAUSTED',
              'Codex exhausted its model context window.',
              {
                status,
                signal,
                runnerMessage: exhaustedContext,
                stderr: stderr.slice(0, 16_384),
              },
            ));
          } else if (overflow || inputError || status !== 0) {
            reject(new GenesisError('CODEX_EXEC_FAILED', 'Codex execution failed.', {
              status,
              signal,
              overflow,
              inputError: inputError?.message,
              stderr: stderr.slice(0, 16_384),
            }));
          } else resolve();
        })();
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
        type: 'genesis.codex',
        code: 'CODEX_FAILED',
        message: `Codex candidate generation failed for ${mode}.`,
        details: { mode, diagnostic: error.code || error.message },
      });
    }
    throw runnerFailure(error, evidence());
  }
  let source;
  try {
    const reportRoot = artifactDirectory ? artifactRoot : workspaceRoot;
    const content = await readRegularFileInside(
      reportRoot,
      path.relative(reportRoot, reportPath),
      'CODEX_RESULT_INVALID',
      MAX_CODEX_OUTPUT_BYTES,
    );
    source = content.toString('utf8');
  } catch (error) {
    if (error instanceof GenesisError) throw runnerFailure(error, evidence());
    throw runnerFailure(new GenesisError(
      'CODEX_RESULT_MISSING',
      'Codex did not produce its final structured report.',
      { cause: error.code },
    ), evidence());
  } finally {
    if (!artifactDirectory) {
      await rm(reportPath, { force: true }).catch(() => {});
    }
  }
  let report;
  try {
    report = JSON.parse(source);
  } catch (error) {
    throw runnerFailure(new GenesisError(
      'CODEX_RESULT_INVALID',
      'Codex final report is malformed JSON.',
      { cause: error.message },
    ), evidence());
  }
  let validated;
  try {
    validated = validateRunnerReport(report, mode);
  } catch (error) {
    throw runnerFailure(error, evidence());
  }
  Object.defineProperty(validated, 'runner', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: {
      artifactDirectory: artifactDirectory ? artifactRoot : null,
      eventLogPath,
      reportPath: artifactDirectory ? reportPath : null,
      sessionId: observedThreadId,
    },
  });
  if (onEvent) {
    await onEvent({
      type: 'genesis.codex',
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
