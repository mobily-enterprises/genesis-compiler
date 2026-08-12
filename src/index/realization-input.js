import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';

import { installedAssetUrl, readInstalledAsset } from './assets.js';
import { GenesisError } from './errors.js';
import { substrateDeslopAuthority } from './deslop-policy.js';
import {
  analyzeProgramGraph,
  provideIdentity,
  readProgramGraph,
} from './graph.js';
import { changedGitPaths, gitContext, gitContextsEqual } from './git.js';
import { readOwnershipIndex } from './ownership.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import {
  PROGRAM_RECEIPT_PATH,
  readProgramReceipt,
} from './program-receipt.js';
import { gitVisibleFiles } from './process.js';
import { readBlueprint } from './blueprint.js';
import { resolveStackKnowledge } from './stack-knowledge.js';
import {
  buildStackProjection,
  readTechnologyStack,
  STACK_PROJECTION_PATH,
  technologyStackContext,
} from './stack.js';
import {
  assertSubstrateOwnershipPartition,
  assertSubstrateInventoryProjectState,
  inspectSubstrate,
  SUBSTRATE_MANIFEST_PATH,
} from './substrate.js';
import {
  inspectSubstrateQuality,
  readSubstrateQuality,
  SUBSTRATE_QUALITY_PATH,
} from './substrate-quality.js';
import { normalizeNodePackageCommandIdentity } from './public-surface.js';
import {
  compareText,
  deepFreeze,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
  textDecoder,
} from './utils.js';

export const REALIZATION_INPUT_SCHEMA_VERSION = 3;
export const REALIZATION_INPUT_MAX_FILES = 20_000;
export const REALIZATION_INPUT_MAX_FILE_BYTES = 32 * 1024 * 1024;
export const REALIZATION_INPUT_MAX_TOTAL_BYTES = 512 * 1024 * 1024;

const HASH = /^sha256:[0-9a-f]{64}$/u;
const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;

function fail(message, details = {}) {
  throw new GenesisError('REALIZATION_INPUT_INVALID', message, details);
}

export async function readRealizationBuilderAssets() {
  const [instructions, schemaSource] = await Promise.all([
    readInstalledAsset('realizationBuilder'),
    readInstalledAsset('realizationProposalSchema'),
  ]);
  return deepFreeze({
    instructions,
    schemaSource,
    identities: [
      { id: 'realization-builder', contentHash: sha256(instructions) },
      { id: 'realization-proposal-schema', contentHash: sha256(schemaSource) },
    ],
  });
}

function canonicalProgramSelection(value) {
  if (!Array.isArray(value) || value.length > 1) {
    fail('Realization accepts zero or one exact Program path.', {
      programPaths: value,
    });
  }
  return value.map((programPath) => {
    let canonical;
    try {
      canonical = normalizeRelative(programPath);
    } catch {
      fail('A realization operand must be one canonical ordinary Program path.', {
        programPath,
      });
    }
    if (canonical !== programPath || !isOrdinaryProgramModulePath(canonical)) {
      fail('A realization operand must be one canonical ordinary Program path.', {
        programPath,
        canonical,
      });
    }
    return canonical;
  });
}

function canonicalVisiblePath(value) {
  let canonical;
  try {
    canonical = normalizeRelative(value);
  } catch {
    fail('Git exposed a project path outside the project root.', { path: value });
  }
  if (
    !canonical
    || canonical !== value
    || canonical === '.git'
    || canonical.startsWith('.git/')
    || Buffer.byteLength(canonical, 'utf8') > 1_024
  ) {
    fail('Git exposed a non-canonical project path.', { path: value, canonical });
  }
  return canonical;
}

/**
 * Captures the exact regular worktree files visible to Git. Tracked worktree
 * deletions are retained separately so dirty input has an unambiguous identity.
 */
