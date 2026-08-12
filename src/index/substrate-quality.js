import path from 'node:path';

import { substrateComponentIds } from './deslop-policy.js';
import { GenesisError } from './errors.js';
import {
  machineDeslopPolicyIdentity,
  machineManagedSourcePaths,
  machineQualityIdentity,
} from './machine-quality.js';
import {
  sharedMachineAssessmentIdentity,
  sharedMachineAssessmentPolicyIdentity,
} from './shared-machine-assessment.js';
import { normalizeSubstrateStrategyId } from './substrate-strategies.js';
import {
  compareText,
  deepFreeze,
  isNonArrayObject,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
} from './utils.js';

export const SUBSTRATE_QUALITY_PATH = '.genesis/substrate-quality.json';
export const SUBSTRATE_QUALITY_SCHEMA_VERSION = 2;

const HASH = /^sha256:[0-9a-f]{64}$/u;
const MODES = new Set([0o100644, 0o100755]);
const MAX_AUTHORITY_BYTES = 16 * 1024 * 1024;

function invalid(message, details = undefined) {
  throw new GenesisError('SUBSTRATE_QUALITY_INVALID', message, details);
}

function exactKeys(value, expected, label) {
  if (
    !isNonArrayObject(value)
    || stableJson(Object.keys(value).sort(compareText)) !== stableJson([...expected].sort(compareText))
  ) invalid(`${label} has unexpected or missing fields.`);
}

function canonicalProgramFiles(programFiles) {
  if (!Array.isArray(programFiles) || programFiles.length === 0) {
    invalid('Shared Machine semantic input requires the complete accepted Program file list.');
  }
  const files = programFiles.map((file) => {
    if (
      !isNonArrayObject(file)
      || typeof file.path !== 'string'
      || !file.path.startsWith('genesis/')
      || !file.path.endsWith('.md')
      || !HASH.test(file.contentHash || '')
    ) invalid('Shared Machine semantic input contains malformed Program provenance.');
    return { path: file.path, contentHash: file.contentHash };
  }).sort((left, right) => compareText(left.path, right.path));
  if (new Set(files.map(({ path: filePath }) => filePath)).size !== files.length) {
    invalid('Shared Machine semantic input repeats a Program path.');
  }
  return files;
}

function relevantStackIdentity(stack, strategy) {
  const projection = stack?.projection || stack || {};
  const selection = projection.substrate || stack?.substrate || null;
  if (selection !== null && selection.strategy !== strategy) {
    invalid('Shared Machine semantic input uses a different substrate strategy.', {
      expected: strategy,
      observed: selection.strategy,
    });
  }
  const components = projection.components || stack?.components || [];
  const ids = substrateComponentIds(stack);
  const selectedIds = ids.length > 0
    ? new Set(ids)
    : new Set(components.map(({ id }) => id));
  return {
    substrate: selection === null
      ? { strategy, component: null }
      : { strategy: selection.strategy, component: selection.component },
    components: components
      .filter(({ id }) => selectedIds.has(id))
      .map((component) => ({
        id: component.id,
        source: component.source || null,
        manifestHash: component.manifestHash || component.seedHash || null,
        requires: [...(component.requires || [])].sort(compareText),
        substrateStrategy: component.substrateStrategy || null,
      }))
      .sort((left, right) => compareText(left.id, right.id)),
  };
}

export function sharedMachineStackAuthority({ inventory, stack } = {}) {
  const strategy = normalizeSubstrateStrategyId(inventory?.strategy, {
    code: 'SUBSTRATE_QUALITY_INVALID',
  });
  return deepFreeze(relevantStackIdentity(stack, strategy));
}

/** One deliberately coarse shared-unit input: all accepted Program plus relevant substrate Stack. */
export function sharedMachineSemanticInputHash({ inventory, programFiles, stack } = {}) {
  const strategy = normalizeSubstrateStrategyId(inventory?.strategy, {
    code: 'SUBSTRATE_QUALITY_INVALID',
  });
  return sha256(stableJson({
    schemaVersion: 1,
    strategy,
    programFiles: canonicalProgramFiles(programFiles),
    stack: sharedMachineStackAuthority({ inventory, stack }),
  }));
}

