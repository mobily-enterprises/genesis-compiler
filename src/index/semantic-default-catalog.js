import { readFile } from 'node:fs/promises';

import { fail } from './errors.js';
import { sha256, stableJson } from './utils.js';

const CATALOG_SCHEMA_VERSION = 1;
const DEFAULT_ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+@[1-9][0-9]*$/u;
const GROUP_ID = /^[a-z][a-z0-9-]*$/u;
const ASSERTION_KEY = /^[a-z][a-z0-9-]*$/u;

const BOUNDARY_KINDS = Object.freeze([
  'component',
  'document',
  'library',
  'service',
  'plugin',
  'command',
]);
const PROVIDE_KINDS = Object.freeze([
  'component',
  'document',
  'library',
  'function',
  'method',
  'service',
  'plugin',
  'command',
  'value',
]);
const SUBJECT_KINDS = Object.freeze(['semantic-type', 'inherited', 'none']);
const FIELD_SELECTION_MODES = Object.freeze(['all-declared', 'default-writable']);
const OVERRIDE_SLOTS = Object.freeze(['fields', 'afterSave', 'onCancel']);

const catalogState = new WeakMap();

function invalid(message, details = undefined) {
  fail('SEMANTIC_DEFAULT_CATALOG_INVALID', message, details);
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value, keys, label) {
  if (!isObject(value)) {
    invalid(`${label} must be an object.`, { label, actual: value });
  }
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
    invalid(`${label} has fields outside its fixed contract.`, {
      label,
      expected,
      actual,
    });
  }
}

function text(value, label, pattern = null) {
  if (typeof value !== 'string' || value.length === 0 || (pattern && !pattern.test(value))) {
    invalid(`${label} is invalid.`, { label, actual: value });
  }
  return value;
}

function integer(value, label, { minimum = 0 } = {}) {
  if (!Number.isInteger(value) || value < minimum) {
    invalid(`${label} must be an integer no smaller than ${minimum}.`, {
      label,
      actual: value,
    });
  }
  return value;
}

function boolean(value, label) {
  if (typeof value !== 'boolean') {
    invalid(`${label} must be boolean.`, { label, actual: value });
  }
  return value;
}

function orderedUniqueValues(value, label, allowed, { nonEmpty = false } = {}) {
  if (!Array.isArray(value) || (nonEmpty && value.length === 0)) {
    invalid(`${label} must be ${nonEmpty ? 'a non-empty' : 'an'} array.`, {
      label,
      actual: value,
    });
  }
  const positions = new Map(allowed.map((entry, index) => [entry, index]));
  let previous = -1;
  const seen = new Set();
  for (const entry of value) {
    if (!positions.has(entry)) {
      invalid(`${label} contains an unsupported value.`, { label, value: entry });
    }
    if (seen.has(entry)) {
      invalid(`${label} contains a duplicate value.`, { label, value: entry });
    }
    const position = positions.get(entry);
    if (position <= previous) {
      invalid(`${label} is not in canonical order.`, { label, values: value });
    }
    seen.add(entry);
    previous = position;
  }
  return [...value];
}

function uniqueDefaultIds(value, label) {
  if (!Array.isArray(value)) {
    invalid(`${label} must be an array.`, { label, actual: value });
  }
  const seen = new Set();
  return value.map((entry) => {
    const id = text(entry, `${label} entry`, DEFAULT_ID);
    if (seen.has(id)) {
      invalid(`${label} contains a duplicate semantic-default id.`, { label, id });
    }
    seen.add(id);
    return id;
  });
}

function validateApplicability(value, id) {
  const label = `Semantic-default applicability for ${id}`;
  exactKeys(value, [
    'boundaryKinds',
    'provideKinds',
    'subject',
    'requiresStructuredFields',
    'minimumFields',
    'minimumIdentityFields',
    'minimumEditableFields',
  ], label);
  return {
    boundaryKinds: orderedUniqueValues(
      value.boundaryKinds,
      `${label} boundaryKinds`,
      BOUNDARY_KINDS,
      { nonEmpty: true },
    ),
    provideKinds: orderedUniqueValues(
      value.provideKinds,
      `${label} provideKinds`,
      PROVIDE_KINDS,
      { nonEmpty: true },
    ),
    subject: orderedUniqueValues([value.subject], `${label} subject`, SUBJECT_KINDS, {
      nonEmpty: true,
    })[0],
    requiresStructuredFields: boolean(
      value.requiresStructuredFields,
      `${label} requiresStructuredFields`,
    ),
    minimumFields: integer(value.minimumFields, `${label} minimumFields`),
    minimumIdentityFields: integer(
      value.minimumIdentityFields,
      `${label} minimumIdentityFields`,
    ),
    minimumEditableFields: integer(
      value.minimumEditableFields,
      `${label} minimumEditableFields`,
    ),
  };
}

