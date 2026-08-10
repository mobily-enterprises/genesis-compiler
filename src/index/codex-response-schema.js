import { GenesisError } from './errors.js';

function responseType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function projectNode(value) {
  if (Array.isArray(value)) return value.map(projectNode);
  if (value === null || typeof value !== 'object') return value;
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (['$schema', '$id', '$comment', 'title', 'allOf', 'if', 'then', 'else', 'not'].includes(key)) {
      continue;
    }
    if (key === 'oneOf') {
      result.anyOf = projectNode(entry);
      continue;
    }
    if ([
      'default',
      'examples',
      'format',
      'maxItems',
      'maxLength',
      'maximum',
      'minItems',
      'minLength',
      'minimum',
      'multipleOf',
      'pattern',
      'uniqueItems',
    ].includes(key)) continue;
    result[key] = projectNode(entry);
  }
  if (!Object.hasOwn(result, 'type') && Object.hasOwn(result, 'const')) {
    result.type = responseType(result.const);
  }
  if (!Object.hasOwn(result, 'type') && Array.isArray(result.enum) && result.enum.length > 0) {
    const types = [...new Set(result.enum.map(responseType))];
    result.type = types.length === 1 ? types[0] : types;
  }
  if (!Object.hasOwn(result, 'type') && result.properties) result.type = 'object';
  if (!Object.hasOwn(result, 'type') && result.items) result.type = 'array';
  if (result.type === 'object' && result.properties) {
    const properties = Object.keys(result.properties);
    const required = new Set(result.required || []);
    const missing = properties.filter((property) => !required.has(property));
    if (missing.length > 0) {
      throw new GenesisError(
        'CODEX_RESULT_SCHEMA_UNSUPPORTED',
        'A model response schema must require every declared object property.',
        { properties: missing },
      );
    }
    result.additionalProperties = false;
  }
  return result;
}

/**
 * Projects Genesis's strict deterministic schema onto the structural subset
 * accepted by Codex structured output. Deterministic validation still applies
 * every omitted bound, pattern, and uniqueness rule to the returned value.
 */
export function buildCodexResponseFormatSchema(source, label = 'Codex result schema') {
  let parsed;
  try {
    parsed = typeof source === 'string' || Buffer.isBuffer(source)
      ? JSON.parse(source.toString('utf8'))
      : structuredClone(source);
  } catch (error) {
    throw new GenesisError(
      'CODEX_RESULT_SCHEMA_UNSUPPORTED',
      `${label} is not valid JSON.`,
      { cause: error.message },
    );
  }
  return projectNode(parsed);
}
