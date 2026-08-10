import { randomBytes } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import {
  access,
  appendFile,
  chmod,
  lstat,
  mkdtemp,
  mkdir,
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
  atomicCandidateGatewayToolNames,
  captureAtomicCandidateSnapshot,
  startAtomicCandidateGateway,
} from './atomic-candidate-gateway.js';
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
const PROGRAM_AUTHORING_BWRAP = '/usr/bin/bwrap';
const ROOT_ASSISTED_SUDO = '/usr/bin/sudo';
const ROOT_ASSISTED_SETPRIV = '/usr/bin/setpriv';
const UNPRIVILEGED_BWRAP_LAUNCHER = 'unprivileged-bubblewrap';
const ROOT_ASSISTED_BWRAP_LAUNCHER = 'root-assisted-bubblewrap';
const PROGRAM_AUTHORING_SANDBOX_CODE = 'PROGRAM_AUTHORING_SANDBOX_UNAVAILABLE';
const ATOMIC_COMPILER_SANDBOX_CODE = 'ATOMIC_COMPILER_SANDBOX_UNAVAILABLE';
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
  allowedPaths = [],
  allowedPathPrefixes = [],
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
      gatewayAuditPath,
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
  if (
    !envelope
    || typeof envelope !== 'object'
    || Array.isArray(envelope)
    || Object.keys(envelope).sort().join('\0') !== 'operations\0report'
    || !Array.isArray(envelope.operations)
  ) {
    await isolation.dispose();
    throw runnerFailure(new GenesisError(
      'CODEX_RESULT_INVALID',
      'Codex final atomic envelope has an invalid field set.',
    ), evidence());
  }
  let validated;
  try {
    validated = validateRunnerReport(envelope.report, mode);
    if (validated.status !== 'updated' && envelope.operations.length > 0) {
      throw new GenesisError(
        'CODEX_RESULT_INVALID',
        'A non-updated atomic compiler report cannot contain candidate operations.',
      );
    }
    await isolation.applyOperations(envelope.operations);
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
    // Root-assisted launch deliberately retains the host network. Model
    // transport needs it, and this fallback is never selected for a
    // model-only native-tool policy.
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
  command,
  commandArguments = [],
}) {
  const root = path.resolve(workspaceRoot);
  if (
    !environment
    || typeof environment !== 'object'
    || Array.isArray(environment)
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
  const authPath = path.join(os.homedir(), '.codex', 'auth.json');
  await optionalReadOnlyBind(args, authPath, '/home/genesis/.codex/auth.json');
  args.push('--ro-bind', root, '/workspace');
  for (const relative of allowedOutputPaths) {
    const output = canonicalSandboxPath(relative, 'Allowed Program-authoring output');
    args.push(
      '--bind',
      path.join(root, ...output.split('/')),
      `/workspace/${output}`,
    );
  }
  args.push('--chdir', '/workspace', '--', command, ...commandArguments);
  return args;
}

async function prepareProgramAuthoringRoleState(roleStateDirectory, workspaceRoot) {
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
  await mkdir(resolved, { recursive: true, mode: 0o700 });
  let cursor = path.parse(resolved).root;
  for (const segment of resolved.slice(cursor.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, segment);
    const segmentInfo = await lstat(cursor);
    if (segmentInfo.isSymbolicLink()) {
      throw new GenesisError(
        'PROGRAM_AUTHORING_EVIDENCE_INVALID',
        'The Program-authoring role state directory must not traverse symbolic paths.',
      );
    }
  }
  const info = await lstat(resolved);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      'The Program-authoring role state must be a private regular directory.',
      { kind: info.isSymbolicLink() ? 'symlink' : 'special' },
    );
  }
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

async function prepareAtomicCompilerRoleState({ workspaceRoot, persistent, sessionId }) {
  if (
    typeof persistent !== 'boolean'
    || (sessionId !== null && (
      typeof sessionId !== 'string'
      || !/^[a-zA-Z0-9-]{1,256}$/u.test(sessionId)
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
    await prepareProgramAuthoringRoleState(directory, root);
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
  gatewayAuditPath,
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
    const modelContext = `${JSON.stringify(synchronizationModelCapsule(fullContext), null, 2)}\n`;
    gateway = await startAtomicCandidateGateway({
      workspaceRoot: root,
      allowedPaths,
      allowedPathPrefixes,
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

export function atomicCompilerRunnerPolicy() {
  return Object.freeze({
    candidateExposure: 'controller-read-gateway-and-envelope',
    credentialExposure: 'codex-process-only',
    filesystemSandbox: 'outer-bubblewrap',
    modelLocalFileTools: false,
    modelProcessTools: false,
    networkTools: false,
    persistentRoleState: 'candidate-private',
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
      || !/^[a-zA-Z0-9-]{1,256}$/u.test(sessionId)
    ))
  ) {
    throw new GenesisError(
      'PROGRAM_AUTHORING_EVIDENCE_INVALID',
      'Program-authoring persistence or session identity is invalid.',
    );
  }
  let temporaryRoleState = null;
  const roleState = persistent || sessionId !== null
    ? await prepareProgramAuthoringRoleState(roleStateDirectory, workspaceRoot)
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

export async function invokeRunner(runner, request) {
  const selected = runner || isolatedCodexRunner;
  const report = await selected(request);
  return validateRunnerReport(report, request.mode);
}
