import { readDeslopAssets } from './assets.js';
import {
  applicableDeslopAuthority,
  substrateDeslopAuthority,
} from './deslop-policy.js';
import { GenesisError } from './errors.js';
import { technologyStackContext } from './stack.js';
import {
  compareText,
  deepFreeze,
  sha256,
  stableJson,
} from './utils.js';

function invalid(message, details = undefined) {
  throw new GenesisError('MACHINE_DESLOP_INVALID', message, details);
}

function mergedAuthority(authorities, fallback) {
  const universal = authorities[0]?.universal || fallback.universal;
  const components = new Map();
  for (const authority of authorities) {
    if (stableJson(authority.universal) !== stableJson(universal)) {
      invalid('Applicable Stack contexts disagree on universal Deslop authority.');
    }
    for (const component of authority.components) {
      const prior = components.get(component.component);
      if (prior && stableJson(prior) !== stableJson(component)) {
        invalid('Applicable Stack contexts disagree on one Deslop contribution.', {
          component: component.component,
        });
      }
      components.set(component.component, component);
    }
  }
  return {
    schemaVersion: 1,
    universal,
    components: [...components.values()].sort((left, right) => (
      compareText(left.component, right.component)
    )),
  };
}

function combinedAuthority(stack, environments) {
  if (!stack) return applicableDeslopAuthority(null, []);
  if (stack.deslopAuthority) {
    const byEnvironment = new Map(
      (stack.deslopAuthority.environments || []).map((entry) => [
        entry.environment,
        entry.authority,
      ]),
    );
    return mergedAuthority(
      [...new Set(environments)].sort(compareText)
        .map((environment) => byEnvironment.get(environment))
        .filter(Boolean),
      stack.deslopAuthority.project,
    );
  }
  const contexts = [...new Set(environments)].sort(compareText)
    .map((environment) => technologyStackContext(stack, environment).deslop);
  return mergedAuthority(contexts, technologyStackContext(stack, null).deslop);
}

function deslopAuthority(stack, environments, shared) {
  if (shared && stack?.deslopAuthority?.shared) {
    return stack.deslopAuthority.shared;
  }
  if (shared && stack) return substrateDeslopAuthority(stack);
  return combinedAuthority(stack, environments);
}

/** Computes the exact Machine quality policy identity without loading a role runner. */
export async function machineDeslopPolicyIdentity({
  environments = [],
  shared = false,
  stack = null,
} = {}) {
  if (
    !Array.isArray(environments)
    || environments.some((environment) => typeof environment !== 'string')
    || typeof shared !== 'boolean'
  ) invalid('Machine Deslop policy selection is malformed.');
  const assets = await readDeslopAssets();
  const authority = deslopAuthority(stack, environments, shared);
  return deepFreeze({
    authority,
    policyHash: sha256(stableJson({
      assets: assets.identities,
      authority,
    })),
  });
}
