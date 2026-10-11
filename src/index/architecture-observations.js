import path from 'node:path';
import { GenesisError } from './errors.js';
import { sha256, stableJson } from './utils.js';

export const ARCHITECTURE_OBSERVATIONS_SCHEMA = 'genesis.architecture-observations.v1';
const collections = ['pages', 'registrations', 'components', 'componentUses', 'entryOperations', 'operationUses'];
const optionalCollections = ['imports'];
const states = ['complete', 'partial', 'unsupported', 'unconfigured'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.length > 0 && !/[\0\r\n]/u.test(value);
const canonical = value => text(value) && value !== '.' && !/[\\]/u.test(value) && !path.posix.isAbsolute(value) && path.posix.normalize(value) === value && !value.split('/').includes('..');
const point = value => object(value) && Number.isSafeInteger(value.line) && value.line > 0 && Number.isSafeInteger(value.column) && value.column > 0;

function requireFact(condition, message) {
  if (!condition) throw new GenesisError('ARCHITECTURE_OBSERVATIONS_INVALID', message);
}

// A finite, framework-independent JSON contract. Inspectors collect evidence;
// this owner validates identities and joins without executing application code.
export function validateArchitectureObservations(document, { files = [], packages = [] } = {}) {
  requireFact(object(document) && document.schema === ARCHITECTURE_OBSERVATIONS_SCHEMA, `Expected ${ARCHITECTURE_OBSERVATIONS_SCHEMA}.`);
  requireFact(text(document.adapter), 'An adapter identity is required.');
  requireFact(Array.isArray(document.inputs), 'inputs must be an array.');
  requireFact(object(document.capabilities), 'capabilities must be an object.');
  for (const name of ['pages', 'components', 'entryOperations', 'operationUses']) requireFact(states.includes(document.capabilities[name]), `Missing or invalid ${name} capability.`);
  if (document.capabilities.imports !== undefined) requireFact(states.includes(document.capabilities.imports), 'Invalid import coverage.');
  requireFact(Array.isArray(document.diagnostics) && document.diagnostics.every(entry => object(entry) && text(entry.code) && text(entry.message)), 'diagnostics must contain code and message.');
  const filesByPath = new Map(files.map(file => [file.path, file]));
  const inputs = new Map();
  for (const input of document.inputs) {
    requireFact(object(input) && canonical(input.path) && text(input.hash), 'Every input needs a canonical project path and content hash.');
    requireFact(!inputs.has(input.path), `Duplicate input ${input.path}.`);
    const file = filesByPath.get(input.path);
    requireFact(file && file.hash === input.hash, `Input ${input.path} does not match the indexed source. Refresh against the same snapshot.`);
    inputs.set(input.path, input);
  }
  const ids = new Map();
  for (const name of [...collections, ...optionalCollections]) {
    requireFact(Array.isArray(document[name]) || (optionalCollections.includes(name) && document[name] === undefined), `${name} must be an array.`);
    for (const record of document[name] || []) {
      requireFact(object(record) && text(record.id) && !ids.has(record.id), `Invalid or duplicate ${name} identity.`);
      requireFact(['resolved', 'unresolved', 'ambiguous'].includes(record.resolution), `${record.id} needs an explicit resolution.`);
      requireFact(Array.isArray(record.evidence) && record.evidence.length > 0, `${record.id} needs source evidence.`);
      for (const evidence of record.evidence) {
        requireFact(object(evidence) && canonical(evidence.path) && inputs.get(evidence.path)?.hash === evidence.hash, `${record.id} evidence must reference a declared input hash.`);
        requireFact(point(evidence.start) && point(evidence.end) && (evidence.end.line > evidence.start.line || (evidence.end.line === evidence.start.line && evidence.end.column > evidence.start.column)), `${record.id} has an impossible source range.`);
        const lines = filesByPath.get(evidence.path)?.lines;
        requireFact(!Number.isInteger(lines) || (evidence.start.line <= lines && (evidence.end.line <= lines || (evidence.end.line === lines + 1 && evidence.end.column === 1))), `${record.id} range exceeds its source.`);
      }
      ids.set(record.id, { name, record });
    }
  }
  function reference(value, names, label) {
    requireFact(ids.has(value) && names.includes(ids.get(value).name), `${label} refers to an unknown definition.`);
  }
  function source(value, label) { requireFact(inputs.has(value), `${label} must identify a declared input file.`); }
  for (const use of document.imports || []) {
    source(use.fromFile, use.id);
    requireFact(text(use.specifier) && Array.isArray(use.names) && use.names.every(text) && typeof use.typeOnly === 'boolean', `${use.id} requires imported names, a specifier and type-only classification.`);
    requireFact(use.evidence.some(evidence => evidence.path === use.fromFile), `${use.id} needs evidence in its importing file.`);
    if (use.resolution === 'resolved') source(use.targetFile, use.id);
  }
  function operation(key, label) {
    requireFact(object(key) && text(key.protocol) && text(key.scope) && text(key.operation), `${label} requires protocol, scope and operation identity.`);
    requireFact(Object.values(key).every(text), `${label} fields must be non-empty strings.`);
    if (key.protocol === 'http') requireFact(text(key.method) && key.method === key.method.toUpperCase(), `${label} requires an uppercase HTTP method.`);
  }
  for (const page of document.pages) {
    requireFact(text(page.title) && text(page.surface) && text(page.kind), `${page.id} requires title, surface and page/screen/scene kind.`);
    source(page.file, page.id);
    if (page.parentId != null) reference(page.parentId, ['pages'], page.id);
  }
  const packagesById = new Map(packages.map(entry => [entry.id, entry]));
  let packageIdentity;
  for (const component of document.components) {
    requireFact(text(component.title), `${component.id} requires a title.`);
    if (component.origin?.kind === 'package') {
      requireFact(component.file == null && packagesById.has(component.origin.packageId) && text(component.origin.importPath) && text(component.origin.symbol), `${component.id} requires a known package boundary and public import identity.`);
      packageIdentity ??= sha256(stableJson(packages));
      requireFact(document.packageIdentity === packageIdentity, 'Package-backed UI observations must match the inspected package snapshot.');
    } else source(component.file, component.id);
  }
  for (const registration of document.registrations) {
    reference(registration.pageId, ['pages'], registration.id);
    requireFact(text(registration.surface) && text(registration.identity), `${registration.id} requires scoped registration identity.`);
  }
  for (const use of document.componentUses) {
    reference(use.parentId, ['pages', 'components', 'componentUses'], use.id);
    if (use.resolution === 'resolved') reference(use.componentId, ['components'], use.id);
  }
  for (const entry of document.entryOperations) {
    operation(entry.key, entry.id);
    if (entry.resolution === 'resolved') source(entry.controllerFile, entry.id);
    if (entry.controllerSymbol != null) requireFact(text(entry.controllerSymbol), `${entry.id} has an invalid symbol.`);
  }
  for (const use of document.operationUses) {
    reference(use.parentId, ['pages', 'components', 'componentUses'], use.id);
    if (use.resolution === 'resolved') operation(use.key, use.id);
  }
  // Parent graphs must be finite. Shared definitions are not duplicate owners.
  for (const name of ['pages', 'componentUses']) for (const record of document[name]) {
    const seen = new Set([record.id]);
    let parent = ids.get(record.parentId)?.record;
    while (parent) {
      requireFact(!seen.has(parent.id), `Containment cycle at ${record.id}.`);
      seen.add(parent.id); parent = ids.get(parent.parentId)?.record;
    }
  }
  return document;
}

export function connectArchitectureObservations(document, files, packages = []) {
  validateArchitectureObservations(document, { files, packages });
  const byPath = new Map(files.map(file => [file.path, file]));
  const entries = new Map();
  for (const entry of document.entryOperations.filter(record => record.resolution === 'resolved')) {
    const key = stableJson(entry.key);
    if (!entries.has(key)) entries.set(key, []);
    entries.get(key).push(entry);
  }
  const connections = document.operationUses.map(use => {
    const matches = use.resolution === 'resolved' ? entries.get(stableJson(use.key)) || [] : [];
    const entry = matches.length === 1 ? matches[0] : null;
    return { id: `connection:${use.id}`, useId: use.id, parentId: use.parentId, key: use.key || null, resolution: entry ? 'resolved' : matches.length > 1 ? 'ambiguous' : 'unresolved', entryId: entry?.id || null, controllerFileId: entry ? byPath.get(entry.controllerFile).id : null, controllerSymbol: entry?.controllerSymbol || null, evidence: [...use.evidence, ...(entry?.evidence || [])] };
  });
  return {
    ...document, connections,
    components: document.components.map(component => ({ ...component, fileId: byPath.get(component.file)?.id || null, subsystemId: component.origin?.kind === 'package' ? packages.find(entry => entry.id === component.origin.packageId).subsystemId : byPath.get(component.file).subsystemId })),
    pages: document.pages.map(page => ({ ...page, fileId: byPath.get(page.file).id, subsystemId: byPath.get(page.file).subsystemId })),
  };
}

export function mergeArchitectureObservations(documents, { files = [], packages = [] } = {}) {
  requireFact(Array.isArray(documents) && documents.length > 0, 'At least one observation document is required.');
  const merged = { schema: ARCHITECTURE_OBSERVATIONS_SCHEMA, adapter: '', inputs: [], capabilities: {}, diagnostics: [], ...Object.fromEntries([...collections, ...optionalCollections].map(name => [name, []])) };
  const adapters = new Set();
  for (const document of documents) {
    requireFact(document?.schema === ARCHITECTURE_OBSERVATIONS_SCHEMA && text(document.adapter) && !adapters.has(document.adapter), 'Every inspector needs a unique adapter identity and the observation schema.');
    adapters.add(document.adapter);
    if (document.packageIdentity != null) {
      requireFact(!merged.packageIdentity || merged.packageIdentity === document.packageIdentity, 'Inspectors disagree about the package snapshot.');
      merged.packageIdentity = document.packageIdentity;
    }
    for (const name of ['inputs', ...collections, ...optionalCollections]) {
      requireFact(Array.isArray(document[name]) || (optionalCollections.includes(name) && document[name] === undefined), `${name} must be an array.`);
      const byId = new Map(merged[name].map(record => [name === 'inputs' ? record.path : record.id, record]));
      for (const record of document[name] || []) {
        requireFact(object(record), `Invalid ${name} record.`);
        const id = name === 'inputs' ? record.path : record.id;
        const previous = byId.get(id);
        requireFact(!previous || stableJson(previous) === stableJson(record), `Conflicting ${name} identity ${id}.`);
        if (!previous) { merged[name].push(record); byId.set(id, record); }
      }
    }
    requireFact(Array.isArray(document.diagnostics), 'diagnostics must be an array.');
    merged.diagnostics.push(...document.diagnostics);
  }
  merged.adapter = [...adapters].sort().join('+');
  for (const capability of ['pages', 'components', 'entryOperations', 'operationUses']) {
    const values = documents.map(document => document.capabilities?.[capability]);
    requireFact(values.every(value => states.includes(value)), `Invalid ${capability} coverage.`);
    merged.capabilities[capability] = new Set(values).size === 1 ? values[0] : 'partial';
  }
  const importCoverage = documents.map(document => document.capabilities?.imports || 'unconfigured');
  merged.capabilities.imports = new Set(importCoverage).size === 1 ? importCoverage[0] : 'partial';
  return validateArchitectureObservations(merged, { files, packages });
}