export async function captureGitVisibleProjectState(projectRoot, {
  context = null,
} = {}) {
  const selectedContext = context || await gitContext(projectRoot);
  const paths = [...new Set(await gitVisibleFiles(selectedContext))]
    .map(canonicalVisiblePath)
    .sort(compareText);
  if (paths.length > REALIZATION_INPUT_MAX_FILES) {
    fail('The Git-visible project exceeds the realization file-count limit.', {
      observedFiles: paths.length,
      maximumFiles: REALIZATION_INPUT_MAX_FILES,
    });
  }

  let totalBytes = 0;
  const files = [];
  const missingPaths = [];
  for (const filePath of paths) {
    const absolute = path.join(selectedContext.projectRoot, ...filePath.split('/'));
    let info;
    try {
      info = await lstat(absolute);
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
      missingPaths.push(filePath);
      continue;
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      fail('Every Git-visible realization input must be a regular non-symbolic file.', {
        path: filePath,
      });
    }
    if (info.size > REALIZATION_INPUT_MAX_FILE_BYTES) {
      fail('A Git-visible realization input exceeds the per-file size limit.', {
        path: filePath,
        bytes: info.size,
        maximumBytes: REALIZATION_INPUT_MAX_FILE_BYTES,
      });
    }
    const bytes = await readRegularFileInside(
      selectedContext.projectRoot,
      filePath,
      'REALIZATION_INPUT_INVALID',
      REALIZATION_INPUT_MAX_FILE_BYTES,
    );
    totalBytes += bytes.length;
    if (totalBytes > REALIZATION_INPUT_MAX_TOTAL_BYTES) {
      fail('Git-visible realization inputs exceed the combined size limit.', {
        bytes: totalBytes,
        maximumBytes: REALIZATION_INPUT_MAX_TOTAL_BYTES,
      });
    }
    files.push({
      path: filePath,
      contentHash: sha256(bytes),
      mode: (info.mode & 0o111) === 0 ? 0o100644 : 0o100755,
      bytes: bytes.length,
    });
  }
  return deepFreeze({
    files,
    missingPaths,
    totalBytes,
    identity: sha256(stableJson({ files, missingPaths })),
  });
}

function programDiagnostics(modules, analysis) {
  return modules.flatMap((module) => (
    (analysis.diagnosticsByPath.get(module.programPath) || []).map((diagnostic) => ({
      programPath: module.programPath,
      code: diagnostic.code,
      message: diagnostic.message,
      ...(diagnostic.line === undefined ? {} : { line: diagnostic.line }),
      ...(diagnostic.details === undefined ? {} : { details: diagnostic.details }),
    }))
  ));
}

function selectedModulePaths({ modules, analysis, ownership, programPaths }) {
  const ordinary = modules.filter(({ programPath }) => (
    isOrdinaryProgramModulePath(programPath)
  ));
  const byPath = new Map(ordinary.map((module) => [module.programPath, module]));
  const owned = new Set(ownership.manifests.keys());
  if (programPaths.length === 0) {
    return ordinary
      .map(({ programPath }) => programPath)
      .filter((programPath) => !owned.has(programPath))
      .sort(compareText);
  }

  const anchor = byPath.get(programPaths[0]);
  if (!anchor) {
    fail('The requested realization operand is not in the accepted Program.', {
      programPath: programPaths[0],
    });
  }
  if (owned.has(anchor.programPath)) return [];

  const selected = new Set([anchor.programPath]);
  const queue = [anchor];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const use of current.parsed.uses) {
      const provider = analysis.providers.get(use.provider)?.module;
      if (
        !provider
        || !isOrdinaryProgramModulePath(provider.programPath)
        || owned.has(provider.programPath)
        || selected.has(provider.programPath)
      ) continue;
      selected.add(provider.programPath);
      queue.push(provider);
    }
  }
  return [...selected].sort(compareText);
}

function assertSelectedCommandIdentities(modules, selectedProgramPaths, stack) {
  const nodePackageCommands = stack.boundaryHarness.some((harness) => (
    harness?.mechanics?.role === 'primary'
    && harness.mechanics.inventory?.strategy === 'node-package@1'
    && harness.mechanics.invocationKinds?.includes('command')
  ));
  if (!nodePackageCommands) return;
  const selected = new Set(selectedProgramPaths);
  for (const module of modules.filter(({ programPath }) => selected.has(programPath))) {
    for (const provide of module.parsed.provides.filter(({ kind }) => kind === 'command')) {
      try {
        normalizeNodePackageCommandIdentity(provide.name);
      } catch {
        fail(
          `The selected node-package@1 stack cannot expose Program command \`${provide.name}\`: a public command identity must be one single-token executable name and exact root package.json#bin key; npm scripts such as \`npm start\` are developer lifecycle commands, not public surfaces.`,
          { programPath: module.programPath, identity: provide.name },
        );
      }
    }
  }
}

