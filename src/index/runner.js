import { randomBytes } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import {
  access,
  appendFile,
  chmod,
  lstat,
  mkdtemp,
  mkdir,
  readlink,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { installedAssetPath } from './assets.js';
import {
  applyAtomicCandidateOperations,
  atomicCandidateGatewayInstructions,
  atomicCandidateGatewayDynamicTools,
  atomicCandidateGatewayToolNames,
  captureAtomicCandidateSnapshot,
  startAtomicCandidateGateway,
} from './atomic-candidate-gateway.js';
import {
  createCodexAppServerJsonlConnection,
  validateCodexAppServerConnection,
} from './codex-app-server-transport.js';
import { isCodexThreadId, isGenesisRunId } from './codex-identities.js';
import { buildCodexResponseFormatSchema } from './codex-response-schema.js';
import { synchronizationModelCapsule } from './context.js';
import { GenesisError } from './errors.js';
import { runProcess } from './process.js';
import { redactSensitiveCommandText } from './sensitive-argv.js';
import { readRegularFileInside, sha256, stableJson } from './utils.js';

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
// Schema-constrained Program/Blueprint turns and the bounded whole-project
// conversion planner may receive this extended planning allowance. Atomic
// implementation work and tool-enabled direct roles retain their narrower
// bounds; this is only an app-server request-validation ceiling.
const MAX_EXTENDED_PLANNING_CODEX_OUTPUT_BYTES = 24 * 1024 * 1024;
const MAX_OWNED_APP_SERVER_STDERR_BYTES = 16 * 1024;
const MAX_CODEX_APP_SERVER_ITEMS = 4_096;
const MAX_CODEX_APP_SERVER_STEER_BYTES = 16 * 1024;
export const MAX_CONVERSION_PLANNER_INPUT_CHARACTERS = 1_048_576;
const PROGRAM_AUTHORING_BWRAP = '/usr/bin/bwrap';
const ROOT_ASSISTED_SUDO = '/usr/bin/sudo';
const ROOT_ASSISTED_SETPRIV = '/usr/bin/setpriv';
const UNPRIVILEGED_BWRAP_LAUNCHER = 'unprivileged-bubblewrap';
const ROOT_ASSISTED_BWRAP_LAUNCHER = 'root-assisted-bubblewrap';
const PROGRAM_AUTHORING_SANDBOX_CODE = 'PROGRAM_AUTHORING_SANDBOX_UNAVAILABLE';
const ATOMIC_COMPILER_SANDBOX_CODE = 'ATOMIC_COMPILER_SANDBOX_UNAVAILABLE';
const CONVERSION_PROPOSAL_CANDIDATE_PATH = '.genesis/conversion-proposal.json';
const ATOMIC_SYNCHRONIZATION_MODES = new Set([
  'CREATE_IMPLEMENTATION',
  'CREATE_PROGRAM',
  'IMPLEMENTATION_TO_PROGRAM',
  'PROGRAM_TO_IMPLEMENTATION',
  'RECONCILE_BOTH',
]);
const ATOMIC_CONVERSION_TASKS = new Map([
  [2, new Set([
    'adopt-implementation',
    'align-implementation',
    'draft-program',
    'repair-program',
  ])],
  [7, new Set(['convert-existing-codebase'])],
]);
const PROGRAM_AUTHORING_DISABLED_CAPABILITIES = Object.freeze([
  'apps',
  'auth_elicitation',
  'browser_use',
  'browser_use_external',
  'browser_use_full_cdp_access',
  'computer_use',
  'code_mode',
  'code_mode_buffered_exec',
  'code_mode_host',
  'code_mode_only',
  'deferred_executor',
  'executor_capability_discovery',
  'multi_agent',
  'goals',
  'hooks',
  'image_generation',
  'in_app_browser',
  'memories',
  'plugins',
  'recommended_plugins',
  'remote_plugin',
  'skill_search',
  'standalone_web_search',
  'shell_snapshot',
  'shell_tool',
  'tool_call_mcp_elicitation',
  'tool_suggest',
  'unified_exec',
  'view_image',
  'workspace_dependencies',
]);
const ATOMIC_COMPILER_DISABLED_CAPABILITIES = Object.freeze([
  ...PROGRAM_AUTHORING_DISABLED_CAPABILITIES.filter((capability) => (
    capability !== 'code_mode_host'
  )),
  'default_mode_request_user_input',
  'request_permissions_tool',
  'skill_mcp_dependency_install',
]);

export function assertConversionPlannerInputWithinLimit(input) {
  if (input.length <= MAX_CONVERSION_PLANNER_INPUT_CHARACTERS) return input;
  throw new GenesisError(
    'CONVERSION_PLANNER_INPUT_TOO_LARGE',
    'Conversion planner input exceeds the installed Codex turn limit.',
    {
      maximumCharacters: MAX_CONVERSION_PLANNER_INPUT_CHARACTERS,
      observedCharacters: input.length,
    },
  );
}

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

function killGroup(child, signal = 'SIGKILL') {
  try {
    if (process.platform !== 'win32' && Number.isInteger(child.pid)) {
      process.kill(-child.pid, signal);
    }
    else child.kill(signal);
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
  if (['file_change', 'fileChange'].includes(item.type) && event.type === 'item.completed') {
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
  if (['command_execution', 'commandExecution'].includes(item.type) && event.type === 'item.completed') {
    const command = boundedProgressText(redactSensitiveCommandText(item.command));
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

export function codexAppServerProgressEvent(message, { mode, phase, runId }) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
  const params = message.params && typeof message.params === 'object'
    ? message.params
    : {};
  let legacy = null;
  if (message.method === 'thread/started') {
    legacy = {
      type: 'thread.started',
      thread_id: params.thread?.id,
    };
  } else if (message.method === 'turn/started') {
    legacy = { type: 'turn.started' };
  } else if (message.method === 'turn/completed') {
    legacy = {
      type: 'turn.completed',
      usage: params.turn?.usage,
    };
  } else if (['item/started', 'item/completed'].includes(message.method)) {
    legacy = {
      type: message.method.replace('/', '.'),
      item: params.item?.type === 'reasoning'
        ? { ...params.item, content: [] }
        : params.item,
    };
  }
  const progress = codexProgressEvent(legacy, mode);
  if (!progress) return null;
  return Object.freeze({
    ...progress,
    runId,
    phase,
    details: Object.freeze({
      ...progress.details,
      runId,
      phase,
      threadId: params.threadId || params.thread?.id || null,
      turnId: params.turnId || params.turn?.id || null,
    }),
  });
}

function codexAppServerAuditEvent(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null;
  const params = message.params && typeof message.params === 'object'
    ? message.params
    : {};
  if (message.method === 'item/reasoning/textDelta') {
    const retained = { ...params };
    delete retained.delta;
    return { ...message, params: { ...retained, redacted: true } };
  }
  if (
    ['item/started', 'item/completed'].includes(message.method)
    && params.item?.type === 'reasoning'
  ) {
    return {
      ...message,
      params: {
        ...params,
        item: { ...params.item, content: [] },
      },
    };
  }
  return message;
}

export function programAuthoringCodexProgressEvent(event, mode) {
  const progress = codexProgressEvent(event, mode);
  return [
    'CODEX_THREAD_STARTED',
    'CODEX_TURN_STARTED',
    'CODEX_TURN_COMPLETED',
  ].includes(progress?.code)
    ? progress
    : null;
}

export function atomicCompilerCodexArguments({
  candidateGateway = null,
  persistent,
  sessionId,
}) {
  const options = [
    '--model', 'gpt-5.6-sol',
    '--config', 'model_reasoning_effort="xhigh"',
    '--config', 'model_reasoning_summary="detailed"',
    '--config', 'hide_agent_reasoning=false',
    '--config', 'web_search="disabled"',
    '--config', 'include_apps_instructions=false',
    '--strict-config',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    '--dangerously-bypass-approvals-and-sandbox',
    '--json',
    '--output-schema', '/response-schema/schema.json',
    '--output-last-message', '/workspace/report.json',
  ];
  if (candidateGateway !== null) {
    if (
      typeof candidateGateway?.url !== 'string'
      || !candidateGateway.url.startsWith('http://127.0.0.1:')
    ) {
      throw new GenesisError(
        'ATOMIC_RUNNER_GATEWAY_FAILED',
        'Atomic compiler candidate gateway configuration is invalid.',
      );
    }
    options.push(
      '--config', `mcp_servers.genesis_candidate.url=${JSON.stringify(candidateGateway.url)}`,
      '--config', 'mcp_servers.genesis_candidate.bearer_token_env_var="GENESIS_CANDIDATE_TOKEN"',
    );
  }
  if (!persistent && sessionId === null) options.push('--ephemeral');
  for (const capability of ATOMIC_COMPILER_DISABLED_CAPABILITIES) {
    options.push('--disable', capability);
  }
  if (sessionId === null) {
    return [
      'exec',
      ...options,
      '--cd', '/workspace',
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

export function codexAppServerArguments({
  disabledCapabilities = ATOMIC_COMPILER_DISABLED_CAPABILITIES,
  enabledCapabilities = [],
} = {}) {
  if (
    !Array.isArray(disabledCapabilities)
    || !Array.isArray(enabledCapabilities)
    || [...disabledCapabilities, ...enabledCapabilities].some((value) => (
      typeof value !== 'string' || !/^[a-z0-9_]+$/u.test(value)
    ))
  ) {
    throw new GenesisError(
      'CODEX_APP_SERVER_REQUEST_INVALID',
      'Codex app-server capabilities must be canonical capability names.',
    );
  }
  const args = [
    'app-server',
    '--listen', 'stdio://',
    '--config', 'model="gpt-5.6-sol"',
    '--config', 'model_reasoning_effort="xhigh"',
    '--config', 'model_reasoning_summary="detailed"',
    '--config', 'hide_agent_reasoning=false',
    '--config', 'web_search="disabled"',
    '--config', 'include_apps_instructions=false',
    '--strict-config',
  ];
  for (const capability of disabledCapabilities) {
    args.push('--disable', capability);
  }
  for (const capability of enabledCapabilities) args.push('--enable', capability);
  return args;
}

export function atomicCompilerAppServerArguments() {
  return codexAppServerArguments();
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

async function validateAndApplyAtomicEnvelope(
  envelope,
  mode,
  applyOperations,
  { allowBlockedProposalOperations = false } = {},
) {
  if (
    !envelope
    || typeof envelope !== 'object'
    || Array.isArray(envelope)
    || Object.keys(envelope).sort().join('\0') !== 'operations\0report'
    || !Array.isArray(envelope.operations)
  ) {
    throw new GenesisError(
      'CODEX_RESULT_INVALID',
      'Codex final atomic envelope has an invalid field set.',
    );
  }
  const validated = validateRunnerReport(envelope.report, mode);
  // A blocked whole-project proposal is still a candidate for the conversion
  // controller to validate. This exception only admits its exact private
  // proposal path; it does not make the proposal valid or expose its writes.
  const blockedProposal = validated.status === 'blocked'
    && allowBlockedProposalOperations;
  if (validated.status !== 'updated' && !blockedProposal && envelope.operations.length > 0) {
    throw new GenesisError(
      'CODEX_RESULT_INVALID',
      'A non-updated atomic compiler report cannot contain candidate operations.',
    );
  }
  await applyOperations(envelope.operations);
  return validated;
}

function isWholeProjectConversionPlanner(context) {
  return context?.contextVersion === 7
    && context.task === 'convert-existing-codebase';
}

function allowsBlockedProposalOperations(context, mode, gateway) {
  return mode === 'CONVERT_PROJECT'
    && isWholeProjectConversionPlanner(context)
    && gateway.boundary.allowedPaths.length === 1
    && gateway.boundary.allowedPaths[0] === CONVERSION_PROPOSAL_CANDIDATE_PATH
    && gateway.boundary.allowedPathPrefixes.length === 0
    && gateway.boundary.denyPaths.length === 0;
}

export async function isolatedCodexRunner({
  artifactDirectory = null,
  workspaceRoot,
  prompt,
  mode,
  allowedPaths = [],
  allowedPathPrefixes = [],
  denyPaths = [],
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
  const gatewayAuditPath = artifactDirectory
    ? path.join(artifactRoot, `candidate-gateway-${artifactId}.json`)
    : null;
  await mkdir(path.dirname(reportPath), { recursive: true });
  let isolation;
  try {
    isolation = await prepareAtomicCompilerIsolation({
      allowedPaths,
      allowedPathPrefixes,
      denyPaths,
      gatewayAuditPath,
      mode,
      persistent,
      sessionId,
      workspaceRoot,
    });
  } catch (error) {
    throw runnerFailure(error, {
      artifactDirectory: artifactDirectory ? artifactRoot : null,
      eventLogPath,
      gatewayAuditPath,
      reportPath: artifactDirectory ? reportPath : null,
      sessionId,
    });
  }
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
    gatewayAuditPath,
    reportPath: artifactDirectory ? reportPath : null,
    sessionId: observedThreadId,
  });
  try {
    await new Promise((resolve, reject) => {
      child = spawn(isolation.invocation.command, isolation.invocation.args, {
        cwd: '/',
        env: {},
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
      child.stdin.end(`${prompt}${isolation.promptSuffix}`);
    });
  } catch (error) {
    await isolation.dispose();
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
    const content = await readRegularFileInside(
      isolation.sandboxRoot,
      'report.json',
      'CODEX_RESULT_INVALID',
      MAX_CODEX_OUTPUT_BYTES,
    );
    source = content.toString('utf8');
    if (artifactDirectory) {
      await writeFile(reportPath, content, { flag: 'wx', mode: 0o600 });
    }
  } catch (error) {
    await isolation.dispose();
    if (error instanceof GenesisError) throw runnerFailure(error, evidence());
    throw runnerFailure(new GenesisError(
      'CODEX_RESULT_MISSING',
      'Codex did not produce its final structured report.',
      { cause: error.code },
    ), evidence());
  }
  let envelope;
  try {
    envelope = JSON.parse(source);
  } catch (error) {
    await isolation.dispose();
    throw runnerFailure(new GenesisError(
      'CODEX_RESULT_INVALID',
      'Codex final report is malformed JSON.',
      { cause: error.message },
    ), evidence());
  }
  let validated;
  try {
    validated = await validateAndApplyAtomicEnvelope(
      envelope,
      mode,
      isolation.applyOperations,
      {
        allowBlockedProposalOperations: isolation.allowBlockedProposalOperations,
      },
    );
  } catch (error) {
    await isolation.dispose();
    throw runnerFailure(error, evidence());
  }
  await isolation.dispose();
  Object.defineProperty(validated, 'runner', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: {
      artifactDirectory: artifactDirectory ? artifactRoot : null,
      eventLogPath,
      gatewayAuditPath,
      isolation: 'controller-candidate-envelope-v1',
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

function programAuthoringRuntime() {
  const nodePrefix = path.dirname(path.dirname(process.execPath));
  let codexRoot = null;
  for (const directory of (process.env.PATH || '').split(path.delimiter)) {
    if (!directory) continue;
    try {
      const entry = realpathSync(path.join(directory, 'codex'));
      if (!statSync(entry).isFile() || path.basename(entry) !== 'codex.js') continue;
      const root = path.dirname(path.dirname(entry));
      if (path.basename(root) !== 'codex') continue;
      codexRoot = root;
      break;
    } catch {
      // PATH entries without the installed JavaScript CLI are expected.
    }
  }
  if (codexRoot === null) {
    throw new GenesisError(
      'CODEX_RUNTIME_UNAVAILABLE',
      'The installed Codex command could not be resolved from PATH.',
    );
  }
  return {
    nodePrefix,
    codexRoot,
    node: '/runtime/node/bin/node',
    codex: '/runtime/codex/bin/codex.js',
  };
}

function canonicalSandboxPath(value, label) {
  if (
    typeof value !== 'string'
    || !value
    || value.includes('\\')
    || value.includes('\0')
    || value.startsWith('/')
    || value.includes('//')
    || value.includes('/../')
    || value.includes('/./')
    || path.posix.normalize(value) !== value
  ) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      `${label} is not a canonical workspace path.`,
      { path: value },
    );
  }
  return value;
}

export { buildCodexResponseFormatSchema } from './codex-response-schema.js';

function responseFormatSchema(source, label) {
  return Buffer.from(
    `${JSON.stringify(buildCodexResponseFormatSchema(source, label))}\n`,
    'utf8',
  );
}

function atomicCompilerEnvelopeSchema(reportSchemaSource) {
  let reportSchema;
  try {
    reportSchema = JSON.parse(reportSchemaSource.toString('utf8'));
  } catch (error) {
    throw new GenesisError(
      'CODEX_RESULT_SCHEMA_UNSUPPORTED',
      'The installed atomic runner report schema is invalid.',
      { cause: error.message },
    );
  }
  return Buffer.from(`${JSON.stringify({
    type: 'object',
    additionalProperties: false,
    required: ['report', 'operations'],
    properties: {
      report: reportSchema,
      operations: {
        type: 'array',
        maxItems: 1_000,
        items: {
          oneOf: [
            {
              type: 'object',
              additionalProperties: false,
              required: ['operation', 'path', 'encoding', 'content', 'executable'],
              properties: {
                operation: { type: 'string', const: 'write' },
                path: { type: 'string' },
                encoding: { type: 'string', const: 'utf8' },
                content: { type: 'string' },
                executable: { type: 'boolean' },
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              required: ['operation', 'path', 'encoding', 'content', 'executable'],
              properties: {
                operation: { type: 'string', const: 'delete' },
                path: { type: 'string' },
                encoding: { type: 'string', const: 'utf8' },
                content: { type: 'string', const: '' },
                executable: { type: 'boolean', const: false },
              },
            },
            {
              type: 'object',
              additionalProperties: false,
              required: ['operation', 'path', 'encoding', 'before', 'after'],
              properties: {
                operation: { type: 'string', const: 'replace' },
                path: { type: 'string' },
                encoding: { type: 'string', const: 'utf8' },
                before: { type: 'string', minLength: 1 },
                after: { type: 'string' },
              },
            },
          ],
        },
      },
    },
  })}\n`, 'utf8');
}

async function stageResponseFormatSchema(parentDirectory, source, label) {
  const directory = await mkdtemp(path.join(parentDirectory, 'response-schema-'));
  try {
    await writeFile(
      path.join(directory, 'schema.json'),
      responseFormatSchema(source, label),
      { flag: 'wx', mode: 0o400 },
    );
    await chmod(directory, 0o500);
    return directory;
  } catch (error) {
    await chmod(directory, 0o700).catch(() => {});
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function optionalReadOnlyBind(args, source, target = source) {
  try {
    await access(source);
    args.push('--ro-bind', source, target);
  } catch (error) {
    if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
  }
}

function hostCodexAuthPath() {
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return path.join(path.resolve(codexHome), 'auth.json');
}

function rootAssistedBubblewrapArguments(args) {
  const separator = args.indexOf('--');
  if (separator < 0 || typeof process.getuid !== 'function' || typeof process.getgid !== 'function') {
    throw new GenesisError(
      PROGRAM_AUTHORING_SANDBOX_CODE,
      'The root-assisted bubblewrap launcher cannot derive a safe invoking-user boundary.',
    );
  }
  const sandbox = [];
  for (let index = 0; index < separator; index += 1) {
    const argument = args[index];
    if (argument === '--unshare-all') {
      sandbox.push(
        '--unshare-ipc',
        '--unshare-pid',
        '--unshare-uts',
        '--unshare-cgroup-try',
      );
      continue;
    }
    // Root-assisted launch retains the host network because the app-server
    // needs model transport. No-tool and Atomic roles still receive only their
    // controller-selected workspace view.
    if (argument === '--share-net') continue;
    sandbox.push(argument);
    if (argument === '--tmpfs' && args[index + 1] === '/tmp') {
      sandbox.push(args[index + 1], '--chmod', '1777', '/tmp');
      index += 1;
    }
  }
  return [
    '-n',
    PROGRAM_AUTHORING_BWRAP,
    ...sandbox,
    '--',
    ROOT_ASSISTED_SETPRIV,
    '--reuid', String(process.getuid()),
    '--regid', String(process.getgid()),
    '--clear-groups',
    '--no-new-privs',
    '--inh-caps=-all',
    '--ambient-caps=-all',
    '--bounding-set=-all',
    '--pdeathsig', 'SIGKILL',
    ...args.slice(separator + 1),
  ];
}

async function sandboxInvocation(capability, args) {
  if (capability?.launcher === UNPRIVILEGED_BWRAP_LAUNCHER) {
    return Object.freeze({ command: PROGRAM_AUTHORING_BWRAP, args });
  }
  if (capability?.launcher === ROOT_ASSISTED_BWRAP_LAUNCHER) {
    return Object.freeze({
      command: ROOT_ASSISTED_SUDO,
      args: rootAssistedBubblewrapArguments(args),
    });
  }
  throw new GenesisError(
    PROGRAM_AUTHORING_SANDBOX_CODE,
    'No validated bubblewrap launcher is available.',
  );
}

async function runSandboxProcess(capability, args, options) {
  const invocation = await sandboxInvocation(capability, args);
  return runProcess(invocation.command, invocation.args, options);
}

function bubblewrapProbeArguments() {
  return [
    '--die-with-parent',
    '--unshare-all',
    '--share-net',
    '--ro-bind', '/usr', '/usr',
    '--ro-bind', '/bin', '/bin',
    '--ro-bind', '/lib', '/lib',
    '--ro-bind', '/lib64', '/lib64',
    '--proc', '/proc',
    '--dev', '/dev',
    '--', '/usr/bin/true',
  ];
}

async function probeBubblewrapLauncher({ code, allowRootAssisted }) {
  if (process.platform !== 'linux') {
    return Object.freeze({ available: false, reason: 'unsupported-platform', launcher: null });
  }
  try {
    await access(PROGRAM_AUTHORING_BWRAP);
  } catch {
    return Object.freeze({ available: false, reason: 'bubblewrap-missing', launcher: null });
  }
  const probeArguments = bubblewrapProbeArguments();
  try {
    await runProcess(PROGRAM_AUTHORING_BWRAP, probeArguments, {
      env: {},
      timeout: 5_000,
      maxBytes: 64 * 1024,
      code,
    });
    return Object.freeze({
      available: true,
      reason: null,
      launcher: UNPRIVILEGED_BWRAP_LAUNCHER,
    });
  } catch {
    // Continue only to the exact non-interactive, no-system-mutation fallback.
  }
  if (!allowRootAssisted) {
    return Object.freeze({
      available: false,
      reason: 'root-assisted-network-policy-unsupported',
      launcher: null,
    });
  }
  try {
    await Promise.all([
      access(ROOT_ASSISTED_SUDO),
      access(ROOT_ASSISTED_SETPRIV),
    ]);
    const capability = Object.freeze({
      available: true,
      reason: null,
      launcher: ROOT_ASSISTED_BWRAP_LAUNCHER,
    });
    await runSandboxProcess(capability, probeArguments, {
      env: {},
      timeout: 5_000,
      maxBytes: 64 * 1024,
      code,
    });
    return capability;
  } catch {
    return Object.freeze({ available: false, reason: 'bubblewrap-unusable', launcher: null });
  }
}

async function programAuthoringBubblewrapArguments({
  workspaceRoot,
  allowedOutputPaths,
  environment = {},
  responseSchemaDirectory = null,
  roleStateDirectory = null,
  readOnlyBinds = [],
  workspaceWritable = false,
  command,
  commandArguments = [],
}) {
  const root = path.resolve(workspaceRoot);
  if (
    !environment
    || typeof environment !== 'object'
    || Array.isArray(environment)
    || !Array.isArray(readOnlyBinds)
    || readOnlyBinds.some(({ source, target }) => (
      typeof source !== 'string'
      || !path.isAbsolute(source)
      || typeof target !== 'string'
      || !path.posix.isAbsolute(target)
      || target.includes('\0')
    ))
    || typeof workspaceWritable !== 'boolean'
    || Object.entries(environment).some(([name, value]) => (
      !/^GENESIS_[A-Z0-9_]+$/u.test(name)
      || typeof value !== 'string'
      || value.includes('\0')
    ))
  ) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      'Program-authoring sandbox environment must contain bounded Genesis-owned values.',
    );
  }
  const args = [
    '--die-with-parent',
    '--new-session',
    '--unshare-all',
    '--share-net',
    '--clearenv',
    '--setenv', 'HOME', '/home/genesis',
    '--setenv', 'CODEX_HOME', '/home/genesis/.codex',
    '--setenv', 'PATH', '/runtime/node/bin:/usr/bin',
    '--setenv', 'TMPDIR', '/tmp',
    '--dir', '/home',
    '--dir', '/home/genesis',
    '--dir', '/home/genesis/.codex',
    '--dir', '/runtime',
    '--dir', '/etc',
    '--dir', '/etc/ssl',
    '--tmpfs', '/tmp',
    '--proc', '/proc',
    '--dev', '/dev',
  ];
  for (const [name, value] of Object.entries(environment).sort(([left], [right]) => (
    left.localeCompare(right)
  ))) {
    args.push('--setenv', name, value);
  }
  await optionalReadOnlyBind(args, '/usr');
  await optionalReadOnlyBind(args, '/bin');
  await optionalReadOnlyBind(args, '/lib');
  await optionalReadOnlyBind(args, '/lib64');
  await optionalReadOnlyBind(args, '/etc/ssl/certs');
  await optionalReadOnlyBind(args, '/etc/resolv.conf');
  await optionalReadOnlyBind(args, '/etc/hosts');
  await optionalReadOnlyBind(args, '/etc/nsswitch.conf');
  await optionalReadOnlyBind(args, '/etc/passwd');
  await optionalReadOnlyBind(args, '/etc/group');

  const runtime = programAuthoringRuntime();
  await optionalReadOnlyBind(args, runtime.nodePrefix, '/runtime/node');
  await optionalReadOnlyBind(args, runtime.codexRoot, '/runtime/codex');
  if (roleStateDirectory) {
    args.push('--bind', path.resolve(roleStateDirectory), '/home/genesis/.codex');
  }
  if (responseSchemaDirectory) {
    args.push('--ro-bind', path.resolve(responseSchemaDirectory), '/response-schema');
  }
  const authPath = hostCodexAuthPath();
  await optionalReadOnlyBind(args, authPath, '/home/genesis/.codex/auth.json');
  for (const { source, target } of readOnlyBinds) {
    args.push('--ro-bind', path.resolve(source), target);
  }
  args.push(workspaceWritable ? '--bind' : '--ro-bind', root, '/workspace');
  if (!workspaceWritable) {
    for (const relative of allowedOutputPaths) {
      const output = canonicalSandboxPath(relative, 'Allowed Program-authoring output');
      args.push(
        '--bind',
        path.join(root, ...output.split('/')),
        `/workspace/${output}`,
      );
    }
  }
  args.push('--chdir', '/workspace', '--', command, ...commandArguments);
  return args;
}

export async function prepareOwnedAppServerRoleState(roleStateDirectory, workspaceRoot) {
  if (typeof roleStateDirectory !== 'string' || !path.isAbsolute(roleStateDirectory)) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      'Persistent Program authoring requires an absolute role-private state directory.',
    );
  }
  const resolved = path.resolve(roleStateDirectory);
  const broadRoots = new Set(['/', '/home', '/tmp', path.resolve(os.homedir())]);
  const workspaceRelative = path.relative(path.resolve(workspaceRoot), resolved);
  if (
    broadRoots.has(resolved)
    || workspaceRelative === ''
    || (!workspaceRelative.startsWith(`..${path.sep}`) && workspaceRelative !== '..')
  ) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      'The Program-authoring role state directory is not narrowly scoped.',
    );
  }
  let cursor = path.parse(resolved).root;
  for (const segment of resolved.slice(cursor.length).split(path.sep).filter(Boolean)) {
    const next = path.join(cursor, segment);
    let segmentInfo;
    try {
      segmentInfo = await lstat(next);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      await mkdir(next, { mode: 0o700 });
      segmentInfo = await lstat(next);
    }
    if (segmentInfo.isSymbolicLink()) {
      throw new GenesisError(
        'PROGRAM_AUTHORING_EVIDENCE_INVALID',
        'The Program-authoring role state directory must not traverse symbolic paths.',
      );
    }
    if (!segmentInfo.isDirectory()) {
      throw new GenesisError(
        'PROGRAM_AUTHORING_EVIDENCE_INVALID',
        'The Program-authoring role state path must traverse only directories.',
      );
    }
    cursor = next;
  }
  const info = await lstat(resolved);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      'The Program-authoring role state must be a private regular directory.',
      { kind: info.isSymbolicLink() ? 'symlink' : 'special' },
    );
  }
  await chmod(resolved, 0o700);
  const authMountpoint = path.join(resolved, 'auth.json');
  let authInfo;
  try {
    authInfo = await lstat(authMountpoint);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    await writeFile(authMountpoint, '', { flag: 'wx', mode: 0o600 });
    return resolved;
  }
  if (authInfo.isSymbolicLink()) {
    const target = path.resolve(path.dirname(authMountpoint), await readlink(authMountpoint));
    if (target !== hostCodexAuthPath()) {
      throw new GenesisError(
        'PROGRAM_AUTHORING_EVIDENCE_INVALID',
        'The app-server authentication mountpoint is an unexpected symbolic link.',
      );
    }
    await rm(authMountpoint, { force: true });
    await writeFile(authMountpoint, '', { flag: 'wx', mode: 0o600 });
    return resolved;
  }
  if (!authInfo.isFile()) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      'The app-server authentication mountpoint must be a regular private file.',
    );
  }
  if (authInfo.nlink !== 1) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      'The app-server authentication mountpoint must not be multiply linked.',
    );
  }
  await chmod(authMountpoint, 0o600);
  return resolved;
}

