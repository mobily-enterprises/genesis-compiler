import path from 'node:path';

import { initializeBlueprintFile } from './blueprint-install.js';
import { checkProgramTree } from './check.js';
import { convert } from './convert.js';
import { GenesisError } from './errors.js';
import { authorProgramProject } from './program-authoring.js';
import { realizeProject } from './simple-realization-project.js';
import { listBuiltinStackPieces } from './stack-catalog.js';
import { synchronize } from './sync.js';
import { updateProject } from './update.js';

const MODE = 'NEXT_PROJECT';

function requestInvalid(message, details = undefined) {
  throw new GenesisError('NEXT_REQUEST_INVALID', message, details);
}

function normalizeRequest(options = {}) {
  const {
    deslopRunner = null,
    onEvent = null,
    projectRoot,
    resolveFrom = null,
    runner = null,
    runnerForOperation = null,
  } = options;
  if (
    typeof projectRoot !== 'string'
    || !projectRoot
    || ![null, 'blueprint', 'program'].includes(resolveFrom)
    || (deslopRunner !== null && typeof deslopRunner !== 'function')
    || (runner !== null && typeof runner !== 'function')
    || (runnerForOperation !== null && typeof runnerForOperation !== 'function')
    || (runner !== null && runnerForOperation !== null)
    || (onEvent !== null && typeof onEvent !== 'function')
  ) {
    requestInvalid('Next requires one project and, only for an authority conflict, one valid resolution.');
  }
  return Object.freeze({
    deslopRunner,
    onEvent,
    projectRoot: path.resolve(projectRoot),
    resolveFrom,
    runner,
    runnerForOperation,
  });
}

function sameArgv(actual, expected) {
  return Array.isArray(actual)
    && actual.length === expected.length
    && actual.every((value, index) => value === expected[index]);
}

function assertOperation(operation, id, argv) {
  if (
    operation?.id !== id
    || !sameArgv(operation.argv, argv)
    || typeof operation.reviewRequired !== 'boolean'
  ) {
    throw new GenesisError(
      'NEXT_STATE_INVALID',
      'Check returned an unsupported or malformed next operation.',
      { expected: { id, argv }, observed: operation },
    );
  }
}

function resultEnvelope({
  result = null,
  status,
  transition = null,
  update,
}) {
  return {
    status,
    mode: MODE,
    transition,
    update,
    result,
  };
}

function blockedResult(update) {
  return resultEnvelope({
    status: 'blocked',
    update,
  });
}

function unchangedResult(update) {
  return resultEnvelope({
    status: 'unchanged',
    update,
  });
}

