import { inspectionRoot } from './git.js';
import { readStack } from './stack.js';
import { withStackEnvironmentDefaults } from './stack-environment-defaults.js';
import { missingStackResources } from './stack-preflight.js';
import { GENESIS_CONTRACTS } from './contracts.js';

/** Inspect Stack environment requirements without returning supplied host values. */
export async function inspectProjectEnvironment({
  environment = process.env,
  projectRoot,
  rootMode = 'repository',
  stackPackages = [],
} = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Environment' });
  const stack = await readStack(root, { stackPackages });
  const diagnostics = missingStackResources({
    environment: withStackEnvironmentDefaults(environment, stack.environmentDefaults),
    resources: stack.resources,
  });
  const configured = stack.environmentDefaults.length > 0
    || stack.environmentFiles.length > 0
    || stack.resources.length > 0;
  return {
    contract: GENESIS_CONTRACTS.environment,
    status: !configured ? 'unconfigured' : diagnostics.length > 0 ? 'missing-inputs' : 'ready',
    stackHash: stack.identityHash,
    components: stack.components.map(({ id }) => id),
    environmentDefaults: stack.environmentDefaults,
    files: stack.environmentFiles,
    resources: stack.resources,
    diagnostics,
  };
}
