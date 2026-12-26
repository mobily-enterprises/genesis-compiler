import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { CORE_SKILL_NAMES, MANAGED_COPIES_GITIGNORE_LINES } from './agent-skills.js';
import { readBlueprint } from './blueprint.js';
import { readCollaboration } from './collaboration.js';
import { GENESIS_DERIVED_ARTIFACTS_GITIGNORE_LINES } from './code-index.js';
import { GENESIS_CONTRACTS } from './contracts.js';
import { readEngineering } from './engineering.js';
import { asDiagnostic } from './errors.js';
import { inspectionRoot } from './git.js';
import { inspectProjectFormatAtRoot, projectFormatDiagnostic } from './project-format.js';
import { inspectProgram } from './program.js';
import { runGit } from './process.js';
import { readStack, stackPendingDiagnostics } from './stack.js';
import { readRegularFile } from './utils.js';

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
  '.genesis/call-web.json',
  '.codex/hooks.json',
  '.claude/settings.json',
  '.opencode/plugins/genesis-project-guidance.js',
  '.agents/skills/.genesis-managed.json',
  ...CORE_SKILL_NAMES.flatMap((name) => [
    `.claude/skills/${name}`,
    `.agents/skills/${name}/SKILL.md`,
    `.agents/skills/${name}/agents/openai.yaml`,
  ]),
  '.agents/skills/genesis-project/references/sanity-checks.md',
]);
const bootstrapPaths = new Set(GENESIS_BOOTSTRAP_PATHS);
// A path with a node_modules folder anywhere in it.
const NODE_MODULES_SEGMENT = /(?:^|\/)node_modules(?:\/|$)/u;
// Genesis creates .gitignore only to ignore its Cities and its managed copies; any other content is the project's.
// Earlier releases wrote fewer of those lines; any such subset is still Genesis's.
const GENESIS_GITIGNORE_LINES = new Set([...GENESIS_DERIVED_ARTIFACTS_GITIGNORE_LINES, ...MANAGED_COPIES_GITIGNORE_LINES]);
async function isBootstrapGitignore(projectRoot, paths) {
  if (!paths.includes('.gitignore')) return false;
  try {
    const lines = (await readRegularFile(path.join(projectRoot, '.gitignore'))).split('\n');
    return lines.pop() === '' && lines.length > 0 && new Set(lines).size === lines.length
      && lines.every(line => GENESIS_GITIGNORE_LINES.has(line));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'EISDIR', 'FILE_NOT_REGULAR'].includes(error?.code)) return false;
    throw error;
  }
}

async function listFiles(projectRoot, options) {
  // Exclude dependency paths in Git before collecting and sorting its output.
  const { stdout } = await runGit(projectRoot, ['ls-files', '-z', ...options, '--', '.', ':(exclude,glob)**/node_modules/**']);
  return stdout.toString('utf8').split('\0').filter(Boolean);
}

/**
 * With kindOnly, only `kind` is returned. Listing ignored files walks ignored dependency trees such as node_modules
 * despite the exclusion, which dominates the inspection of an installed application, so it is skipped when Git's
 * visible files already include project content: ignored files can add existing content, never remove it.
 */
export async function inspectProjectContent(projectRoot, { kindOnly = false } = {}) {
  const listIgnored = () => listFiles(projectRoot, ['--others', '--ignored', '--exclude-standard']);
  const [visible, deleted, ignored] = await Promise.all([
    listFiles(projectRoot, ['--cached', '--others', '--exclude-standard']),
    listFiles(projectRoot, ['--deleted']),
    kindOnly ? [] : listIgnored(),
  ]);
  if (!kindOnly) return classifyContent(projectRoot, visible, deleted, ignored);
  const { kind } = await classifyContent(projectRoot, visible, deleted, []);
  if (kind === 'existing') return { kind };
  return { kind: (await classifyContent(projectRoot, visible, deleted, await listIgnored())).kind };
}