function programFileEvidence(modules) {
  return modules.map((module) => ({
    path: module.programPath,
    source: module.source,
    contentHash: sha256(module.source),
    boundary: module.parsed.boundaryKind,
    provideIds: module.parsed.provides
      .map((provide) => provideIdentity(module.programPath, provide))
      .sort(compareText),
    uses: module.parsed.uses.map(({ symbol, provider }) => ({ symbol, provider })),
  }));
}

function ownershipEvidence(index) {
  return [...index.manifests.entries()]
    .sort(([left], [right]) => compareText(left, right))
    .map(([programPath, manifest]) => ({
      programPath,
      path: manifest.manifestPath,
      source: manifest.source,
      contentHash: sha256(manifest.source),
      value: manifest.value,
    }));
}

async function stackEvidence(projectRoot, stack, knowledge) {
  const projection = buildStackProjection(stack, { knowledge });
  const projectionSource = stableJson(projection);
  const [stackBytes, projectionBytes] = await Promise.all([
    readRegularFileInside(projectRoot, stack.path, 'STACK_INVALID', 1024 * 1024),
    readRegularFileInside(
      projectRoot,
      STACK_PROJECTION_PATH,
      'STACK_PROJECTION_INVALID',
      8 * 1024 * 1024,
    ),
  ]);
  let observedProjection;
  try {
    observedProjection = textDecoder.decode(projectionBytes);
  } catch (error) {
    fail('The installed compact stack projection must be UTF-8 JSON.', {
      path: STACK_PROJECTION_PATH,
      cause: error.message,
    });
  }
  if (observedProjection !== projectionSource) {
    throw new GenesisError(
      'STACK_PROJECTION_STALE',
      'Realization requires the installed stack projection to match the compact stack.',
      {
        path: STACK_PROJECTION_PATH,
        expectedHash: sha256(projectionSource),
        observedHash: sha256(projectionBytes),
      },
    );
  }
  return {
    path: stack.path,
    source: stack.source,
    sourceHash: stack.sourceHash,
    contentHash: sha256(stackBytes),
    projection,
    projectionPath: STACK_PROJECTION_PATH,
    projectionSource,
    projectionHash: sha256(projectionBytes),
    commands: stack.commands.map(({ kind, label, argv }) => ({ kind, label, argv })),
    executionEnvironments: stack.executionEnvironments,
    capabilities: stack.capabilities || [],
    bindingDirectives: stack.bindingDirectives || [],
    contextFiles: stack.contextFiles || [],
    realizationResources: (stack.boundaryHarness || [])
      .filter(({ mechanics }) => mechanics.role === 'resource')
      .flatMap(({ component = 'project', kind, mechanics }) => (
        mechanics.resources.map((resource) => ({
          component,
          harnessKind: kind,
          resource,
        }))
      )),
    deslopAuthority: {
      project: technologyStackContext(stack, null).deslop,
      shared: substrateDeslopAuthority(stack),
      environments: stack.executionEnvironments.map(({ id }) => ({
        environment: id,
        authority: technologyStackContext(stack, id).deslop,
      })),
    },
  };
}

async function receiptEvidence(projectRoot, state) {
  const bytes = await readRegularFileInside(
    projectRoot,
    PROGRAM_RECEIPT_PATH,
    'PROGRAM_RECEIPT_INVALID',
    MAX_RECEIPT_BYTES,
  );
  let source;
  try {
    source = textDecoder.decode(bytes);
  } catch (error) {
    fail('The accepted Program receipt must be UTF-8 JSON.', { cause: error.message });
  }
  return {
    path: PROGRAM_RECEIPT_PATH,
    source,
    contentHash: sha256(bytes),
    value: state.receipt,
  };
}

