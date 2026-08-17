import { gitContext } from './git.js';
import { missingStackResources } from './stack-preflight.js';
import { withStackEnvironmentDefaults } from './stack-environment-defaults.js';
import { readStack } from './stack.js';
import { uniqueSorted } from './utils.js';
import { GENESIS_CONTRACTS } from './contracts.js';

/** Read the Stack's launch declaration without choosing or starting a runtime. */
export async function inspectProjectLaunch({
  environment = process.env,
  projectRoot,
  stackPackages = [],
} = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const stack = await readStack(root, { stackPackages });
  const diagnostics = missingStackResources({
    environment: withStackEnvironmentDefaults(environment, stack.environmentDefaults),
    resources: stack.resources,
  });
  const disabledReason = diagnostics.length === 0
    ? null
    : diagnostics.map(({ message }) => message).join(' ');
  const targets = stack.launchTargets.map((target) => ({
    ...target,
    available: diagnostics.length === 0,
    disabledReason,
  }));
  let status = 'ready';
  if (targets.length === 0) status = 'unconfigured';
  else if (diagnostics.length > 0) status = 'blocked';
  return {
    contract: GENESIS_CONTRACTS.launch,
    status,
    stackHash: stack.identityHash,
    components: stack.components.map(({ id }) => id),
    environmentDefaults: stack.environmentDefaults,
    runtimeRequirements: uniqueSorted(targets.flatMap((target) => target.runtimeRequirements)),
    resources: stack.resources,
    targets,
    diagnostics,
  };
}