/**
 * A real capability probe, not merely an executable lookup. Linux hosts that
 * prohibit unprivileged user namespaces therefore fail closed before a model
 * receives evidence.
 */
export async function probeProgramAuthoringSandbox() {
  return probeBubblewrapLauncher({
    code: PROGRAM_AUTHORING_SANDBOX_CODE,
    allowRootAssisted: true,
  });
}

export function programAuthoringRunnerPolicy() {
  return Object.freeze({
    filesystemSandbox: 'bubblewrap',
    modelSandbox: 'read-only',
    webSearch: 'disabled',
    modelFileTools: false,
    disabledCapabilities: PROGRAM_AUTHORING_DISABLED_CAPABILITIES,
  });
}

async function requireProgramAuthoringSandbox() {
  const capability = await probeProgramAuthoringSandbox();
  if (!capability.available) {
    throw new GenesisError(
      PROGRAM_AUTHORING_SANDBOX_CODE,
      'Program authoring requires an operational Linux bubblewrap filesystem sandbox.',
      { reason: capability.reason },
    );
  }
  return capability;
}

async function requireAtomicCompilerSandbox() {
  const capability = await probeBubblewrapLauncher({
    code: ATOMIC_COMPILER_SANDBOX_CODE,
    allowRootAssisted: true,
  });
  if (!capability.available) {
    throw new GenesisError(
      ATOMIC_COMPILER_SANDBOX_CODE,
      'Atomic compilation requires an operational outer Linux bubblewrap boundary.',
      { reason: capability.reason },
    );
  }
  return capability;
}