export async function assertRealizationAuthorityCurrent(projectRoot, snapshot) {
  const expected = [
    snapshot.blueprint,
    snapshot.receipt,
    { path: snapshot.stack.path, contentHash: snapshot.stack.contentHash },
    { path: snapshot.stack.projectionPath, contentHash: snapshot.stack.projectionHash },
    ...snapshot.programFiles,
    ...snapshot.ownership,
    ...(snapshot.substrate.manifest === null ? [] : [snapshot.substrate.manifest]),
    ...(snapshot.substrate.quality.authority === null
      ? []
      : [snapshot.substrate.quality.authority]),
  ];
  for (const authority of expected) {
    let observedHash = null;
    try {
      observedHash = sha256(await readRegularFileInside(
        projectRoot,
        authority.path,
        'REALIZATION_INPUT_CHANGED',
        REALIZATION_INPUT_MAX_FILE_BYTES,
      ));
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
    }
    if (observedHash !== authority.contentHash) {
      throw new GenesisError(
        'REALIZATION_INPUT_CHANGED',
        'Blueprint, Program, receipt, stack projection, or ownership changed during realization inspection.',
        {
          path: authority.path,
          expectedHash: authority.contentHash,
          observedHash,
        },
      );
    }
  }
  if (snapshot.substrate.manifest === null) {
    const state = await pathState(path.join(
      projectRoot,
      ...SUBSTRATE_MANIFEST_PATH.split('/'),
    ));
    if (state.exists) {
      throw new GenesisError(
        'REALIZATION_INPUT_CHANGED',
        'Substrate authority appeared during realization inspection.',
        { path: SUBSTRATE_MANIFEST_PATH },
      );
    }
  }
  if (snapshot.substrate.quality.authority === null) {
    const state = await pathState(path.join(
      projectRoot,
      ...SUBSTRATE_QUALITY_PATH.split('/'),
    ));
    if (state.exists) {
      throw new GenesisError(
        'REALIZATION_INPUT_CHANGED',
        'Shared source quality authority appeared during realization inspection.',
        { path: SUBSTRATE_QUALITY_PATH },
      );
    }
  }
}

function identityCore(snapshot) {
  return {
    schemaVersion: REALIZATION_INPUT_SCHEMA_VERSION,
    blueprint: { path: snapshot.blueprint.path, contentHash: snapshot.blueprint.contentHash },
    receipt: { path: snapshot.receipt.path, contentHash: snapshot.receipt.contentHash },
    programFiles: snapshot.programFiles.map(({ path: filePath, contentHash }) => ({
      path: filePath,
      contentHash,
    })),
    stack: {
      path: snapshot.stack.path,
      contentHash: snapshot.stack.contentHash,
      projectionHash: snapshot.stack.projectionHash,
    },
    knowledgeHash: snapshot.knowledge.knowledgeHash,
    semanticDefaultCatalogHash: snapshot.semanticDefaultCatalog.contentHash,
    ownership: snapshot.ownership.map(({ programPath, path: manifestPath, contentHash }) => ({
      programPath,
      path: manifestPath,
      contentHash,
    })),
    substrate: {
      selection: snapshot.substrate.selection,
      editableSharedKinds: snapshot.substrate.editableSharedKinds,
      manifestHash: snapshot.substrate.manifest?.contentHash || null,
      inventoryHash: snapshot.substrate.inventory?.inventoryHash || null,
      legacyOwnership: snapshot.substrate.legacyOwnership,
      quality: {
        status: snapshot.substrate.quality.status,
        authorityHash: snapshot.substrate.quality.authority?.contentHash || null,
        cleanupRequired: snapshot.substrate.quality.cleanupRequired || false,
        expectedSemanticInputHash:
          snapshot.substrate.quality.expectedSemanticInputHash || null,
        expectedAssessmentPolicyHash:
          snapshot.substrate.quality.expectedAssessmentPolicyHash || null,
        expectedPolicyHash: snapshot.substrate.quality.expectedPolicyHash || null,
        sourceRevision: snapshot.substrate.quality.sourceRevision || null,
      },
    },
    request: snapshot.request,
    git: snapshot.git,
    projectStateIdentity: snapshot.projectStateIdentity,
    dirtyProjectPaths: snapshot.dirtyProjectPaths,
    assets: snapshot.assets,
  };
}

/**
 * Reads every frozen authority used by the one realization builder. This is a
 * read-only operation and invokes neither the builder nor technology tools.
 */
