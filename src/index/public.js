import path from 'node:path';

import {
  createProjectAppServerRunner as createRunner,
  inspectProjectActiveRun,
  interruptProjectActiveRun,
  swayProjectActiveRun,
} from './active-run-control.js';
import { initializeBlueprintFile } from './blueprint-install.js';
import {
  checkCompanion,
  realizeCompanion,
  refreshCompanionProgram,
} from './companion.js';
import {
  addCompanionStackPieces,
} from './companion-stack.js';
import { listBuiltinStackPieces } from './stack-catalog.js';

function modelRunner({ appServer, onRun, projectRoot, runner }) {
  return runner || createRunner({ appServer, onRun, projectRoot });
}

export function createProjectAppServerRunner(options) {
  return createRunner(options);
}

export function initializeBlueprint({ onEvent, projectRoot }) {
  return initializeBlueprintFile({ onEvent, projectRoot });
}

export function addStack({ pieces, projectRoot }) {
  return addCompanionStackPieces({ pieces, projectRoot: path.resolve(projectRoot) });
}

export function listStackPieces() {
  return listBuiltinStackPieces();
}

export function refreshProgram({ appServer, onEvent, onRun, projectRoot, runner }) {
  return refreshCompanionProgram({
    onEvent,
    projectRoot,
    runner: modelRunner({ appServer, onRun, projectRoot, runner }),
  });
}

export function realizeProject({ abort = false, appServer, onEvent, onRun, projectRoot, runner }) {
  return realizeCompanion({
    abort,
    onEvent,
    projectRoot,
    ...(abort ? {} : { runner: modelRunner({ appServer, onRun, projectRoot, runner }) }),
  });
}

export function check({ projectRoot }) {
  return checkCompanion({ projectRoot });
}

export {
  inspectProjectActiveRun,
  interruptProjectActiveRun,
  swayProjectActiveRun,
};