function validateFieldSelection(value, id) {
  if (value === null) return null;
  const label = `Semantic-default fieldSelection for ${id}`;
  exactKeys(value, ['mode', 'excludeIdentity'], label);
  return {
    mode: orderedUniqueValues([value.mode], `${label} mode`, FIELD_SELECTION_MODES, {
      nonEmpty: true,
    })[0],
    excludeIdentity: boolean(value.excludeIdentity, `${label} excludeIdentity`),
  };
}

function validateNavigation(value, id) {
  if (value === null) return null;
  const label = `Semantic-default navigation for ${id}`;
  exactKeys(value, ['afterSave', 'onCancel'], label);
  for (const key of ['afterSave', 'onCancel']) {
    if (value[key] !== 'unique-used-detail-if-present') {
      invalid(`${label} ${key} is invalid.`, { id, key, actual: value[key] });
    }
  }
  return {
    afterSave: value.afterSave,
    onCancel: value.onCancel,
  };
}

function validateAssertions(value, id) {
  const label = `Semantic-default assertions for ${id}`;
  if (!Array.isArray(value) || value.length === 0) {
    invalid(`${label} must be a non-empty array.`, { id, actual: value });
  }
  const keys = new Set();
  return value.map((assertion, index) => {
    const assertionLabel = `${label}[${index}]`;
    exactKeys(assertion, ['key', 'text'], assertionLabel);
    const key = text(assertion.key, `${assertionLabel} key`, ASSERTION_KEY);
    if (keys.has(key)) {
      invalid(`${label} contains a duplicate assertion key.`, { id, key });
    }
    keys.add(key);
    return {
      key,
      text: text(assertion.text, `${assertionLabel} text`),
    };
  });
}

