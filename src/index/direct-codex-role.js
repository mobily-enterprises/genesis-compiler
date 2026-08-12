import {
  access,
  mkdir,
  readFile,
  symlink,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';

import { isCodexThreadId, isGenesisRunId } from './codex-identities.js';
import { GenesisError } from './errors.js';
import { runProcess } from './process.js';
import { startDirectCodexAppServerRun } from './runner.js';

const LINUX_SETPRIV = '/usr/bin/setpriv';
export const DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS = 30 * 60 * 1000;
export const DIRECT_CODEX_REALIZATION_MAX_MILLISECONDS = 18 * 60 * 1000;
// A direct Program or Blueprint proposal may contain 1 MiB of validated source,
// while app-server reports that source incrementally and again in terminal item
// inventories.
// Keep the raw transport bounded without making a schema-valid proposal
// impossible to return.
export const DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES = 24 * 1024 * 1024;
export const DIRECT_CODEX_MAX_JSONL_BYTES = 8 * 1024 * 1024;

const MODEL_ACTION_ITEM_TYPES = new Set([
  'command_execution',
  'computer_use',
  'file_change',
  'image_generation',
  'todo_list',
  'web_search',
]);
const TOOL_CAPABILITIES = Object.freeze(['deferred_executor', 'shell_tool', 'unified_exec']);

// Program authoring needs no tools: its complete authority is in the prompt
// and its only product is schema-constrained JSON. Realization deliberately
// retains ordinary local tools because it edits and verifies a private copy.
const NO_TOOL_CAPABILITIES = Object.freeze([
  'apps',
  'artifact',
  'auth_elicitation',
  'browser_use',
  'browser_use_external',
  'browser_use_full_cdp_access',
  'code_mode',
  'code_mode_buffered_exec',
  'code_mode_host',
  'code_mode_only',
  'computer_use',
  'current_time_reminder',
  'default_mode_request_user_input',
  'deferred_executor',
  'enable_mcp_apps',
  'executor_capability_discovery',
  'goals',
  'hooks',
  'image_generation',
  'in_app_browser',
  'memories',
  'multi_agent',
  'multi_agent_v2',
  'plugins',
  'recommended_plugins',
  'remote_plugin',
  'request_permissions_tool',
  'shell_snapshot',
  'shell_tool',
  'skill_mcp_dependency_install',
  'skill_search',
  'standalone_web_search',
  'tool_call_mcp_elicitation',
  'tool_suggest',
  'unified_exec',
  'view_image',
  'workspace_dependencies',
]);

function invalid(message, details = undefined) {
  throw new GenesisError('DIRECT_CODEX_ROLE_INVALID', message, details);
}

function budgetExceeded(mode, budget, limit, observed, counts = null) {
  return new GenesisError(
    'DIRECT_CODEX_BUDGET_EXCEEDED',
    `${mode} exhausted its ${budget} budget (${observed} observed; limit ${limit}).`,
    {
      mode,
      budget,
      limit,
      observed,
      ...(counts === null ? {} : { counts }),
    },
  );
}

function isModelActionEvent(event) {
  if (event?.type !== 'item.started') return false;
  const itemType = event.item?.type;
  if (typeof itemType !== 'string' || !itemType || itemType === 'reasoning') return false;
  return MODEL_ACTION_ITEM_TYPES.has(itemType)
    || /(?:^|_)tool(?:_|$)/u.test(itemType)
    || itemType.endsWith('_call');
}

function isToolResultEvent(event) {
  return event?.type === 'item.completed'
    && isModelActionEvent({ ...event, type: 'item.started' })
    && event.item.type !== 'file_change';
}

function canonicalEventItemId(event) {
  const value = event?.item?.id ?? event?.item_id;
  return typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,256}$/u.test(value)
    ? value
    : null;
}

/**
 * Observes model activity and tool-result content while Codex's JSONL is still
 * streaming. Action counts and tool-result bytes are telemetry only; the
 * surrounding process runner independently enforces the raw JSONL bound.
 * Invalid lines are ordinary runner noise and are ignored, matching final event
 * parsing. StringDecoder keeps split multibyte JSON strings intact.
 */
