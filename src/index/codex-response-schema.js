import { GenesisError } from './errors.js';

function responseType(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

const UNSUPPORTED_COMPOSITION_KEYWORDS = Object.freeze([
  'allOf',
  'dependentRequired',
  'dependentSchemas',
  'if',
  'then',
  'else',
  'not',
]);
const JSON_SCHEMA_TYPES = new Set([
  'array',
  'boolean',
  'integer',
  'null',
  'number',
  'object',
  'string',
]);

function comparableType(value) {
  return ['integer', 'number'].includes(value) ? 'number' : value;
}

function schemaTypes(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null;
  let types = null;
  if (typeof schema.type === 'string') types = [schema.type];
  else if (
    Array.isArray(schema.type)
    && schema.type.length > 0
    && schema.type.every((entry) => typeof entry === 'string')
  ) types = schema.type;
  else if (Object.hasOwn(schema, 'const')) types = [responseType(schema.const)];
  else if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    types = schema.enum.map(responseType);
  } else if (schema.properties) types = ['object'];
  else if (schema.items) types = ['array'];
  if (types?.some((type) => !JSON_SCHEMA_TYPES.has(type))) return null;
  return types === null
    ? null
    : new Set(types.map(comparableType));
}

function finitePrimitiveValues(schema) {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return null;
  const values = Object.hasOwn(schema, 'const')
    ? [schema.const]
    : Array.isArray(schema.enum) && schema.enum.length > 0
      ? schema.enum
      : null;
  if (
    values === null
    || values.some((value) => !['string', 'number', 'boolean'].includes(typeof value))
  ) return null;
  return new Set(values.map((value) => `${typeof value}:${JSON.stringify(value)}`));
}

function disjointSets(left, right) {
  return [...left].every((value) => !right.has(value));
}

function alternativesAreProvablyDisjoint(left, right) {
  const leftTypes = schemaTypes(left);
  const rightTypes = schemaTypes(right);
  if (leftTypes && rightTypes && disjointSets(leftTypes, rightTypes)) return true;
  const leftFiniteValues = finitePrimitiveValues(left);
  const rightFiniteValues = finitePrimitiveValues(right);
  if (
    leftFiniteValues
    && rightFiniteValues
    && disjointSets(leftFiniteValues, rightFiniteValues)
  ) return true;
  if (
    leftTypes?.size !== 1
    || !leftTypes.has('object')
    || rightTypes?.size !== 1
    || !rightTypes.has('object')
  ) return false;
  const leftRequired = new Set(Array.isArray(left.required) ? left.required : []);
  const rightRequired = new Set(Array.isArray(right.required) ? right.required : []);
  if (
    left.additionalProperties === false
    && [...rightRequired].some((property) => !Object.hasOwn(left.properties || {}, property))
  ) return true;
  if (
    right.additionalProperties === false
    && [...leftRequired].some((property) => !Object.hasOwn(right.properties || {}, property))
  ) return true;
  for (const property of leftRequired) {
    if (!rightRequired.has(property)) continue;
    const leftValues = finitePrimitiveValues(left.properties?.[property]);
    const rightValues = finitePrimitiveValues(right.properties?.[property]);
    if (leftValues && rightValues && disjointSets(leftValues, rightValues)) return true;
  }
  return false;
}

function assertOneOfCanBecomeAnyOf(alternatives, label, location) {
  if (
    !Array.isArray(alternatives)
    || alternatives.length === 0
    || alternatives.some((entry) => (
      !entry || typeof entry !== 'object' || Array.isArray(entry)
    ))
  ) {
    throw new GenesisError(
      'CODEX_RESULT_SCHEMA_UNSUPPORTED',
      `${label} has a malformed oneOf composition.`,
      { keyword: 'oneOf', location },
    );
  }
  for (let left = 0; left < alternatives.length; left += 1) {
    for (let right = left + 1; right < alternatives.length; right += 1) {
      if (alternativesAreProvablyDisjoint(alternatives[left], alternatives[right])) continue;
      throw new GenesisError(
        'CODEX_RESULT_SCHEMA_UNSUPPORTED',
        `${label} has oneOf alternatives that cannot be safely projected to anyOf.`,
        { keyword: 'oneOf', location, alternatives: [left, right] },
      );
    }
  }
}

function projectNode(value, label, location) {
  if (Array.isArray(value)) {
    return value.map((entry, index) => projectNode(entry, label, `${location}[${index}]`));
  }
  if (value === null || typeof value !== 'object') return value;
  for (const keyword of UNSUPPORTED_COMPOSITION_KEYWORDS) {
    if (!Object.hasOwn(value, keyword)) continue;
    throw new GenesisError(
      'CODEX_RESULT_SCHEMA_UNSUPPORTED',
      `${label} uses unsupported response-schema composition ${keyword}.`,
      { keyword, location },
    );
  }
  if (Object.hasOwn(value, 'oneOf') && Object.hasOwn(value, 'anyOf')) {
    throw new GenesisError(
      'CODEX_RESULT_SCHEMA_UNSUPPORTED',
      `${label} cannot combine oneOf and anyOf at the same schema location.`,
      { keyword: 'oneOf', location },
    );
  }
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    if (['$schema', '$id', '$comment', 'title'].includes(key)) {
      continue;
    }
    if (key === 'oneOf') {
      assertOneOfCanBecomeAnyOf(entry, label, `${location}.oneOf`);
      result.anyOf = projectNode(entry, label, `${location}.anyOf`);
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
    result[key] = projectNode(entry, label, `${location}.${key}`);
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
 * A oneOf becomes anyOf only when its alternatives are mechanically proven
 * mutually exclusive, so this projection cannot broaden accepted values.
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
  return projectNode(parsed, label, '$');
}
