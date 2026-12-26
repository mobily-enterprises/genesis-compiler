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
      // The Stack's resources are the project's own (component `project`, from genesis/stack.md `## Resources`); a
      // caller passing a component's resource is told the component's id.
      message: `${component === 'project' ? `The project's \`${resource.id}\` resource needs`
        : `Stack component ${component} requires ${resource.id}:`} ${described.join(' OR ')}.`,
      details: { component, resource: resource.id, alternatives, missing },
    }];
  });
}

// The names a resource binds a semantic to: its own bindings only, so a semantic such as `constructor` is not taken
// for one every object inherits.
function boundNames(resource, semantic) {
  return [...new Set([resource.optionalBindings, ...resource.environmentAlternatives.map(({ bindings }) => bindings)]
    .filter((bindings) => Object.hasOwn(bindings, semantic)).map((bindings) => bindings[semantic]))];
}

/**
 * A component's code reads some names directly, whatever the project declares: its piece fixes them
 * (`fixedBindings`). Each one the project's own resource of the same id binds to another environment name, or does not
 * bind, is named with its fix. A project that declares no resource of that id chose so: its component is skipped.
 */
export function changedFixedBindings(stack) {
  const own = new Map(stack.resources.map(({ resource }) => [resource.id, resource]));
  return stack.components.flatMap((component) => (component.resources || []).flatMap((declared) => {
    const resource = own.get(declared.id);
    if (!resource) return [];
    return (declared.fixedBindings || []).flatMap((semantic) => {
      const [name] = boundNames(declared, semantic);
      const bound = boundNames(resource, semantic);
      if (bound.length === 1 && bound[0] === name) return [];
      const found = bound.length === 0
        ? `the project's \`${declared.id}\` resource does not bind it`
        : `the project's \`${declared.id}\` resource binds it to ${bound.map((other) => `\`${other}\``).join(' and ')}`;
      return [{
        code: 'STACK_RESOURCE_BINDING_CHANGED',
        message: `Stack component ${component.id} reads \`${semantic}\` from exactly \`${name}\`, but ${found}: `
          + `bind it to \`${name}\` in genesis/stack.md \`## Resources\`.`,
        details: { component: component.id, resource: declared.id, semantic, name, bound },
      }];
    });
  }));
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
