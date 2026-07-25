import { readInstalledAsset } from './assets.js';
import { checkProgramTree } from './check.js';
import { convert } from './convert.js';
import { initialize } from './init.js';
import { parseProgramSource } from './parser.js';
import { buildProjection } from './projection.js';
import { resolveTechnologyStack } from './stack-resolution.js';
import { status, synchronize, synchronizeChanged } from './sync.js';

export function parseProgram(programSource, { programPath = 'genesis/unknown.js.md' } = {}) {
  return parseProgramSource(programSource, { programPath });
}

export function buildProgramProjection({ parsedProgram, programPath, programSource }) {
  return buildProjection({ parsedProgram, programPath, programSource });
}

export function readProgramAuthorPrompt() {
  return readInstalledAsset('programAuthor');
}

export function readAgentPrompt() {
  return readInstalledAsset('agent');
}

export function resolveStack({
  onEvent,
  projectRoot,
  runner,
  write = true,
}) {
  return resolveTechnologyStack({
    force: true,
    onEvent,
    operation: 'resolve',
    projectRoot,
    runner,
    write,
  });
}

export function initializeProject({
  abort = false,
  initializerRunner,
  onEvent,
  projectRoot,
  resume = false,
  reviewerRunner,
  runner,
  verifier,
  write = true,
}) {
  return initialize({
    abort,
    initializerRunner,
    onEvent,
    projectRoot,
    resume,
    reviewerRunner,
    runner,
    verifier,
    write,
  });
}

export function synchronizeFile({
  base,
  dependencyChanged = false,
  inputPath,
  onEvent,
  operation = 'sync',
  projectRoot,
  runner,
  write = true,
}) {
  return synchronize({
    base,
    dependencyChanged,
    inputPath,
    onEvent,
    operation,
    projectRoot,
    runner,
    write,
  });
}

export function syncChanged({
  base,
  onEvent,
  projectRoot,
  runner,
  write = true,
}) {
  return synchronizeChanged({ base, onEvent, projectRoot, runner, write });
}

export function statusFile({ base, inputPath, projectRoot }) {
  return status({ base, inputPath, projectRoot });
}

export function checkProgram({ projectRoot }) {
  return checkProgramTree({ projectRoot });
}

export function convertProject({
  onEvent,
  paths = [],
  projectRoot,
  resume = false,
  runner,
  write = false,
}) {
  return convert({
    onEvent,
    paths,
    projectRoot,
    resume,
    runner,
    write,
  });
}