function canonicalFile(value) {
  exactKeys(value, ['contentHash', 'mode', 'path'], 'Shared source provenance');
  const [filePath] = machineManagedSourcePaths([value.path]);
  if (
    filePath !== value.path
    || !HASH.test(value.contentHash || '')
    || !MODES.has(value.mode)
  ) invalid('Shared source provenance is malformed.', { path: value.path });
  return { path: filePath, contentHash: value.contentHash, mode: value.mode };
}

function sourceRevision(
  strategy,
  semanticInputHash,
  assessmentPolicyHash,
  policyHash,
  files,
) {
  return sha256(stableJson({
    schemaVersion: SUBSTRATE_QUALITY_SCHEMA_VERSION,
    strategy,
    semanticInputHash,
    assessmentPolicyHash,
    policyHash,
    files,
  }));
}

export function parseSubstrateQuality(value) {
  exactKeys(value, [
    'assessment',
    'assessmentHash',
    'assessmentPolicyHash',
    'deslop',
    'deslopHash',
    'files',
    'policyHash',
    'schemaVersion',
    'semanticInputHash',
    'sourceRevision',
    'strategy',
  ], 'Shared source quality authority');
  if (
    value.schemaVersion !== SUBSTRATE_QUALITY_SCHEMA_VERSION
    || !HASH.test(value.semanticInputHash || '')
    || !HASH.test(value.assessmentPolicyHash || '')
    || !HASH.test(value.policyHash || '')
    || !HASH.test(value.assessmentHash || '')
    || !HASH.test(value.deslopHash || '')
    || !HASH.test(value.sourceRevision || '')
    || !Array.isArray(value.files)
    || value.files.length === 0
  ) invalid('Shared source quality authority has an unsupported schema.');
  const strategy = normalizeSubstrateStrategyId(value.strategy, {
    code: 'SUBSTRATE_QUALITY_INVALID',
  });
  const files = value.files.map(canonicalFile)
    .sort((left, right) => compareText(left.path, right.path));
  if (
    new Set(files.map(({ path: filePath }) => filePath)).size !== files.length
    || stableJson(files) !== stableJson(value.files)
  ) invalid('Shared source provenance must be unique and canonically ordered.');
  const assessmentHash = sharedMachineAssessmentIdentity(value.assessment);
  const deslopHash = machineQualityIdentity(value.deslop);
  if (
    assessmentHash !== value.assessmentHash
    || value.assessment.semanticInputHash !== value.semanticInputHash
    || value.assessment.policyHash !== value.assessmentPolicyHash
    || value.assessment.status !== 'completed'
    || deslopHash !== value.deslopHash
    || value.deslop.status !== 'completed'
    || value.deslop.policyHash !== value.policyHash
    || value.assessment.afterIdentity !== value.deslop.beforeIdentity
    || value.sourceRevision !== sourceRevision(
      strategy,
      value.semanticInputHash,
      value.assessmentPolicyHash,
      value.policyHash,
      files,
    )
  ) invalid('Shared source quality evidence does not match its exact provenance.');
  const expectedPaths = files.map(({ path: filePath }) => filePath);
  if (
    stableJson(value.assessment.inspectedFiles) !== stableJson(expectedPaths)
    || stableJson(value.deslop.inspectedFiles) !== stableJson(expectedPaths)
  ) invalid('Shared source evidence must be scoped to exactly the shared source unit.');
  return deepFreeze({
    schemaVersion: SUBSTRATE_QUALITY_SCHEMA_VERSION,
    strategy,
    semanticInputHash: value.semanticInputHash,
    assessmentPolicyHash: value.assessmentPolicyHash,
    policyHash: value.policyHash,
    sourceRevision: value.sourceRevision,
    files,
    assessmentHash,
    assessment: value.assessment,
    deslopHash,
    deslop: value.deslop,
  });
}

