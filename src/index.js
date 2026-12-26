import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { checkProject } from './index/check.js';
import { ignoreManagedCopies, inspectProjectSkills, syncManagedCopies } from './index/agent-skills.js';
import { inspectionRoot } from './index/git.js';
import { inspectProjectFormatAtRoot, requireCurrentProjectFormat } from './index/project-format.js';
import { buildProjectIndex, GENESIS_DERIVED_ARTIFACTS } from './index/code-index.js';
import {
  inspectProjectCollaboration,
  setProjectCollaboration,
} from './index/collaboration.js';
import { GENESIS_CONTRACTS } from './index/contracts.js';
import { contextForProjectPaths } from './index/context.js';
import { generateProjectPrompt, inspectProjectPasses, inspectProjectPromptTasks, requestedPasses } from './index/prompt.js';
import { recordProjectPassDone } from './index/pass-record.js';
import {
  inspectProjectEngineering,
  listEngineeringProfileCatalog,
  selectEngineeringProfile,
} from './index/engineering.js';
import { initializeProject } from './index/init.js';
import { migrateProject } from './index/migration.js';
import { installCodexPlugin } from './index/codex-plugin.js';
import { inspectProjectEnvironment } from './index/environment-files.js';
import { inspectProjectStackSection, inspectProjectStackSections } from './index/stack-section-inspection.js';
import { listStackCatalogPieces, stackCatalogRoot } from './index/stack-catalog.js';
import { addStackPieces, readStack } from './index/stack.js';
import { uniqueSorted } from './index/utils.js';
import { inspectProject } from './index/project-inspection.js';
import { inspectProjectVerification, verifyProject } from './index/verification.js';
import { projectSessionContext, projectTurnContext } from './index/session-context.js';
import { setProcessStarter, withTrustedGitRepository } from './index/process.js';

export { inspectProject };
export { inspectProjectFormat } from './index/project-format.js';
export { SOURCE_EXPLANATION_PROMPT_VERSION, sourceExplanationGuidance, sourceExplanationReviewGuidance } from './index/source-explanation.js';
export { inspectClaudeHooks, installClaudeHooks as syncClaudeHooks } from './index/claude-hooks.js';
export { inspectAgentIntegrations, syncAgentIntegrations } from './index/agent-integrations.js';
export { listParsers, installParsers, verifyParsers, parserEnvironment } from './index/code-indexers/parsers.js';
export { listTemplates } from './index/template-catalog.js';
export { applyTemplate } from './index/template-project.js';
export { PROMPT_TASKS } from './index/prompt.js';
export { HOST_CONTEXT_MAX_BYTES, boundedHostContext } from './index/host-context.js';
import {
  HOST_CONTEXT_RESOLVER_DATA_ENV,
  HOST_CONTEXT_RESOLVER_ENV,
  SESSION_CONTEXT_INSTALLED_ENV,
} from './index/host-context-resolver.js';

export {
  GENESIS_CONTRACTS,
  HOST_CONTEXT_RESOLVER_DATA_ENV,
  HOST_CONTEXT_RESOLVER_ENV,
  SESSION_CONTEXT_INSTALLED_ENV,
  projectSessionContext,
  projectTurnContext,
  setProcessStarter,
  withTrustedGitRepository,
};

function withIndexResult(result, index) {
  const changedFiles = uniqueSorted([...result.changedFiles, ...index.changedFiles]);
  const refreshedOnly = result.status === 'unchanged' && index.changedFiles.length > 0;
  return {
    ...result,
    status: changedFiles.length > 0 ? 'updated' : result.status,
    summary: refreshedOnly ? `${result.summary} Refreshed the City indexes.` : result.summary,
    changedFiles,
    diagnostics: [...(result.diagnostics || []), ...index.diagnostics],
  };
}

async function initializeWithIndex(projectRoot, stackPackages = [], rootMode = 'repository') {
  const initialized = await initializeProject({ projectRoot, rootMode, stackPackages });
  const index = await buildProjectIndex({ projectRoot, rootMode, stackPackages });
  return withIndexResult(initialized, index);
}

