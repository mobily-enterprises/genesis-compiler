import path from 'node:path';

import { isCodexThreadId } from './codex-identities.js';
import { GenesisError } from './errors.js';

const INPUT_IDENTITY = /^sha256:[0-9a-f]{64}$/u;
const MODES = new Set(['AUTHOR_PROGRAM', 'REALIZE_PROJECT']);

function invalid(message, details = undefined) {
  throw new GenesisError('PROMPT_RUNNER_INVALID', message, details);
}

function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid(`${label} must be an object.`);
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (
    actual.length !== wanted.length
    || actual.some((key, index) => key !== wanted[index])
  ) invalid(`${label} has an invalid field set.`, { actual, expected: wanted });
}

function absoluteFile(workspaceRoot, value, label) {
  if (typeof value !== 'string' || !value) invalid(`${label} must be a file path.`);
  return path.isAbsolute(value)
    ? path.resolve(value)
    : path.resolve(workspaceRoot, value);
}

function promptHandoff(request) {
  if (
    !request
    || typeof request !== 'object'
    || Array.isArray(request)
    || typeof request.workspaceRoot !== 'string'
    || !path.isAbsolute(request.workspaceRoot)
    || typeof request.prompt !== 'string'
    || !request.prompt
    || !MODES.has(request.mode)
    || !Number.isSafeInteger(request.turn)
    || request.turn < 1
    || (request.sessionId !== null && !isCodexThreadId(request.sessionId))
    || !INPUT_IDENTITY.test(request.inputIdentity || '')
  ) invalid('Genesis supplied a malformed prompt-runner handoff.');

  const availableBounds = request.availableBounds;
  if (
    !availableBounds
    || typeof availableBounds !== 'object'
    || Array.isArray(availableBounds)
    || Object.values(availableBounds).some((value) => (
      !Number.isSafeInteger(value) || value < 0
    ))
  ) invalid('Genesis supplied malformed built-in-runner bounds.');
  exactKeys(
    availableBounds,
    ['jsonlBytes', 'modelMilliseconds'],
    'Built-in-runner bounds',
  );

  return Object.freeze({
    workspaceRoot: path.resolve(request.workspaceRoot),
    prompt: request.prompt,
    mode: request.mode,
    outputSchemaPath: absoluteFile(
      request.workspaceRoot,
      request.outputSchemaPath,
      'Output schema path',
    ),
    resultPath: absoluteFile(request.workspaceRoot, request.resultPath, 'Result path'),
    turn: request.turn,
    sessionId: request.sessionId,
    inputIdentity: request.inputIdentity,
    // These describe the remaining bounds used by Genesis's built-in direct
    // runner. An injected framework owns its own execution policy.
    availableBounds: Object.freeze({ ...availableBounds }),
    allowedOutputPaths: Object.freeze((request.allowedOutputPaths || []).map((value) => (
      absoluteFile(request.workspaceRoot, value, 'Allowed output path')
    ))),
  });
}

/**
 * Adapts a framework-owned prompt executor to Genesis's Program/realization
 * runner callback. The handler must complete the turn before resolving;
 * Genesis then validates its structured result and candidate workspace.
 */
export function definePromptRunner(handler) {
  if (typeof handler !== 'function') {
    invalid('definePromptRunner requires one handler function.');
  }
  return async function promptRunner(request) {
    const completed = await handler(promptHandoff(request));
    const keys = Object.keys(completed || {});
    exactKeys(
      completed,
      keys.includes('usage') ? ['result', 'sessionId', 'usage'] : ['result', 'sessionId'],
      'Prompt runner completion',
    );
    if (!isCodexThreadId(completed.sessionId)) {
      invalid('Prompt runner completion requires one stable sessionId.');
    }
    if (
      !completed.result
      || typeof completed.result !== 'object'
      || Array.isArray(completed.result)
    ) invalid('Prompt runner completion result must be one structured object.');
    if (
      Object.hasOwn(completed, 'usage')
      && (
        !completed.usage
        || typeof completed.usage !== 'object'
        || Array.isArray(completed.usage)
      )
    ) invalid('Prompt runner completion usage must be an object when supplied.');

    let result;
    try {
      result = structuredClone(completed.result);
    } catch (error) {
      invalid('Prompt runner completion result must be structured-cloneable.', {
        cause: error?.message || String(error),
      });
    }
    if (Object.hasOwn(completed, 'usage')) {
      await request.onEvent?.({
        type: 'genesis.codex.progress',
        code: 'CODEX_TURN_COMPLETED',
        message: `The external framework completed its ${request.mode} turn.`,
        details: {
          mode: request.mode,
          usage: structuredClone(completed.usage),
        },
      });
    }
    Object.defineProperty(result, 'runner', {
      configurable: false,
      enumerable: false,
      writable: false,
      value: Object.freeze({ sessionId: completed.sessionId }),
    });
    return result;
  };
}