export function isAtomicCodexAppServerMode(mode) {
  return mode === 'CONVERT_PROJECT' || ATOMIC_SYNCHRONIZATION_MODES.has(mode);
}

function plainAtomicContext(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function conversionModelContext(context) {
  const tasks = ATOMIC_CONVERSION_TASKS.get(context?.contextVersion);
  if (
    !plainAtomicContext(context)
    || !tasks?.has(context.task)
    || (context.contextVersion === 2 && (
      typeof context.planId !== 'string'
      || !context.planId
      || !plainAtomicContext(context.module)
      || !plainAtomicContext(context.target)
    ))
    || (context.contextVersion === 7 && (
      !Array.isArray(context.selectedScopes)
      || !plainAtomicContext(context.inventory)
      || !Array.isArray(context.inventory.acceptedPrograms)
      || !Array.isArray(context.inventory.runtimeResources)
      || context.inventory.runtimeResources.some((resource) => (
        !plainAtomicContext(resource)
        || typeof resource.path !== 'string'
        || !resource.path
        || !Array.isArray(resource.consumers)
        || resource.consumers.some((consumer) => (
          typeof consumer !== 'string' || !consumer
        ))
        || typeof resource.inScope !== 'boolean'
      ))
      || !Array.isArray(context.packageDescriptorObligations)
      || context.packageDescriptorObligations.some((obligation) => (
        !plainAtomicContext(obligation)
        || typeof obligation.path !== 'string'
        || !['accepted-primary', 'root-adapter', 'unresolved'].includes(
          obligation.disposition,
        )
      ))
      || context.inventory.acceptedPrograms.some((program) => (
        !plainAtomicContext(program)
        || typeof program.machineBindingRequired !== 'boolean'
        || (
          program.machineBindingRequired
            ? ![
              'current',
              'invalid',
              'modified',
              'outdated',
              'unbound',
              'unproven',
            ].includes(program.machineBindingStatus)
            : program.machineBindingStatus !== null
        )
        || typeof program.preamble !== 'string'
        || !Array.isArray(program.contracts)
        || !plainAtomicContext(program.semanticDefaults)
        || !Array.isArray(program.semanticDefaults.references)
        || !Array.isArray(program.semanticDefaults.definitions)
        || program.contracts.some((contract) => (
          !plainAtomicContext(contract)
          || typeof contract.name !== 'string'
          || typeof contract.kind !== 'string'
          || ![null, 'string'].includes(
            contract.owner === null ? null : typeof contract.owner,
          )
          || ![null, 'string'].includes(
            contract.memberKind === null ? null : typeof contract.memberKind,
          )
          || typeof contract.description !== 'string'
          || !Array.isArray(contract.typeReferences)
          || contract.typeReferences.some((reference) => typeof reference !== 'string')
        ))
      ))
      || !Array.isArray(context.workingTreeChanges)
      || context.workingTreeChanges.some((entry) => (
        !plainAtomicContext(entry)
        || typeof entry.path !== 'string'
        || !['added', 'modified', 'deleted'].includes(entry.status)
      ))
      || !plainAtomicContext(context.sourceGraph)
      || !Array.isArray(context.sourceGraph.resourceEdges)
      || context.sourceGraph.resourceEdges.some((edge) => (
        !plainAtomicContext(edge)
        || typeof edge.from !== 'string'
        || !edge.from
        || typeof edge.to !== 'string'
        || !edge.to
      ))
    ))
  ) {
    throw new GenesisError(
      'ATOMIC_RUNNER_CONTEXT_INVALID',
      'Conversion compilation requires one recognized controller-built conversion context.',
    );
  }
  // Conversion planning and module capsules are already bounded controller
  // documents and are embedded verbatim in their role prompts. They do not
  // contain synchronization snapshots, so projecting them as one would both
  // lose their authority and incorrectly assume previous/current Program data.
  return context;
}

function atomicModelContext(context, mode) {
  if (!isAtomicCodexAppServerMode(mode)) {
    throw new GenesisError(
      'ATOMIC_RUNNER_MODE_UNSUPPORTED',
      `Atomic compilation does not support role mode ${mode}.`,
      { mode },
    );
  }
  if (mode === 'CONVERT_PROJECT') return conversionModelContext(context);
  if (
    !plainAtomicContext(context)
    || context.mode !== mode
    || !plainAtomicContext(context.previous)
    || !plainAtomicContext(context.current)
  ) {
    throw new GenesisError(
      'ATOMIC_RUNNER_CONTEXT_INVALID',
      'Synchronization compilation requires one matching synchronization capsule.',
      { mode, contextMode: context?.mode || null },
    );
  }
  try {
    return synchronizationModelCapsule(context);
  } catch (error) {
    throw new GenesisError(
      'ATOMIC_RUNNER_CONTEXT_INVALID',
      'The synchronization capsule cannot be projected into the isolated model context.',
      { mode, cause: error?.message || String(error) },
    );
  }
}

function atomicAppServerEventByteLimit(context, mode) {
  return mode === 'CONVERT_PROJECT'
    && isWholeProjectConversionPlanner(context)
    ? MAX_EXTENDED_PLANNING_CODEX_OUTPUT_BYTES
    : MAX_CODEX_OUTPUT_BYTES;
}

async function prepareAtomicCompilerRoleState({ workspaceRoot, persistent, sessionId }) {
  if (
    typeof persistent !== 'boolean'
    || (sessionId !== null && (
      typeof sessionId !== 'string'
      || !isCodexThreadId(sessionId)
    ))
  ) {
    throw new GenesisError(
      'ATOMIC_RUNNER_REQUEST_INVALID',
      'Atomic compiler persistence or session identity is invalid.',
    );
  }
  const root = path.resolve(workspaceRoot);
  const parent = path.dirname(root);
  const retained = persistent || sessionId !== null;
  const rootIdentity = sha256(root).replace(/^sha256:/u, '').slice(0, 16);
  const directory = retained
    ? path.join(parent, `atomic-codex-${rootIdentity}`)
    : await mkdtemp(path.join(parent, 'atomic-codex-'));
  try {
    await prepareOwnedAppServerRoleState(directory, root);
    await chmod(directory, 0o700);
    return Object.freeze({ directory, temporary: !retained });
  } catch (error) {
    if (!retained) await rm(directory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function prepareAtomicCompilerIsolation({
  allowedPaths,
  allowedPathPrefixes,
  denyPaths,
  gatewayAuditPath,
  mode,
  persistent,
  sessionId,
  workspaceRoot,
}) {
  const capability = await requireAtomicCompilerSandbox();
  const root = path.resolve(workspaceRoot);
  const parent = path.dirname(root);
  let gateway = null;
  let roleState = null;
  let sandboxRoot = null;
  let responseSchemaDirectory = null;
  let snapshot = null;
  let gatewayClosed = false;
  let auditWritten = false;
  let disposed = false;
  try {
    const fullContext = JSON.parse((await readRegularFileInside(
      root,
      '.genesis/context.json',
      'ATOMIC_RUNNER_CONTEXT_INVALID',
      16 * 1024 * 1024,
    )).toString('utf8'));
    const boundedContext = atomicModelContext(fullContext, mode);
    const modelContext = `${JSON.stringify(boundedContext, null, 2)}\n`;
    gateway = await startAtomicCandidateGateway({
      workspaceRoot: root,
      allowedPaths,
      allowedPathPrefixes,
      denyPaths,
      listen: true,
      modelReadOnly: true,
      readOverrides: { '.genesis/context.json': modelContext },
    });
    snapshot = await captureAtomicCandidateSnapshot(gateway, {
      contentPaths: [],
      contentPathPrefixes: [],
      deferContent: true,
    });
    roleState = await prepareAtomicCompilerRoleState({
      workspaceRoot: root,
      persistent,
      sessionId,
    });
    sandboxRoot = await mkdtemp(path.join(parent, 'atomic-model-root-'));
    await chmod(sandboxRoot, 0o700);
    await writeFile(path.join(sandboxRoot, 'report.json'), '', {
      flag: 'wx',
      mode: 0o600,
    });
    const strictSchema = await readFile(installedAssetPath('schema'));
    responseSchemaDirectory = await stageResponseFormatSchema(
      parent,
      atomicCompilerEnvelopeSchema(strictSchema),
      'Atomic runner result schema',
    );
    const runtime = programAuthoringRuntime();
    const commandArguments = [
      runtime.codex,
      ...atomicCompilerCodexArguments({
        candidateGateway: gateway,
        persistent,
        sessionId,
      }),
    ];
    const sandboxArguments = await programAuthoringBubblewrapArguments({
      workspaceRoot: sandboxRoot,
      allowedOutputPaths: ['report.json'],
      responseSchemaDirectory,
      roleStateDirectory: roleState.directory,
      environment: { GENESIS_CANDIDATE_TOKEN: gateway.token },
      command: runtime.node,
      commandArguments,
    });
    const invocation = await sandboxInvocation(capability, sandboxArguments);
    const closeGateway = async () => {
      if (!gatewayClosed) {
        gatewayClosed = true;
        await gateway.close();
      }
      if (gatewayAuditPath && !auditWritten) {
        auditWritten = true;
        await writeFile(
          gatewayAuditPath,
          stableJson({
            schemaVersion: 1,
            boundary: gateway.boundary,
            operations: gateway.audit,
          }),
          { flag: 'wx', mode: 0o600 },
        );
      }
    };
    const dispose = async () => {
      if (disposed) return;
      disposed = true;
      await closeGateway();
      if (responseSchemaDirectory) {
        await chmod(responseSchemaDirectory, 0o700).catch(() => {});
        await rm(responseSchemaDirectory, { recursive: true, force: true }).catch(() => {});
      }
      if (sandboxRoot) {
        await chmod(sandboxRoot, 0o700).catch(() => {});
        await rm(sandboxRoot, { recursive: true, force: true }).catch(() => {});
      }
      if (roleState?.temporary) {
        await chmod(roleState.directory, 0o700).catch(() => {});
        await rm(roleState.directory, { recursive: true, force: true }).catch(() => {});
      }
    };
    return Object.freeze({
      allowBlockedProposalOperations: allowsBlockedProposalOperations(
        boundedContext,
        mode,
        gateway,
      ),
      invocation: Object.freeze(invocation),
      sandboxRoot,
      promptSuffix: atomicCandidateGatewayInstructions(snapshot),
      applyOperations: (operations) => applyAtomicCandidateOperations(gateway, operations),
      closeGateway,
      dispose,
    });
  } catch (error) {
    if (gateway && !gatewayClosed) await gateway.close().catch(() => {});
    if (responseSchemaDirectory) {
      await chmod(responseSchemaDirectory, 0o700).catch(() => {});
      await rm(responseSchemaDirectory, { recursive: true, force: true }).catch(() => {});
    }
    if (sandboxRoot) await rm(sandboxRoot, { recursive: true, force: true }).catch(() => {});
    if (roleState?.temporary) {
      await rm(roleState.directory, { recursive: true, force: true }).catch(() => {});
    }
    throw error;
  }
}

async function prepareAtomicAppServerBoundary({
  allowedPaths,
  allowedPathPrefixes,
  denyPaths,
  gatewayAuditPath,
  mode,
  workspaceRoot,
}) {
  const root = path.resolve(workspaceRoot);
  const parent = path.dirname(root);
  let gateway = null;
  let sandboxRoot = null;
  let disposed = false;
  let auditWritten = false;
  try {
    const fullContext = JSON.parse((await readRegularFileInside(
      root,
      '.genesis/context.json',
      'ATOMIC_RUNNER_CONTEXT_INVALID',
      16 * 1024 * 1024,
    )).toString('utf8'));
    const boundedContext = atomicModelContext(fullContext, mode);
    const modelContext = `${JSON.stringify(boundedContext, null, 2)}\n`;
    gateway = await startAtomicCandidateGateway({
      workspaceRoot: root,
      allowedPaths,
      allowedPathPrefixes,
      denyPaths,
      listen: false,
      modelReadOnly: true,
      readOverrides: { '.genesis/context.json': modelContext },
    });
    const snapshot = await captureAtomicCandidateSnapshot(gateway, {
      contentPaths: [],
      contentPathPrefixes: [],
      deferContent: true,
    });
    sandboxRoot = await mkdtemp(path.join(parent, 'atomic-app-server-root-'));
    await chmod(sandboxRoot, 0o700);
    const reportSchema = await readFile(installedAssetPath('schema'));
    const outputSchema = buildCodexResponseFormatSchema(
      atomicCompilerEnvelopeSchema(reportSchema),
      'Atomic runner result schema',
    );
    const dispose = async () => {
      if (disposed) return;
      disposed = true;
      await gateway.close();
      if (gatewayAuditPath && !auditWritten) {
        auditWritten = true;
        await writeFile(
          gatewayAuditPath,
          stableJson({
            schemaVersion: 1,
            boundary: gateway.boundary,
            operations: gateway.audit,
          }),
          { flag: 'wx', mode: 0o600 },
        );
      }
      await rm(sandboxRoot, { recursive: true, force: true }).catch(() => {});
    };
    return Object.freeze({
      allowBlockedProposalOperations: allowsBlockedProposalOperations(
        boundedContext,
        mode,
        gateway,
      ),
      conversionPlanner: isWholeProjectConversionPlanner(boundedContext),
      gateway,
      maxEventBytes: atomicAppServerEventByteLimit(boundedContext, mode),
      outputSchema,
      promptSuffix: atomicCandidateGatewayInstructions(snapshot),
      sandboxRoot,
      applyOperations: (operations) => applyAtomicCandidateOperations(gateway, operations),
      dispose,
    });
  } catch (error) {
    if (gateway) await gateway.close().catch(() => {});
    if (sandboxRoot) await rm(sandboxRoot, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function atomicAppServerThreadConfig() {
  return Object.freeze({
    features: Object.freeze(Object.fromEntries(
      ATOMIC_COMPILER_DISABLED_CAPABILITIES.map((capability) => [capability, false]),
    )),
    hide_agent_reasoning: false,
    include_apps_instructions: false,
    include_collaboration_mode_instructions: false,
    model_reasoning_effort: 'xhigh',
    model_reasoning_summary: 'detailed',
    orchestrator: Object.freeze({ mcp: Object.freeze({ enabled: false }) }),
    project_doc_max_bytes: 0,
    skills: Object.freeze({ include_instructions: false }),
    web_search: 'disabled',
  });
}

const APP_SERVER_READ_ONLY_PERMISSION = ':read-only';
const DEFAULT_APP_SERVER_RPC_TIMEOUT_MILLISECONDS = 15_000;
export const MAX_CODEX_APP_SERVER_RPC_TIMEOUT_MILLISECONDS = 60_000;

function appServerPermissionProfile(directRole) {
  const workspaceWrite = directRole !== null && !directRole.disableTools;
  // Tool roles use the stable, explicit turn sandbox policy below. The
  // built-in :workspace permission profile is beta and does not carry the
  // requested writable root on every supported app-server version.
  return workspaceWrite ? null : APP_SERVER_READ_ONLY_PERMISSION;
}

export function codexAppServerExecutionParams({
  cwd,
  permission,
  toolsEnabled,
  transportMode,
  turn,
}) {
  if (['standalone', 'shared'].includes(transportMode) && toolsEnabled) {
    if (turn) {
      return Object.freeze({
        sandboxPolicy: Object.freeze({
          type: 'dangerFullAccess',
        }),
      });
    }
    return Object.freeze({ sandbox: 'danger-full-access' });
  }
  return Object.freeze({ permissions: permission });
}

async function assertAppServerPermissionProfile(request, { cwd, permission }) {
  let response;
  try {
    response = await request('permissionProfile/list', { cwd });
  } catch (error) {
    throw new GenesisError(
      'CODEX_APP_SERVER_PERMISSION_PROFILE_UNAVAILABLE',
      `Codex app-server does not expose the required ${permission} permission profile.`,
      { permission, cause: error.code || error.message },
    );
  }
  const profile = Array.isArray(response?.data)
    ? response.data.find(({ id }) => id === permission)
    : null;
  if (!profile || profile.allowed !== true) {
    throw new GenesisError(
      'CODEX_APP_SERVER_PERMISSION_PROFILE_UNAVAILABLE',
      `Codex app-server does not allow the required ${permission} permission profile.`,
      { permission },
    );
  }
}

function processStillRunning(child) {
  return child.exitCode === null && child.signalCode === null;
}

function waitForBoundedSettlement(promise, milliseconds) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(false), milliseconds);
  });
  return Promise.race([
    Promise.resolve(promise).then(() => true),
    timeout,
  ]).finally(() => clearTimeout(timer));
}

function boundedUtf8Suffix(value, maxBytes) {
  if (Buffer.byteLength(value, 'utf8') <= maxBytes) return value;
  let lower = 0;
  let upper = value.length;
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (Buffer.byteLength(value.slice(middle), 'utf8') > maxBytes) lower = middle + 1;
    else upper = middle;
  }
  if (/^[\uDC00-\uDFFF]/u.test(value.slice(lower))) lower += 1;
  return value.slice(lower);
}

function ownedAppServerExitError(child, stderrTail) {
  const stderr = boundedUtf8Suffix(
    redactSensitiveCommandText(stderrTail.toString('utf8')).trim(),
    MAX_OWNED_APP_SERVER_STDERR_BYTES,
  );
  return new GenesisError(
    'CODEX_APP_SERVER_START_FAILED',
    'Codex app-server exited before Genesis completed its app-server operation.',
    {
      exitCode: child.exitCode,
      signal: child.signalCode,
      ...(stderr ? { stderr } : {}),
    },
  );
}

export function startOwnedAppServerProcess(
  invocation,
  {
    afterClose = async () => {},
    cwd = '/',
    env = {},
    killProcess = killGroup,
    processSpawner = spawn,
    reapMilliseconds = 2_000,
    terminateMilliseconds = 2_000,
  } = {},
) {
  const child = processSpawner(invocation.command, invocation.args, {
    cwd,
    env,
    shell: false,
    detached: process.platform !== 'win32',
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stderrTail = Buffer.alloc(0);
  child.stderr.on('data', (chunk) => {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    stderrTail = Buffer.concat([stderrTail, bytes]);
    if (stderrTail.length > MAX_OWNED_APP_SERVER_STDERR_BYTES) {
      stderrTail = stderrTail.subarray(-MAX_OWNED_APP_SERVER_STDERR_BYTES);
    }
  });
  const closed = new Promise((resolve) => child.once('close', resolve));
  let closeRequested = false;
  let closing = null;
  const connection = createCodexAppServerJsonlConnection({
    readable: child.stdout,
    writable: child.stdin,
    disconnectError: () => ownedAppServerExitError(child, stderrTail),
    async close() {
      closing ||= (async () => {
        closeRequested = true;
        if (processStillRunning(child)) killProcess(child, 'SIGTERM');
        await waitForBoundedSettlement(closed, terminateMilliseconds);
        if (processStillRunning(child)) killProcess(child, 'SIGKILL');
        // SIGKILL delivery is not process reaping. Retain the owned close until
        // the close event, with one final bound so a broken child handle cannot
        // retain Genesis control forever.
        const reaped = await waitForBoundedSettlement(closed, reapMilliseconds);
        if (!reaped) {
          throw new GenesisError(
            'CODEX_APP_SERVER_PROCESS_REAP_FAILED',
            'Genesis could not prove that its owned Codex app-server process was reaped.',
            { reapMilliseconds },
          );
        }
        await afterClose();
      })();
      await closing;
    },
  });
  child.once('error', (error) => {
    child.stdout.destroy(new GenesisError(
      'CODEX_APP_SERVER_START_FAILED',
      `Codex app-server could not be started: ${error.message}`,
      { cause: error.code },
    ));
  });
  child.once('exit', (exitCode, signal) => {
    if (closeRequested) return;
    child.exitCode ??= exitCode;
    child.signalCode ??= signal;
    child.stdout.destroy(ownedAppServerExitError(child, stderrTail));
  });
  return connection;
}

async function startOwnedAtomicAppServer({
  persistent,
  sessionId,
  sandboxRoot,
  workspaceRoot,
}) {
  const capability = await requireAtomicCompilerSandbox();
  const roleState = await prepareAtomicCompilerRoleState({
    workspaceRoot,
    persistent,
    sessionId,
  });
  try {
    const runtime = programAuthoringRuntime();
    const sandboxArguments = await programAuthoringBubblewrapArguments({
      workspaceRoot: sandboxRoot,
      allowedOutputPaths: [],
      roleStateDirectory: roleState.directory,
      command: runtime.node,
      commandArguments: [runtime.codex, ...atomicCompilerAppServerArguments()],
    });
    const invocation = await sandboxInvocation(capability, sandboxArguments);
    return startOwnedAppServerProcess(invocation, {
      async afterClose() {
        if (roleState.temporary) {
          await chmod(roleState.directory, 0o700).catch(() => {});
          await rm(roleState.directory, { recursive: true, force: true }).catch(() => {});
        }
      },
    });
  } catch (error) {
    if (roleState.temporary) {
      await rm(roleState.directory, { recursive: true, force: true }).catch(() => {});
    }
    throw error;
  }
}

async function requireDirectRoleAppServerSandbox(disableTools) {
  const capability = await probeBubblewrapLauncher({
    code: 'DIRECT_CODEX_APP_SERVER_SANDBOX_UNAVAILABLE',
    allowRootAssisted: true,
  });
  if (!capability.available) {
    throw new GenesisError(
      'DIRECT_CODEX_APP_SERVER_SANDBOX_UNAVAILABLE',
      'Direct Codex app-server execution requires an operational outer Linux bubblewrap boundary.',
      { reason: capability.reason, toolsEnabled: !disableTools },
    );
  }
  return capability;
}

async function startOwnedDirectAppServer({ boundary, directRole, workspaceRoot }) {
  if (!directRole.disableTools) {
    const launch = standaloneDirectToolAppServerLaunch({
      disabledCapabilities: directRole.disabledCapabilities,
      enabledCapabilities: directRole.enabledCapabilities,
      workspaceRoot,
    });
    return startOwnedAppServerProcess(launch.invocation, launch.processOptions);
  }
  const capability = await requireDirectRoleAppServerSandbox(directRole.disableTools);
  const runtime = programAuthoringRuntime();
  const sandboxArguments = await programAuthoringBubblewrapArguments({
    workspaceRoot: boundary.sandboxRoot,
    allowedOutputPaths: [],
    roleStateDirectory: directRole.roleStateDirectory,
    command: runtime.node,
    commandArguments: [runtime.codex, ...codexAppServerArguments({
      disabledCapabilities: directRole.disabledCapabilities,
      enabledCapabilities: directRole.enabledCapabilities,
    })],
  });
  const invocation = await sandboxInvocation(capability, sandboxArguments);
  return startOwnedAppServerProcess(invocation);
}

export function standaloneDirectToolAppServerLaunch({
  disabledCapabilities = [],
  enabledCapabilities = [],
  env = process.env,
  workspaceRoot,
} = {}) {
  if (typeof workspaceRoot !== 'string' || !path.isAbsolute(workspaceRoot)) {
    throw new GenesisError(
      'CODEX_APP_SERVER_REQUEST_INVALID',
      'Standalone direct-tool execution requires an absolute candidate workspace.',
    );
  }
  return Object.freeze({
    invocation: Object.freeze({
      command: 'codex',
      args: Object.freeze(codexAppServerArguments({
        disabledCapabilities,
        enabledCapabilities,
      })),
    }),
    processOptions: Object.freeze({
      cwd: path.resolve(workspaceRoot),
      env,
    }),
  });
}

async function prepareDirectAppServerBoundary({ directRole, transportMode, workspaceRoot }) {
  const root = path.resolve(workspaceRoot);
  const outputSchema = buildCodexResponseFormatSchema(
    directRole.outputSchema,
    'Direct Codex result schema',
  );
  if (transportMode === 'standalone' && directRole.disableTools) {
    await prepareOwnedAppServerRoleState(directRole.roleStateDirectory, root);
  }
  const modelRoot = directRole.disableTools
    ? await mkdtemp(path.join(path.dirname(root), 'direct-app-server-root-'))
    : root;
  if (directRole.disableTools) await chmod(modelRoot, 0o700);
  let disposed = false;
  return Object.freeze({
    direct: true,
    dynamicTools: Object.freeze([]),
    outputSchema,
    promptSuffix: '',
    sandboxRoot: modelRoot,
    workspaceWrite: !directRole.disableTools,
    isolation: directRole.disableTools
      ? 'no-tools-no-workspace-v1'
      : transportMode === 'standalone'
        ? 'yolo-local-workspace-v1'
        : 'yolo-shared-workspace-v1',
    async dispose() {
      if (disposed) return;
      disposed = true;
      if (directRole.disableTools) {
        await rm(modelRoot, { recursive: true, force: true }).catch(() => {});
      }
    },
  });
}

export function atomicCompilerRunnerPolicy() {
  return Object.freeze({
    activeRun: 'app-server-thread-and-turn',
    sharedServer: 'explicit-existing-app-server-connection',
    candidateExposure: 'controller-read-gateway-and-envelope',
    credentialExposure: 'codex-process-only',
    filesystemSandbox: 'outer-bubblewrap',
    modelLocalFileTools: false,
    modelProcessTools: false,
    networkTools: false,
    persistentRoleState: 'candidate-private',
    steeringPrecondition: 'expected-active-turn-id',
    controllerOperations: Object.freeze(atomicCandidateGatewayToolNames()),
    disabledCapabilities: ATOMIC_COMPILER_DISABLED_CAPABILITIES,
  });
}

/** Test and diagnostic hook that executes JavaScript inside the exact role sandbox. */
export async function runProgramAuthoringSandboxProbe({
  workspaceRoot,
  allowedOutputPaths,
  script,
}) {
  const capability = await requireProgramAuthoringSandbox();
  const runtime = programAuthoringRuntime();
  const args = await programAuthoringBubblewrapArguments({
    workspaceRoot,
    allowedOutputPaths,
    command: runtime.node,
    commandArguments: ['--input-type=module', '--eval', script],
  });
  const result = await runSandboxProcess(capability, args, {
    env: {},
    timeout: 10_000,
    maxBytes: 1024 * 1024,
    code: 'PROGRAM_AUTHORING_SANDBOX_PROBE_FAILED',
  });
  return result.stdout.toString('utf8');
}

/**
 * Default Transaction-A model runner. Bubblewrap is the filesystem boundary;
 * model file/shell/web tools are disabled and the CLI writes only its final
 * schema-constrained message.
 */
export async function isolatedProgramAuthoringCodexRunner({
  workspaceRoot,
  prompt,
  mode,
  outputSchemaPath,
  resultPath,
  allowedOutputPaths,
  onEvent,
  persistent = false,
  sessionId = null,
  roleStateDirectory = null,
}) {
  const capability = await requireProgramAuthoringSandbox();
  const schema = canonicalSandboxPath(outputSchemaPath, 'Program-authoring output schema');
  const report = canonicalSandboxPath(resultPath, 'Program-authoring result');
  if (!allowedOutputPaths.includes(report)) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      'The Program-authoring result is not an allowed output.',
      { path: report },
    );
  }
  if (
    typeof persistent !== 'boolean'
    || (sessionId !== null && (
      typeof sessionId !== 'string'
      || !isCodexThreadId(sessionId)
    ))
  ) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      'Program-authoring persistence or session identity is invalid.',
    );
  }
  let temporaryRoleState = null;
  const roleState = persistent || sessionId !== null
    ? await prepareOwnedAppServerRoleState(roleStateDirectory, workspaceRoot)
    : await (async () => {
      temporaryRoleState = await mkdtemp(path.join(
        path.dirname(path.resolve(workspaceRoot)),
        'program-authoring-codex-',
      ));
      await chmod(temporaryRoleState, 0o700);
      return temporaryRoleState;
    })();
  const strictSchema = await readRegularFileInside(
    workspaceRoot,
    schema,
    'CODEX_RESULT_SCHEMA_UNSUPPORTED',
    MAX_CODEX_OUTPUT_BYTES,
  );
  const responseSchemaDirectory = await stageResponseFormatSchema(
    path.dirname(path.resolve(workspaceRoot)),
    strictSchema,
    'Program-authoring result schema',
  );
  const runtime = programAuthoringRuntime();
  const options = [
    '--model', 'gpt-5.6-sol',
    '--config', 'model_reasoning_effort="xhigh"',
    '--config', 'model_reasoning_summary="detailed"',
    '--config', 'hide_agent_reasoning=false',
    '--config', 'web_search="disabled"',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    '--json',
    '--output-schema', '/response-schema/schema.json',
    '--output-last-message', `/workspace/${report}`,
  ];
  if (capability.launcher === ROOT_ASSISTED_BWRAP_LAUNCHER) {
    options.push('--dangerously-bypass-approvals-and-sandbox');
  } else {
    options.push('--sandbox', 'read-only');
  }
  if (!persistent && sessionId === null) options.push('--ephemeral');
  for (const capability of PROGRAM_AUTHORING_DISABLED_CAPABILITIES) {
    options.push('--disable', capability);
  }
  const codexArgs = sessionId === null
    ? [runtime.codex, 'exec', ...options, '--cd', '/workspace', '-']
    : [runtime.codex, 'exec', 'resume', ...options, sessionId, '-'];
  const args = await programAuthoringBubblewrapArguments({
    workspaceRoot,
    allowedOutputPaths,
    roleStateDirectory: roleState,
    responseSchemaDirectory,
    command: runtime.node,
    commandArguments: codexArgs,
  });
  if (onEvent) {
    await onEvent({
      type: 'genesis.program-authoring',
      code: 'PROGRAM_AUTHORING_ROLE_STARTED',
      message: `Program-authoring role started for ${mode}.`,
      details: { mode },
    });
  }
  let result;
  let observedSessionId = sessionId;
  try {
    const execution = await runSandboxProcess(capability, args, {
      env: {},
      input: prompt,
      maxBytes: MAX_CODEX_OUTPUT_BYTES,
      detached: process.platform !== 'win32',
      code: 'PROGRAM_AUTHORING_ROLE_FAILED',
    });
    for (const line of execution.stdout.toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        // Codex owns stdout; non-JSON diagnostic noise is not role output.
        continue;
      }
      if (event?.type === 'thread.started' && typeof event.thread_id === 'string') {
        observedSessionId = event.thread_id;
      }
      const progress = programAuthoringCodexProgressEvent(event, mode);
      if (onEvent && progress) await onEvent(progress);
      // Program roles expose only lifecycle and numeric usage events. In
      // particular, reasoning, file, command, tool, and harmless
      // capability-unavailable notices are not forwarded; suppression never
      // enables the corresponding capability.
    }
    const source = await readRegularFileInside(
      workspaceRoot,
      report,
      'PROGRAM_AUTHORING_RESULT_INVALID',
      MAX_CODEX_OUTPUT_BYTES,
    );
    result = JSON.parse(source.toString('utf8'));
  } catch (error) {
    for (const line of String(error?.details?.stdout || '').split('\n')) {
      if (!line.trim()) continue;
      try {
        const event = JSON.parse(line);
        if (event?.type === 'thread.started' && typeof event.thread_id === 'string') {
          observedSessionId = event.thread_id;
        }
      } catch {
        // Failure output is diagnostic data; only exact Codex JSON events can
        // recover the durable thread identity.
      }
    }
    if (error instanceof SyntaxError) {
      throw new GenesisError(
        'PROGRAM_AUTHORING_RESULT_INVALID',
        'The Program-authoring role returned malformed JSON.',
        { cause: error.message, sessionId: observedSessionId },
      );
    }
    if (observedSessionId !== null && error && typeof error === 'object') {
      error.details = { ...(error.details || {}), sessionId: observedSessionId };
    }
    throw error;
  } finally {
    await chmod(responseSchemaDirectory, 0o700).catch(() => {});
    await rm(responseSchemaDirectory, { recursive: true, force: true }).catch(() => {});
    if (temporaryRoleState) {
      await rm(temporaryRoleState, { recursive: true, force: true }).catch(() => {});
    }
  }
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    Object.defineProperty(result, 'runner', {
      configurable: false,
      enumerable: false,
      writable: false,
      value: Object.freeze({ sessionId: observedSessionId }),
    });
  }
  if (onEvent) {
    await onEvent({
      type: 'genesis.program-authoring',
      code: 'PROGRAM_AUTHORING_ROLE_COMPLETED',
      message: `Program-authoring role completed for ${mode}.`,
      details: { mode },
    });
  }
  return result;
}

