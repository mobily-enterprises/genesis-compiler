import { readBlueprint } from './blueprint.js';
import { readCollaboration } from './collaboration.js';
import { inspectProjectSkills } from './agent-skills.js';
import { readStack, stackPendingDiagnostics } from './stack.js';
import { asDiagnostic } from './errors.js';
import { inspectionRoot } from './git.js';
import { inspectProgram } from './program.js';
import { inspectVerification } from './project-state.js';
import { changedFixedBindings, stackResourceInputs } from './stack-preflight.js';
import { inspectProjectEnvironment } from './environment-files.js';
import { readEngineering } from './engineering.js';
import {
  inspectProjectFormatAtRoot,
  projectFormatDiagnostic,
} from './project-format.js';

function invalidResult(area, error, projectFormat) {
  return {
    status: 'invalid',
    projectFormat,
    blueprint: area === 'blueprint' ? 'invalid' : 'valid',
    collaboration: area === 'collaboration' ? 'invalid' : 'unknown',
    engineering: area === 'engineering' ? 'invalid' : 'unknown',
    stack: area === 'stack' ? 'invalid' : 'unknown',
    skills: area === 'skills' ? 'invalid' : 'unknown',
    program: 'unknown',
    environment: 'unknown',
    extensions: 'unknown',
    resources: 'unknown',
    verification: 'unknown',
    programFiles: [],
    subsystems: [],
    diagnostics: [asDiagnostic(error)],
    guidance: error.message,
  };
}

function formatMismatchResult(projectFormat) {
  const diagnostic = projectFormatDiagnostic(projectFormat);
  const status = ['unversioned', 'outdated'].includes(projectFormat.status)
    ? 'attention'
    : projectFormat.status === 'newer' ? 'blocked' : 'invalid';
  return {
    status,
    projectFormat,
    blueprint: 'unknown',
    collaboration: 'unknown',
    engineering: 'unknown',
    stack: 'unknown',
    skills: 'unknown',
    program: 'unknown',
    environment: 'unknown',
    extensions: 'unknown',
    resources: 'unknown',
    verification: 'unknown',
    programFiles: [],
    subsystems: [],
    diagnostics: [diagnostic],
    guidance: diagnostic.message,
  };
}

/**
 * The project's structural state. `environment` is the Env the project's commands receive, which only the caller
 * knows (the CLI passes its own); the declared resource inputs are checked against it, and are `unknown` without it.
 */
export async function checkProject({
  environment = null,
  projectRoot,
  stackPackages = [],
  rootMode = 'repository',
} = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Check' });
  const projectFormat = await inspectProjectFormatAtRoot(root);
  if (!['current', 'uninitialized'].includes(projectFormat.status)) {
    return formatMismatchResult(projectFormat);
  }
  try {
    await readBlueprint(root, { required: true, requireDescription: true });
  } catch (error) {
    return invalidResult('blueprint', error, projectFormat);
  }

  let stack;
  let collaboration;
  let engineering;
  try {
    collaboration = await readCollaboration(root);
  } catch (error) {
    return invalidResult('collaboration', error, projectFormat);
  }
  try {
    engineering = await readEngineering(root);
  } catch (error) {
    return invalidResult('engineering', error, projectFormat);
  }

  try {
    stack = await readStack(root, { stackPackages });
  } catch (error) {
    return invalidResult('stack', error, projectFormat);
  }

  let program;
  try {
    program = await inspectProgram(root, { stackPackages });
  } catch (error) {
    program = {
      status: 'invalid',
      files: [],
      subsystems: [],
      diagnostic: asDiagnostic(error),
    };
  }
  let skills;
  try {
    skills = await inspectProjectSkills({ projectRoot: root, stack });
  } catch (error) {
    skills = { status: 'invalid', diagnostics: [asDiagnostic(error)], skills: [] };
  }
  const resourceInputs = stackResourceInputs({ environment, stack });
  const missingResources = resourceInputs.missing;
  const changedBindings = changedFixedBindings(stack);
  const verification = await inspectVerification({ projectRoot: root, rootMode: 'directory', stack });
  const projectEnvironment = await inspectProjectEnvironment({
    environment,
    projectRoot: root,
    rootMode: 'directory',
    stackPackages,
  });
  const pendingStack = stackPendingDiagnostics(stack);
  const diagnostics = [
    ...pendingStack,
    ...(program.diagnostic ? [program.diagnostic] : []),
    ...skills.diagnostics,
    ...missingResources,
    ...changedBindings,
    ...(verification.status === 'invalid' ? [{
      code: 'VERIFICATION_EVIDENCE_INVALID',
      message: 'Saved verification evidence is malformed.',
    }] : []),
  ];

  const guidance = pendingStack.map(({ message }) => message);
  if (program.status === 'missing') guidance.push('Generate an explanatory Program prompt with genesis prompt --task program.');
  if (engineering.status === 'defaulted') guidance.push('Run genesis init or genesis engineering set focused.v1 to record the default engineering approach.');
  if (program.status === 'invalid') guidance.push('Repair the Program with genesis prompt --task program.');
  if (['missing', 'outdated'].includes(skills.status)) {
    // Genesis's own copies are never committed: while Git tracks them, the fix is to untrack them, not commit them.
    guidance.push(skills.diagnostics.some(({ code }) => code === 'AGENT_SKILL_COPIES_TRACKED')
      ? "Run genesis skills sync with this Genesis, then untrack Genesis's own copies as AGENT_SKILL_COPIES_TRACKED says, and commit."
      : 'Run genesis skills sync with this Genesis and commit the refreshed `.agents/skills` copies.');
  }
  if (skills.status === 'invalid') guidance.push('Repair the reported Agent Skill or managed-skill manifest.');
  if (missingResources.length > 0) {
    guidance.push(`${missingResources.map(({ message }) => message).join(' ')} Prompt generation remains available.`);
  }
  guidance.push(...changedBindings.map(({ message }) => message));
  if (['missing', 'stale'].includes(verification.status)) guidance.push('Run genesis verify to refresh concrete evidence.');
  if (verification.status === 'unconfigured') guidance.push('Add project verification commands to genesis/stack.md.');
  guidance.push('Use genesis prompt --task review for a semantic, evidence-based comparison.');

  // Committed skill copies that are not this Genesis's fail the check, so they never go stale silently beside a newer
  // pin. Copies Git ignores are a local cache that genesis skills sync or the next session start regenerates, so their
  // state never fails it (inspectProjectSkills leaves them out of its status).
  const staleSkills = ['missing', 'outdated'].includes(skills.status);
  const needsAttention = pendingStack.length > 0
    || program.status === 'missing'
    || engineering.status === 'defaulted'
    || missingResources.length > 0
    || changedBindings.length > 0
    || ['missing', 'stale', 'unconfigured'].includes(verification.status);

  return {
    status: program.status === 'invalid' || skills.status === 'invalid' || verification.status === 'invalid'
      ? 'invalid'
      : staleSkills ? 'failed' : needsAttention ? 'attention' : 'ok',
    projectFormat,
    blueprint: 'valid',
    collaboration: collaboration.status,
    engineering: engineering.status,
    stack: 'valid',
    skills: skills.status,
    program: program.status,
    environment: projectEnvironment.status,
    extensions: stack.extensions.length > 0 ? 'ready' : 'unconfigured',
    resources: { unknown: 'unknown', missing: 'missing', present: 'inputs-present' }[resourceInputs.status],
    verification: verification.status,
    programFiles: program.files,
    subsystems: program.subsystems,
    diagnostics,
    guidance: guidance.join(' '),
  };
}
