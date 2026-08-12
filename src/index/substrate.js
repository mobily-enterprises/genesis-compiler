import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  normalizeSubstrateStrategyId,
  substrateStrategyRegistry,
} from './substrate-strategies.js';
import {
  compareText,
  isNonArrayObject as plainObject,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
} from './utils.js';

export const SUBSTRATE_MANIFEST_PATH = '.genesis/substrate.json';
export const SUBSTRATE_MANIFEST_SCHEMA_VERSION = 1;

const HASH = /^sha256:[0-9a-f]{64}$/u;
const RECORD_ID = /^[^\u0000-\u001f\u007f]{1,1024}$/u;
const SUBSTRATE_KINDS = new Set(['container', 'ledger', 'projection']);

function fail(code, message, details = undefined) {
  throw new GenesisError(code, message, details);
}

function exactKeys(value, required, optional = []) {
  if (!plainObject(value)) return false;
  const keys = Object.keys(value);
  return required.every((key) => keys.includes(key))
    && keys.every((key) => required.includes(key) || optional.includes(key));
}

function implementationPath(value, label = 'Substrate path') {
  let canonical;
  try {
    canonical = normalizeRelative(value);
  } catch {
    fail('SUBSTRATE_PATH_INVALID', `${label} must be one safe canonical project path.`, {
      path: value,
    });
  }
  const first = canonical.split('/')[0];
  if (
    typeof value !== 'string'
    || !canonical
    || canonical !== value
    || Buffer.byteLength(canonical, 'utf8') > 1_024
    || ['.git', '.genesis', '.genesis-builder', '.genesis-proposal', 'genesis', 'node_modules']
      .includes(first)
    || /[\u0000-\u001f\u007f]/u.test(canonical)
  ) {
    fail('SUBSTRATE_PATH_INVALID', `${label} must be outside Genesis authority and dependency roots.`, {
      path: value,
      canonical,
    });
  }
  return canonical;
}

function normalizedManifestFile(value) {
  if (!exactKeys(value, ['kind', 'path'])) {
    fail('SUBSTRATE_MANIFEST_INVALID', 'A substrate manifest file entry is malformed.', {
      entry: value,
    });
  }
  const filePath = implementationPath(value.path);
  if (!SUBSTRATE_KINDS.has(value.kind)) {
    fail('SUBSTRATE_MANIFEST_INVALID', 'A substrate file has an unsupported structural kind.', {
      path: filePath,
      kind: value.kind,
    });
  }
  return { path: filePath, kind: value.kind };
}

function normalizedRecord(value, filePath) {
  if (
    !exactKeys(value, ['hash', 'id'])
    || typeof value.id !== 'string'
    || !RECORD_ID.test(value.id)
    || !HASH.test(value.hash || '')
  ) {
    fail('SUBSTRATE_INVENTORY_INVALID', 'A substrate record is malformed.', {
      path: filePath,
      record: value,
    });
  }
  return { id: value.id, hash: value.hash };
}

function normalizedInventoryFile(value) {
  if (!exactKeys(
    value,
    ['contentHash', 'kind', 'path'],
    ['records', 'remainderHash'],
  )) {
    fail('SUBSTRATE_INVENTORY_INVALID', 'A substrate inventory file entry is malformed.', {
      entry: value,
    });
  }
  const file = normalizedManifestFile({ path: value.path, kind: value.kind });
  if (!HASH.test(value.contentHash || '')) {
    fail('SUBSTRATE_INVENTORY_INVALID', 'A substrate inventory file needs an exact content hash.', {
      path: file.path,
    });
  }
  if (
    value.records !== undefined
    && !Array.isArray(value.records)
  ) {
    fail('SUBSTRATE_INVENTORY_INVALID', 'Substrate records must be a unique ordered list.', {
      path: file.path,
    });
  }
  const records = value.records === undefined
    ? undefined
    : value.records.map((record) => normalizedRecord(record, file.path))
      .sort((left, right) => compareText(left.id, right.id));
  if (records?.some((record, index) => index > 0 && record.id === records[index - 1].id)) {
    fail('SUBSTRATE_INVENTORY_INVALID', 'Substrate records must be unique.', {
      path: file.path,
    });
  }
  if (value.remainderHash !== undefined && !HASH.test(value.remainderHash)) {
    fail('SUBSTRATE_INVENTORY_INVALID', 'A substrate remainder needs an exact content hash.', {
      path: file.path,
    });
  }
  return {
    ...file,
    contentHash: value.contentHash,
    ...(records === undefined ? {} : { records }),
    ...(value.remainderHash === undefined ? {} : { remainderHash: value.remainderHash }),
  };
}