function activeRunState({
  phase,
  runId,
  status,
  threadId,
  transportMode,
  turnId,
}) {
  return Object.freeze({
    runId,
    phase,
    status,
    threadId,
    turnId,
    steerable: status === 'active' && threadId !== null && turnId !== null,
    transportMode,
  });
}

function exactAppServerText(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
    throw new GenesisError(
      'CODEX_APP_SERVER_REQUEST_INVALID',
      `${label} must be non-empty text.`,
    );
  }
  return value;
}

function finalEnvelopeSource(items) {
  const messages = items.filter((item) => (
    item?.type === 'agentMessage' && typeof item.text === 'string'
  ));
  const final = [...messages].reverse().find(({ phase }) => phase === 'final_answer')
    || messages.at(-1);
  if (!final) {
    throw new GenesisError(
      'CODEX_RESULT_MISSING',
      'Codex app-server did not produce its final structured report.',
    );
  }
  return final.text;
}

function directAppServerThreadConfig(directRole) {
  return Object.freeze({
    features: Object.freeze({
      ...Object.fromEntries(
        directRole.disabledCapabilities.map((capability) => [capability, false]),
      ),
      ...Object.fromEntries(
        directRole.enabledCapabilities.map((capability) => [capability, true]),
      ),
    }),
    hide_agent_reasoning: false,
    include_apps_instructions: false,
    include_collaboration_mode_instructions: false,
    model_reasoning_effort: 'high',
    model_reasoning_summary: 'detailed',
    orchestrator: Object.freeze({ mcp: Object.freeze({ enabled: false }) }),
    project_doc_max_bytes: 0,
    skills: Object.freeze({ include_instructions: false }),
    web_search: 'disabled',
  });
}