export async function initialize({ projectRoot = process.cwd(), rootMode = 'repository', stackPackages = [] } = {}) {
  const initialized = await initializeWithIndex(projectRoot, stackPackages, rootMode);
  const inspection = await inspectProject({ projectRoot, rootMode, stackPackages });
  return { ...initialized, inspection, guidance: `${initialized.guidance}\n${inspection.state === 'adoption'
    ? 'Existing application detected. Initialization has not documented it: open your agent to describe the project and choose what to run. Do not seed this repository.'
    : inspection.state === 'new'
      ? 'Ready for a new project. Open your agent or list ready-made starting points with genesis templates list.'
      : 'Open your agent to continue. Session startup does not run application verification.'}` };
}

/** Migrates the project's format; its check reads resource inputs against `environment`, as `check()` does. */
export async function migrate({ environment = null, projectRoot = process.cwd(), rootMode = 'repository', stackPackages = [] } = {}) {
  const migrated = await migrateProject({ projectRoot, rootMode, stackPackages });
  const index = await buildProjectIndex({ projectRoot, rootMode, stackPackages });
  const result = withIndexResult(migrated, index);
  const checked = await checkProject({ environment, projectRoot, rootMode, stackPackages });
  return {
    ...result,
    projectFormat: checked.projectFormat,
    check: checked,
    // Migration reports each undecided Stack heading as STACK_SECTION_AMBIGUOUS; check's softer warning repeats it.
    diagnostics: [
      ...result.diagnostics,
      ...checked.diagnostics.filter(({ code }) => code !== 'STACK_SECTION_DECISION_PENDING'),
    ].filter((diagnostic, index, all) => (
      !all.slice(0, index).some((previous) => isDeepStrictEqual(previous, diagnostic))
    )),
    guidance: checked.guidance,
  };
}