export async function readSubstrateQuality(projectRoot, {
  acceptLegacy = false,
  required = false,
} = {}) {
  let bytes;
  try {
    bytes = await readRegularFileInside(
      projectRoot,
      SUBSTRATE_QUALITY_PATH,
      'SUBSTRATE_QUALITY_INVALID',
      MAX_AUTHORITY_BYTES,
    );
  } catch (error) {
    if (!required && ['ENOENT', 'ENOTDIR'].includes(error?.code)) return null;
    throw error;
  }
  let value;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    invalid('Shared source quality authority must be UTF-8 JSON.', {
      path: SUBSTRATE_QUALITY_PATH,
      cause: error.message,
    });
  }
  if (
    acceptLegacy
    && Number.isSafeInteger(value?.schemaVersion)
    && value.schemaVersion > 0
    && value.schemaVersion < SUBSTRATE_QUALITY_SCHEMA_VERSION
  ) {
    return deepFreeze({
      path: SUBSTRATE_QUALITY_PATH,
      source: bytes.toString('utf8'),
      contentHash: sha256(bytes),
      legacy: true,
      value: null,
    });
  }
  return deepFreeze({
    path: SUBSTRATE_QUALITY_PATH,
    source: bytes.toString('utf8'),
    contentHash: sha256(bytes),
    value: parseSubstrateQuality(value),
  });
}

/** Only strategy-declared editable containers with source-like paths are shared source. */
export function substrateSourcePaths(inventory, editableSharedKinds = []) {
  if (!inventory || !Array.isArray(inventory.files)) return [];
  if (
    !Array.isArray(editableSharedKinds)
    || editableSharedKinds.some((kind) => kind !== 'container')
    || new Set(editableSharedKinds).size !== editableSharedKinds.length
  ) invalid('Shared source selection requires explicit supported strategy kind eligibility.');
  const eligible = new Set(editableSharedKinds);
  return machineManagedSourcePaths(inventory.files
    .filter(({ kind }) => eligible.has(kind))
    .map(({ path: filePath }) => filePath));
}

async function captureSourceFiles(projectRoot, sourcePaths) {
  const files = [];
  for (const filePath of sourcePaths) {
    const state = await pathState(path.join(projectRoot, ...filePath.split('/')), false);
    if (!state.exists || state.symlink || state.special || !MODES.has(state.mode)) {
      invalid('A shared managed source is not a regular supported Machine file.', { path: filePath });
    }
    files.push({ path: filePath, contentHash: state.hash, mode: state.mode });
  }
  return files;
}

export async function buildSubstrateQuality({
  assessment,
  deslop,
  editableSharedKinds = [],
  inventory,
  programFiles,
  projectRoot,
  stack,
} = {}) {
  const sourcePaths = substrateSourcePaths(inventory, editableSharedKinds);
  if (sourcePaths.length === 0) {
    invalid('Shared source quality authority cannot be created without editable shared source.');
  }
  const semanticInputHash = sharedMachineSemanticInputHash({ inventory, programFiles, stack });
  const assessmentHash = sharedMachineAssessmentIdentity(assessment);
  const deslopHash = machineQualityIdentity(deslop);
  const assessmentPolicyHash = await sharedMachineAssessmentPolicyIdentity();
  const { policyHash } = await machineDeslopPolicyIdentity({ shared: true, stack });
  const acceptedProgramPaths = canonicalProgramFiles(programFiles)
    .map(({ path: programPath }) => programPath);
  if (
    assessment.status !== 'completed'
    || assessment.semanticInputHash !== semanticInputHash
    || assessment.policyHash !== assessmentPolicyHash
    || stableJson(assessment.inspectedFiles) !== stableJson(sourcePaths)
    || stableJson(assessment.programEvidence.map(({ programPath }) => programPath))
      !== stableJson(acceptedProgramPaths)
    || deslop.status !== 'completed'
    || deslop.policyHash !== policyHash
    || assessment.afterIdentity !== deslop.beforeIdentity
    || stableJson(deslop.inspectedFiles) !== stableJson(sourcePaths)
  ) invalid('Shared source evidence used different semantic or policy authority.');
  const files = await captureSourceFiles(projectRoot, sourcePaths);
  const value = {
    schemaVersion: SUBSTRATE_QUALITY_SCHEMA_VERSION,
    strategy: inventory.strategy,
    semanticInputHash,
    assessmentPolicyHash,
    policyHash,
    sourceRevision: sourceRevision(
      inventory.strategy,
      semanticInputHash,
      assessmentPolicyHash,
      policyHash,
      files,
    ),
    files,
    assessmentHash,
    assessment,
    deslopHash,
    deslop,
  };
  const parsed = parseSubstrateQuality(value);
  const bytes = Buffer.byteLength(stableJson(parsed), 'utf8');
  if (bytes > MAX_AUTHORITY_BYTES) {
    invalid('Shared source quality authority exceeds its size limit.', {
      bytes,
      maximumBytes: MAX_AUTHORITY_BYTES,
    });
  }
  return parsed;
}

