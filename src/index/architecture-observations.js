import path from 'node:path';
import { GenesisError } from './errors.js';
import { sha256, stableJson } from './utils.js';

export const ARCHITECTURE_OBSERVATIONS_SCHEMA = 'genesis.architecture-observations.v1';
const collections = ['pages', 'registrations', 'components', 'componentUses', 'entryOperations', 'operationUses'];
const optionalCollections = ['imports'];
// Call-web collections appear only when an inspector declares them, so
// documents and merges without them keep their exact v1 shape.
const callCollections = ['functions', 'calls', 'entryPoints'];
const states = ['complete', 'partial', 'unsupported', 'unconfigured'];
export const FUNCTION_KINDS = Object.freeze(['function', 'method', 'constructor', 'arrow', 'closure', 'module']);
export const CALL_CERTAINTIES = Object.freeze(['exact', 'probable', 'unresolved']);
export const CALL_METHODS = Object.freeze(['checker', 'di-binding', 'route-action', 'argument-flow', 'import-scope', 'same-file-name', 'self', 'receiver-name', 'none']);
export const EXACT_CALL_METHODS = Object.freeze(['checker', 'di-binding', 'route-action', 'self', 'argument-flow']);
export const ENTRY_POINT_KINDS = Object.freeze(['page', 'component', 'route', 'action', 'library-export', 'cli-command', 'job', 'program-operation', 'test']);
export const MAX_CALL_TARGETS = 16;
export const MAX_CALLS_PER_FILE = 2000;
export const MAX_CALLEE_LENGTH = 120;
// A file's top-level code is `fn:<path>#module`; every other function is named by its start.
export const functionId = (file, start, kind) => kind === 'module' ? `fn:${file}#module` : `fn:${file}#${start.line}:${start.column}`;
const before = (left, right) => left.line < right.line || (left.line === right.line && left.column < right.column);
const notAfter = (left, right) => !before(right, left);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.length > 0 && !/[\0\r\n]/u.test(value);
const canonical = value => text(value) && value !== '.' && !/[\\]/u.test(value) && !path.posix.isAbsolute(value) && path.posix.normalize(value) === value && !value.split('/').includes('..');
const point = value => object(value) && Number.isSafeInteger(value.line) && value.line > 0 && Number.isSafeInteger(value.column) && value.column > 0;

function requireFact(condition, message) {
  if (!condition) throw new GenesisError('ARCHITECTURE_OBSERVATIONS_INVALID', message);
}

