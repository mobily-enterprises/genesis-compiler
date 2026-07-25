import { readInstalledAsset } from './assets.js';
import { checkProgramTree } from './check.js';
import { convert } from './convert.js';
import { initialize } from './init.js';
import {
  moveModule as moveEstablishedModule,
  removeModule as removeEstablishedModule,
} from './lifecycle.js';
import { parseProgramSource } from './parser.js';
import { buildProjection } from './projection.js';
import { addStackPieces } from './stack-add.js';
import { listBuiltinStackPieces } from './stack-catalog.js';
import { resolveTechnologyStack } from './stack-resolution.js';
import { seedTechnologyStack } from './stack-seed.js';
import { initializeStackFile } from './stack-install.js';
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

export function addStack({
  onEvent,
  pieces,
  projectRoot,
  write = true,
}) {
  return addStackPieces({
    onEvent,
    pieces,
    projectRoot,
    write,
  });
}

export function listStackPieces() {
  return listBuiltinStackPieces();
}

export function initializeStack({
  onEvent,
  projectRoot,
  write = true,
}) {
  return initializeStackFile({
    onEvent,
    projectRoot,
    write,
  });
}

export function seedStack({
  abort = false,
  onEvent,
  pieces = [],
  projectRoot,
  resume = false,
  runner,
  write = true,
}) {
  return seedTechnologyStack({
    abort,
    onEvent,
    pieces,
    projectRoot,
    resume,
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
  abort = false,
  onEvent,
  paths = [],
  projectRoot,
  resume = false,
  runner,
  write = false,
}) {
  return convert({
    abort,
    onEvent,
    paths,
    projectRoot,
    resume,
    runner,
    write,
  });
}

export function moveModule({
  destinationProgramPath,
  inputPath,
  projectRoot,
  write = true,
}) {
  return moveEstablishedModule({
    destinationProgramPath,
    inputPath,
    projectRoot,
    write,
  });
}

export function removeModule({
  inputPath,
  projectRoot,
  write = false,
}) {
  return removeEstablishedModule({
    inputPath,
    projectRoot,
    write,
  });
}
