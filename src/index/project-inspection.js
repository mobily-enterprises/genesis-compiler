import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { readBlueprint } from './blueprint.js';
import { readCollaboration } from './collaboration.js';
import { GENESIS_CONTRACTS } from './contracts.js';
import { readEngineering } from './engineering.js';
import { asDiagnostic } from './errors.js';
import { gitContext } from './git.js';
import { inspectProjectFormatAtRoot, projectFormatDiagnostic } from './project-format.js';
import { inspectProgram } from './program.js';
import { runGit } from './process.js';
import { readStack } from './stack.js';

// These are initialization outputs, not whole directories that may contain user code.
export const GENESIS_BOOTSTRAP_PATHS = Object.freeze([
  'genesis/version',
  'genesis/blueprint.md',
  'genesis/subsystems.md',
  'genesis/stack.md',
  'genesis/collaboration.md',
  'genesis/engineering.md',
  '.genesis/machine-city.json',
  '.genesis/program-city.json',
  '.codex/hooks.json',
  '.claude/settings.json',
  '.opencode/plugins/genesis-project-guidance.js',
  '.agents/skills/.genesis-managed.json',
  ...['genesis-project', 'genesis-program', 'genesis-deslop'].flatMap((name) => [
    `.claude/skills/${name}`,
    `.agents/skills/${name}/SKILL.md`,
    `.agents/skills/${name}/agents/openai.yaml`,
  ]),
]);
const bootstrapPaths = new Set(GENESIS_BOOTSTRAP_PATHS);

export async function inspectProjectContent(projectRoot) {
  // Exclude dependency paths in Git before collecting and sorting its output.
  const sourcePaths = ['--', '.', ':(exclude,glob)**/node_modules/**'];
  const [visible, deleted, ignored] = await Promise.all([
    runGit(projectRoot, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', ...sourcePaths]),
    runGit(projectRoot, ['ls-files', '-z', '--deleted', ...sourcePaths]),
    runGit(projectRoot, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', ...sourcePaths]),
  ]);
  const absent = new Set(deleted.stdout.toString('utf8').split('\0').filter(Boolean));
  const paths = [...new Set([visible, ignored].flatMap(({ stdout }) => stdout.toString('utf8').split('\0').filter(Boolean)))]
    .filter((file) => !absent.has(file) && file !== '.git' && !file.startsWith('.git/'))
    .sort();
  const existingPaths = paths.filter((file) => !bootstrapPaths.has(file) && !file.split('/').includes('node_modules'));
  return {
    kind: existingPaths.length ? 'existing' : paths.length ? 'bootstrap' : 'empty',
    existingPaths,
    paths,
  };
}

/** Read-only opening inspection: no index generation, verification, or application execution. */
export async function inspectProject({ projectRoot, stackPackages = [] } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const [content, format] = await Promise.all([
    inspectProjectContent(root),
    inspectProjectFormatAtRoot(root),
  ]);
  const result = {
    contract: GENESIS_CONTRACTS.projectInspection,
    state: 'attention',
    content: { kind: content.kind, count: content.existingPaths.length },
    projectFormat: format,
    templateEligible: false,
    stackComponents: [],
    diagnostics: [],
    nextAction: 'repair',
  };
  if (!['uninitialized', 'current'].includes(format.status)) {
    result.nextAction = format.action;
    result.diagnostics = [projectFormatDiagnostic(format)];
    return result;
  }
  if (format.status === 'uninitialized') {
    return { ...result,
      state: content.kind === 'existing' ? 'adoption' : 'new',
      templateEligible: content.kind !== 'existing',
      nextAction: content.kind === 'existing' ? 'adopt' : 'init',
    };
  }

  let blueprintEmpty = false;
  try {
    const blueprint = await readBlueprint(root, { required: true });
    blueprintEmpty = !blueprint.description;
  } catch (error) { result.diagnostics.push(asDiagnostic(error)); }
  let stack;
  try {
    // Missing Stack must not be hidden by readStack's optional default.
    await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
    stack = await readStack(root, { stackPackages });
    result.stackComponents = stack.components.map(({ id }) => id);
  } catch (error) { result.diagnostics.push(asDiagnostic(error)); }
  for (const read of [readCollaboration, readEngineering]) {
    try { await read(root); } catch (error) { result.diagnostics.push(asDiagnostic(error)); }
  }
  try { await inspectProgram(root); } catch (error) { result.diagnostics.push(asDiagnostic(error)); }
  if (result.diagnostics.length) return result;
  if (content.kind !== 'existing') {
    return { ...result, state: 'new', templateEligible: true, nextAction: 'create' };
  }
  const stackDescribed = stack.components.length > 0 || stack.projectContracts.some(({ lines }) => lines.some((line) => line.trim()));
  if (blueprintEmpty || !stackDescribed) {
    return { ...result, state: 'adoption', nextAction: 'adopt' };
  }
  return { ...result, state: 'ready', nextAction: 'work' };
}