export async function adoptProject({
  environment = null,
  projectRoot = process.cwd(),
  request = '',
  rootMode = 'repository',
  stackPackages = [],
} = {}) {
  const initialized = await initializeWithIndex(projectRoot, stackPackages, rootMode);
  const description = await generateProjectPrompt({
    environment,
    projectRoot,
    rootMode,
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

/**
 * Selects Stack `pieces` in the project's genesis/stack.md and rebuilds its City files. The project is the Git worktree
 * around `projectRoot`, or with `rootMode: 'directory'` the absolute `projectRoot` itself, as for every project
 * operation.
 */
export async function addStack({ pieces, projectRoot = process.cwd(), rootMode = 'repository', stackPackages = [] } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Stack selection' });
  const selected = await addStackPieces({ pieces, projectRoot: root, stackPackages });
  const index = await buildProjectIndex({
    projectRoot: root,
    rootMode: 'directory',
    stackPackages,
  });
  return withIndexResult(selected, index);
}

export async function listStackPieces({
  projectRoot = process.cwd(),
  rootMode = 'repository',
  stackPackages = [],
} = {}) {
  const root = await stackCatalogRoot({ projectRoot, rootMode });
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

export function inspectEnvironment(options) {
  return inspectProjectEnvironment(options);
}

export function inspectCollaboration(options) {
  return inspectProjectCollaboration(options);
}

export function inspectStackSection(options) {
  return inspectProjectStackSection(options);
}

export function inspectStackSections(options) {
  return inspectProjectStackSections(options);
}

export function listEngineeringProfiles() {
  return listEngineeringProfileCatalog();
}

export function inspectEngineering(options) {
  return inspectProjectEngineering(options);
}

export function setEngineeringProfile(options) {
  return selectEngineeringProfile(options);
}

export function setCollaboration(options) {
  return setProjectCollaboration(options);
}

export function generatePrompt(options) {
  return generateProjectPrompt(options);
}

export function inspectPromptTasks(options) {
  return inspectProjectPromptTasks(options);
}

export function inspectPasses(options) {
  return inspectProjectPasses(options);
}

/**
 * Records that passes were declared finished now, in genesis/passes.json for the passes Genesis 1.10.21 knew and in
 * genesis/passes-added.json for every pass added since: `passes`, or, with `master`, the Master pass that ran them; or
 * the passes a run's `request` ran, recognised as its prompt recognises them, and nothing, with the status
 * `not-a-pass`, for a request that is not a pass run. The person, or the host on their behalf, declares a pass
 * finished, never the pass's own run. A pass counts from the commit `at` names, or else from the commit that carries
 * its entry; `commitRecord` commits the record files alone.
 */
export async function recordPassDone({ request, ...options } = {}) {
  if (request === undefined) return recordProjectPassDone(options);
  if (options.passes?.length || options.master) throw new TypeError('recordPassDone takes passes or a request, not both.');
  const ran = await requestedPasses({ projectRoot: options.projectRoot, rootMode: options.rootMode, request });
  return ran ? recordProjectPassDone({ ...options, ...ran }) : { status: 'not-a-pass', recorded: [], commit: null };
}

export function getContext({ paths, projectRoot = process.cwd(), rootMode = 'repository', stackPackages = [] } = {}) {
  return contextForProjectPaths({ paths, projectRoot, rootMode, stackPackages });
}

export function indexCodebase({
  projectRoot = process.cwd(),
  queries = [],
  stackPackages = [],
  write = true,
  observations = null,
  callWeb = false,
  signal,
  rootMode = 'repository',
} = {}) {
  return buildProjectIndex({ projectRoot, rootMode, queries, stackPackages, write, observations, callWeb, signal });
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

export function inspectVerification(options) {
  return inspectProjectVerification(options);
}

export function check(options) {
  return checkProject(options);
}

async function projectSkillContext({ projectRoot = process.cwd(), rootMode = 'repository', stackPackages = [] } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Agent Skills' });
  requireCurrentProjectFormat(await inspectProjectFormatAtRoot(root), { allowUninitialized: true });
  return { projectRoot: root, stack: await readStack(root, { stackPackages }) };
}

export async function inspectSkills(options) {
  return inspectProjectSkills(await projectSkillContext(options));
}

export async function syncSkills(options) {
  const context = await projectSkillContext(options);
  const ignored = await ignoreManagedCopies(context.projectRoot);
  const result = await syncManagedCopies(context);
  return {
    ...result,
    status: ignored ? 'updated' : result.status,
    changedFiles: [...(ignored ? [ignored] : []), ...result.changedFiles].sort(),
    inspection: await inspectProjectSkills(context),
    guidance: 'Review changed skills in the ordinary Git diff. An assistant that already loaded them needs its supported context refresh before using the new guidance.',
  };
}

export { inspectSubsystems } from './index/subsystems.js';
export { inspectProjectTests as inspectTests } from './index/test-locations.js';
export { inspectProjectChanges as inspectChanges } from './index/changes.js';
export { applyBreak, breakStatus, revertBreak, runWithBreak } from './index/breaks.js';
export {
  addScreen, changedScreenshots, handoverScreenshots, listScreens, listScreenshots, markViewed, pruneScreenshots,
  screenshotPath, takeScreenshots,
} from './index/screenshots.js';
export { inspectProjectPassRun as inspectPassRun, logPassRunEvent, PASS_RUN_SCHEMA } from './index/pass-run-log.js';
export { startPass } from './index/pass-start.js';
export { passStatus } from './index/pass-state.js';
export { setPassFiles, tickPassFiles } from './index/pass-files.js';
export { addPassFinding, checkPassFinding, dismissPassFinding } from './index/pass-findings.js';
export { writePassStep } from './index/pass-steps.js';
export { passReviewPrompt, verifyPass } from './index/pass-verify.js';
export { abandonPass, finishPass } from './index/pass-finish.js';
export { passQueue, passQueueAdd, passQueueClear, passQueueNext } from './index/pass-queue.js';
export { inspectOpenCodePlugin, installOpenCodePlugin as syncOpenCodePlugin } from './index/opencode-plugin.js';

export { ARCHITECTURE_OBSERVATIONS_SCHEMA, validateArchitectureObservations, connectArchitectureObservations, mergeArchitectureObservations } from './index/architecture-observations.js';
export { CALL_WEB_SCHEMA, validateCallWeb, readCallWeb } from './index/call-web.js';

export { validateArchitectureFacts } from './index/architecture.js';
export { CITY_SCHEMA_VERSION, MACHINE_CITY_SCHEMA, PROGRAM_CITY_SCHEMA, validateCityDocument } from './index/city-documents.js';
