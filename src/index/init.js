import { SUBSYSTEMS_PATH, EMPTY_SUBSYSTEMS_SOURCE } from './subsystems.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ignoreManagedCopies, syncProjectSkills } from './agent-skills.js';
import { BLUEPRINT_SKELETON_SOURCE } from './blueprint.js';
import { syncAgentIntegrations } from './agent-integrations.js';
import { GENESIS_DERIVED_ARTIFACTS_GITIGNORE_LINES } from './code-index.js';
import { COLLABORATION_SKELETON_SOURCE } from './collaboration.js';
import { ENGINEERING_SKELETON_SOURCE } from './engineering.js';
import { inspectionRoot } from './git.js';
import {
  BLUEPRINT_PATH,
  COLLABORATION_PATH,
  ENGINEERING_PATH,
  PROGRAM_ROOT,
  PROJECT_VERSION_PATH,
  STACK_PATH,
} from './paths.js';
import {
  CURRENT_PROJECT_FORMAT_SOURCE,
  inspectProjectFormatAtRoot,
  requireCurrentProjectFormat,
} from './project-format.js';
import { EMPTY_STACK_SOURCE, readStack, stackDecisionResult, stackPendingDiagnostics } from './stack.js';

async function createIfMissing(projectRoot, relativePath, source) {
  const location = path.join(projectRoot, relativePath);
  await mkdir(path.dirname(location), { recursive: true });
  try {
    await writeFile(location, source, { flag: 'wx', mode: 0o666 });
    return relativePath;
  } catch (error) {
    if (error?.code === 'EEXIST') return null;
    throw error;
  }
}

/** Append the derived City ignore lines a project's .gitignore lacks. */
async function ignoreDerivedArtifacts(projectRoot) {
  const location = path.join(projectRoot, '.gitignore');
  let source = '';
  try {
    source = await readFile(location, 'utf8');
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
  }
  const present = new Set(source.split(/\r?\n/u).map((line) => line.trim().replace(/^\//u, '')));
  const missing = GENESIS_DERIVED_ARTIFACTS_GITIGNORE_LINES
    .filter((line) => !present.has(line.replace(/^\//u, '')));
  if (missing.length === 0) return null;
  const separator = source && !source.endsWith('\n') ? '\n' : '';
  await writeFile(location, `${source}${separator}${missing.join('\n')}\n`, { mode: 0o666 });
  return '.gitignore';
}

export async function initializeProject({
  reportSectionDecisions = false,
  projectRoot,
  stackPackages = [],
  rootMode = 'repository',
} = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Initialization' });
  const projectFormat = await inspectProjectFormatAtRoot(root);
  requireCurrentProjectFormat(projectFormat, { allowUninitialized: true });
  const created = (await Promise.all([
    createIfMissing(root, SUBSYSTEMS_PATH, EMPTY_SUBSYSTEMS_SOURCE),
    createIfMissing(root, BLUEPRINT_PATH, BLUEPRINT_SKELETON_SOURCE),
    createIfMissing(root, COLLABORATION_PATH, COLLABORATION_SKELETON_SOURCE),
    createIfMissing(root, ENGINEERING_PATH, ENGINEERING_SKELETON_SOURCE),
    createIfMissing(root, STACK_PATH, EMPTY_STACK_SOURCE),
    ignoreDerivedArtifacts(root),
  ])).filter(Boolean);
  // After the Cities' lines, which the same file receives.
  const ignored = await ignoreManagedCopies(root);
  if (ignored && !created.includes(ignored)) created.push(ignored);
  await mkdir(path.join(root, PROGRAM_ROOT), { recursive: true });
  const stack = await readStack(root, { stackPackages });
  // Migration, where the person is choosing, reports undecided Stack headings as decisions; init only warns.
  const decisions = reportSectionDecisions
    ? stackDecisionResult(stack)
    : { diagnostics: stackPendingDiagnostics(stack), prompt: '' };
  const skills = await syncProjectSkills({ projectRoot: root, stack });
  const integrations = await syncAgentIntegrations({ projectRoot: root, rootMode: 'directory' });
  const version = projectFormat.status === 'uninitialized'
    ? await createIfMissing(root, PROJECT_VERSION_PATH, CURRENT_PROJECT_FORMAT_SOURCE)
    : null;
  const changedFiles = [
    ...created,
    ...integrations.changedFiles,
    ...skills.changedFiles,
    version,
  ]
    .filter(Boolean)
    .sort();
  return {
    status: changedFiles.length > 0 ? 'updated' : 'unchanged',
    summary: changedFiles.length > 0
      ? 'Initialized Genesis, Agent Skills, and project guidance for Codex, Claude Code and OpenCode.'
      : 'Genesis, its Agent Skills, and project guidance for Codex, Claude Code and OpenCode are already initialized.',
    changedFiles,
    diagnostics: [...decisions.diagnostics, ...skills.diagnostics],
    ...(decisions.prompt ? { prompt: decisions.prompt } : {}),
    ...(integrations.warnings ? { warnings: integrations.warnings } : {}),
    guidance: [
      'Open Codex and use /hooks to review and trust the project guidance hook.',
      'Claude Code loads the project guidance hooks from .claude/settings.json.',
      'OpenCode loads the project guidance plugin automatically.',
      'Genesis workflow skills are available in .agents/skills/.',
      'Describe product intent in genesis/blueprint.md.',
      'Choose the project collaboration approach with genesis collaboration set.',
      'Choose the project engineering approach with genesis engineering set <profile>.',
      'Stack components are optional; add them with genesis stack add <piece...>.',
    ].join(' '),
  };
}
