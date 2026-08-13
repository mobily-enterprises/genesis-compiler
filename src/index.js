import path from 'node:path';

import { initializeBlueprintFile } from './index/blueprint-install.js';
import { checkProject } from './index/check.js';
import { generateProjectPrompt } from './index/prompt.js';
import { listBuiltinStackPieces } from './index/stack-catalog.js';
import { addStackPieces } from './index/stack.js';
import { verifyProject } from './index/verification.js';

export function initializeBlueprint({ projectRoot = process.cwd() } = {}) {
  return initializeBlueprintFile({ projectRoot });
}

export function addStack({ pieces, projectRoot = process.cwd() } = {}) {
  return addStackPieces({ pieces, projectRoot: path.resolve(projectRoot) });
}

export function listStackPieces() {
  return listBuiltinStackPieces();
}

export function generatePrompt(options) {
  return generateProjectPrompt(options);
}

export function verify(options) {
  return verifyProject(options);
}

export function check(options) {
  return checkProject(options);
}