function canonicalFiles(files, normalizer, code) {
  if (!Array.isArray(files)) fail(code, 'Substrate files must be an ordered list.');
  const normalized = files.map(normalizer).sort((left, right) => compareText(left.path, right.path));
  const duplicate = normalized.find((file, index) => (
    index > 0 && file.path === normalized[index - 1].path
  ));
  if (duplicate) fail(code, 'A substrate path may appear only once.', { path: duplicate.path });
  return normalized;
}

export function buildSubstrateManifest(inventory) {
  const normalized = normalizeSubstrateInventory({
    strategy: inventory?.strategy,
    complete: inventory?.complete,
    files: inventory?.files,
  });
  return Object.freeze({
    schemaVersion: SUBSTRATE_MANIFEST_SCHEMA_VERSION,
    strategy: normalized.strategy,
    files: normalized.files.map(({ path: filePath, kind }) => ({ path: filePath, kind })),
  });
}

export function parseSubstrateManifest(value) {
  if (
    !exactKeys(value, ['files', 'schemaVersion', 'strategy'])
    || value.schemaVersion !== SUBSTRATE_MANIFEST_SCHEMA_VERSION
  ) fail('SUBSTRATE_MANIFEST_INVALID', 'The substrate manifest has an unsupported schema.');
  const strategy = normalizeSubstrateStrategyId(value.strategy, {
    code: 'SUBSTRATE_MANIFEST_INVALID',
  });
  const files = canonicalFiles(
    value.files,
    normalizedManifestFile,
    'SUBSTRATE_MANIFEST_INVALID',
  );
  if (stableJson(value.files) !== stableJson(files)) {
    fail('SUBSTRATE_MANIFEST_INVALID', 'Substrate manifest files must be canonically sorted.');
  }
  return Object.freeze({ schemaVersion: SUBSTRATE_MANIFEST_SCHEMA_VERSION, strategy, files });
}

export function parseSubstrateManifestSource(source) {
  let value;
  try {
    value = JSON.parse(source);
  } catch (error) {
    fail('SUBSTRATE_MANIFEST_INVALID', 'The substrate manifest must be UTF-8 JSON.', {
      path: SUBSTRATE_MANIFEST_PATH,
      cause: error.message,
    });
  }
  return parseSubstrateManifest(value);
}

export async function readSubstrateManifest(projectRoot, { required = false } = {}) {
  let bytes;
  try {
    bytes = await readRegularFileInside(
      projectRoot,
      SUBSTRATE_MANIFEST_PATH,
      'SUBSTRATE_MANIFEST_INVALID',
      8 * 1024 * 1024,
    );
  } catch (error) {
    if (!required && ['ENOENT', 'ENOTDIR'].includes(error?.code)) return null;
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) {
      fail('SUBSTRATE_MANIFEST_REQUIRED', 'The selected stack requires substrate authority.', {
        path: SUBSTRATE_MANIFEST_PATH,
      });
    }
    throw error;
  }
  const source = bytes.toString('utf8');
  return Object.freeze({
    path: SUBSTRATE_MANIFEST_PATH,
    source,
    contentHash: sha256(source),
    value: parseSubstrateManifestSource(source),
  });
}

export function normalizeSubstrateInventory(value, { strategy: expected = null } = {}) {
  if (
    !exactKeys(value, ['complete', 'files', 'strategy'])
    || value.complete !== true
  ) fail('SUBSTRATE_INVENTORY_INVALID', 'A substrate strategy must return one complete inventory.', {
    observedType: value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value,
    observedKeys: plainObject(value) ? Object.keys(value).sort(compareText) : [],
    complete: value?.complete ?? null,
  });
  const strategy = normalizeSubstrateStrategyId(value.strategy, {
    code: 'SUBSTRATE_INVENTORY_INVALID',
  });
  if (expected !== null && strategy !== expected) {
    fail('SUBSTRATE_INVENTORY_INVALID', 'A substrate inventory came from the wrong strategy.', {
      expected,
      observed: strategy,
    });
  }
  const files = canonicalFiles(
    value.files,
    normalizedInventoryFile,
    'SUBSTRATE_INVENTORY_INVALID',
  );
  const identity = { strategy, complete: true, files };
  return Object.freeze({ ...identity, inventoryHash: sha256(stableJson(identity)) });
}

async function assertInventoryFiles(projectRoot, inventory) {
  for (const file of inventory.files) {
    let bytes;
    try {
      bytes = await readRegularFileInside(
        projectRoot,
        file.path,
        'SUBSTRATE_INVENTORY_INVALID',
        32 * 1024 * 1024,
      );
    } catch (error) {
      fail('SUBSTRATE_INVENTORY_INVALID', 'A substrate inventory path is not a readable regular file.', {
        path: file.path,
        causeCode: error?.code || null,
      });
    }
    const observed = sha256(bytes);
    if (observed !== file.contentHash) {
      fail('SUBSTRATE_INVENTORY_INVALID', 'A substrate strategy returned a stale file hash.', {
        path: file.path,
        expectedHash: file.contentHash,
        observedHash: observed,
      });
    }
  }
}