function validateCallWebFacts(document, ids, inputs, functionReference, operation) {
  requireFact(document.calls === undefined || Array.isArray(document.functions), 'calls require functions.');
  const functions = new Map();
  for (const entry of document.functions || []) {
    requireFact(inputs.has(entry.file), `${entry.id} must identify a declared input file.`);
    requireFact(point(entry.start) && point(entry.end) && before(entry.start, entry.end), `${entry.id} has an impossible source range.`);
    requireFact(entry.id === functionId(entry.file, entry.start, entry.kind), `${entry.id} must be fn:<path>#<start line>:<start column> (fn:<path>#module for module code).`);
    requireFact(FUNCTION_KINDS.includes(entry.kind) && typeof entry.name === 'string' && !/[\0\r\n]/u.test(entry.name), `${entry.id} needs a known kind and a name (empty when anonymous).`);
    requireFact(entry.kind !== 'module' || (entry.start.line === 1 && entry.start.column === 1), `${entry.id} module code starts at 1:1.`);
    requireFact(entry.container == null || text(entry.container), `${entry.id} has an invalid container.`);
    requireFact(entry.exported === undefined || typeof entry.exported === 'boolean', `${entry.id} has an invalid export flag.`);
    requireFact(entry.evidence.every(evidence => evidence.path === entry.file), `${entry.id} evidence must be in its own file.`);
    functions.set(entry.id, entry);
  }
  const perFile = new Map();
  for (const call of document.calls || []) {
    const from = functions.get(call.fromFunctionId);
    requireFact(from && Array.isArray(call.targets) && call.targets.every(target => functions.has(target)) && new Set(call.targets).size === call.targets.length, `${call.id} must reference known caller and target functions.`);
    requireFact(CALL_CERTAINTIES.includes(call.certainty) && CALL_METHODS.includes(call.method), `${call.id} needs a known certainty and method.`);
    requireFact(typeof call.callee === 'string' && call.callee.length <= MAX_CALLEE_LENGTH && !call.callee.includes('\0'), `${call.id} callee text must be at most ${MAX_CALLEE_LENGTH} characters.`);
    if (call.certainty === 'exact') requireFact(call.resolution === 'resolved' && call.targets.length === 1 && EXACT_CALL_METHODS.includes(call.method), `${call.id} exact calls need one resolved target from a resolver.`);
    if (call.certainty === 'probable') requireFact(call.method !== 'none' && ((call.resolution === 'resolved' && call.targets.length === 1) || (call.resolution === 'ambiguous' && call.targets.length >= 2 && call.targets.length <= MAX_CALL_TARGETS)), `${call.id} probable calls need one resolved or 2-${MAX_CALL_TARGETS} ambiguous targets.`);
    if (call.certainty === 'unresolved') requireFact(call.resolution === 'unresolved' && call.targets.length === 0 && call.method === 'none', `${call.id} unresolved calls have no targets and no method.`);
    requireFact(call.evidence.every(evidence => evidence.path === from.file && notAfter(from.start, evidence.start) && notAfter(evidence.end, from.end)), `${call.id} evidence must lie inside its caller.`);
    perFile.set(from.file, (perFile.get(from.file) || 0) + 1);
    requireFact(perFile.get(from.file) <= MAX_CALLS_PER_FILE, `${from.file} has more than ${MAX_CALLS_PER_FILE} call records; truncate with CALLS_TRUNCATED.`);
  }
  for (const entry of document.entryPoints || []) {
    requireFact(ENTRY_POINT_KINDS.includes(entry.kind) && text(entry.title), `${entry.id} needs a known kind and a title.`);
    requireFact(inputs.has(entry.file), `${entry.id} must identify a declared input file.`);
    requireFact(Array.isArray(entry.functionIds), `${entry.id} needs function identities.`);
    for (const value of entry.functionIds) functionReference(value, entry.id);
    if (entry.pageId != null) requireFact(ids.get(entry.pageId)?.name === 'pages', `${entry.id} refers to an unknown page.`);
    if (entry.componentId != null) requireFact(ids.get(entry.componentId)?.name === 'components', `${entry.id} refers to an unknown component.`);
    if (entry.operationKey != null) operation(entry.operationKey, entry.id);
    if (entry.actionId != null) requireFact(text(entry.actionId), `${entry.id} has an invalid action identity.`);
  }
}

// A finite, framework-independent JSON contract. Inspectors collect evidence;
// this owner validates identities and joins without executing application code.
export function validateArchitectureObservations(document, { files = [], packages = [] } = {}) {
  requireFact(object(document) && document.schema === ARCHITECTURE_OBSERVATIONS_SCHEMA, `Expected ${ARCHITECTURE_OBSERVATIONS_SCHEMA}.`);
  requireFact(text(document.adapter), 'An adapter identity is required.');
  requireFact(Array.isArray(document.inputs), 'inputs must be an array.');
  requireFact(object(document.capabilities), 'capabilities must be an object.');
  for (const name of ['pages', 'components', 'entryOperations', 'operationUses']) requireFact(states.includes(document.capabilities[name]), `Missing or invalid ${name} capability.`);
  for (const name of ['imports', ...callCollections]) if (document.capabilities[name] !== undefined) requireFact(states.includes(document.capabilities[name]), `Invalid ${name} coverage.`);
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
  for (const name of [...collections, ...optionalCollections, ...callCollections]) {
    requireFact(Array.isArray(document[name]) || (!collections.includes(name) && document[name] === undefined), `${name} must be an array.`);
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
  // Without a function table (a saved compact copy), caller identities stay opaque strings.
  const hasFunctions = Array.isArray(document.functions);
  function functionReference(value, label) {
    if (hasFunctions) reference(value, ['functions'], label);
    else requireFact(text(value), `${label} has an invalid function identity.`);
  }
  for (const entry of document.entryOperations) {
    if (entry.controllerFunctionId !== undefined) functionReference(entry.controllerFunctionId, entry.id);
    if (entry.actionId !== undefined) requireFact(text(entry.actionId), `${entry.id} has an invalid action identity.`);
  }
  for (const use of document.operationUses) {
    requireFact(use.parentId != null || use.fromFunctionId !== undefined, `${use.id} needs a page/component parent or a caller function.`);
    if (use.parentId != null) reference(use.parentId, ['pages', 'components', 'componentUses'], use.id);
    if (use.fromFunctionId !== undefined) functionReference(use.fromFunctionId, use.id);
    if (use.resolution === 'resolved') operation(use.key, use.id);
    if (use.keyCertainty !== undefined) requireFact(use.resolution === 'resolved' && ['exact', 'probable'].includes(use.keyCertainty), `${use.id} key certainty applies only to a resolved key.`);
  }
  validateCallWebFacts(document, ids, inputs, functionReference, operation);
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
    // Caller facts appear only for function-level uses; an exact key alone makes an exact bridge.
    const bridge = use.fromFunctionId === undefined ? {} : { fromFunctionId: use.fromFunctionId, controllerFunctionId: entry?.controllerFunctionId ?? null, certainty: entry ? (use.keyCertainty === 'exact' ? 'exact' : 'probable') : null };
    return { id: `connection:${use.id}`, useId: use.id, parentId: use.parentId ?? null, key: use.key || null, resolution: entry ? 'resolved' : matches.length > 1 ? 'ambiguous' : 'unresolved', entryId: entry?.id || null, controllerFileId: entry ? byPath.get(entry.controllerFile).id : null, controllerSymbol: entry?.controllerSymbol || null, evidence: [...use.evidence, ...(entry?.evidence || [])], ...bridge };
  });
  return {
    ...document, connections,
    components: document.components.map(component => ({ ...component, fileId: byPath.get(component.file)?.id || null, subsystemId: component.origin?.kind === 'package' ? packages.find(entry => entry.id === component.origin.packageId).subsystemId : byPath.get(component.file).subsystemId })),
    pages: document.pages.map(page => ({ ...page, fileId: byPath.get(page.file).id, subsystemId: byPath.get(page.file).subsystemId })),
  };
}