export async function inspectRealizationInput({
  assets = null,
  packageRoots,
  programPaths = [],
  projectRoot,
  substrateStrategies = null,
} = {}) {
  if (
    typeof projectRoot !== 'string'
    || !projectRoot
    || (assets !== null && !Array.isArray(assets))
    || (Array.isArray(assets) && assets.some((asset) => (
      !asset
      || typeof asset.id !== 'string'
      || !HASH.test(asset.contentHash || '')
    )))
  ) {
    fail('Realization input inspection requires projectRoot and valid optional builder assets.');
  }
  const selectedAssets = assets === null
    ? (await readRealizationBuilderAssets()).identities
    : assets;
  const semanticDefaultCatalogSource = await readFile(
    installedAssetUrl('semanticDefaultCatalog'),
    'utf8',
  );
  const requestedProgramPaths = canonicalProgramSelection(programPaths);
  let root;
  try {
    root = await realpath(path.resolve(projectRoot));
  } catch (error) {
    fail('Realization input inspection requires an existing project root.', {
      cause: error?.code || error?.message || String(error),
    });
  }
  const beforeGit = await gitContext(root);
  if (beforeGit.projectRoot !== root) {
    fail('Realization projectRoot must be the exact selected Git project root.', {
      projectRoot: root,
      gitProjectRoot: beforeGit.projectRoot,
    });
  }

  const [blueprint, receiptState, modules, stack] = await Promise.all([
    readBlueprint(root, { required: true, requireDescription: true }),
    readProgramReceipt(root),
    readProgramGraph(root),
    readTechnologyStack(root),
  ]);
  if (
    !receiptState.present
    || !receiptState.valid
    || receiptState.status !== 'current'
  ) {
    throw new GenesisError(
      receiptState.diagnostics[0]?.code || 'PROGRAM_RECEIPT_REQUIRED',
      receiptState.diagnostics[0]?.message
        || 'Realization requires one current accepted Program receipt.',
      {
        path: PROGRAM_RECEIPT_PATH,
        status: receiptState.status,
        ...(receiptState.diagnostics[0]?.details || {}),
      },
    );
  }
  if (stack.format !== 'ledger' || stack.catalogResolved !== true) {
    fail('Realization requires the compact catalog-resolved stack ledger.', {
      path: stack.path,
      format: stack.format,
      catalogResolved: stack.catalogResolved ?? false,
    });
  }

  const [analysis, ownership, knowledge, receipt, projectState, dirtyProjectPaths] = await Promise.all([
    analyzeProgramGraph(root, modules, { realizationEvidence: false }),
    readOwnershipIndex(root, modules, { reportMissing: false }),
    resolveStackKnowledge(stack, { packageRoots }),
    receiptEvidence(root, receiptState),
    captureGitVisibleProjectState(root, { context: beforeGit }),
    changedGitPaths(beforeGit, beforeGit.head),
  ]);
  const invalidProgram = programDiagnostics(modules, analysis);
  if (invalidProgram.length > 0) {
    fail(
      `The accepted Program graph is invalid for realization: ${invalidProgram[0].code}: ${invalidProgram[0].message}`,
      {
        diagnostics: invalidProgram,
      },
    );
  }
  if (ownership.diagnostics.length > 0) {
    fail('Existing realization ownership is invalid.', {
      diagnostics: ownership.diagnostics,
    });
  }
  const ownershipRecords = ownershipEvidence(ownership);
  const substrateInspection = await inspectSubstrate({
    operation: 'realization-input',
    projectRoot: root,
    stack,
    substrateStrategies,
  });
  await assertSubstrateInventoryProjectState({
    inventory: substrateInspection.inventory,
    projectFiles: projectState.files,
    projectRoot: root,
  });
  const legacyOwnership = assertSubstrateOwnershipPartition(
    substrateInspection,
    ownershipRecords,
  ).map(({ path: filePath, programPath }) => ({ path: filePath, programPath }));
  const [substrateQuality, substrateQualityAuthority] = await Promise.all([
    inspectSubstrateQuality({
      editableSharedKinds: substrateInspection.editableSharedKinds,
      inventory: substrateInspection.inventory,
      programFiles: receiptState.receipt.programFiles,
      projectRoot: root,
      stack,
    }),
    readSubstrateQuality(root, { acceptLegacy: true }),
  ]);
  const dirtySubstratePaths = substrateInspection.manifest === null
    ? substrateInspection.inventory?.files
      .map(({ path: filePath }) => filePath)
      .filter((filePath) => dirtyProjectPaths.includes(filePath)) || []
    : [];
  if (dirtySubstratePaths.length > 0) {
    throw new GenesisError(
      'SUBSTRATE_MIGRATION_DIRTY',
      'Legacy Program ownership cannot migrate a dirty substrate path.',
      {
        paths: dirtySubstratePaths,
      },
    );
  }
  if (
    substrateInspection.manifest === null
    && ownership.manifests.size > 0
    && substrateInspection.inventory?.files.length > 0
    && legacyOwnership.length === 0
  ) {
    throw new GenesisError(
      'SUBSTRATE_MANIFEST_REQUIRED',
      'An established realization cannot bootstrap missing substrate authority without one proven legacy auxiliary claim.',
      { path: SUBSTRATE_MANIFEST_PATH },
    );
  }
  const selectedProgramPaths = selectedModulePaths({
    modules,
    analysis,
    ownership,
    programPaths: requestedProgramPaths,
  });
  assertSelectedCommandIdentities(modules, selectedProgramPaths, stack);
  const afterGit = await gitContext(root);
  if (!gitContextsEqual(beforeGit, afterGit)) {
    throw new GenesisError(
      'REALIZATION_INPUT_CHANGED',
      'Git authority changed during realization input inspection.',
    );
  }

  const resolvedStackEvidence = await stackEvidence(root, stack, knowledge);
  const snapshot = {
    schemaVersion: REALIZATION_INPUT_SCHEMA_VERSION,
    blueprint,
    receipt,
    programFiles: programFileEvidence(modules),
    stack: resolvedStackEvidence,
    knowledge,
    semanticDefaultCatalog: {
      source: semanticDefaultCatalogSource,
      contentHash: sha256(semanticDefaultCatalogSource),
    },
    ownership: ownershipRecords,
    substrate: {
      selection: substrateInspection.selection,
      editableSharedKinds: substrateInspection.editableSharedKinds,
      manifest: substrateInspection.manifest,
      inventory: substrateInspection.inventory,
      legacyOwnership,
      quality: {
        ...substrateQuality,
        authority: substrateQualityAuthority,
      },
    },
    request: {
      programPaths: requestedProgramPaths,
      selectedProgramPaths,
    },
    git: {
      head: beforeGit.head,
      branch: beforeGit.branch,
    },
    projectFiles: projectState.files,
    missingProjectPaths: projectState.missingPaths,
    projectStateIdentity: projectState.identity,
    dirtyProjectPaths: dirtyProjectPaths.map(canonicalVisiblePath),
    assets: [...selectedAssets].sort((left, right) => compareText(left.id, right.id)),
  };
  await assertRealizationAuthorityCurrent(root, snapshot);
  const frozen = deepFreeze(snapshot);
  return deepFreeze({
    ...frozen,
    inputIdentity: sha256(stableJson(identityCore(frozen))),
  });
}

