import path from 'node:path';

import { checkProject } from './index/check.js';
import { contextForProjectPaths } from './index/context.js';
import { generateProjectPrompt } from './index/prompt.js';
import { initializeProject } from './index/init.js';
import { installCodexPlugin } from './index/codex-plugin.js';
import { listBuiltinStackPieces } from './index/stack-catalog.js';
import { addStackPieces } from './index/stack.js';
import { verifyProject } from './index/verification.js';

export function initialize({ projectRoot = process.cwd() } = {}) {
  return initializeProject({ projectRoot });
}

export async function adoptProject({ projectRoot = process.cwd(), request = '' } = {}) {
  const initialized = await initializeProject({ projectRoot });
  const description = await generateProjectPrompt({
    projectRoot,
    request,
    task: 'describe',
  });
  return {
    status: 'ready',
    summary: initialized.status === 'updated'
      ? 'Adopted Genesis in this existing project.'
      : 'Genesis is already initialized for this project.',
    changedFiles: initialized.changedFiles,
    prompt: description.prompt,
    warnings: description.warnings,
    guidance: 'Follow the generated description prompt now. Genesis does not start another agent.',
  };
}

export function installCodex({ environment = process.env } = {}) {
  return installCodexPlugin({ environment });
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

export function getContext({ paths, projectRoot = process.cwd() } = {}) {
  return contextForProjectPaths({ paths, projectRoot });
}

export function verify(options) {
  return verifyProject(options);
}

export function check(options) {
  return checkProject(options);
}
