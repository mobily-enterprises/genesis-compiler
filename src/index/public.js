import { readInstalledAsset } from './assets.js';
import { initializeBlueprintFile } from './blueprint-install.js';
import { checkProgramTree } from './check.js';
import { convert } from './convert.js';
import {
  moveModule as moveEstablishedModule,
  removeModule as removeEstablishedModule,
} from './lifecycle.js';
import { nextProject as advanceProject } from './next.js';
import { parseProgramSource } from './parser.js';
import { definePromptRunner as defineGenerationPromptRunner } from './prompt-runner.js';
import { authorProgramProject } from './program-authoring.js';
import { buildProjection } from './projection.js';
import { realizeProject as realizeProgramProject } from './simple-realization-project.js';
import { rebind } from './rebind.js';
import { addStackPieces } from './stack-add.js';
import { listBuiltinStackPieces } from './stack-catalog.js';
import { resolveRealizationInput } from './resolver.js';
import { initializeStackFile } from './stack-install.js';
import { status, synchronize, synchronizeChanged } from './sync.js';
import { updateProject as updateProjectAuthority } from './update.js';

export function parseProgram(programSource, { programPath = 'genesis/unknown.js.md' } = {}) {
  return parseProgramSource(programSource, { programPath });
}

export function buildProgramProjection({
  binding,
  parsedProgram,
  programPath,
  programSource,
  resolvedDefaults,
}) {
  return buildProjection({
    parsedProgram,
    programPath,
    programSource,
    resolvedDefaults,
    realization: binding,
  });
}

export async function inspectBinding({ inputPath, projectRoot }) {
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
    bindingPath: resolved.pair.realizationPath,
    bindingSchemaVersion: resolved.pair.realizationSchemaVersion,
    implicit: resolved.implicit,
    binding: resolved.manifest?.value || null,
  };
}

export function readProgramAuthorPrompt() {
  return readInstalledAsset('programAuthor');
}

export function readAgentPrompt() {
  return readInstalledAsset('agent');
}

export function definePromptRunner(handler) {
  return defineGenerationPromptRunner(handler);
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

export function initializeBlueprint({
  onEvent,
  projectRoot,
  write = true,
}) {
  return initializeBlueprintFile({
    onEvent,
    projectRoot,
    write,
  });
}

export function authorProgram({
  abort = false,
  onEvent,
  projectRoot,
  runner,
  write = false,
}) {
  return authorProgramProject({
    abort,
    onEvent,
    projectRoot,
    runner,
    write,
  });
}

export function realizeProject({
  abort = false,
  onEvent,
  programPaths = [],
  projectRoot,
  runner,
  write = false,
}) {
  return realizeProgramProject({
    abort,
    onEvent,
    programPaths,
    projectRoot,
    runner,
    write,
  });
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

export function checkProgram({
  projectRoot,
  realized = false,
  write = false,
}) {
  return checkProgramTree({
    projectRoot,
    requireConverged: realized,
    requireRealized: realized,
    writeProjections: write,
  });
}

export function nextProject({
  onEvent,
  projectRoot,
  resolveFrom = null,
  runner,
}) {
  return advanceProject({
    onEvent,
    projectRoot,
    resolveFrom,
    runner,
  });
}

export function updateProject({
  abort = false,
  onEvent,
  projectRoot,
  resolveFrom = null,
  runner,
  write = false,
}) {
  return updateProjectAuthority({
    abort,
    onEvent,
    projectRoot,
    resolveFrom,
    runner,
    write,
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
