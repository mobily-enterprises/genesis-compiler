import { readInstalledAsset } from './assets.js';
import {
  createProjectAppServerRunner as createAppServerRunner,
  inspectProjectActiveRun as inspectActiveRun,
  interruptProjectActiveRun as interruptActiveRun,
  publishProjectAppServerRun as publishAppServerRun,
  startProjectAppServerRun as startAppServerRun,
  swayProjectActiveRun as swayActiveRun,
} from './active-run-control.js';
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
import { selectPublicWorkflowRunners } from './public-runner-selection.js';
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

export function createProjectAppServerRunner(options) {
  return createAppServerRunner(options);
}

export function publishProjectAppServerRun(options) {
  return publishAppServerRun(options);
}

export function startProjectAppServerRun(options) {
  return startAppServerRun(options);
}

export function inspectProjectActiveRun(options) {
  return inspectActiveRun(options);
}

export function swayProjectActiveRun(options) {
  return swayActiveRun(options);
}

export function interruptProjectActiveRun(options) {
  return interruptActiveRun(options);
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
  appServer,
  onEvent,
  onRun,
  projectRoot,
  runner,
  write = false,
}) {
  const selected = selectPublicWorkflowRunners({
    appServer,
    onRun,
    projectRoot,
    runner,
  });
  return authorProgramProject({
    abort,
    onEvent,
    projectRoot,
    runner: selected.runner,
    write,
  });
}

export function realizeProject({
  abort = false,
  appServer,
  deslopRunner,
  inPlace = false,
  onEvent,
  onRun,
  programPaths = [],
  projectRoot,
  runner,
  write = false,
}) {
  const selected = selectPublicWorkflowRunners({
    appServer,
    deslop: true,
    deslopRunner,
    onRun,
    projectRoot,
    runner,
  });
  return realizeProgramProject({
    abort,
    deslopRunner: selected.deslopRunner,
    inPlace,
    onEvent,
    programPaths,
    projectRoot,
    runner: selected.runner,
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
  appServer,
  base,
  compilationHints = [],
  deslopRunner,
  dependencyChanged = false,
  inputPath,
  onEvent,
  onRun,
  operation = 'sync',
  projectRoot,
  runner,
  write = true,
}) {
  const selected = selectPublicWorkflowRunners({
    appServer,
    deslop: true,
    deslopRunner,
    onRun,
    projectRoot,
    runner,
  });
  return synchronize({
    base,
    compilationHints,
    deslopRunner: selected.deslopRunner,
    dependencyChanged,
    inputPath,
    onEvent,
    operation,
    projectRoot,
    runner: selected.runner,
    write,
  });
}

export function syncChanged({
  appServer,
  base,
  deslopRunner,
  onEvent,
  onRun,
  projectRoot,
  runner,
  write = true,
}) {
  const selected = selectPublicWorkflowRunners({
    appServer,
    deslop: true,
    deslopRunner,
    onRun,
    projectRoot,
    runner,
  });
  return synchronizeChanged({
    base,
    deslopRunner: selected.deslopRunner,
    onEvent,
    projectRoot,
    runner: selected.runner,
    write,
  });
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
  appServer,
  deslopRunner,
  onEvent,
  onRun,
  projectRoot,
  resolveFrom = null,
  runner,
  runnerForOperation,
}) {
  const selected = selectPublicWorkflowRunners({
    appServer,
    deslop: true,
    deslopRunner,
    onRun,
    projectRoot,
    runner,
  });
  let selectedRunner = selected.runner;
  let selectedRunnerForOperation = runnerForOperation;
  if (typeof runnerForOperation === 'function') {
    if (runner === undefined || runner === null) {
      selectedRunner = undefined;
      selectedRunnerForOperation = async (operation) => (
        (await runnerForOperation(operation)) ?? selected.runner
      );
    }
  }
  return advanceProject({
    deslopRunner: selected.deslopRunner,
    onEvent,
    projectRoot,
    resolveFrom,
    runner: selectedRunner,
    runnerForOperation: selectedRunnerForOperation,
  });
}

export function updateProject({
  abort = false,
  appServer,
  onEvent,
  onRun,
  projectRoot,
  resolveFrom = null,
  runner,
  write = false,
}) {
  const selected = selectPublicWorkflowRunners({
    appServer,
    onRun,
    projectRoot,
    runner,
  });
  return updateProjectAuthority({
    abort,
    onEvent,
    projectRoot,
    resolveFrom,
    runner: selected.runner,
    write,
  });
}

export function convertProject({
  abort = false,
  appServer,
  compilationHints = [],
  deslopRunner,
  onEvent,
  onRun,
  paths = [],
  projectRoot,
  resume = false,
  runner,
  write = false,
}) {
  const selected = selectPublicWorkflowRunners({
    appServer,
    deslop: true,
    deslopRunner,
    onRun,
    projectRoot,
    runner,
  });
  return convert({
    abort,
    compilationHints,
    deslopRunner: selected.deslopRunner,
    onEvent,
    paths,
    projectRoot,
    resume,
    runner: selected.runner,
    write,
  });
}

export function moveModule({
  appServer,
  deslopRunner,
  destinationProgramPath,
  inputPath,
  onEvent,
  onRun,
  projectRoot,
  write = true,
}) {
  const selected = selectPublicWorkflowRunners({
    appServer,
    deslop: true,
    deslopRunner,
    onRun,
    primary: false,
    projectRoot,
  });
  return moveEstablishedModule({
    deslopRunner: selected.deslopRunner,
    destinationProgramPath,
    inputPath,
    onEvent,
    projectRoot,
    write,
  });
}

export function rebindModule({
  abort = false,
  appServer,
  deslopRunner,
  environment,
  inputPath,
  onEvent,
  onRun,
  projectRoot,
  resume = false,
  runner,
  targetPath,
  write = false,
}) {
  const selected = selectPublicWorkflowRunners({
    appServer,
    deslop: true,
    deslopRunner,
    onRun,
    projectRoot,
    runner,
  });
  return rebind({
    abort,
    deslopRunner: selected.deslopRunner,
    environment,
    inputPath,
    onEvent,
    projectRoot,
    resume,
    runner: selected.runner,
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