async function executeOperation(request, operation) {
  switch (operation?.id) {
    case 'initialize-blueprint':
      assertOperation(operation, operation.id, ['genesis', 'blueprint', 'init']);
      return initializeBlueprintFile({
        onEvent: request.onEvent,
        projectRoot: request.projectRoot,
        write: true,
      });
    case 'propose-conversion':
      assertOperation(operation, operation.id, ['genesis', 'convert']);
      return convert({
        deslopRunner: request.deslopRunner,
        onEvent: request.onEvent,
        paths: [],
        projectRoot: request.projectRoot,
        runner: request.runner,
        write: false,
      });
    case 'install-conversion':
      assertOperation(operation, operation.id, ['genesis', 'convert', '--write']);
      return convert({
        deslopRunner: request.deslopRunner,
        onEvent: request.onEvent,
        paths: [],
        projectRoot: request.projectRoot,
        runner: request.runner,
        write: true,
      });
    case 'resume-conversion':
      assertOperation(operation, operation.id, ['genesis', 'convert', '--resume']);
      return convert({
        deslopRunner: request.deslopRunner,
        onEvent: request.onEvent,
        paths: [],
        projectRoot: request.projectRoot,
        resume: true,
        runner: request.runner,
        write: true,
      });
    case 'abort-conversion':
      assertOperation(operation, operation.id, ['genesis', 'convert', '--abort']);
      return convert({
        abort: true,
        onEvent: request.onEvent,
        paths: [],
        projectRoot: request.projectRoot,
      });
    case 'propose-program':
      assertOperation(operation, operation.id, ['genesis', 'program']);
      return authorProgramProject({
        onEvent: request.onEvent,
        projectRoot: request.projectRoot,
        runner: request.runner,
        write: false,
      });
    case 'install-program':
      assertOperation(operation, operation.id, ['genesis', 'program', '--write']);
      return authorProgramProject({
        onEvent: request.onEvent,
        projectRoot: request.projectRoot,
        write: true,
      });
    case 'abort-program':
      assertOperation(operation, operation.id, ['genesis', 'program', '--abort']);
      return authorProgramProject({
        abort: true,
        onEvent: request.onEvent,
        projectRoot: request.projectRoot,
      });
    case 'propose-blueprint':
      assertOperation(operation, operation.id, ['genesis', 'update']);
      return updateProject({
        onEvent: request.onEvent,
        projectRoot: request.projectRoot,
        runner: request.runner,
      });
    case 'propose-update-from-blueprint':
      assertOperation(operation, operation.id, [
        'genesis',
        'update',
        '--resolve-from',
        'blueprint',
      ]);
      return updateProject({
        onEvent: request.onEvent,
        projectRoot: request.projectRoot,
        resolveFrom: 'blueprint',
        runner: request.runner,
      });
    case 'propose-update-from-program':
      assertOperation(operation, operation.id, [
        'genesis',
        'update',
        '--resolve-from',
        'program',
      ]);
      return updateProject({
        onEvent: request.onEvent,
        projectRoot: request.projectRoot,
        resolveFrom: 'program',
        runner: request.runner,
      });
    case 'install-update':
      assertOperation(operation, operation.id, ['genesis', 'update', '--write']);
      return updateProject({
        onEvent: request.onEvent,
        projectRoot: request.projectRoot,
        write: true,
      });
    case 'abort-update':
      assertOperation(operation, operation.id, ['genesis', 'update', '--abort']);
      return updateProject({
        abort: true,
        onEvent: request.onEvent,
        projectRoot: request.projectRoot,
      });
    case 'select-stack':
      assertOperation(operation, operation.id, ['genesis', 'stack', 'list']);
      return {
        status: 'ok',
        mode: 'LIST_STACK_PIECES',
        pieces: await listBuiltinStackPieces(),
      };
    case 'propose-machine':
      assertOperation(operation, operation.id, ['genesis', 'realize']);
      return realizeProject({
        deslopRunner: request.deslopRunner,
        onEvent: request.onEvent,
        programPaths: [],
        projectRoot: request.projectRoot,
        runner: request.runner,
        write: false,
      });
    case 'install-machine':
      assertOperation(operation, operation.id, ['genesis', 'realize', '--write']);
      return realizeProject({
        deslopRunner: request.deslopRunner,
        onEvent: request.onEvent,
        programPaths: [],
        projectRoot: request.projectRoot,
        write: true,
      });
    case 'abort-machine':
      assertOperation(operation, operation.id, ['genesis', 'realize', '--abort']);
      return realizeProject({
        abort: true,
        onEvent: request.onEvent,
        programPaths: [],
        projectRoot: request.projectRoot,
      });
    case 'synchronize-machine': {
      if (
        !Array.isArray(operation.argv)
        || operation.argv.length !== 3
        || operation.argv[0] !== 'genesis'
        || operation.argv[1] !== 'sync'
        || typeof operation.argv[2] !== 'string'
        || !operation.argv[2]
      ) {
        throw new GenesisError(
          'NEXT_STATE_INVALID',
          'Check returned a malformed Machine synchronization operation.',
          { observed: operation },
        );
      }
      return synchronize({
        compilationHints: [],
        deslopRunner: request.deslopRunner,
        inputPath: operation.argv[2],
        onEvent: request.onEvent,
        operation: 'sync',
        projectRoot: request.projectRoot,
        runner: request.runner,
        write: true,
      });
    }
    case 'repair-generated-state':
      assertOperation(operation, operation.id, ['genesis', 'check', '--write']);
      return checkProgramTree({
        projectRoot: request.projectRoot,
        requireRealized: false,
        writeProjections: true,
      });
    default:
      throw new GenesisError(
        'NEXT_STATE_INVALID',
        'Check returned an unknown next operation.',
        { observed: operation },
      );
  }
}

async function executeSelectedOperation(request, operation) {
  if (request.runnerForOperation === null) {
    return executeOperation(request, operation);
  }
  const runner = await request.runnerForOperation(operation);
  if (runner !== null && runner !== undefined && typeof runner !== 'function') {
    throw new GenesisError(
      'NEXT_REQUEST_INVALID',
      'The current-operation runner selector returned an invalid runner.',
      { operation: operation?.id || null },
    );
  }
  return executeOperation({ ...request, runner: runner || null }, operation);
}

function selectedDecisionOperation(update, direction) {
  const choice = update.choices.find((candidate) => (
    candidate?.direction === direction
  ));
  if (!choice?.operation) {
    throw new GenesisError(
      'NEXT_STATE_INVALID',
      'Check did not return the selected Blueprint/Program conflict choice.',
      { direction, choices: update.choices },
    );
  }
  return choice.operation;
}

/**
 * Recomputes the current public project state, executes at most one existing
 * transition, and stops without deriving or executing a follow-up action.
 */
export async function nextProject(options = {}) {
  const request = normalizeRequest(options);
  const checked = await checkProgramTree({
    projectRoot: request.projectRoot,
    requireRealized: false,
    writeProjections: false,
  });
  const { update } = checked;
  if (!update || update.schemaVersion !== 1) {
    throw new GenesisError(
      'NEXT_STATE_INVALID',
      'Check did not return a supported project update state.',
    );
  }

  if (update.outcome === 'decision') {
    if (request.resolveFrom === null) return blockedResult(update);
    const transition = selectedDecisionOperation(update, request.resolveFrom);
    const result = await executeSelectedOperation(request, transition);
    return resultEnvelope({
      status: result.status,
      transition,
      update,
      result,
    });
  }

  if (request.resolveFrom !== null) {
    requestInvalid('--resolve-from is only valid for a current Blueprint/Program conflict.', {
      outcome: update.outcome,
    });
  }
  if (update.outcome === 'blocked') return blockedResult(update);
  if (update.outcome === 'done') return unchangedResult(update);
  if (update.outcome !== 'command' || !update.nextAction?.operation) {
    throw new GenesisError(
      'NEXT_STATE_INVALID',
      'Check returned no executable operation for a command outcome.',
      { outcome: update.outcome, nextAction: update.nextAction },
    );
  }

  const transition = update.nextAction.operation;
  const result = await executeSelectedOperation(request, transition);
  return resultEnvelope({
    status: result.status,
    transition,
    update,
    result,
  });
}