export function createDirectCodexOutputMonitor({ mode } = {}) {
  if (
    typeof mode !== 'string'
    || !mode
  ) invalid('Direct Codex output monitor requires a mode.');

  const decoder = new StringDecoder('utf8');
  let pending = '';
  let observed = 0;
  let commandToolActions = 0;
  let fileChangeActions = 0;
  let toolResultBytes = 0;
  let jsonlBytes = 0;
  const startedItemIds = new Set();
  const completedItemIds = new Set();
  const inspectLine = (line) => {
    if (!line.trim()) return;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      return;
    }
    const itemId = canonicalEventItemId(event);
    const duplicateStart = itemId !== null && startedItemIds.has(itemId);
    if (isModelActionEvent(event) && !duplicateStart) {
      if (itemId !== null) startedItemIds.add(itemId);
      observed += 1;
      if (event.item.type === 'file_change') fileChangeActions += 1;
      else commandToolActions += 1;
    }
    const duplicateCompletion = itemId !== null && completedItemIds.has(itemId);
    if (isToolResultEvent(event) && !duplicateCompletion) {
      if (itemId !== null) completedItemIds.add(itemId);
      toolResultBytes += Buffer.byteLength(line, 'utf8');
    }
  };

  const drain = () => {
    let newline = pending.indexOf('\n');
    while (newline !== -1) {
      inspectLine(pending.slice(0, newline).replace(/\r$/u, ''));
      pending = pending.slice(newline + 1);
      newline = pending.indexOf('\n');
    }
  };

  return Object.freeze({
    observe(chunk) {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      jsonlBytes += bytes.length;
      pending += decoder.write(bytes);
      drain();
    },
    finish() {
      pending += decoder.end();
      drain();
      if (pending) inspectLine(pending.replace(/\r$/u, ''));
      pending = '';
      return observed;
    },
    get observed() {
      return observed;
    },
    get counts() {
      return Object.freeze({
        modelStartedActions: observed,
        commandToolActions,
        fileChangeActions,
        toolResultBytes,
        jsonlBytes,
      });
    },
  });
}

function outputCountsWithObservedBytes(outputMonitor, observedBytes = null) {
  const counts = { ...outputMonitor.counts };
  if (Number.isSafeInteger(observedBytes) && observedBytes >= 0) {
    counts.jsonlBytes = Math.max(counts.jsonlBytes, observedBytes);
  }
  return Object.freeze(counts);
}

function privateFile(root, value, label) {
  if (typeof value !== 'string' || !value) {
    invalid(`${label} must be one private file path.`);
  }
  return path.isAbsolute(value) ? path.resolve(value) : path.resolve(root, value);
}

function publishedRunHandle(value, original) {
  if (value === undefined) return original;
  if (
    !value
    || typeof value !== 'object'
    || value.runId !== original.runId
    || value.phase !== original.phase
    || typeof value.onState !== 'function'
    || typeof value.steer !== 'function'
    || typeof value.interrupt !== 'function'
    || typeof value.result?.then !== 'function'
  ) {
    invalid('Direct app-server handle publisher returned a different or malformed run handle.');
  }
  return value;
}

