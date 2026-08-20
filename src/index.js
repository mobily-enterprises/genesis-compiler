import path from 'node:path';

import { checkProject } from './index/check.js';
import { buildProjectIndex, GENESIS_DERIVED_ARTIFACTS } from './index/code-index.js';
import { GENESIS_CONTRACTS } from './index/contracts.js';
import { contextForProjectPaths } from './index/context.js';
import { generateProjectPrompt } from './index/prompt.js';
import { initializeProject } from './index/init.js';
import { installCodexPlugin } from './index/codex-plugin.js';
import { inspectProjectEnvironment } from './index/environment-files.js';
import { inspectProjectDeployment } from './index/deployment.js';
import { inspectProjectLaunch } from './index/launch.js';
import { listStackCatalogPieces } from './index/stack-catalog.js';
import { addStackPieces, readStack } from './index/stack.js';
import { verifyProject } from './index/verification.js';
import {
  inspectProjectWorkspaceSetup,
  prepareProjectWorkspace,
} from './index/workspace-setup.js';

export { GENESIS_CONTRACTS };

function withIndexResult(result, index) {
  const changedFiles = [...new Set([...result.changedFiles, ...index.changedFiles])].sort();
  const refreshedOnly = result.status === 'unchanged' && index.changedFiles.length > 0;
  return {
    ...result,
    status: changedFiles.length > 0 ? 'updated' : result.status,
    summary: refreshedOnly ? `${result.summary} Refreshed the City indexes.` : result.summary,
    changedFiles,
    diagnostics: [...(result.diagnostics || []), ...index.diagnostics],
  };
}

async function initializeWithIndex(projectRoot, stackPackages = []) {
  const initialized = await initializeProject({ projectRoot, stackPackages });
  const index = await buildProjectIndex({ projectRoot, stackPackages });
  return withIndexResult(initialized, index);
}

export function initialize({ projectRoot = process.cwd(), stackPackages = [] } = {}) {
  return initializeWithIndex(projectRoot, stackPackages);
}

export async function adoptProject({
  projectRoot = process.cwd(),
  request = '',
  stackPackages = [],
} = {}) {
  const initialized = await initializeWithIndex(projectRoot, stackPackages);
  const description = await generateProjectPrompt({
    projectRoot,
    request,
    stackPackages,
    task: 'adopt',
  });
  return {
    status: 'ready',
    summary: initialized.status === 'updated'
      ? 'Adopted Genesis in this existing project.'
      : 'Genesis is already initialized for this project.',
    changedFiles: initialized.changedFiles,
    prompt: description.prompt,
    warnings: description.warnings,
    guidance: 'Follow the generated adoption prompt now. Genesis does not start another agent.',
  };
}

export function installCodex({ environment = process.env } = {}) {
  return installCodexPlugin({ environment });
}

export async function addStack({ pieces, projectRoot = process.cwd(), stackPackages = [] } = {}) {
  const root = path.resolve(projectRoot);
  const selected = await addStackPieces({ pieces, projectRoot: root, stackPackages });
  const index = await buildProjectIndex({ projectRoot: root, stackPackages });
  return withIndexResult(selected, index);
}

export async function listStackPieces({
  projectRoot = process.cwd(),
  stackPackages = [],
} = {}) {
  const root = path.resolve(projectRoot);
  let declaredPackages = [];
  try {
    const stack = await readStack(root, { stackPackages });
    declaredPackages = stack.stackPackages;
  } catch (error) {
    if (error?.code !== 'STACK_REQUIRED') throw error;
  }
  return listStackCatalogPieces({
    projectRoot: root,
    stackPackages: [...new Set([...declaredPackages, ...stackPackages])],
  });
}

export function inspectLaunch(options) {
  return inspectProjectLaunch(options);
}

export function inspectEnvironment(options) {
  return inspectProjectEnvironment(options);
}

export function inspectDeployment(options) {
  return inspectProjectDeployment(options);
}

export function inspectWorkspaceSetup(options) {
  return inspectProjectWorkspaceSetup(options);
}

export function prepareWorkspace(options) {
  return prepareProjectWorkspace(options);
}

export function generatePrompt(options) {
  return generateProjectPrompt(options);
}

export function getContext({ paths, projectRoot = process.cwd(), stackPackages = [] } = {}) {
  return contextForProjectPaths({ paths, projectRoot, stackPackages });
}

export function indexCodebase({
  projectRoot = process.cwd(),
  queries = [],
  stackPackages = [],
  write = true,
} = {}) {
  return buildProjectIndex({ projectRoot, queries, stackPackages, write });
}

export function inspectDerivedArtifacts() {
  return {
    contract: GENESIS_CONTRACTS.derivedArtifacts,
    artifacts: GENESIS_DERIVED_ARTIFACTS.map((artifact) => ({ ...artifact })),
  };
}

export function verify(options) {
  return verifyProject(options);
}

export function check(options) {
  return checkProject(options);
}
