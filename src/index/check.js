import { readBlueprint } from './blueprint.js';
import { readCollaboration } from './collaboration.js';
import { inspectProjectSkills } from './agent-skills.js';
import { readStack } from './stack.js';
import { asDiagnostic } from './errors.js';
import { gitContext } from './git.js';
import { inspectProgram } from './program.js';
import { inspectVerification } from './project-state.js';
import { missingStackResources } from './stack-preflight.js';
import { withStackEnvironmentDefaults } from './stack-environment-defaults.js';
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

export async function checkProject({
  environment = process.env,
  projectRoot,
  stackPackages = [],
} = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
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
    program = await inspectProgram(root);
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
  const missingResources = missingStackResources({
    environment: withStackEnvironmentDefaults(environment, stack.environmentDefaults),
    resources: stack.resources,
  });
  const verification = await inspectVerification({ projectRoot: root, stack });
  const projectEnvironment = await inspectProjectEnvironment({
    environment,
    projectRoot: root,
    stackPackages,
  });
  const extensionDiagnostics = stack.extensions.flatMap(({ diagnostics }) => diagnostics);
  const diagnostics = [
    ...(program.diagnostic ? [program.diagnostic] : []),
    ...skills.diagnostics,
    ...missingResources,
    ...extensionDiagnostics,
    ...(verification.status === 'invalid' ? [{
      code: 'VERIFICATION_EVIDENCE_INVALID',
      message: 'Saved verification evidence is malformed.',
    }] : []),
  ];

  const guidance = [];
  if (program.status === 'missing') guidance.push('Generate an explanatory Program prompt with genesis prompt --task program.');
  if (engineering.status === 'defaulted') guidance.push('Run genesis init or genesis engineering set focused.v1 to record the default engineering approach.');
  if (program.status === 'invalid') guidance.push('Repair the Program with genesis prompt --task program.');
  if (['missing', 'outdated'].includes(skills.status)) guidance.push('Run genesis skills sync to refresh selected project Agent Skills.');
  if (skills.status === 'invalid') guidance.push('Repair the reported Agent Skill or managed-skill manifest.');
  if (missingResources.length > 0) {
    guidance.push(`${missingResources.map(({ message }) => message).join(' ')} Prompt generation remains available.`);
  }
  if (extensionDiagnostics.length > 0) guidance.push('Resolve the competing consumer-owned Stack sections.');
  if (['missing', 'stale'].includes(verification.status)) guidance.push('Run genesis verify to refresh concrete evidence.');
  if (verification.status === 'unconfigured') guidance.push('Add project verification commands to genesis/stack.md.');
  guidance.push('Use genesis prompt --task review for a semantic, evidence-based comparison.');

  const needsAttention = program.status === 'missing'
    || engineering.status === 'defaulted'
    || ['missing', 'outdated'].includes(skills.status)
    || missingResources.length > 0
    || extensionDiagnostics.length > 0
    || ['missing', 'stale', 'unconfigured'].includes(verification.status);

  return {
    status: program.status === 'invalid' || skills.status === 'invalid' || verification.status === 'invalid'
      ? 'invalid'
      : needsAttention ? 'attention' : 'ok',
    projectFormat,
    blueprint: 'valid',
    collaboration: collaboration.status,
    engineering: engineering.status,
    stack: 'valid',
    skills: skills.status,
    program: program.status,
    environment: projectEnvironment.status,
    extensions: extensionDiagnostics.length > 0
      ? 'blocked'
      : stack.extensions.length > 0 ? 'ready' : 'unconfigured',
    resources: missingResources.length > 0 ? 'missing' : 'inputs-present',
    verification: verification.status,
    programFiles: program.files,
    subsystems: program.subsystems,
    diagnostics,
    guidance: guidance.join(' '),
  };
}