export function secureAppServerThreadParams({
  cwd,
  directRole,
  permission,
  persistent,
  transportMode,
}) {
  const direct = directRole !== null;
  const disableTools = direct ? directRole.disableTools : true;
  const toolsEnabled = direct && !disableTools;
  const workspaceRoots = direct && !disableTools ? [cwd] : [];
  // An explicit empty array disables environment access for no-tool roles.
  // Tool-enabled roles use the app-server process's ordinary local tools.
  const environmentParams = disableTools
    ? { environments: [] }
    : {};
  return {
    approvalPolicy: 'never',
    config: direct ? directAppServerThreadConfig(directRole) : atomicAppServerThreadConfig(),
    cwd,
    developerInstructions: direct
      ? disableTools
        ? 'This is an isolated Genesis authority-reconciliation thread. It has no tools and no product workspace access. Reason only from the supplied prompt and return the exact schema-constrained result. Do not request approval or use host files, processes, network tools, apps, plugins, skills, memories, or additional agents.'
        : 'Work directly in this disposable candidate workspace. Use ordinary local tools and network access as needed, implement and verify the request, and return the exact schema-constrained result. Do not request approval.'
      : 'This is an isolated Genesis compiler thread. Use only the supplied client-owned candidate tools and return the exact schema-constrained result. Do not request approval or use host files, processes, network tools, apps, plugins, skills, memories, or additional agents.',
    ...environmentParams,
    model: direct ? directRole.model : 'gpt-5.6-sol',
    ...codexAppServerExecutionParams({
      cwd,
      permission,
      toolsEnabled,
      transportMode,
      turn: false,
    }),
    runtimeWorkspaceRoots: workspaceRoots,
    serviceName: direct ? 'genesis_direct_role' : 'genesis_compiler',
    ...(!persistent ? { ephemeral: true } : {}),
  };
}

export function secureAppServerResumeParams({
  cwd,
  directRole,
  permission,
  transportMode,
}) {
  const direct = directRole !== null;
  const disableTools = direct ? directRole.disableTools : true;
  const toolsEnabled = direct && !disableTools;
  return {
    approvalPolicy: 'never',
    config: direct ? directAppServerThreadConfig(directRole) : atomicAppServerThreadConfig(),
    cwd,
    developerInstructions: direct
      ? disableTools
        ? 'This is an isolated Genesis authority-reconciliation thread. It has no tools and no product workspace access. Reason only from the supplied prompt and return the exact schema-constrained result. Do not request approval or use host files, processes, network tools, apps, plugins, skills, memories, or additional agents.'
        : 'Work directly in this disposable candidate workspace. Use ordinary local tools and network access as needed, implement and verify the request, and return the exact schema-constrained result. Do not request approval.'
      : 'This is an isolated Genesis compiler thread. Use only the supplied client-owned candidate tools and return the exact schema-constrained result. Do not request approval or use host files, processes, network tools, apps, plugins, skills, memories, or additional agents.',
    model: direct ? directRole.model : 'gpt-5.6-sol',
    ...codexAppServerExecutionParams({
      cwd,
      permission,
      toolsEnabled,
      transportMode,
      turn: false,
    }),
    runtimeWorkspaceRoots: direct && !disableTools ? [cwd] : [],
  };
}

export function secureAppServerTurnParams({
  cwd,
  directRole,
  outputSchema,
  permission,
  prompt,
  threadId,
  transportMode,
}) {
  const direct = directRole !== null;
  const disableTools = direct ? directRole.disableTools : true;
  const toolsEnabled = direct && !disableTools;
  const workspaceRoots = direct && !disableTools ? [cwd] : [];
  const environmentParams = disableTools
    ? { environments: [] }
    : {};
  return {
    approvalPolicy: 'never',
    cwd,
    effort: direct ? 'high' : 'xhigh',
    ...environmentParams,
    input: [{ type: 'text', text: prompt }],
    model: direct ? directRole.model : 'gpt-5.6-sol',
    outputSchema,
    ...codexAppServerExecutionParams({
      cwd,
      permission,
      toolsEnabled,
      transportMode,
      turn: true,
    }),
    runtimeWorkspaceRoots: workspaceRoots,
    summary: 'detailed',
    threadId,
  };
}

function normalizeDirectAppServerRole(value) {
  if (value === null) return null;
  const maximumOutputBytes = value?.disableTools
    ? MAX_EXTENDED_PLANNING_CODEX_OUTPUT_BYTES
    : MAX_CODEX_OUTPUT_BYTES;
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || typeof value.disableTools !== 'boolean'
    || !value.outputSchema
    || typeof value.outputSchema !== 'object'
    || Array.isArray(value.outputSchema)
    || typeof value.resultPath !== 'string'
    || !path.isAbsolute(value.resultPath)
    || typeof value.roleStateDirectory !== 'string'
    || !path.isAbsolute(value.roleStateDirectory)
    || typeof value.failureCode !== 'string'
    || !value.failureCode
    || typeof value.resultInvalidCode !== 'string'
    || !value.resultInvalidCode
    || !Array.isArray(value.disabledCapabilities)
    || !Array.isArray(value.enabledCapabilities)
    || [...value.disabledCapabilities, ...value.enabledCapabilities].some((capability) => (
      typeof capability !== 'string' || !/^[a-z0-9_]+$/u.test(capability)
    ))
    || typeof value.model !== 'string'
    || !value.model
    || !Number.isSafeInteger(value.maxJsonlBytes)
    || value.maxJsonlBytes < 1
    || value.maxJsonlBytes > maximumOutputBytes
    || !Number.isSafeInteger(value.maxMilliseconds)
    || value.maxMilliseconds < 1
  ) {
    throw new GenesisError(
      'CODEX_APP_SERVER_REQUEST_INVALID',
      'Direct Codex app-server role configuration is malformed.',
    );
  }
  return Object.freeze({
    ...value,
    disabledCapabilities: Object.freeze([...new Set(value.disabledCapabilities)]),
    enabledCapabilities: Object.freeze([...new Set(value.enabledCapabilities)]),
    outputSchema: Object.freeze(structuredClone(value.outputSchema)),
    resultPath: path.resolve(value.resultPath),
    roleStateDirectory: path.resolve(value.roleStateDirectory),
  });
}

/**
 * Start one live app-server-backed compiler transition. The returned handle is
 * available immediately so a controller can register it as the project's
 * active sway target while initialization proceeds.
 */