async function classifyContent(projectRoot, visible, deleted, ignored) {
  const absent = new Set(deleted);
  const paths = [...new Set([...visible, ...ignored])]
    .filter((file) => !absent.has(file) && file !== '.git' && !file.startsWith('.git/'))
    .sort();
  // OpenCode installs its plugin dependency beside the generated guidance plugin.
  // Recognize only its exact ignored scaffolding, never an authored config tree.
  const opencodePaths = ['.opencode/.gitignore', '.opencode/package.json', '.opencode/package-lock.json'];
  const ignoredPaths = new Set(ignored);
  let opencodeBootstrap = [];
  if (opencodePaths.every((file) => ignoredPaths.has(file))) {
    try {
      const [ignoreSource, packageSource, lockSource] = await Promise.all(
        opencodePaths.map((file) => readRegularFile(path.join(projectRoot, file))),
      );
      const manifest = JSON.parse(packageSource);
      const lock = JSON.parse(lockSource);
      const dependencies = manifest?.dependencies;
      if (manifest && Object.keys(manifest).length === 1 && dependencies && typeof dependencies === 'object' &&
          Object.keys(dependencies).length === 1 && typeof dependencies['@opencode-ai/plugin'] === 'string' &&
          ignoreSource === 'node_modules\npackage.json\npackage-lock.json\nbun.lock\n.gitignore' &&
          lock?.name === '.opencode' && lock.lockfileVersion === 3 &&
          JSON.stringify(lock.packages?.['']?.dependencies) === JSON.stringify(dependencies)) {
        opencodeBootstrap = opencodePaths;
      }
    } catch (error) {
      if (!(error instanceof SyntaxError) && !['ENOENT', 'ENOTDIR', 'FILE_NOT_REGULAR'].includes(error.code)) throw error;
    }
  }
  const gitignoreBootstrap = await isBootstrapGitignore(projectRoot, paths);
  const existingPaths = paths.filter((file) => !bootstrapPaths.has(file) &&
    !(gitignoreBootstrap && file === '.gitignore') &&
    !opencodeBootstrap.includes(file) && !NODE_MODULES_SEGMENT.test(file));
  return {
    kind: existingPaths.length ? 'existing' : paths.length ? 'bootstrap' : 'empty',
    existingPaths,
    paths,
  };
}

/**
 * Read-only opening inspection: no index generation, verification, or application execution. The default
 * `rootMode: 'repository'` discovers the enclosing Git worktree; `'directory'` takes an explicit absolute directory the
 * caller knows is the root of a Git worktree, without asking Git for it.
 */
export async function inspectProject({ projectRoot, rootMode = 'repository', stackPackages = [] } = {}) {
  return inspectProjectAtRoot(await inspectionRoot({ projectRoot, rootMode, subject: 'Project inspection' }), { stackPackages });
}

/** The same inspection of a resolved repository root; without `count`, content reports only its kind. */
export async function inspectProjectAtRoot(root, { stackPackages = [], count = true } = {}) {
  const [content, format] = await Promise.all([
    inspectProjectContent(root, { kindOnly: !count }),
    inspectProjectFormatAtRoot(root),
  ]);
  const result = {
    contract: GENESIS_CONTRACTS.projectInspection,
    state: 'attention',
    content: count ? { kind: content.kind, count: content.existingPaths.length } : { kind: content.kind },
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
    await readRegularFile(path.join(root, 'genesis/stack.md'));
    stack = await readStack(root, { stackPackages });
    result.stackComponents = stack.components.map(({ id }) => id);
    // Unadopted component proposals are offered, never a reason to repair.
    const pending = stackPendingDiagnostics(stack);
    if (pending.length) result.warnings = pending;
  } catch (error) { result.diagnostics.push(asDiagnostic(error)); }
  for (const read of [readCollaboration, readEngineering]) {
    try { await read(root); } catch (error) { result.diagnostics.push(asDiagnostic(error)); }
  }
  try { await inspectProgram(root, { stackPackages }); } catch (error) { result.diagnostics.push(asDiagnostic(error)); }
  // Program resource validation can encounter the same Stack failure already reported above.
  result.diagnostics = result.diagnostics.filter((diagnostic, index, diagnostics) =>
    !diagnostics.slice(0, index).some((previous) => isDeepStrictEqual(previous, diagnostic)));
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
