import { GenesisError } from './errors.js';

const DEFAULT_LINE = /^- Default `([A-Za-z_][A-Za-z0-9_]*)`: `([^`\r\n]+)`[ \t]*$/u;

function invalid(defaultsPath, message, line, details = {}) {
  throw new GenesisError('STACK_ENVIRONMENT_DEFAULTS_INVALID', message, {
    path: defaultsPath,
    ...(line === undefined ? {} : { line }),
    ...details,
  });
}

export function parseStackEnvironmentDefaultLines(lines, {
  path: defaultsPath = 'stack environment defaults',
} = {}) {
  if (lines === undefined) return [];
  const present = lines.map((line) => line.trim()).filter(Boolean);
  if (present.length === 1 && present[0] === '- Nothing.') return [];
  const defaults = [];
  for (let index = 0; index < lines.length; index += 1) {
    const source = lines[index].trim();
    if (!source) continue;
    const entry = source.match(DEFAULT_LINE);
    if (!entry) {
      invalid(
        defaultsPath,
        'Every Environment defaults entry must be a Default bullet with a backticked name and value.',
        index + 1,
        { observed: source },
      );
    }
    defaults.push({ name: entry[1], value: entry[2] });
  }
  if (defaults.length === 0) {
    invalid(defaultsPath, '## Environment defaults needs at least one Default entry.');
  }
  if (new Set(defaults.map(({ name }) => name)).size !== defaults.length) {
    invalid(defaultsPath, '## Environment defaults contains a duplicate name.');
  }
  return defaults;
}

export function composeStackEnvironmentDefaults(components) {
  const defaults = new Map();
  for (const component of components) {
    for (const declaration of component.environmentDefaults) {
      const existing = defaults.get(declaration.name);
      if (existing && existing.value !== declaration.value) {
        invalid(
          `component:${component.id}`,
          `Stack components declare incompatible defaults for ${declaration.name}.`,
          undefined,
          {
            name: declaration.name,
            sources: [...existing.sources, `component:${component.id}`],
          },
        );
      }
      if (existing) {
        existing.sources.push(`component:${component.id}`);
      } else {
        defaults.set(declaration.name, {
          ...declaration,
          sources: [`component:${component.id}`],
        });
      }
    }
  }
  return [...defaults.values()].sort((left, right) => left.name.localeCompare(right.name));
}

/** Apply public Stack constants beneath explicit host or user environment. */
export function withStackEnvironmentDefaults(environment, defaults = []) {
  if (!environment || typeof environment !== 'object' || Array.isArray(environment)) {
    throw new TypeError('Stack environment resolution requires an environment object.');
  }
  return {
    ...Object.fromEntries(defaults.map(({ name, value }) => [name, value])),
    ...environment,
  };
}