export function startCodexAppServerRun({
  activation = null,
  appServer = { mode: 'standalone' },
  artifactDirectory = null,
  workspaceRoot,
  prompt,
  mode,
  phase = mode,
  runId = `genesis-${process.pid}-${randomBytes(8).toString('hex')}`,
  allowedPaths = [],
  allowedPathPrefixes = [],
  denyPaths = [],
  onEvent,
  persistent = false,
  sessionId = null,
  directRole: directRoleInput = null,
}) {
  const directRole = normalizeDirectAppServerRole(directRoleInput);
  exactAppServerText(workspaceRoot, 'Codex app-server workspace root');
  exactAppServerText(prompt, 'Codex app-server prompt');
  exactAppServerText(mode, 'Codex app-server compiler mode');
  exactAppServerText(phase, 'Codex app-server phase');
  if (activation !== null && typeof activation?.then !== 'function') {
    throw new GenesisError(
      'CODEX_APP_SERVER_REQUEST_INVALID',
      'Codex app-server activation gate must be one promise.',
    );
  }
  if (!isGenesisRunId(runId)) {
    throw new GenesisError(
      'CODEX_APP_SERVER_REQUEST_INVALID',
      'Codex app-server run identity is invalid.',
    );
  }
  if (!appServer || !['standalone', 'shared'].includes(appServer.mode)) {
    throw new GenesisError(
      'CODEX_APP_SERVER_REQUEST_INVALID',
      'Codex app-server mode must be standalone or shared.',
    );
  }
  const rpcTimeoutMilliseconds = appServer.rpcTimeoutMilliseconds
    ?? DEFAULT_APP_SERVER_RPC_TIMEOUT_MILLISECONDS;
  if (
    !Number.isSafeInteger(rpcTimeoutMilliseconds)
    || rpcTimeoutMilliseconds < 10
    || rpcTimeoutMilliseconds > MAX_CODEX_APP_SERVER_RPC_TIMEOUT_MILLISECONDS
  ) {
    throw new GenesisError(
      'CODEX_APP_SERVER_REQUEST_INVALID',
      'Codex app-server RPC timeout must be an integer from 10 to 60000 milliseconds.',
    );
  }
  if (
    typeof persistent !== 'boolean'
    || (sessionId !== null && (
      !isCodexThreadId(sessionId)
    ))
  ) {
    throw new GenesisError(
      'CODEX_APP_SERVER_REQUEST_INVALID',
      'Codex app-server persistence or session identity is invalid.',
    );
  }
  if (appServer.mode === 'shared' && typeof appServer.connect !== 'function') {
    throw new GenesisError(
      'CODEX_APP_SERVER_TRANSPORT_INVALID',
      'Shared Codex app-server mode requires an explicit connection factory.',
    );
  }
  const permission = appServerPermissionProfile(directRole);
  const cancellationRpcTimeoutMilliseconds = Math.min(rpcTimeoutMilliseconds, 4_000);

  const transportMode = appServer.mode;
  let maxEventBytes = directRole?.maxJsonlBytes ?? MAX_CODEX_OUTPUT_BYTES;
  const maxMilliseconds = directRole?.maxMilliseconds ?? (18 * 60 * 1000);
  let state = activeRunState({
    phase,
    runId,
    status: 'starting',
    threadId: sessionId,
    transportMode,
    turnId: null,
  });
  const stateSubscribers = new Set();
  const notifyStateSubscriber = (subscriber) => {
    try {
      subscriber(state);
    } catch {
      // State observers belong to the hosting UI and cannot control the
      // compiler transaction by throwing from a notification callback.
    }
  };
  const setState = (status, changes = {}) => {
    state = activeRunState({ ...state, ...changes, status });
    for (const subscriber of stateSubscribers) notifyStateSubscriber(subscriber);
    return state;
  };
  const artifactRoot = artifactDirectory
    ? path.resolve(artifactDirectory)
    : path.join(path.resolve(workspaceRoot), '.genesis');
  const artifactId = `${process.pid}-${randomBytes(8).toString('hex')}`;
  const reportPath = path.join(artifactRoot, `report-${artifactId}.json`);
  const eventLogPath = artifactDirectory
    ? path.join(artifactRoot, `events-${artifactId}.jsonl`)
    : null;
  const gatewayAuditPath = artifactDirectory
    ? path.join(artifactRoot, `candidate-gateway-${artifactId}.json`)
    : null;
  let boundary = null;
  let connection = null;
  let unsubscribe = null;
  let unsubscribeDisconnect = null;
  let closing = false;
  let recovering = null;
  let recoveryDisconnect = null;
  let cancellationDisconnect = null;
  let connectionGeneration = 0;
  let lifecycleGeneration = 0;
  let completed = false;
  let terminalFailure = null;
  let terminalTurn = null;
  let cancellation = null;
  let threadAdopted = false;
  let provisionalThreadId = null;
  let turnDispatched = false;
  const turnStartBaselineIds = new Set();
  const cancellationTurnIds = new Set();
  const cancellationTerminalTurnIds = new Set();
  let cancellationExplicitStartRejection = false;
  let observedTurnStartPromise = null;
  const turnCompletion = Promise.withResolvers();
  // A setup failure can end the execution before it reaches the turn wait.
  // Observing the deferred rejection here prevents a second unhandled failure;
  // awaiting it later still receives the original rejection.
  void turnCompletion.promise.catch(() => {});
  let emitQueue = Promise.resolve();
  const completedItems = new Map();
  const startedActionItemIds = new Set();
  const completedToolItemIds = new Set();
  let deadlineTimer = null;
  let eventBytes = 0;
  let modelStartedActions = 0;
  let commandToolActions = 0;
  let fileChangeActions = 0;
  let toolResultBytes = 0;

  const boundedAppServerOperation = (
    operation,
    perform,
    {
      onLateValue = null,
      timeoutMilliseconds = rpcTimeoutMilliseconds,
    } = {},
  ) => {
    let timer;
    let timedOut = false;
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new GenesisError(
          'CODEX_APP_SERVER_TIMEOUT',
          `Codex app-server ${operation} did not complete within ${timeoutMilliseconds}ms.`,
          { operation, timeoutMilliseconds },
        ));
      }, timeoutMilliseconds);
    });
    const operationPromise = Promise.resolve()
      .then(perform)
      .then((value) => {
        if (timedOut && onLateValue) void Promise.resolve(onLateValue(value)).catch(() => {});
        return value;
      });
    return Promise.race([
      operationPromise,
      timeout,
    ]).finally(() => clearTimeout(timer));
  };
  const request = (method, params) => {
    const target = connection;
    return boundedAppServerOperation(method, () => target.request(method, params));
  };
  const requestOnConnection = (
    target,
    operation,
    method,
    params,
    timeoutMilliseconds = rpcTimeoutMilliseconds,
  ) => (
    boundedAppServerOperation(
      operation,
      () => target.request(method, params),
      { timeoutMilliseconds },
    )
  );
  const closeConnection = async (
    target,
    operation = 'connection/close',
    timeoutMilliseconds = rpcTimeoutMilliseconds,
  ) => {
    if (!target) return;
    if (transportMode === 'standalone') {
      await target.close();
      return;
    }
    await boundedAppServerOperation(
      operation,
      () => target.close(),
      { timeoutMilliseconds },
    );
  };
  const disposeBoundary = async () => {
    if (!boundary) return;
    await boundedAppServerOperation('boundary/dispose', () => boundary.dispose());
  };

  const activityCounts = () => Object.freeze({
    modelStartedActions,
    commandToolActions,
    fileChangeActions,
    toolResultBytes,
    jsonlBytes: eventBytes,
  });

  const evidence = () => ({
    artifactDirectory: artifactDirectory ? artifactRoot : null,
    eventLogPath,
    gatewayAuditPath,
    reportPath: directRole ? directRole.resultPath : artifactDirectory ? reportPath : null,
    runId,
    phase,
    sessionId: state.threadId,
    turnId: state.turnId,
    transportMode,
    ...(directRole ? activityCounts() : {}),
  });
  const queueEvent = (event) => {
    if (!event) return;
    emitQueue = emitQueue.then(async () => {
      if (eventLogPath && event.raw) {
        await appendFile(eventLogPath, `${JSON.stringify(event.raw)}\n`);
      }
      if (onEvent && event.public) await onEvent(event.public);
    });
  };
  const publicLifecycle = (code, message, details = {}) => Object.freeze({
    type: 'genesis.codex',
    code,
    message,
    runId,
    phase,
    details: Object.freeze({ mode, runId, phase, ...details }),
  });
  const failTurn = (error) => {
    if (completed) return;
    completed = true;
    if (deadlineTimer) {
      clearTimeout(deadlineTimer);
      deadlineTimer = null;
    }
    setState('failed');
    turnCompletion.reject(error);
  };
  const failBudget = (budget, limit, observed) => {
    if (completed) return;
    const error = new GenesisError(
      directRole ? 'DIRECT_CODEX_BUDGET_EXCEEDED' : 'CODEX_APP_SERVER_BUDGET_EXCEEDED',
      `${mode} exhausted its ${budget} budget (${observed} observed; limit ${limit}).`,
      { mode, budget, limit, observed, counts: activityCounts() },
    );
    void cancelTurnAndFail(error).catch(() => {});
  };
  const startModelDeadline = () => {
    if (deadlineTimer || completed || terminalTurn !== null || !state.turnId) return;
    deadlineTimer = setTimeout(() => {
      failBudget('modelMilliseconds', maxMilliseconds, maxMilliseconds);
    }, maxMilliseconds);
    deadlineTimer.unref?.();
  };
  const retainCompletedItem = (item) => {
    if (!item?.id) return true;
    if (completedItems.has(item.id)) {
      const existing = completedItems.get(item.id);
      const authoritativeMessage = [existing, item].some((value) => (
        ['agentMessage', 'agent_message'].includes(value?.type)
        || value?.phase === 'final_answer'
      ));
      if (
        authoritativeMessage
        && (
          existing?.type !== item?.type
          || existing?.phase !== item?.phase
          || existing?.text !== item?.text
        )
      ) {
        void cancelTurnAndFail(new GenesisError(
          'CODEX_APP_SERVER_PROTOCOL_INVALID',
          'Codex app-server reused an authoritative item identity with different content.',
          { itemId: item.id },
        )).catch(() => {});
        return false;
      }
      return true;
    }
    completedItems.set(item.id, item);
    if (completedItems.size <= MAX_CODEX_APP_SERVER_ITEMS) return true;
    void cancelTurnAndFail(new GenesisError(
      'CODEX_APP_SERVER_BUDGET_EXCEEDED',
      'Codex app-server emitted too many retained turn items.',
      { limit: MAX_CODEX_APP_SERVER_ITEMS },
    )).catch(() => {});
    return false;
  };
  const observeActivity = (
    message,
    sourceBytes,
    { countEventBytes = true } = {},
  ) => {
    if (countEventBytes) {
      eventBytes += sourceBytes;
      if (eventBytes > maxEventBytes) {
        failBudget('jsonlBytes', maxEventBytes, eventBytes);
        return false;
      }
    }
    const params = message?.params && typeof message.params === 'object'
      ? message.params
      : {};
    const item = params.item;
    if (!item || typeof item !== 'object') return true;
    const type = typeof item.type === 'string' ? item.type : '';
    const action = !['reasoning', 'agentMessage', 'agent_message'].includes(type)
      && (
        ['commandExecution', 'command_execution', 'fileChange', 'file_change'].includes(type)
        || /(?:^|[_/])tool(?:[_/]|$)/u.test(type)
        || /(?:Call|_call)$/u.test(type)
      );
    const itemId = typeof item.id === 'string' && item.id ? item.id : null;
    const newAction = itemId === null || !startedActionItemIds.has(itemId);
    if (message.method === 'item/started' && action && newAction) {
      if (itemId !== null) startedActionItemIds.add(itemId);
      modelStartedActions += 1;
      if (['fileChange', 'file_change'].includes(type)) fileChangeActions += 1;
      else commandToolActions += 1;
    }
    const newToolResult = itemId === null || !completedToolItemIds.has(itemId);
    if (
      message.method === 'item/completed'
      && action
      && !['fileChange', 'file_change'].includes(type)
      && newToolResult
    ) {
      if (itemId !== null) completedToolItemIds.add(itemId);
      toolResultBytes += sourceBytes;
    }
    return true;
  };
  const accountRecoveredTerminalTurn = (read, turn) => {
    let source;
    try {
      source = `${JSON.stringify({ result: read })}\n`;
    } catch {
      void cancelTurnAndFail(new GenesisError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Recovered Codex app-server state is not serializable.',
      )).catch(() => {});
      return false;
    }
    if (!observeActivity(
      { method: 'thread/read', params: {} },
      Buffer.byteLength(source, 'utf8'),
    )) return false;
    for (const item of turn?.items || []) {
      let itemBytes;
      try {
        itemBytes = Buffer.byteLength(JSON.stringify(item), 'utf8');
      } catch {
        void cancelTurnAndFail(new GenesisError(
          'CODEX_APP_SERVER_PROTOCOL_INVALID',
          'A recovered Codex app-server item is not serializable.',
        )).catch(() => {});
        return false;
      }
      const params = {
        item,
        threadId: state.threadId,
        turnId: state.turnId,
      };
      if (!observeActivity(
        { method: 'item/started', params },
        0,
        { countEventBytes: false },
      )) return false;
      if (!observeActivity(
        { method: 'item/completed', params },
        itemBytes,
        { countEventBytes: false },
      )) return false;
      if (!retainCompletedItem(item)) return false;
    }
    return true;
  };
  const completeTurn = (turn) => {
    if (completed) return;
    let authoritativeTurn;
    try {
      authoritativeTurn = structuredClone(turn);
    } catch {
      void cancelTurnAndFail(new GenesisError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server supplied a terminal turn that cannot be isolated.',
      )).catch(() => {});
      return;
    }
    if (
      !isCodexThreadId(authoritativeTurn?.id)
      || !Array.isArray(authoritativeTurn.items)
      || (state.turnId !== null && authoritativeTurn.id !== state.turnId)
    ) {
      void cancelTurnAndFail(new GenesisError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server supplied a terminal turn that does not match the exact active turn.',
        { expectedTurnId: state.turnId, observedTurnId: authoritativeTurn?.id || null },
      )).catch(() => {});
      return;
    }
    if (!state.turnId) {
      setState(state.status, { turnId: authoritativeTurn.id });
    }
    for (const item of authoritativeTurn.items) {
      if (!retainCompletedItem(item)) return;
    }
    // The terminal turn is the authoritative output inventory. Streaming
    // notifications are useful for progress and budget accounting, but an
    // item omitted from `turn/completed` cannot become controller input.
    const frozenItems = new Map();
    for (const item of authoritativeTurn.items) {
      if (item?.id) frozenItems.set(item.id, item);
    }
    completedItems.clear();
    for (const [itemId, item] of frozenItems) completedItems.set(itemId, item);
    terminalTurn = authoritativeTurn;
    completed = true;
    if (deadlineTimer) {
      clearTimeout(deadlineTimer);
      deadlineTimer = null;
    }
    setState(terminalFailure
      ? 'failed'
      : authoritativeTurn.status === 'interrupted' ? 'interrupted' : 'completing');
    if (terminalFailure) turnCompletion.reject(terminalFailure);
    else turnCompletion.resolve(authoritativeTurn);
  };

  const handleMessage = (message, generation) => {
    // `turn/completed` is the authority boundary for the output inventory.
    // Never let a later notification replace or extend that frozen inventory.
    if (completed) return;
    const params = message?.params && typeof message.params === 'object'
      ? message.params
      : {};
    const method = typeof message?.method === 'string' ? message.method : '';
    const declaredThreadIds = [params.threadId, params.thread?.id]
      .filter((value) => typeof value === 'string' && value);
    const declaredTurnIds = [params.turnId, params.turn?.id]
      .filter((value) => typeof value === 'string' && value);
    if (
      new Set(declaredThreadIds).size > 1
      || new Set(declaredTurnIds).size > 1
    ) {
      void cancelTurnAndFail(new GenesisError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server lifecycle identity fields disagree.',
        {
          threadIds: [...new Set(declaredThreadIds)],
          turnIds: [...new Set(declaredTurnIds)],
        },
      )).catch(() => {});
      return;
    }
    let sourceBytes;
    try {
      sourceBytes = Buffer.byteLength(`${JSON.stringify(message)}\n`, 'utf8');
    } catch {
      void cancelTurnAndFail(new GenesisError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server emitted a non-serializable event.',
      )).catch(() => {});
      return;
    }
    eventBytes += sourceBytes;
    if (eventBytes > maxEventBytes) {
      failBudget('jsonlBytes', maxEventBytes, eventBytes);
      return;
    }
    if (
      message?.method === 'thread/started'
      && !threadAdopted
      && state.threadId === null
      && params.thread?.id
    ) {
      provisionalThreadId = params.thread.id;
    }
    const messageThreadId = params.threadId || params.thread?.id || null;
    const messageTurnId = params.turnId || params.turn?.id || null;
    const turnLifecycle = method.startsWith('turn/');
    const itemLifecycle = method.startsWith('item/');
    if (
      Object.hasOwn(message, 'id')
      && (
        method === 'thread/started'
        || turnLifecycle
        || (itemLifecycle && method !== 'item/tool/call')
      )
    ) {
      void cancelTurnAndFail(new GenesisError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server lifecycle authority must be delivered as a notification.',
        { method },
      )).catch(() => {});
      return;
    }
    if (
      (turnLifecycle || itemLifecycle)
      && (
        !threadAdopted
        || !turnDispatched
        || generation !== lifecycleGeneration
        || !state.threadId
        || messageThreadId !== state.threadId
      )
    ) return;
    if (messageThreadId && state.threadId && messageThreadId !== state.threadId) return;
    if (
      ['turn/started', 'turn/completed'].includes(message?.method)
      && !state.turnId
      && messageTurnId
      && ['starting-turn', 'cancelling-start'].includes(state.status)
    ) {
      // A notification may precede the turn/start response. Retain its exact
      // identity for reconciliation, but do not expose a steerable turn until
      // the initiating RPC has itself been accepted.
      setState(state.status, { turnId: messageTurnId });
    }
    if (
      (turnLifecycle || itemLifecycle)
      && state.turnId
      && messageTurnId !== state.turnId
    ) return;
    if (itemLifecycle && (!state.turnId || messageTurnId !== state.turnId)) return;
    if (turnLifecycle && !messageTurnId) return;
    if (messageTurnId && state.turnId && messageTurnId !== state.turnId) return;
    if (message?.method === 'turn/started' && messageTurnId === state.turnId) {
      startModelDeadline();
    }
    if (!observeActivity(message, sourceBytes, { countEventBytes: false })) return;
    queueEvent({
      raw: codexAppServerAuditEvent(message),
      public: message?.method === 'thread/started' && !threadAdopted
        ? null
        : codexAppServerProgressEvent(message, { mode, phase, runId }),
    });
    if (message?.method === 'item/completed' && params.item?.id) {
      if (!retainCompletedItem(params.item)) return;
    }
    if (message?.method === 'turn/completed' && params.turn) completeTurn(params.turn);
  };

  const installConnection = async (nextConnection, { cwd }) => {
    const generation = connectionGeneration + 1;
    connectionGeneration = generation;
    connection = validateCodexAppServerConnection(nextConnection);
    connection.setRequestHandler(async (method, params) => {
      if (method !== 'item/tool/call') {
        throw new GenesisError(
          'CODEX_APP_SERVER_REQUEST_UNSUPPORTED',
          `Codex app-server requested unsupported method ${method}.`,
        );
      }
      const dynamicTools = boundary.dynamicTools || atomicCandidateGatewayDynamicTools();
      if (
        directRole !== null
        || !boundary.gateway
        || params?.threadId !== state.threadId
        || params?.turnId !== state.turnId
        || !dynamicTools.some(({ name }) => name === params?.tool)
      ) {
        throw new GenesisError(
          'CODEX_APP_SERVER_TOOL_REJECTED',
          'Codex app-server dynamic tool request did not match the active Genesis turn.',
        );
      }
      const toolResult = await boundary.gateway.call(params.tool, params.arguments);
      return {
        contentItems: [{
          type: 'inputText',
          text: JSON.stringify(toolResult.structuredContent),
        }],
        success: toolResult.isError !== true,
      };
    });
    unsubscribe = connection.subscribe((message) => handleMessage(message, generation));
    unsubscribeDisconnect = connection.onDisconnect((error) => {
      if (closing || completed) return;
      if (['cancelling', 'cancelling-start'].includes(state.status)) {
        cancellationDisconnect = { error, generation };
        return;
      }
      if (['starting-turn', 'interrupting'].includes(state.status)) {
        cancellationDisconnect = { error, generation };
        if (state.status === 'starting-turn') setState('cancelling-start');
        return;
      }
      if (recovering) {
        recoveryDisconnect = { error, generation };
        return;
      }
      if (
        transportMode !== 'shared'
        || state.status !== 'active'
        || !state.threadId
        || !state.turnId
      ) {
        failTurn(error);
        return;
      }
      recovering ||= recoverConnection(error).finally(() => {
        recovering = null;
      });
    });
    await request('initialize', {
      clientInfo: {
        name: directRole ? 'genesis_direct_role' : 'genesis_compiler',
        title: directRole ? 'Genesis Direct Role' : 'Genesis Compiler',
        version: '0.1.0',
      },
      capabilities: { experimentalApi: true },
    });
    connection.notify('initialized', {});
    if (permission !== null) {
      await assertAppServerPermissionProfile(request, { cwd, permission });
    }
    return generation;
  };

  const connectShared = async (reconnect = false) => {
    const shared = await boundedAppServerOperation(
      'connect',
      () => appServer.connect({
        reconnect,
        runId,
        phase,
        threadId: state.threadId,
        turnId: state.turnId,
      }),
      {
        onLateValue: (lateConnection) => boundedAppServerOperation(
          'late-connection/close',
          () => lateConnection?.close?.(),
        ),
      },
    );
    return validateCodexAppServerConnection(shared);
  };

  const sharedCwd = () => (
    directRole && !directRole.disableTools
      ? path.resolve(workspaceRoot)
      : boundary.sandboxRoot
  );

  async function recoverConnection(originalError) {
    const reconnectingState = setState('reconnecting');
    lifecycleGeneration = 0;
    recoveryDisconnect = null;
    unsubscribe?.();
    unsubscribeDisconnect?.();
    try {
      await closeConnection(connection, 'recovery-connection/close').catch(() => {});
      const replacement = await connectShared(true);
      const cwd = sharedCwd();
      const generation = await installConnection(replacement, { cwd });
      const read = await request('thread/read', {
        threadId: state.threadId,
        includeTurns: true,
      });
      if (read?.thread?.id !== state.threadId) {
        throw new GenesisError(
          'CODEX_APP_SERVER_RECOVERY_FAILED',
          'Recovered Codex thread identity does not match the exact active Genesis thread.',
          { expectedThreadId: state.threadId, observedThreadId: read?.thread?.id || null },
        );
      }
      const turn = (read?.thread?.turns || []).find(({ id }) => id === state.turnId);
      if (!turn) {
        throw new GenesisError(
          'CODEX_APP_SERVER_RECOVERY_FAILED',
          'The active Genesis turn was not present in the recovered app-server thread.',
        );
      }
      if (['completed', 'failed', 'interrupted'].includes(turn.status)) {
        if (!accountRecoveredTerminalTurn(read, turn)) return;
        completeTurn(turn);
        return;
      }
      const resumed = await request(
        'thread/resume',
        {
          ...secureAppServerResumeParams({
            cwd,
            directRole,
            permission,
            transportMode,
          }),
          threadId: state.threadId,
        },
      );
      if (resumed?.thread?.id !== state.threadId) {
        throw new GenesisError(
          'CODEX_APP_SERVER_RECOVERY_FAILED',
          'Resumed Codex thread identity does not match the exact active Genesis thread.',
          { expectedThreadId: state.threadId, observedThreadId: resumed?.thread?.id || null },
        );
      }
      if (recoveryDisconnect?.generation === generation) {
        throw new GenesisError(
          'CODEX_APP_SERVER_RECOVERY_FAILED',
          'The replacement Codex app-server connection disconnected during exact-turn recovery.',
          { cause: recoveryDisconnect.error?.message || String(recoveryDisconnect.error) },
        );
      }
      if (completed || cancellation || state !== reconnectingState) return;
      lifecycleGeneration = generation;
      setState('active');
      queueEvent({
        public: publicLifecycle(
          'CODEX_CONNECTION_RECOVERED',
          'Genesis reconnected to the active Codex turn.',
        ),
      });
    } catch (error) {
      await cancelTurnAndFail(new GenesisError(
        'CODEX_APP_SERVER_RECOVERY_FAILED',
        'Genesis could not recover the exact active Codex turn.',
        {
          originalCause: originalError?.message || String(originalError),
          recoveryCause: error?.message || String(error),
        },
      ));
    }
  }

  const terminalStatus = (turn) => (
    ['completed', 'failed', 'interrupted'].includes(turn?.status)
  );

  const cancellationDelay = () => new Promise((resolve) => {
    setTimeout(resolve, 25);
  });

  const observeLateTurnStart = (turnStartPromise) => {
    if (!turnStartPromise || observedTurnStartPromise === turnStartPromise) return;
    observedTurnStartPromise = turnStartPromise;
    void Promise.resolve(turnStartPromise).then((result) => {
      const turnId = typeof result?.turn?.id === 'string' && result.turn.id
        ? result.turn.id
        : null;
      if (turnId !== null) {
        cancellationTurnIds.add(turnId);
        if (terminalStatus(result.turn)) cancellationTerminalTurnIds.add(turnId);
      }
    }, (error) => {
      if (error?.code === 'CODEX_APP_SERVER_REQUEST_FAILED') {
        cancellationExplicitStartRejection = true;
      }
    });
  };

  async function reconnectCancellationConnection() {
    const previous = connection;
    lifecycleGeneration = 0;
    unsubscribe?.();
    unsubscribeDisconnect?.();
    await closeConnection(
      previous,
      'cancellation-connection/close',
      cancellationRpcTimeoutMilliseconds,
    ).catch(() => {});
    const replacement = await connectShared(true);
    cancellationDisconnect = null;
    return installConnection(replacement, { cwd: sharedCwd() });
  }

  async function proveCancellation(threadId) {
    if (!threadId) return transportMode === 'standalone';
    const interrupted = new Map();
    for (;;) {
      if (
        terminalTurn?.id
        && cancellationTurnIds.has(terminalTurn.id)
        && terminalStatus(terminalTurn)
      ) cancellationTerminalTurnIds.add(terminalTurn.id);
      if (
        cancellationTurnIds.size > 0
        && [...cancellationTurnIds].every((turnId) => (
          cancellationTerminalTurnIds.has(turnId)
        ))
      ) return true;

      if (transportMode === 'standalone') {
        for (const turnId of cancellationTurnIds) {
          try {
            await requestOnConnection(
              connection,
              'cancellation turn/interrupt',
              'turn/interrupt',
              { threadId, turnId },
              cancellationRpcTimeoutMilliseconds,
            );
          } catch {
            // Reaping the owned process is the final standalone proof.
          }
        }
        return false;
      }

      try {
        if (cancellationDisconnect?.generation === connectionGeneration) {
          await reconnectCancellationConnection();
          interrupted.clear();
        }

        for (const turnId of cancellationTurnIds) {
          if (interrupted.get(turnId) === connectionGeneration) continue;
          try {
            await requestOnConnection(
              connection,
              'cancellation turn/interrupt',
              'turn/interrupt',
              { threadId, turnId },
              cancellationRpcTimeoutMilliseconds,
            );
            interrupted.set(turnId, connectionGeneration);
          } catch (error) {
            if (error?.code === 'CODEX_APP_SERVER_DISCONNECTED') throw error;
          }
        }

        const read = await requestOnConnection(
          connection,
          'cancellation thread/read',
          'thread/read',
          { threadId, includeTurns: true },
          cancellationRpcTimeoutMilliseconds,
        );
        if (read?.thread?.id !== threadId || !Array.isArray(read.thread.turns)) {
          throw new GenesisError(
            'CODEX_APP_SERVER_TURN_CANCELLATION_UNPROVEN',
            'Genesis could not read the exact resumed thread while proving turn cancellation.',
            { expectedThreadId: threadId, observedThreadId: read?.thread?.id || null },
          );
        }
        for (const turn of read.thread.turns) {
          if (
            typeof turn?.id === 'string'
            && turn.id
            && !turnStartBaselineIds.has(turn.id)
          ) {
            cancellationTurnIds.add(turn.id);
            if (terminalStatus(turn)) cancellationTerminalTurnIds.add(turn.id);
          }
        }
        if (
          cancellationTurnIds.size === 0
          && cancellationExplicitStartRejection
        ) return true;
        if (
          cancellationTurnIds.size > 0
          && [...cancellationTurnIds].every((turnId) => (
            cancellationTerminalTurnIds.has(turnId)
          ))
        ) return true;
      } catch {
        try {
          await reconnectCancellationConnection();
          interrupted.clear();
        } catch {
          // The shared server may be temporarily unavailable. Retain the
          // run/control capability and keep retrying exact reconciliation.
        }
      }
      await cancellationDelay();
    }
  }

  async function cancelTurnAndFail(error, {
    explicitStartRejection = false,
    responseTurn = null,
    turnStartPromise = null,
  } = {}) {
    if (explicitStartRejection) cancellationExplicitStartRejection = true;
    observeLateTurnStart(turnStartPromise);
    if (typeof state.turnId === 'string' && state.turnId) {
      cancellationTurnIds.add(state.turnId);
    }
    if (typeof responseTurn?.id === 'string' && responseTurn.id) {
      cancellationTurnIds.add(responseTurn.id);
      if (terminalStatus(responseTurn)) cancellationTerminalTurnIds.add(responseTurn.id);
    }
    if (completed) return cancellation;
    terminalFailure ||= error;
    if (cancellation) return cancellation;
    const threadId = state.threadId;
    setState(state.turnId ? 'cancelling' : 'cancelling-start');
    cancellation = (async () => {
      await proveCancellation(threadId);
      if (!completed) failTurn(terminalFailure);
    })();
    return cancellation;
  }

  async function reconcileTurnStartFailure({
    error,
    turnResult = null,
    turnStartPromise,
  }) {
    let observedResult = turnResult;
    let explicitStartRejection = error?.code === 'CODEX_APP_SERVER_REQUEST_FAILED';
    if (error?.code === 'CODEX_APP_SERVER_TIMEOUT' && observedResult === null) {
      setState('cancelling-start');
      try {
        observedResult = await boundedAppServerOperation(
          'late turn/start response',
          () => turnStartPromise,
        );
      } catch (lateError) {
        explicitStartRejection = lateError?.code === 'CODEX_APP_SERVER_REQUEST_FAILED';
      }
    }
    await cancelTurnAndFail(error, {
      explicitStartRejection,
      responseTurn: observedResult?.turn || null,
      turnStartPromise,
    });
  }

  const execute = async () => {
    if (activation) await activation;
    if (!directRole || artifactDirectory) await mkdir(artifactRoot, { recursive: true });
    boundary = directRole
      ? await prepareDirectAppServerBoundary({
        directRole,
        transportMode,
        workspaceRoot,
      })
      : await prepareAtomicAppServerBoundary({
        allowedPaths,
        allowedPathPrefixes,
        denyPaths,
        gatewayAuditPath,
        mode,
        workspaceRoot,
      });
    const turnInput = `${prompt}${boundary.promptSuffix}`;
    if (boundary.conversionPlanner === true) {
      assertConversionPlannerInputWithinLimit(turnInput);
    }
    if (directRole === null) maxEventBytes = boundary.maxEventBytes;
    queueEvent({
      public: publicLifecycle(
        'CODEX_STARTED',
        `Codex candidate generation started for ${mode}.`,
      ),
    });
    const cwd = transportMode === 'standalone'
      ? directRole && !directRole.disableTools
        ? path.resolve(workspaceRoot)
        : '/workspace'
      : sharedCwd();
    if (transportMode === 'standalone') {
      await installConnection(directRole
        ? await startOwnedDirectAppServer({ boundary, directRole, workspaceRoot })
        : await startOwnedAtomicAppServer({
          persistent,
          sessionId,
          sandboxRoot: boundary.sandboxRoot,
          workspaceRoot,
        }), { cwd });
    } else await installConnection(await connectShared(false), { cwd });

    let threadResult;
    if (sessionId === null) {
      threadResult = await request('thread/start', {
        ...secureAppServerThreadParams({
          cwd,
          directRole,
          permission,
          persistent,
          transportMode,
        }),
        ...(!directRole ? { dynamicTools: atomicCandidateGatewayDynamicTools() } : {}),
      });
    } else {
      try {
        threadResult = await request('thread/resume', {
          ...secureAppServerResumeParams({
            cwd,
            directRole,
            permission,
            transportMode,
          }),
          threadId: sessionId,
        });
      } catch (error) {
        throw new GenesisError(
          'CODEX_APP_SERVER_SESSION_RESUME_FAILED',
          'Genesis could not resume the exact prior Codex thread identity and will not silently replace it. Legacy codex exec thread ids are attempted directly and must be accepted by this app-server.',
          { sessionId, cause: error.code || error.message },
        );
      }
    }
    const threadId = threadResult?.thread?.id;
    if (!isCodexThreadId(threadId)) {
      throw new GenesisError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server did not return a thread identity.',
      );
    }
    if (sessionId !== null && threadId !== sessionId) {
      throw new GenesisError(
        'CODEX_APP_SERVER_SESSION_RESUME_FAILED',
        'Genesis refused a resumed Codex thread whose identity differs from the exact prior thread.',
        { expectedThreadId: sessionId, observedThreadId: threadId },
      );
    }
    if (
      (state.threadId !== null && state.threadId !== threadId)
      || (provisionalThreadId !== null && provisionalThreadId !== threadId)
    ) {
      const notifiedThreadId = provisionalThreadId || state.threadId;
      // The response identifies the thread actually created/resumed by this
      // request. Retain it for exact cleanup even while rejecting the
      // conflicting notification identity.
      setState(state.status, { threadId });
      throw new GenesisError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server thread/start response differs from its exact thread notification.',
        { expectedThreadId: notifiedThreadId, observedThreadId: threadId },
      );
    }
    threadAdopted = true;
    lifecycleGeneration = connectionGeneration;
    queueEvent({
      public: codexAppServerProgressEvent({
        method: 'thread/started',
        params: { thread: { id: threadId } },
      }, { mode, phase, runId }),
    });
    if (sessionId !== null) {
      const beforeStart = await request('thread/read', {
        threadId,
        includeTurns: true,
      });
      if (beforeStart?.thread?.id !== threadId || !Array.isArray(beforeStart.thread.turns)) {
        throw new GenesisError(
          'CODEX_APP_SERVER_PROTOCOL_INVALID',
          'Codex app-server could not snapshot the exact resumed thread before starting a turn.',
          { expectedThreadId: threadId, observedThreadId: beforeStart?.thread?.id || null },
        );
      }
      for (const turn of beforeStart.thread.turns) {
        if (typeof turn?.id === 'string' && turn.id) turnStartBaselineIds.add(turn.id);
      }
    }
    setState('starting-turn', { threadId });
    const turnStartParams = secureAppServerTurnParams({
      cwd,
      directRole,
      outputSchema: boundary.outputSchema,
      permission,
      prompt: turnInput,
      threadId,
      transportMode,
    });
    const turnStartConnection = connection;
    const turnStartGeneration = connectionGeneration;
    turnDispatched = true;
    let turnStartPromise;
    try {
      turnStartPromise = Promise.resolve(
        turnStartConnection.request('turn/start', turnStartParams),
      );
    } catch (error) {
      turnStartPromise = Promise.reject(error);
    }
    const turnFailure = turnCompletion.promise.then(
      () => new Promise(() => {}),
      (error) => Promise.reject(error),
    );
    let turnResult;
    try {
      turnResult = await Promise.race([
        boundedAppServerOperation(
          'turn/start',
          () => turnStartPromise,
        ),
        turnFailure,
      ]);
    } catch (error) {
      if (!(completed && terminalFailure === error)) {
        await reconcileTurnStartFailure({
          error,
          turnStartPromise,
        });
      }
      throw error;
    }
    if (
      connectionGeneration !== turnStartGeneration
      || connection !== turnStartConnection
    ) {
      const error = new GenesisError(
        'CODEX_APP_SERVER_TURN_START_UNRECONCILED',
        'The exact app-server connection changed while Genesis started its turn.',
        { threadId, turnStartGeneration, observedGeneration: connectionGeneration },
      );
      await reconcileTurnStartFailure({
        error,
        turnResult,
        turnStartPromise,
      });
      throw error;
    }
    const turnId = turnResult?.turn?.id;
    if (!isCodexThreadId(turnId)) {
      const error = new GenesisError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server did not return a turn identity.',
      );
      await reconcileTurnStartFailure({ error, turnResult, turnStartPromise });
      throw error;
    }
    if (state.turnId !== null && state.turnId !== turnId) {
      const error = new GenesisError(
        'CODEX_APP_SERVER_PROTOCOL_INVALID',
        'Codex app-server turn/start response differs from its exact turn notification.',
        { expectedTurnId: state.turnId, observedTurnId: turnId },
      );
      await reconcileTurnStartFailure({ error, turnResult, turnStartPromise });
      throw error;
    }
    if (!completed) {
      if (state.status !== 'starting-turn' || state.threadId !== threadId) {
        const error = new GenesisError(
          'CODEX_APP_SERVER_PROTOCOL_INVALID',
          'The Genesis turn changed before turn/start was accepted.',
          { threadId, observed: { ...state } },
        );
        await reconcileTurnStartFailure({ error, turnResult, turnStartPromise });
        throw error;
      }
      if (terminalStatus(turnResult.turn)) completeTurn(turnResult.turn);
      else setState('active', { turnId });
    }
    startModelDeadline();
    const turn = await turnCompletion.promise;
    clearTimeout(deadlineTimer);
    deadlineTimer = null;
    if (turn?.status === 'interrupted') {
      throw new GenesisError(
        'PROCESS_CANCELLED',
        'Codex app-server turn was interrupted.',
        { turnId },
      );
    }
    if (turn?.status !== 'completed') {
      const message = turn?.error?.message || 'Codex app-server turn failed.';
      const contextExceeded = JSON.stringify(turn?.error || {})
        .toLowerCase()
        .includes('contextwindowexceeded');
      throw new GenesisError(
        contextExceeded
          ? 'CODEX_CONTEXT_EXHAUSTED'
          : directRole?.failureCode || 'CODEX_EXEC_FAILED',
        message,
        { status: turn?.status || null, turnId },
      );
    }
    await emitQueue;
    const source = finalEnvelopeSource([...completedItems.values()]);
    let envelope;
    try {
      envelope = JSON.parse(source);
    } catch (error) {
      throw new GenesisError(
        directRole?.resultInvalidCode || 'CODEX_RESULT_INVALID',
        'Codex app-server final report is malformed JSON.',
        { cause: error.message },
      );
    }
    if (directRole) {
      await writeFile(directRole.resultPath, Buffer.from(`${source}\n`, 'utf8'), {
        mode: 0o600,
      });
    } else if (artifactDirectory) {
      await writeFile(reportPath, Buffer.from(`${source}\n`, 'utf8'), {
        flag: 'wx',
        mode: 0o600,
      });
    }
    const validated = directRole
      ? envelope
      : await validateAndApplyAtomicEnvelope(
        envelope,
        mode,
        boundary.applyOperations,
        {
          allowBlockedProposalOperations: boundary.allowBlockedProposalOperations,
        },
      );
    if (!validated || typeof validated !== 'object' || Array.isArray(validated)) {
      throw new GenesisError(
        directRole?.resultInvalidCode || 'CODEX_RESULT_INVALID',
        'Codex app-server returned a non-object schema result.',
      );
    }
    Object.defineProperty(validated, 'runner', {
      configurable: false,
      enumerable: false,
      writable: false,
      value: Object.freeze({
        ...evidence(),
        isolation: boundary.isolation || 'controller-dynamic-tools-and-envelope-v1',
        ...(directRole ? { sessionTransport: 'app-server' } : {}),
      }),
    });
    setState('completed');
    queueEvent({
      public: publicLifecycle(
        'CODEX_COMPLETED',
        `Codex candidate generation completed for ${mode}.`,
      ),
    });
    await emitQueue;
    return validated;
  };

  const result = execute()
    .catch(async (error) => {
      if (!['interrupted', 'failed'].includes(state.status)) setState('failed');
      queueEvent({
        public: publicLifecycle(
          'CODEX_FAILED',
          `Codex candidate generation failed for ${mode}.`,
          { diagnostic: error.code || error.message },
        ),
      });
      await emitQueue.catch(() => {});
      throw runnerFailure(error, evidence());
    })
    .finally(async () => {
      closing = true;
      if (deadlineTimer) clearTimeout(deadlineTimer);
      let cleanupFailure = null;
      unsubscribe?.();
      unsubscribeDisconnect?.();
      connection?.setRequestHandler(null);
      try {
        await closeConnection(connection);
      } catch (error) {
        cleanupFailure ||= error;
      }
      try {
        await disposeBoundary();
      } catch (error) {
        cleanupFailure ||= error;
      }
      if (cleanupFailure) throw cleanupFailure;
    });

  return Object.freeze({
    runId,
    phase,
    get state() {
      return state;
    },
    onState(listener) {
      if (typeof listener !== 'function') {
        throw new GenesisError(
          'CODEX_APP_SERVER_REQUEST_INVALID',
          'Genesis active-run state subscriber must be a function.',
        );
      }
      stateSubscribers.add(listener);
      notifyStateSubscriber(listener);
      return () => stateSubscribers.delete(listener);
    },
    result,
    async steer(text) {
      const message = exactAppServerText(text, 'Genesis sway input');
      if (Buffer.byteLength(message, 'utf8') > MAX_CODEX_APP_SERVER_STEER_BYTES || !state.steerable) {
        throw new GenesisError(
          'CODEX_APP_SERVER_NOT_STEERABLE',
          'No active steerable Genesis turn exists.',
          { ...state },
        );
      }
      const expectedState = state;
      const expectedGeneration = connectionGeneration;
      const expectedThreadId = state.threadId;
      const expectedTurnId = state.turnId;
      let accepted;
      try {
        accepted = await request('turn/steer', {
          threadId: state.threadId,
          expectedTurnId,
          input: [{ type: 'text', text: message }],
        });
      } catch (error) {
        if (error.code === 'CODEX_APP_SERVER_TIMEOUT') {
          await cancelTurnAndFail(error);
          throw error;
        }
        const rejected = new GenesisError(
          'CODEX_APP_SERVER_NOT_STEERABLE',
          'Codex app-server no longer has that exact active steerable turn.',
          { expectedTurnId, cause: error.code || error.message },
        );
        if (error.code !== 'CODEX_APP_SERVER_REQUEST_FAILED' && !completed) {
          await cancelTurnAndFail(rejected);
        }
        throw rejected;
      }
      if (
        accepted?.turnId !== expectedTurnId
        || connectionGeneration !== expectedGeneration
        || state !== expectedState
        || state.status !== 'active'
        || state.steerable !== true
        || state.threadId !== expectedThreadId
        || state.turnId !== expectedTurnId
      ) {
        const error = new GenesisError(
          'CODEX_APP_SERVER_NOT_STEERABLE',
          'Codex app-server did not accept the sway for the exact active turn.',
          { expectedTurnId, acceptedTurnId: accepted?.turnId || null },
        );
        if (!completed && state === expectedState) await cancelTurnAndFail(error);
        throw error;
      }
      queueEvent({
        public: publicLifecycle(
          'CODEX_STEER_ACCEPTED',
          'Genesis forwarded user guidance to the active Codex turn.',
          { threadId: expectedThreadId, turnId: expectedTurnId },
        ),
      });
      return Object.freeze({ runId, phase, threadId: expectedThreadId, turnId: expectedTurnId });
    },
    async interrupt() {
      if (!state.steerable) {
        throw new GenesisError(
          'CODEX_APP_SERVER_NOT_INTERRUPTIBLE',
          'No active Genesis turn exists to interrupt.',
          { ...state },
        );
      }
      const threadId = state.threadId;
      const turnId = state.turnId;
      const expectedGeneration = connectionGeneration;
      const interruptingState = setState('interrupting');
      try {
        await request('turn/interrupt', { threadId, turnId });
      } catch (error) {
        if (error.code === 'CODEX_APP_SERVER_TIMEOUT') {
          await cancelTurnAndFail(error);
          throw error;
        }
        const safeRejection = error.code === 'CODEX_APP_SERVER_REQUEST_FAILED'
          && !completed
          && connectionGeneration === expectedGeneration
          && state === interruptingState
          && state.threadId === threadId
          && state.turnId === turnId;
        if (safeRejection) {
          setState('active');
          throw new GenesisError(
            'CODEX_APP_SERVER_NOT_INTERRUPTIBLE',
            'Codex app-server rejected interruption of that exact active turn.',
            { threadId, turnId, cause: error.code || error.message },
          );
        }
        const uncertain = new GenesisError(
          'CODEX_APP_SERVER_INTERRUPT_UNCERTAIN',
          'Genesis could not prove whether interruption reached the exact active turn.',
          { threadId, turnId, cause: error.code || error.message },
        );
        await cancelTurnAndFail(uncertain);
        throw uncertain;
      }
      const exactTerminalInterruption = (
        completed
        && connectionGeneration === expectedGeneration
        && state.threadId === threadId
        && terminalTurn?.id === turnId
        && terminalTurn.status === 'interrupted'
      );
      if (exactTerminalInterruption) {
        return Object.freeze({ runId, phase, threadId, turnId });
      }
      if (
        connectionGeneration !== expectedGeneration
        || state !== interruptingState
        || state.status !== 'interrupting'
        || state.steerable !== false
        || state.threadId !== threadId
        || state.turnId !== turnId
      ) {
        const changed = new GenesisError(
          'CODEX_APP_SERVER_NOT_INTERRUPTIBLE',
          'The active Genesis turn changed while interruption was being accepted.',
          { threadId, turnId, observed: { ...state } },
        );
        if (!completed) await cancelTurnAndFail(changed);
        throw changed;
      }
      return Object.freeze({ runId, phase, threadId, turnId });
    },
  });
}

