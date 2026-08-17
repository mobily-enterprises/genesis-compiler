import { readBlueprint } from './blueprint.js';
import { inspectProjectSkills } from './agent-skills.js';
import { readStack } from './stack.js';
import { asDiagnostic } from './errors.js';
import { gitContext } from './git.js';
import { inspectProgram } from './program.js';
import { inspectVerification } from './project-state.js';
import { missingStackResources } from './stack-preflight.js';
import { withStackEnvironmentDefaults } from './stack-environment-defaults.js';
import { inspectProjectEnvironment } from './environment-files.js';
import { inspectProjectLaunch } from './launch.js';
import { inspectProjectDeployment } from './deployment.js';
import { inspectWorkspaceSetupForStack } from './workspace-setup.js';

function invalidResult(area, error) {
  return {
    status: 'invalid',
    blueprint: area === 'blueprint' ? 'invalid' : 'valid',
    stack: area === 'stack' ? 'invalid' : 'unknown',
    skills: area === 'skills' ? 'invalid' : 'unknown',
    program: 'unknown',
    workspaceSetup: 'unknown',
    environment: 'unknown',
    launch: 'unknown',
    deployment: 'unknown',
    resources: 'unknown',
    verification: 'unknown',
    programFiles: [],
    subsystems: [],
    diagnostics: [asDiagnostic(error)],
    guidance: error.message,
  };
}

export async function checkProject({
  environment = process.env,
  projectRoot,
  stackPackages = [],
} = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  try {
    await readBlueprint(root, { required: true, requireDescription: true });
  } catch (error) {
    return invalidResult('blueprint', error);
  }

  let stack;
  try {
    stack = await readStack(root, { stackPackages });
  } catch (error) {
    return invalidResult('stack', error);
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
  const [workspaceSetup, projectEnvironment, launch, deployment] = await Promise.all([
    inspectWorkspaceSetupForStack({ projectRoot: root, stack }),
    inspectProjectEnvironment({ environment, projectRoot: root, stackPackages }),
    inspectProjectLaunch({ environment, projectRoot: root, stackPackages }),
    inspectProjectDeployment({ projectRoot: root, stackPackages }),
  ]);
  const diagnostics = [
    ...(program.diagnostic ? [program.diagnostic] : []),
    ...skills.diagnostics,
    ...missingResources,
    ...workspaceSetup.diagnostics.filter(({ code }) => code !== 'STACK_WORKSPACE_SETUP_WAITING'),
    ...deployment.diagnostics,
    ...(verification.status === 'invalid' ? [{
      code: 'VERIFICATION_EVIDENCE_INVALID',
      message: 'Saved verification evidence is malformed.',
    }] : []),
  ];

  const guidance = [];
  if (program.status === 'missing') guidance.push('Generate an explanatory Program prompt with genesis prompt --task program.');
  if (program.status === 'invalid') guidance.push('Repair the Program with genesis prompt --task program.');
  if (skills.status === 'missing') guidance.push('Run genesis init to install selected project Agent Skills.');
  if (skills.status === 'invalid') guidance.push('Repair the reported Agent Skill or managed-skill manifest.');
  if (missingResources.length > 0) {
    guidance.push(`${missingResources.map(({ message }) => message).join(' ')} Prompt generation remains available.`);
  }
  if (workspaceSetup.status === 'blocked') guidance.push('Repair the project Workspace setup declaration.');
  if (deployment.status === 'blocked') guidance.push('Repair the project Deployment declaration.');
  if (['missing', 'stale'].includes(verification.status)) guidance.push('Run genesis verify to refresh concrete evidence.');
  if (verification.status === 'unconfigured') guidance.push('Add project verification commands to genesis/stack.md.');
  guidance.push('Use genesis prompt --task review for a semantic, evidence-based comparison.');

  const needsAttention = program.status === 'missing'
    || skills.status === 'missing'
    || missingResources.length > 0
    || workspaceSetup.status === 'blocked'
    || deployment.status === 'blocked'
    || ['missing', 'stale', 'unconfigured'].includes(verification.status);

  return {
    status: program.status === 'invalid' || skills.status === 'invalid' || verification.status === 'invalid'
      ? 'invalid'
      : needsAttention ? 'attention' : 'ok',
    blueprint: 'valid',
    stack: 'valid',
    skills: skills.status,
    program: program.status,
    workspaceSetup: workspaceSetup.status,
    environment: projectEnvironment.status,
    launch: launch.status,
    deployment: deployment.status,
    resources: missingResources.length > 0 ? 'missing' : 'inputs-present',
    verification: verification.status,
    programFiles: program.files,
    subsystems: program.subsystems,
    diagnostics,
    guidance: guidance.join(' '),
  };
}
