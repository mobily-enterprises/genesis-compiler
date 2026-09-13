function present(environment, name, allowEmpty = false) {
  if (!Object.hasOwn(environment, name) || typeof environment[name] !== 'string') return false;
  const value = environment[name].trim();
  if (value === `$${name}` || value === `\${${name}}`) return false;
  return value.length > 0 || allowEmpty;
}

/** Core reports declarations; each Stack component defines their meaning. */
export function missingStackResources({ environment = process.env, resources = [] } = {}) {
  if (!environment || typeof environment !== 'object' || !Array.isArray(resources)) {
    throw new TypeError('Stack resource inspection requires an environment object and resource declarations.');
  }
  return resources.flatMap(({ component, resource }) => {
    const satisfied = resource.environmentAlternatives.some(({ bindings, allowEmpty }) => (
      Object.entries(bindings).every(([semantic, name]) => (
        present(environment, name, allowEmpty.includes(semantic))
      ))
    ));
    if (satisfied) return [];
    const alternatives = resource.environmentAlternatives.map(({ bindings }) => (
      Object.values(bindings).join(' + ')
    ));
    return [{
      code: 'STACK_RESOURCE_MISSING',
      message: `Stack component ${component} requires ${resource.id}: ${alternatives.join(' OR ')}.`,
      details: { component, resource: resource.id, alternatives },
    }];
  });
}