/**
 * Starts one schema-constrained direct role on the shared live-turn state
 * machine. No-tool roles receive neither dynamic nor native tools and no
 * workspace roots. Tool roles receive only their isolated candidate root.
 */
export function startDirectCodexAppServerRun({
  activation = null,
  appServer,
  disableTools,
  disabledCapabilities,
  enabledCapabilities = [],
  failureCode,
  maxJsonlBytes,
  maxMilliseconds,
  mode,
  model,
  onEvent,
  outputSchema,
  persistent = false,
  phase = mode,
  prompt,
  resultInvalidCode,
  resultPath,
  roleStateDirectory,
  runId,
  sessionId = null,
  workspaceRoot,
} = {}) {
  return startCodexAppServerRun({
    activation,
    appServer,
    workspaceRoot,
    prompt,
    mode,
    phase,
    runId,
    onEvent,
    persistent,
    sessionId,
    directRole: {
      disableTools,
      disabledCapabilities,
      enabledCapabilities,
      failureCode,
      maxJsonlBytes,
      maxMilliseconds,
      model,
      outputSchema,
      resultInvalidCode,
      resultPath,
      roleStateDirectory,
    },
  });
}

export async function appServerCodexRunner(request) {
  return startCodexAppServerRun(request).result;
}

export async function invokeRunner(runner, request) {
  const selected = runner || isolatedCodexRunner;
  const report = await selected(request);
  return validateRunnerReport(report, request.mode);
}