/** Convenience name used by the ready-proposal controller before any model call. */
export function inspectRealizationProposalInput(options = {}) {
  return inspectRealizationInput(options);
}

/**
 * Revalidates a retained frozen input without re-inspecting implementation
 * source. This is the authority check used by an in-place retry, whose source
 * is expected to contain the prior failed construction work.
 */
export async function validateRetainedRealizationInput(projectRoot, snapshot) {
  if (
    !snapshot
    || snapshot.schemaVersion !== REALIZATION_INPUT_SCHEMA_VERSION
    || !HASH.test(snapshot.inputIdentity || '')
    || snapshot.inputIdentity !== sha256(stableJson(identityCore(snapshot)))
  ) fail('The retained realization input has an invalid frozen identity.');
  const root = await realpath(path.resolve(projectRoot));
  const context = await gitContext(root);
  if (
    context.projectRoot !== root
    || context.head !== snapshot.git.head
    || context.branch !== snapshot.git.branch
  ) {
    throw new GenesisError(
      'REALIZATION_INPUT_CHANGED',
      'Git, Program, or Stack authority changed since the retained realization began.',
      {
        expected: snapshot.git,
        observed: { head: context.head, branch: context.branch },
      },
    );
  }
  await assertRealizationAuthorityCurrent(root, snapshot);
  return deepFreeze(snapshot);
}