const sameFunction = (left, right) => ['file', 'name', 'kind'].every(field => left[field] === right[field])
  && stableJson([left.start, left.end]) === stableJson([right.start, right.end]);

export function mergeArchitectureObservations(documents, { files = [], packages = [] } = {}) {
  requireFact(Array.isArray(documents) && documents.length > 0, 'At least one observation document is required.');
  const merged = { schema: ARCHITECTURE_OBSERVATIONS_SCHEMA, adapter: '', inputs: [], capabilities: {}, diagnostics: [], ...Object.fromEntries([...collections, ...optionalCollections].map(name => [name, []])) };
  const declared = callCollections.filter(name => documents.some(document => document?.[name] !== undefined));
  for (const name of declared) merged[name] = [];
  const adapters = new Set();
  for (const document of documents) {
    requireFact(document?.schema === ARCHITECTURE_OBSERVATIONS_SCHEMA && text(document.adapter) && !adapters.has(document.adapter), 'Every inspector needs a unique adapter identity and the observation schema.');
    adapters.add(document.adapter);
    if (document.packageIdentity != null) {
      requireFact(!merged.packageIdentity || merged.packageIdentity === document.packageIdentity, 'Inspectors disagree about the package snapshot.');
      merged.packageIdentity = document.packageIdentity;
    }
    for (const name of ['inputs', ...collections, ...optionalCollections, ...declared]) {
      requireFact(Array.isArray(document[name]) || (!collections.includes(name) && name !== 'inputs' && document[name] === undefined), `${name} must be an array.`);
      const byId = new Map(merged[name].map(record => [name === 'inputs' ? record.path : record.id, record]));
      for (const record of document[name] || []) {
        requireFact(object(record), `Invalid ${name} record.`);
        const id = name === 'inputs' ? record.path : record.id;
        const previous = byId.get(id);
        if (name === 'functions') {
          // The same function seen by two inspectors is one record; on
          // disagreement the inspector earlier in Stack order wins.
          if (previous && !sameFunction(previous, record)) merged.diagnostics.push({ code: 'FUNCTION_CONFLICT', path: record.file, message: `${document.adapter} and ${previous.adapter} disagree about ${id}; ${previous.adapter} is kept.` });
          if (!previous) { const kept = { ...record, adapter: document.adapter }; merged[name].push(kept); byId.set(id, kept); }
          continue;
        }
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
  // An optional coverage is checked before combining, as one document alone
  // would be: a disagreement becomes partial and would hide an invalid value.
  for (const capability of ['imports', ...callCollections]) {
    if (capability !== 'imports' && !documents.some(document => document.capabilities?.[capability] !== undefined)) continue;
    const values = documents.map(document => document.capabilities?.[capability] === undefined ? 'unconfigured' : document.capabilities[capability]);
    requireFact(values.every(value => states.includes(value)), `Invalid ${capability} coverage.`);
    merged.capabilities[capability] = new Set(values).size === 1 ? values[0] : 'partial';
  }
  return validateArchitectureObservations(merged, { files, packages });
}