function validateEntry(value, index) {
  const label = `Semantic-default entry ${index + 1}`;
  exactKeys(value, [
    'id',
    'title',
    'exclusiveGroup',
    'appliesTo',
    'includes',
    'fieldSelection',
    'navigation',
    'overrideSlots',
    'assertions',
  ], label);
  const id = text(value.id, `${label} id`, DEFAULT_ID);
  const exclusiveGroup = value.exclusiveGroup === null
    ? null
    : text(value.exclusiveGroup, `${label} exclusiveGroup`, GROUP_ID);
  return {
    id,
    title: text(value.title, `${label} title`),
    exclusiveGroup,
    appliesTo: validateApplicability(value.appliesTo, id),
    includes: uniqueDefaultIds(value.includes, `Semantic-default includes for ${id}`),
    fieldSelection: validateFieldSelection(value.fieldSelection, id),
    navigation: validateNavigation(value.navigation, id),
    overrideSlots: orderedUniqueValues(
      value.overrideSlots,
      `Semantic-default overrideSlots for ${id}`,
      OVERRIDE_SLOTS,
    ),
    assertions: validateAssertions(value.assertions, id),
  };
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function includeTree(entry, byId) {
  return {
    definition: entry,
    includes: entry.includes.map((id) => includeTree(byId.get(id), byId)),
  };
}

function includeClosure(entry, byId) {
  const result = [];
  const seen = new Set();
  function visit(current) {
    for (const id of current.includes) {
      if (!seen.has(id)) {
        seen.add(id);
        result.push(id);
        visit(byId.get(id));
      }
    }
  }
  visit(entry);
  return Object.freeze(result);
}

function validatedCatalog(value) {
  if (catalogState.has(value)) return value;
  return validateSemanticDefaultCatalog(value);
}

export function validateSemanticDefaultCatalog(value, {
  source = 'semantic-default catalog',
} = {}) {
  exactKeys(value, ['schemaVersion', 'catalogVersion', 'entries'], 'Semantic-default catalog');
  if (value.schemaVersion !== CATALOG_SCHEMA_VERSION) {
    invalid('The semantic-default catalog schema version is unsupported.', {
      source,
      expected: CATALOG_SCHEMA_VERSION,
      actual: value.schemaVersion,
    });
  }
  const catalogVersion = integer(value.catalogVersion, 'Catalog version', { minimum: 1 });
  if (!Array.isArray(value.entries)) {
    invalid('Semantic-default catalog entries must be an array.', {
      source,
      actual: value.entries,
    });
  }

  const entries = value.entries.map(validateEntry);
  const byId = new Map();
  for (const entry of entries) {
    if (byId.has(entry.id)) {
      invalid('The semantic-default catalog contains a duplicate id.', {
        source,
        id: entry.id,
      });
    }
    byId.set(entry.id, entry);
  }

  const positions = new Map(entries.map((entry, index) => [entry.id, index]));
  for (const entry of entries) {
    let previous = -1;
    for (const includedId of entry.includes) {
      if (!byId.has(includedId)) {
        invalid('A semantic-default include does not exist in the catalog.', {
          source,
          id: entry.id,
          include: includedId,
        });
      }
      const position = positions.get(includedId);
      if (position <= previous) {
        invalid('Semantic-default includes do not follow catalog order.', {
          source,
          id: entry.id,
          includes: entry.includes,
        });
      }
      previous = position;
    }
  }

  const visiting = new Set();
  const visited = new Set();
  function visit(id, trail) {
    if (visiting.has(id)) {
      const start = trail.indexOf(id);
      invalid('The semantic-default include graph contains a cycle.', {
        source,
        cycle: [...trail.slice(start), id],
      });
    }
    if (visited.has(id)) return;
    visiting.add(id);
    const nextTrail = [...trail, id];
    for (const includedId of byId.get(id).includes) visit(includedId, nextTrail);
    visiting.delete(id);
    visited.add(id);
  }
  for (const entry of entries) visit(entry.id, []);

  const catalog = {
    schemaVersion: CATALOG_SCHEMA_VERSION,
    catalogVersion,
    entries,
  };
  const hashes = new Map(entries.map((entry) => [
    entry.id,
    sha256(stableJson(includeTree(entry, byId))),
  ]));
  const closures = new Map(entries.map((entry) => [
    entry.id,
    includeClosure(entry, byId),
  ]));
  deepFreeze(catalog);
  catalogState.set(catalog, { byId, hashes, closures, source });
  return catalog;
}

export function semanticDefaultEntry(catalogValue, id, { required = false } = {}) {
  const catalog = validatedCatalog(catalogValue);
  const entry = catalogState.get(catalog).byId.get(id) || null;
  if (!entry && required) {
    invalid('The semantic-default identity does not exist in the catalog.', { id });
  }
  return entry;
}

export function semanticDefaultHash(catalogValue, id) {
  const catalog = validatedCatalog(catalogValue);
  const hash = catalogState.get(catalog).hashes.get(id);
  if (!hash) invalid('The semantic-default identity does not exist in the catalog.', { id });
  return hash;
}

export function semanticDefaultIncludeClosure(catalogValue, id) {
  const catalog = validatedCatalog(catalogValue);
  const closure = catalogState.get(catalog).closures.get(id);
  if (!closure) invalid('The semantic-default identity does not exist in the catalog.', { id });
  return closure;
}

export function assertSemanticDefaultCatalogCompatibility(previousValue, nextValue) {
  const previous = validatedCatalog(previousValue);
  const next = validatedCatalog(nextValue);
  const previousState = catalogState.get(previous);
  const nextState = catalogState.get(next);
  for (const entry of previous.entries) {
    if (!nextState.byId.has(entry.id)) {
      fail(
        'SEMANTIC_DEFAULT_CATALOG_MISMATCH',
        `The next semantic-default catalog removes immutable identity ${entry.id}.`,
        { id: entry.id },
      );
    }
    const expected = previousState.hashes.get(entry.id);
    const actual = nextState.hashes.get(entry.id);
    if (actual !== expected) {
      fail(
        'SEMANTIC_DEFAULT_CATALOG_MISMATCH',
        `The meaning of semantic-default identity ${entry.id} changed.`,
        { id: entry.id, expectedSemanticHash: expected, actualSemanticHash: actual },
      );
    }
  }
  return next;
}

export async function loadSemanticDefaultCatalog(input, {
  expectedCatalog = null,
} = {}) {
  if (!(typeof input === 'string' && input.length > 0) && !(input instanceof URL)) {
    invalid('Loading a semantic-default catalog requires an explicit path or URL.', {
      actual: input,
    });
  }
  let location = input;
  if (typeof input === 'string' && /^file:/u.test(input)) {
    try {
      location = new URL(input);
    } catch (error) {
      invalid('The semantic-default catalog URL is invalid.', {
        input,
        cause: error.message,
      });
    }
  }
  if (location instanceof URL && location.protocol !== 'file:') {
    invalid('The semantic-default catalog URL must use the file protocol.', {
      input: location.href,
    });
  }

  let source;
  try {
    source = await readFile(location, 'utf8');
  } catch (error) {
    invalid('The semantic-default catalog could not be read.', {
      input: String(input),
      cause: error.message,
    });
  }
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    invalid('The semantic-default catalog is not valid JSON.', {
      input: String(input),
      cause: error.message,
    });
  }
  const catalog = validateSemanticDefaultCatalog(value, { source: String(input) });
  return expectedCatalog
    ? assertSemanticDefaultCatalogCompatibility(expectedCatalog, catalog)
    : catalog;
}