async function prepareRoleHome(roleStateDirectory) {
  await mkdir(roleStateDirectory, { recursive: true, mode: 0o700 });
  const sourceRoot = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const sourceAuth = path.join(sourceRoot, 'auth.json');
  const targetAuth = path.join(roleStateDirectory, 'auth.json');
  try {
    await access(sourceAuth);
    await symlink(sourceAuth, targetAuth);
  } catch (error) {
    if (!['EEXIST', 'ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
  }
}

/**
 * Runs one schema-constrained Codex turn as the invoking user. This is a
 * review/repeatability mechanism, not a hostile-code security boundary.
 */
export async function runDirectCodexRole({
  appServer = null,
  disableTools = false,
  failureCode,
  mode,
  onEvent = null,
  onRunHandle = null,
  outputSchemaPath,
  prompt,
  processRunner = runProcess,
  resultPath,
  resultInvalidCode = 'DIRECT_CODEX_RESULT_INVALID',
  roleStateDirectory,
  phase = mode,
  persistent = false,
  runId = null,
  sessionId = null,
  workspaceRoot,
  maxJsonlBytes = null,
  maxMilliseconds = null,
} = {}) {
  const millisecondsCeiling = disableTools
    ? DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS
    : DIRECT_CODEX_REALIZATION_MAX_MILLISECONDS;
  const jsonlBytesCeiling = disableTools
    ? DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES
    : DIRECT_CODEX_MAX_JSONL_BYTES;
  const millisecondsLimit = maxMilliseconds ?? millisecondsCeiling;
  const jsonlByteLimit = maxJsonlBytes ?? jsonlBytesCeiling;
  const model = disableTools ? 'gpt-5.6-sol' : 'gpt-5.5';
  const disabledCapabilities = disableTools
    ? NO_TOOL_CAPABILITIES
    : NO_TOOL_CAPABILITIES.filter((capability) => !TOOL_CAPABILITIES.includes(capability));
  const enabledCapabilities = disableTools ? [] : TOOL_CAPABILITIES;
  if (
    typeof workspaceRoot !== 'string'
    || !path.isAbsolute(workspaceRoot)
    || typeof roleStateDirectory !== 'string'
    || !path.isAbsolute(roleStateDirectory)
    || typeof prompt !== 'string'
    || !prompt
    || typeof mode !== 'string'
    || !mode
    || typeof failureCode !== 'string'
    || !failureCode
    || typeof resultInvalidCode !== 'string'
    || !resultInvalidCode
    || typeof disableTools !== 'boolean'
    || typeof processRunner !== 'function'
    || typeof persistent !== 'boolean'
    || !Number.isSafeInteger(millisecondsLimit)
    || millisecondsLimit < 1
    || millisecondsLimit > millisecondsCeiling
    || !Number.isSafeInteger(jsonlByteLimit)
    || jsonlByteLimit < 1
    || jsonlByteLimit > jsonlBytesCeiling
    || (onEvent !== null && typeof onEvent !== 'function')
    || (onRunHandle !== null && typeof onRunHandle !== 'function')
    || (appServer !== null && (
      !appServer
      || !['standalone', 'shared'].includes(appServer.mode)
    ))
    || typeof phase !== 'string'
    || !phase
    || (runId !== null && !isGenesisRunId(runId))
    || (sessionId !== null && !isCodexThreadId(sessionId))
  ) invalid('Direct Codex role invocation is malformed.');

  const root = path.resolve(workspaceRoot);
  const schema = privateFile(root, outputSchemaPath, 'Output schema path');
  const resultFile = privateFile(root, resultPath, 'Result path');
  if (appServer === null) await prepareRoleHome(path.resolve(roleStateDirectory));
  else if (appServer.mode === 'shared') {
    await mkdir(path.resolve(roleStateDirectory), { recursive: true, mode: 0o700 });
  }

  if (appServer !== null) {
    let outputSchema;
    try {
      outputSchema = JSON.parse(await readFile(schema, 'utf8'));
    } catch (error) {
      throw new GenesisError(
        resultInvalidCode,
        `${mode} output schema is not valid JSON.`,
        { cause: error.message },
      );
    }
    const activation = Promise.withResolvers();
    const handle = startDirectCodexAppServerRun({
      activation: activation.promise,
      appServer,
      disableTools,
      disabledCapabilities,
      enabledCapabilities,
      failureCode,
      maxJsonlBytes: jsonlByteLimit,
      maxMilliseconds: millisecondsLimit,
      mode,
      model,
      onEvent,
      outputSchema,
      persistent,
      phase,
      prompt,
      resultInvalidCode,
      resultPath: resultFile,
      roleStateDirectory: path.resolve(roleStateDirectory),
      ...(runId === null ? {} : { runId }),
      sessionId,
      workspaceRoot: root,
    });
    let activeHandle = handle;
    try {
      if (onRunHandle) {
        activeHandle = publishedRunHandle(await onRunHandle(handle), handle);
      }
      activation.resolve();
    } catch (error) {
      activation.reject(error);
      await handle.result.catch(() => {});
      throw error;
    }
    // A project publisher can return its controlled wrapper, but it cannot
    // replace the model result. Await both so neither endpoint cleanup nor the
    // underlying standalone/shared runner can be left live, then require the
    // wrapper to preserve the exact authoritative value by identity.
    const [authoritative, published] = await Promise.allSettled([
      handle.result,
      activeHandle.result,
    ]);
    if (authoritative.status === 'rejected') throw authoritative.reason;
    if (published.status === 'rejected') throw published.reason;
    if (published.value !== authoritative.value) {
      invalid('Direct app-server handle publisher substituted the authoritative role result.');
    }
    return authoritative.value;
  }

  const options = [
    '--model', model,
    '--config', 'model_reasoning_effort="high"',
    '--config', 'model_reasoning_summary="detailed"',
    '--config', 'hide_agent_reasoning=false',
    '--config', 'web_search="disabled"',
    '--config', 'include_apps_instructions=false',
    '--config', 'include_collaboration_mode_instructions=false',
    '--config', 'skills.include_instructions=false',
    '--config', 'orchestrator.mcp.enabled=false',
    '--strict-config',
    '--ignore-user-config',
    '--ignore-rules',
    '--skip-git-repo-check',
    '--dangerously-bypass-approvals-and-sandbox',
    '--json',
    '--output-schema', schema,
    '--output-last-message', resultFile,
  ];
  for (const capability of disabledCapabilities) {
    options.push('--disable', capability);
  }
  for (const capability of enabledCapabilities) options.push('--enable', capability);
  const args = sessionId === null
    ? ['exec', ...options, '--cd', root, '-']
    : ['exec', 'resume', ...options, sessionId, '-'];
  const invocation = process.platform === 'linux'
    ? {
      command: LINUX_SETPRIV,
      args: ['--pdeathsig', 'TERM', '--', 'codex', ...args],
    }
    : { command: 'codex', args };
  const outputMonitor = createDirectCodexOutputMonitor({ mode });
  let execution;
  try {
    execution = await processRunner(invocation.command, invocation.args, {
      cwd: root,
      env: { ...process.env, CODEX_HOME: path.resolve(roleStateDirectory) },
      input: prompt,
      maxBytes: jsonlByteLimit,
      timeout: millisecondsLimit,
      detached: process.platform !== 'win32',
      onStdoutChunk: outputMonitor.observe,
      code: failureCode,
    });
  } catch (error) {
    if (error?.code === 'DIRECT_CODEX_BUDGET_EXCEEDED') {
      if (error.details?.counts) throw error;
      throw new GenesisError(error.code, error.message, {
        ...error.details,
        counts: outputCountsWithObservedBytes(outputMonitor, error.details?.observedBytes),
      });
    }
    if (error?.code === failureCode && error.details?.timedOut === true) {
      throw budgetExceeded(
        mode,
        'modelMilliseconds',
        millisecondsLimit,
        millisecondsLimit,
        outputCountsWithObservedBytes(outputMonitor, error.details?.observedBytes),
      );
    }
    if (error?.code === failureCode && error.details?.overflow === true) {
      throw budgetExceeded(
        mode,
        'jsonlBytes',
        jsonlByteLimit,
        error.details.observedBytes ?? jsonlByteLimit + 1,
        outputCountsWithObservedBytes(outputMonitor, error.details?.observedBytes),
      );
    }
    throw error;
  }
  outputMonitor.finish();

  let observedSessionId = sessionId;
  for (const line of execution.stdout.toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event?.type === 'thread.started' && isCodexThreadId(event.thread_id)) {
      observedSessionId = event.thread_id;
    }
    if (event?.type === 'turn.completed') {
      await onEvent?.({
        type: 'genesis.codex.progress',
        code: 'CODEX_TURN_COMPLETED',
        message: `Codex completed its ${mode} turn.`,
        details: {
          mode,
          ...(event.usage && typeof event.usage === 'object' ? { usage: event.usage } : {}),
        },
      });
    }
  }

  let result;
  try {
    result = JSON.parse(await readFile(resultFile, 'utf8'));
  } catch (error) {
    throw new GenesisError(
      resultInvalidCode,
      `${mode} did not return valid schema-constrained JSON.`,
      { cause: error.message, sessionId: observedSessionId },
    );
  }
  if (result && typeof result === 'object' && !Array.isArray(result)) {
    Object.defineProperty(result, 'runner', {
      configurable: false,
      enumerable: false,
      writable: false,
      value: Object.freeze({
        sessionId: observedSessionId,
        ...outputMonitor.counts,
        jsonlBytes: execution.observedBytes ?? (
          execution.stdout.length + execution.stderr.length
        ),
      }),
    });
  }
  return result;
}

export const DIRECT_CODEX_NO_TOOL_CAPABILITIES = NO_TOOL_CAPABILITIES;

const DIRECT_APP_SERVER_PROFILES = Object.freeze({
  AUTHOR_PROGRAM: Object.freeze({
    disableTools: true,
    failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
    resultInvalidCode: 'PROGRAM_AUTHORING_RESULT_INVALID',
  }),
  RECONCILE_BLUEPRINT_FROM_PROGRAM: Object.freeze({
    disableTools: true,
    failureCode: 'BLUEPRINT_RECONCILIATION_ROLE_FAILED',
    resultInvalidCode: 'BLUEPRINT_RECONCILIATION_RESULT_INVALID',
  }),
  REALIZE_PROJECT: Object.freeze({
    disableTools: false,
    failureCode: 'REALIZATION_BUILDER_ROLE_FAILED',
    resultInvalidCode: 'REALIZATION_BUILDER_RESULT_INVALID',
  }),
  ASSESS_SHARED_MACHINE: Object.freeze({
    disableTools: false,
    failureCode: 'SHARED_MACHINE_ASSESSMENT_ROLE_FAILED',
    resultInvalidCode: 'SHARED_MACHINE_ASSESSMENT_RESULT_INVALID',
  }),
  DESLOP_MACHINE: Object.freeze({
    disableTools: false,
    failureCode: 'MACHINE_DESLOP_ROLE_FAILED',
    resultInvalidCode: 'MACHINE_DESLOP_RESULT_INVALID',
  }),
});

export function isDirectCodexAppServerMode(mode) {
  return Object.hasOwn(DIRECT_APP_SERVER_PROFILES, mode);
}

/**
 * Adapts the common direct-role callback request used by Program, Blueprint,
 * realization, and Machine Deslop controllers to one live app-server turn.
 */
export function createDirectCodexAppServerRunner({
  appServer = { mode: 'standalone' },
  onRunHandle,
} = {}, {
  runRole = runDirectCodexRole,
} = {}) {
  if (typeof onRunHandle !== 'function' || typeof runRole !== 'function') {
    invalid('Direct app-server runner requires an active-run handle publisher.');
  }
  return async function directCodexAppServerRunner(request = {}) {
    const profile = DIRECT_APP_SERVER_PROFILES[request.mode];
    if (!profile) {
      invalid('Direct app-server runner received an unsupported role mode.', {
        mode: request.mode || null,
      });
    }
    const available = request.availableBounds || {};
    return runRole({
      ...request,
      ...profile,
      appServer,
      maxJsonlBytes: available.jsonlBytes ?? request.maxJsonlBytes,
      maxMilliseconds: available.modelMilliseconds ?? request.maxMilliseconds,
      onRunHandle: (handle) => onRunHandle(handle, request),
      // Controller run identities are provenance (for example a candidate
      // hash plus an attempt). A live app-server handle always receives its
      // own Genesis control identity and never overloads that evidence value.
      runId: null,
    });
  };
}