/** Compares accepted shared-unit semantic input, policy, and exact output without Git. */
export async function inspectSubstrateQuality({
  editableSharedKinds = [],
  inventory,
  programFiles,
  projectRoot,
  stack,
} = {}) {
  const sourcePaths = substrateSourcePaths(inventory, editableSharedKinds);
  const accepted = await readSubstrateQuality(projectRoot, { acceptLegacy: true });
  if (sourcePaths.length === 0) {
    return deepFreeze({
      status: 'not-applicable',
      inputStatus: 'not-applicable',
      outputStatus: 'not-applicable',
      reason: accepted === null ? 'no-shared-managed-source' : 'orphaned-quality-authority',
      cleanupRequired: accepted !== null,
      path: accepted?.path || null,
      files: [],
    });
  }
  const semanticInputHash = sharedMachineSemanticInputHash({ inventory, programFiles, stack });
  const assessmentPolicyHash = await sharedMachineAssessmentPolicyIdentity();
  const { policyHash } = await machineDeslopPolicyIdentity({ shared: true, stack });
  if (accepted?.legacy === true) {
    return deepFreeze({
      status: 'unproven',
      inputStatus: 'unproven',
      outputStatus: 'unproven',
      reason: 'legacy-quality-authority',
      cleanupRequired: false,
      path: accepted.path,
      semanticInputHash,
      expectedAssessmentPolicyHash: assessmentPolicyHash,
      expectedPolicyHash: policyHash,
      files: sourcePaths.map((filePath) => ({ path: filePath, status: 'unproven' })),
    });
  }
  if (accepted === null) {
    return deepFreeze({
      status: 'unproven',
      inputStatus: 'unproven',
      outputStatus: 'unproven',
      reason: 'quality-authority-missing',
      cleanupRequired: false,
      path: SUBSTRATE_QUALITY_PATH,
      semanticInputHash,
      expectedAssessmentPolicyHash: assessmentPolicyHash,
      expectedPolicyHash: policyHash,
      files: sourcePaths.map((filePath) => ({ path: filePath, status: 'unproven' })),
    });
  }
  const currentFiles = await captureSourceFiles(projectRoot, sourcePaths);
  const acceptedByPath = new Map(accepted.value.files.map((file) => [file.path, file]));
  const currentByPath = new Map(currentFiles.map((file) => [file.path, file]));
  const allPaths = [...new Set([...acceptedByPath.keys(), ...currentByPath.keys()])].sort(compareText);
  const files = allPaths.map((filePath) => ({
    path: filePath,
    status: stableJson(acceptedByPath.get(filePath) || null)
      === stableJson(currentByPath.get(filePath) || null)
      ? 'current'
      : 'modified',
  }));
  const outputCurrent = files.every(({ status }) => status === 'current');
  const semanticCurrent = accepted.value.semanticInputHash === semanticInputHash;
  const assessmentPolicyCurrent = accepted.value.assessmentPolicyHash === assessmentPolicyHash;
  const policyCurrent = accepted.value.policyHash === policyHash;
  return deepFreeze({
    status: !outputCurrent
      ? 'modified'
      : semanticCurrent && assessmentPolicyCurrent && policyCurrent ? 'current' : 'outdated',
    inputStatus: semanticCurrent && assessmentPolicyCurrent && policyCurrent
      ? 'current'
      : 'outdated',
    outputStatus: outputCurrent ? 'current' : 'modified',
    reason: null,
    cleanupRequired: false,
    path: accepted.path,
    semanticInputHash: accepted.value.semanticInputHash,
    expectedSemanticInputHash: semanticInputHash,
    assessmentPolicyHash: accepted.value.assessmentPolicyHash,
    expectedAssessmentPolicyHash: assessmentPolicyHash,
    policyHash: accepted.value.policyHash,
    expectedPolicyHash: policyHash,
    sourceRevision: accepted.value.sourceRevision,
    assessmentHash: accepted.value.assessmentHash,
    deslopHash: accepted.value.deslopHash,
    files,
  });
}
