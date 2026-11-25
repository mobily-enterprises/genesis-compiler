import { withStackEnvironmentDefaults } from './stack-environment-defaults.js';

function present(environment, name, allowEmpty = false) {
  if (!Object.hasOwn(environment, name) || typeof environment[name] !== 'string') return false;
  const value = environment[name].trim();
  if (value === `$${name}` || value === `\${${name}}`) return false;
  return value.length > 0 || allowEmpty;
}

/** Core reports declarations; each Stack component defines their meaning. */
export function missingStackResources({ environment, resources = [] } = {}) {
  if (!environment || typeof environment !== 'object' || !Array.isArray(resources)) {
    throw new TypeError('Stack resource inspection requires an environment object and resource declarations.');
  }
  return resources.flatMap(({ component, resource }) => {
    const missing = resource.environmentAlternatives.map(({ bindings, allowEmpty }) => (
      Object.entries(bindings)
        .filter(([semantic, name]) => !present(environment, name, allowEmpty.includes(semantic)))
        .map(([, name]) => name)
    ));
    if (missing.some((names) => names.length === 0)) return [];
    const alternatives = resource.environmentAlternatives.map(({ bindings }) => (
      Object.values(bindings).join(' + ')
    ));
    // Name what is still absent: defaults may already supply most bindings.
    const described = alternatives.map((alternative, index) => (
      missing[index].length < alternative.split(' + ').length
        ? `${alternative} (missing ${missing[index].join(', ')})`
        : alternative
    ));
    return [{
      code: 'STACK_RESOURCE_MISSING',
      message: `Stack component ${component} requires ${resource.id}: ${described.join(' OR ')}.`,
      details: { component, resource: resource.id, alternatives, missing },
    }];
  });
}

/**
 * The Stack's declared resource inputs, checked against `environment`, the Env the project's commands receive, with
 * the Stack's defaults beneath it. Only the caller knows that Env (Genesis's own process's is not it), so without one
 * the inputs of declared resources are `unknown`, never `missing`.
 */
export function stackResourceInputs({ environment = null, stack }) {
  if (environment == null && stack.resources.length > 0) return { status: 'unknown', missing: [] };
  const missing = missingStackResources({
    environment: withStackEnvironmentDefaults(environment ?? {}, stack.environmentDefaults),
    resources: stack.resources,
  });
  return { status: missing.length > 0 ? 'missing' : 'present', missing };
}