export async function inspectSubstrate({
  operation = 'inspect',
  projectRoot,
  stack,
  substrateStrategies = null,
} = {}) {
  const selection = stack?.substrate || null;
  const manifest = await readSubstrateManifest(projectRoot);
  if (selection === null) {
    if (manifest !== null) {
      fail('SUBSTRATE_STRATEGY_MISMATCH', 'Substrate authority exists without a selected stack strategy.', {
        path: SUBSTRATE_MANIFEST_PATH,
        strategy: manifest.value.strategy,
      });
    }
    return Object.freeze({
      selection: null,
      manifest: null,
      inventory: null,
      editableSharedKinds: Object.freeze([]),
    });
  }
  const registry = substrateStrategyRegistry(substrateStrategies);
  const strategy = registry.resolve(selection.strategy);
  const inventory = normalizeSubstrateInventory(await strategy.inspect({
    operation,
    projectRoot,
    stack,
  }), { strategy: selection.strategy });
  await assertInventoryFiles(projectRoot, inventory);
  if (manifest !== null) {
    if (manifest.value.strategy !== selection.strategy) {
      fail('SUBSTRATE_STRATEGY_MISMATCH', 'The substrate manifest does not match the selected stack strategy.', {
        expected: selection.strategy,
        observed: manifest.value.strategy,
      });
    }
    const expected = buildSubstrateManifest(inventory);
    if (stableJson(manifest.value) !== stableJson(expected)) {
      fail('SUBSTRATE_INVENTORY_DRIFT', 'The stack-managed substrate inventory differs from its authority manifest.', {
        expectedFiles: expected.files,
        observedFiles: manifest.value.files,
      });
    }
  }
  return Object.freeze({
    selection,
    manifest,
    inventory,
    editableSharedKinds: strategy.editableSharedKinds,
  });
}

export async function assertSubstrateInventoryProjectState({
  inventory,
  projectFiles,
  projectRoot,
} = {}) {
  if (inventory === null || inventory === undefined) return;
  if (!Array.isArray(projectFiles)) {
    fail('SUBSTRATE_INVENTORY_INVALID', 'Substrate validation requires the Git-visible project inventory.');
  }
  const visible = new Map(projectFiles.map((file) => [file.path, file]));
  for (const file of inventory.files) {
    const captured = visible.get(file.path);
    const actual = await pathState(
      path.join(projectRoot, ...file.path.split('/')),
      false,
    );
    if (
      !captured
      || captured.contentHash !== file.contentHash
      || !actual.exists
      || actual.symlink
      || actual.special
      || actual.hash !== file.contentHash
      || actual.mode !== captured.mode
    ) {
      fail(
        'SUBSTRATE_INVENTORY_NOT_GIT_VISIBLE',
        'Every substrate file must match one exact Git-visible regular project file.',
        {
          path: file.path,
          inventoryHash: file.contentHash,
          capturedHash: captured?.contentHash || null,
          capturedMode: captured?.mode || null,
          observedHash: actual.hash || null,
          observedMode: actual.mode || null,
        },
      );
    }
  }
}

function canonicalChangedPaths(value) {
  if (!Array.isArray(value)) {
    fail('SUBSTRATE_TRANSITION_INVALID', 'A substrate transition must report exact changed paths.');
  }
  const paths = value.map((entry) => implementationPath(entry, 'Substrate changed path'))
    .sort(compareText);
  if (new Set(paths).size !== paths.length) {
    fail('SUBSTRATE_TRANSITION_INVALID', 'A substrate transition repeats a changed path.');
  }
  return paths;
}

