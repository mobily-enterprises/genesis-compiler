function present(environment, name, allowEmpty) {
  if (!Object.hasOwn(environment, name) || typeof environment[name] !== 'string') return false;
  const value = environment[name].trim();
  if (value === `$${name}` || value === `\${${name}}`) return false;
  return value.length > 0 || allowEmpty.includes(name);
}

function satisfied(environment, resource) {
  return resource.environmentAlternatives.some(({ required, allowEmpty }) => (
    required.every((name) => present(environment, name, allowEmpty))
  ));
}

/** Core evaluates declarations; each Stack component defines their meaning. */
export function preflightStackResources({ environment = process.env, resources = [] } = {}) {
  if (!environment || typeof environment !== 'object' || !Array.isArray(resources)) {
    throw new TypeError('Stack preflight requires an environment object and resource declarations.');
  }
  for (const { component, resource } of resources) {
    if (satisfied(environment, resource)) continue;
    const alternatives = resource.environmentAlternatives.map(({ required }) => required.join(' + '));
    return Object.freeze({
      code: 'STACK_RESOURCE_MISSING',
      message: `Stack component ${component} requires ${resource.id}: ${alternatives.join(' OR ')}.`,
      details: Object.freeze({ component, resource: resource.id, alternatives }),
    });
  }
  return null;
}
