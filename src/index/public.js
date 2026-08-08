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
import { rebind } from './rebind.js';
import { addStackPieces } from './stack-add.js';
import { listBuiltinStackPieces } from './stack-catalog.js';
import { materializeStackIntent } from './stack-intent.js';
import { resolveTechnologyStack } from './stack-resolution.js';
import { resolveRealizationInput } from './resolver.js';
import { seedTechnologyStack } from './stack-seed.js';
import { initializeStackFile } from './stack-install.js';
import { status, synchronize, synchronizeChanged } from './sync.js';

export function parseProgram(programSource, { programPath = 'genesis/unknown.js.md' } = {}) {
  return parseProgramSource(programSource, { programPath });
}

export function buildProgramProjection({
  parsedProgram,
  programPath,
  programSource,
  realization,
}) {
  return buildProjection({
    parsedProgram,
    programPath,
    programSource,
    realization,
  });
}

export async function inspectRealization({ inputPath, projectRoot }) {
  const resolved = await resolveRealizationInput({
    inputPath,
    projectRoot,
  });
  return {
    status: 'resolved',
    selectedPath: resolved.selectedPath,
    role: resolved.role,
    programFile: resolved.pair.programPath,
    environment: resolved.environment,
    primary: resolved.pair.implementationPath,
    auxiliaries: resolved.pair.auxiliaryPaths,
    targetAdapter: resolved.pair.target.adapter,
    realizationPath: resolved.pair.realizationPath,
    realizationSchemaVersion: resolved.pair.realizationSchemaVersion,
    implicit: resolved.implicit,
    manifest: resolved.manifest?.value || null,
  };
}

export function readProgramAuthorPrompt() {
  return readInstalledAsset('programAuthor');
}

export function readAgentPrompt() {
  return readInstalledAsset('agent');
}

export async function resolveStack({
  onEvent,
  projectRoot,
  runner,
  write = true,
}) {
  const intent = await materializeStackIntent({
    onEvent,
    projectRoot,
    runner,
    write,
  });
  if (intent.selected) {
    return {
      status: intent.status,
      mode: 'RESOLVE_STACK',
      summary: intent.selection.recipe
        ? `Selected ${intent.selection.recipe} and mechanically composed its registered stack pieces.`
        : 'Selected and mechanically composed the required stack pieces.',
      applied: intent.applied,
      changedFiles: intent.changedFiles,
      selection: intent.selection,
      composition: intent.composition,
      diff: '',
      report: intent.selection.report,
    };
  }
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
  compilationHints = [],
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
    compilationHints,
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

export function checkProgram({ projectRoot, realized = false }) {
  return checkProgramTree({
    projectRoot,
    requireRealized: realized,
  });
}

export function convertProject({
  abort = false,
  compilationHints = [],
  onEvent,
  paths = [],
  projectRoot,
  resume = false,
  runner,
  write = false,
}) {
  return convert({
    abort,
    compilationHints,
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

export function rebindModule({
  abort = false,
  environment,
  inputPath,
  onEvent,
  projectRoot,
  resume = false,
  runner,
  targetPath,
  write = false,
}) {
  return rebind({
    abort,
    environment,
    inputPath,
    onEvent,
    projectRoot,
    resume,
    runner,
    targetPath,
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