export async function inspectSubstrateTransition({
  afterRoot,
  afterProjectFiles = [],
  before,
  beforeRoot,
  beforeProjectPaths = [],
  changedPaths,
  operation = 'additive-realization',
  selectedProgramPaths = [],
  stack,
  substrateStrategies = null,
} = {}) {
  if (before?.selection === null || before === null || before === undefined) {
    return Object.freeze({
      strategy: null,
      changedPaths: [],
      transitionHash: null,
      manifest: null,
    });
  }
  const strategy = substrateStrategyRegistry(substrateStrategies)
    .resolve(before.selection.strategy);
  const next = normalizeSubstrateInventory(await strategy.inspect({
    operation,
    projectRoot: afterRoot,
    stack,
  }), { strategy: before.selection.strategy });
  await assertInventoryFiles(afterRoot, next);
  await assertSubstrateInventoryProjectState({
    inventory: next,
    projectFiles: afterProjectFiles,
    projectRoot: afterRoot,
  });
  if (operation === 'additive-realization') {
    const nextByPath = new Map(next.files.map((file) => [file.path, file]));
    const removedOrReclassified = before.inventory.files.find((file) => (
      !nextByPath.has(file.path) || nextByPath.get(file.path).kind !== file.kind
    ));
    if (removedOrReclassified) {
      fail(
        'SUBSTRATE_TRANSITION_INVALID',
        'Additive realization must retain every prior substrate path and structural kind.',
        { path: removedOrReclassified.path, kind: removedOrReclassified.kind },
      );
    }
    const previousPaths = new Set(before.inventory.files.map(({ path: filePath }) => filePath));
    const baselinePaths = new Set(beforeProjectPaths);
    const adopted = next.files.find(({ path: filePath }) => (
      !previousPaths.has(filePath) && baselinePaths.has(filePath)
    ));
    if (adopted) {
      fail(
        'SUBSTRATE_TRANSITION_INVALID',
        'Additive realization cannot adopt an existing unregistered project path into substrate.',
        { path: adopted.path },
      );
    }
  }
  const verdict = await strategy.validateTransition({
    beforeRoot,
    afterRoot,
    operation,
    selectedProgramPaths: [...selectedProgramPaths],
    previous: before.inventory,
    next,
  });
  if (!exactKeys(verdict, ['changedPaths', 'status'], ['transitionHash']) || verdict.status !== 'valid') {
    fail('SUBSTRATE_TRANSITION_INVALID', 'The substrate strategy did not attest a valid transition.', {
      strategy: before.selection.strategy,
      status: verdict?.status || null,
    });
  }
  const attested = canonicalChangedPaths(verdict.changedPaths);
  const observed = canonicalChangedPaths(changedPaths);
  const substratePaths = new Set([
    ...(before.inventory?.files || []).map(({ path: filePath }) => filePath),
    ...next.files.map(({ path: filePath }) => filePath),
  ]);
  const expected = observed.filter((filePath) => substratePaths.has(filePath));
  if (stableJson(attested) !== stableJson(expected)) {
    fail('SUBSTRATE_TRANSITION_INVALID', 'The substrate strategy did not exactly cover the observed substrate diff.', {
      expected,
      observed: attested,
    });
  }
  const manifest = buildSubstrateManifest(next);
  const selectedPrograms = [...selectedProgramPaths].sort(compareText);
  if (
    new Set(selectedPrograms).size !== selectedPrograms.length
    || selectedPrograms.some((programPath) => typeof programPath !== 'string')
  ) {
    fail('SUBSTRATE_TRANSITION_INVALID', 'A substrate transition received malformed Program selection.');
  }
  if (!HASH.test(stack?.projectionHash || '')) {
    fail('SUBSTRATE_TRANSITION_INVALID', 'A substrate transition requires the exact stack projection hash.');
  }
  const transitionIdentity = {
    strategy: before.selection.strategy,
    operation,
    selectedProgramPaths: selectedPrograms,
    stackProjectionHash: stack.projectionHash,
    beforeInventoryHash: before.inventory.inventoryHash,
    nextInventoryHash: next.inventoryHash,
    changedPaths: attested,
    manifest,
  };
  const transitionHash = sha256(stableJson(transitionIdentity));
  if (verdict.transitionHash !== undefined && verdict.transitionHash !== transitionHash) {
    fail('SUBSTRATE_TRANSITION_INVALID', 'The substrate strategy transition hash is non-canonical.', {
      expected: transitionHash,
      observed: verdict.transitionHash,
    });
  }
  return Object.freeze({
    strategy: before.selection.strategy,
    editableSharedKinds: strategy.editableSharedKinds,
    changedPaths: attested,
    transitionHash,
    manifest,
    inventory: next,
  });
}

export function assertSubstrateOwnershipPartition(substrate, ownershipEntries) {
  if (!substrate?.inventory) return Object.freeze([]);
  const claims = new Map();
  for (const entry of ownershipEntries || []) {
    const value = entry.value || entry.ownership || entry;
    const programPath = entry.programPath || value.programFile || value.genesisFile;
    for (const file of value.files || []) claims.set(file.path, { programPath, role: file.role });
  }
  const overlaps = substrate.inventory.files.flatMap(({ path: filePath }) => (
    claims.has(filePath) ? [{ path: filePath, ...claims.get(filePath) }] : []
  ));
  if (substrate.manifest !== null && overlaps.length > 0) {
    fail('SUBSTRATE_OWNERSHIP_OVERLAP', 'A path cannot be both Program-owned and stack-managed substrate.', {
      overlaps,
    });
  }
  const primary = overlaps.find(({ role }) => role === 'primary');
  if (primary) {
    fail('SUBSTRATE_OWNERSHIP_OVERLAP', 'A Program primary cannot migrate into stack-managed substrate.', primary);
  }
  return Object.freeze(overlaps.sort((left, right) => compareText(left.path, right.path)));
}
