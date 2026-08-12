import {
  chmod,
  lstat,
  mkdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import { checkProgramTree } from './check.js';
import { GenesisError } from './errors.js';
import {
  machineDeslopPolicyIdentity,
  machineQualityIdentity,
} from './machine-quality.js';
import { sharedMachineAssessmentIdentity } from './shared-machine-assessment.js';
import {
  compareFileStates,
  gitVisibleFileStates,
  projectFileStates,
} from './initialization-tree.js';
import {
  buildOwnershipManifest,
  captureOwnershipFileProvenance,
  expectedProgramRevisionAtRoot,
  legacyBindingBoundaryEvidence,
  ownershipPathFor,
} from './ownership.js';
import { projectInstallPlanHash } from './project-install.js';
import {
  buildRealizationIndex,
  REALIZATION_INDEX_PATH,
} from './realization.js';
import { readProjectIndex } from './project-index.js';
import { readTechnologyStack } from './stack.js';
import {
  inspectSubstrateTransition,
  parseSubstrateManifest,
  SUBSTRATE_MANIFEST_PATH,
} from './substrate.js';
import {
  buildSubstrateQuality,
  substrateSourcePaths,
  SUBSTRATE_QUALITY_PATH,
} from './substrate-quality.js';
import {
  normalizeFileDocumentIdentity,
  normalizeHttpRouteMethod,
  normalizeHttpRoutePathTemplate,
} from './public-surface.js';
import {
  verifyRealizationPublicContracts,
  verifyRealizationPublicStructure,
} from './simple-public-verification.js';
import {
  compareText,
  deepFreeze,
  isNonArrayObject,
  listRegularFiles,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
  stateIdentity,
} from './utils.js';
import { executeStackCommands } from './verification.js';

export const REALIZATION_PROPOSAL_PATH = '.genesis-proposal/realization.json';
export const REALIZATION_CANDIDATE_SCHEMA_VERSION = 5;
export const REALIZATION_CANDIDATE_INVENTORY_CHANGED_REASON = 'manifest-inventory-changed';

const HASH = /^sha256:[0-9a-f]{64}$/u;
const SURFACE_KINDS = new Set([
  'browser',
  'command',
  'document',
  'file-document',
  'http',
  'package-export',
  'plugin',
]);

function invalid(message, details = undefined) {
  throw new GenesisError('REALIZATION_CANDIDATE_INVALID', message, details);
}

function exactKeys(value, expected, label) {
  if (
    !isNonArrayObject(value)
    || stableJson(Object.keys(value).sort(compareText)) !== stableJson([...expected].sort(compareText))
  ) invalid(`${label} has unexpected or missing fields.`);
}

function implementationPath(value, label) {
  if (typeof value !== 'string' || !value || value !== value.trim()) {
    invalid(`${label} must be a non-empty canonical project path.`);
  }
  const normalized = normalizeRelative(value);
  if (
    normalized !== value
    || normalized === '.git'
    || normalized.startsWith('.git/')
    || normalized === 'genesis'
    || normalized.startsWith('genesis/')
    || normalized === '.genesis'
    || normalized.startsWith('.genesis/')
    || normalized === '.genesis-builder'
    || normalized.startsWith('.genesis-builder/')
    || normalized === '.genesis-proposal'
    || normalized.startsWith('.genesis-proposal/')
  ) invalid(`${label} is not an eligible implementation path.`, { path: value });
  return normalized;
}

function canonicalMode(value) {
  if (![0o644, 0o755, 0o100644, 0o100755].includes(value)) {
    invalid('Realization candidate files must use mode 0644 or 0755.', { mode: value });
  }
  return (value & 0o111) === 0 ? 0o100644 : 0o100755;
}

function candidateFile(value) {
  exactKeys(value, ['contentHash', 'mode', 'path'], 'Realization candidate file');
  const filePath = implementationPath(value.path, 'Realization candidate file path');
  if (!HASH.test(value.contentHash)) {
    invalid('Realization candidate file requires an exact SHA-256 hash.', { path: filePath });
  }
  return {
    path: filePath,
    contentHash: value.contentHash,
    mode: canonicalMode(value.mode),
  };
}

function normalizeSurface(value, programPath) {
  exactKeys(value, ['identity', 'kind', 'provideIds'], 'Realization public surface');
  if (
    !SURFACE_KINDS.has(value.kind)
    || typeof value.identity !== 'string'
    || !value.identity
    || value.identity !== value.identity.trim()
    || value.identity.includes('\n')
    || !Array.isArray(value.provideIds)
    || value.provideIds.length === 0
    || value.provideIds.some((id) => typeof id !== 'string' || !id || id !== id.trim())
  ) invalid('Realization public surface is malformed.', { programPath, surface: value });
  let identity = value.identity;
  if (value.kind === 'browser' || value.kind === 'document') {
    identity = normalizeHttpRoutePathTemplate(identity);
  } else if (value.kind === 'file-document') {
    try {
      identity = normalizeFileDocumentIdentity(identity);
    } catch (error) {
      invalid('A file-document surface identity must be one exact Markdown project path.', {
        identity,
        cause: error.message,
      });
    }
  } else if (value.kind === 'http') {
    const match = /^(\S+)\s+(.+)$/u.exec(identity);
    if (!match) invalid('An HTTP surface identity must be `METHOD /path`.', { identity });
    identity = `${normalizeHttpRouteMethod(match[1])} ${normalizeHttpRoutePathTemplate(match[2])}`;
  }
  const provideIds = [...value.provideIds].sort(compareText);
  if (new Set(provideIds).size !== provideIds.length) {
    invalid('Realization public surface Provide ids must be unique.', { programPath, identity });
  }
  return { kind: value.kind, identity, provideIds };
}

function normalizeModule(value) {
  exactKeys(
    value,
    ['auxiliaries', 'boundaryEvidence', 'environment', 'primary', 'programPath', 'surfaces'],
    'Realization module',
  );
  if (
    typeof value.programPath !== 'string'
    || !value.programPath.startsWith('genesis/')
    || !value.programPath.endsWith('.md')
    || typeof value.environment !== 'string'
    || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u.test(value.environment)
    || !Array.isArray(value.auxiliaries)
    || !Array.isArray(value.boundaryEvidence)
    || !Array.isArray(value.surfaces)
  ) invalid('Realization module is malformed.', { module: value });
  const primary = implementationPath(value.primary, 'Realization primary path');
  const auxiliaries = value.auxiliaries.map((entry) => (
    implementationPath(entry, 'Realization auxiliary path')
  )).sort(compareText);
  if (new Set(auxiliaries).size !== auxiliaries.length || auxiliaries.includes(primary)) {
    invalid('Realization module paths must be unique.', { programPath: value.programPath });
  }
  const surfaces = value.surfaces.map((entry) => normalizeSurface(entry, value.programPath))
    .sort((left, right) => (
      compareText(left.kind, right.kind) || compareText(left.identity, right.identity)
    ));
  return {
    programPath: value.programPath,
    environment: value.environment,
    primary,
    auxiliaries,
    boundaryEvidence: value.boundaryEvidence,
    surfaces,
  };
}

function normalizeSubstrateAttestation(value, input) {
  if (value === null) {
    if (input?.substrate?.selection) {
      invalid('The selected stack requires substrate transition evidence.');
    }
    return null;
  }
  exactKeys(
    value,
    ['changedPaths', 'legacyOwnership', 'manifest', 'transitionHash'],
    'Realization substrate transition',
  );
  if (!HASH.test(value.transitionHash || '')) {
    invalid('Realization substrate transition requires an exact identity.');
  }
  if (!Array.isArray(value.changedPaths) || !Array.isArray(value.legacyOwnership)) {
    invalid('Realization substrate transition lists are malformed.');
  }
  const manifest = parseSubstrateManifest(value.manifest);
  if (manifest.strategy !== input?.substrate?.selection?.strategy) {
    invalid('Realization substrate transition uses the wrong selected strategy.', {
      expected: input?.substrate?.selection?.strategy || null,
      observed: manifest.strategy,
    });
  }
  const changedPaths = value.changedPaths.map((entry) => (
    implementationPath(entry, 'Substrate changed path')
  )).sort(compareText);
  if (new Set(changedPaths).size !== changedPaths.length) {
    invalid('Realization substrate changed paths must be unique.');
  }
  const legacyOwnership = value.legacyOwnership.map((entry) => {
    exactKeys(entry, ['path', 'programPath'], 'Legacy substrate ownership');
    return {
      path: implementationPath(entry.path, 'Legacy substrate path'),
      programPath: entry.programPath,
    };
  }).sort((left, right) => compareText(left.path, right.path));
  if (
    stableJson(legacyOwnership) !== stableJson(input.substrate.legacyOwnership)
    || legacyOwnership.some((entry, index) => (
      index > 0 && entry.path === legacyOwnership[index - 1].path
    ))
  ) invalid('Realization substrate legacy ownership does not match frozen authority.');
  const manifestPaths = new Set(manifest.files.map(({ path: filePath }) => filePath));
  const outside = [...changedPaths, ...legacyOwnership.map(({ path: filePath }) => filePath)]
    .find((filePath) => !manifestPaths.has(filePath));
  if (outside) {
    invalid('Realization substrate evidence cites a path outside its exact manifest.', {
      path: outside,
    });
  }
  return {
    manifest,
    changedPaths,
    legacyOwnership,
    transitionHash: value.transitionHash,
  };
}

function normalizeManifest(value, input) {
  const keys = Object.hasOwn(value || {}, 'substrate')
    ? ['files', 'modules', 'schemaVersion', 'substrate']
    : ['files', 'modules', 'schemaVersion'];
  exactKeys(value, keys, 'Realization proposal manifest');
  if (value.schemaVersion !== 1 || !Array.isArray(value.files) || !Array.isArray(value.modules)) {
    invalid('Realization proposal manifest is malformed.');
  }
  const files = value.files.map(candidateFile).sort((left, right) => compareText(left.path, right.path));
  const modules = value.modules.map(normalizeModule)
    .sort((left, right) => compareText(left.programPath, right.programPath));
  if (
    new Set(files.map(({ path: filePath }) => filePath)).size !== files.length
    || new Set(modules.map(({ programPath }) => programPath)).size !== modules.length
  ) invalid('Realization manifest paths and modules must be unique.');
  const expected = selectedPaths(input);
  if (stableJson(modules.map(({ programPath }) => programPath)) !== stableJson(expected)) {
    invalid('Realization manifest must cover exactly the selected Program closure.', {
      expected,
      observed: modules.map(({ programPath }) => programPath),
    });
  }
  const ownerByPath = new Map();
  for (const module of modules) {
    for (const filePath of [module.primary, ...module.auxiliaries]) {
      if (ownerByPath.has(filePath)) {
        invalid('One implementation path cannot have multiple Program owners.', {
          path: filePath,
          owners: [ownerByPath.get(filePath), module.programPath],
        });
      }
      ownerByPath.set(filePath, module.programPath);
    }
  }
  const surfaceByIdentity = new Map();
  for (const module of modules) {
    for (const surface of module.surfaces) {
      const key = `${surface.kind}\0${surface.identity}`;
      if (surfaceByIdentity.has(key)) {
        invalid('One public surface cannot have multiple Program owners.', {
          kind: surface.kind,
          identity: surface.identity,
          owners: [surfaceByIdentity.get(key), module.programPath],
        });
      }
      surfaceByIdentity.set(key, module.programPath);
    }
  }
  const substrate = normalizeSubstrateAttestation(value.substrate ?? null, input);
  return { schemaVersion: 1, modules, files, substrate };
}

function inputIdentity(input) {
  const value = input?.inputIdentity || input?.inputHash;
  if (!HASH.test(value || '')) invalid('Realization input requires an exact SHA-256 identity.');
  return value;
}

function selectedPaths(input) {
  const value = input?.selectedProgramPaths
    || input?.request?.selectedProgramPaths
    || input?.request?.modulePaths;
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    invalid('Realization input requires selected Program paths.');
  }
  return [...value].sort(compareText);
}

function normalizeSharedQuality(value) {
  if (value === null) return null;
  exactKeys(
    value,
    ['assessment', 'deslop', 'schemaVersion', 'semanticInputHash'],
    'Shared Machine quality evidence',
  );
  if (value.schemaVersion !== 1 || !HASH.test(value.semanticInputHash || '')) {
    invalid('Shared Machine quality evidence has an unsupported schema.');
  }
  sharedMachineAssessmentIdentity(value.assessment);
  machineQualityIdentity(value.deslop);
  if (
    value.assessment.status !== 'completed'
    || value.assessment.semanticInputHash !== value.semanticInputHash
    || value.deslop.status !== 'completed'
    || stableJson(value.assessment.inspectedFiles) !== stableJson(value.deslop.inspectedFiles)
    || value.assessment.afterIdentity !== value.deslop.beforeIdentity
  ) {
    invalid('Shared Machine assessment and Deslop evidence are not one ordered transition.');
  }
  return value;
}

function fileInventory(states, predicate = () => true) {
  return [...states]
    .filter(([filePath]) => predicate(filePath))
    .map(([filePath, state]) => ({
      path: filePath,
      contentHash: state.hash,
      mode: state.mode,
    }))
    .sort((left, right) => compareText(left.path, right.path));
}

function isImplementation(filePath) {
  return !(
    filePath === 'genesis'
    || filePath.startsWith('genesis/')
    || filePath === '.genesis'
    || filePath.startsWith('.genesis/')
    || filePath === '.genesis-builder'
    || filePath.startsWith('.genesis-builder/')
  );
}

function isPrivateProposal(filePath) {
  return filePath === '.genesis-proposal' || filePath.startsWith('.genesis-proposal/');
}

function statesFromInput(input) {
  if (!Array.isArray(input?.projectFiles)) invalid('Realization input requires a project inventory.');
  return new Map(input.projectFiles.map((entry) => [entry.path, {
    exists: true,
    hash: entry.contentHash,
    mode: entry.mode,
  }]));
}

async function assertManifestInventory(manifest, workStates) {
  const observed = fileInventory(workStates, isImplementation);
  if (stableJson(observed) !== stableJson(manifest.files)) {
    invalid('Realization manifest file inventory differs from the exact candidate tree.', {
      reason: REALIZATION_CANDIDATE_INVENTORY_CHANGED_REASON,
      expectedCount: manifest.files.length,
      observedCount: observed.length,
    });
  }
}

async function assertChangedPathsAccounted(input, manifest, workStates, project) {
  const before = statesFromInput(input);
  const { changed } = compareFileStates(before, workStates);
  const selected = new Set(selectedPaths(input));
  const owners = new Map();
  for (const module of manifest.modules) {
    for (const filePath of [module.primary, ...module.auxiliaries]) owners.set(filePath, module.programPath);
  }
  const substratePaths = new Set(manifest.substrate?.changedPaths || []);
  const substrateManifestPaths = new Set(
    manifest.substrate?.manifest.files.map(({ path: filePath }) => filePath) || [],
  );
  for (const filePath of substratePaths) {
    if (owners.has(filePath)) {
      invalid('A changed path cannot be both Program-owned and stack-managed substrate.', {
        path: filePath,
        owner: owners.get(filePath),
      });
    }
  }
  for (const [filePath, programPath] of owners) {
    if (substrateManifestPaths.has(filePath)) {
      invalid('A path cannot be both Program-owned and stack-managed substrate.', {
        path: filePath,
        owner: programPath,
      });
    }
  }
  for (const filePath of changed) {
    if (filePath.startsWith('genesis/') || filePath.startsWith('.genesis/')) {
      invalid('The realization builder changed Program or controller-owned metadata.', { path: filePath });
    }
    if (!owners.has(filePath) && !substratePaths.has(filePath)) {
      invalid('Every changed implementation path must have one selected Program owner or exact substrate attestation.', {
        path: filePath,
      });
    }
  }
  for (const [filePath, programPath] of owners) {
    const state = workStates.get(filePath);
    if (!state?.exists) invalid('A declared owned implementation path is absent.', { filePath, programPath });
  }
  for (const filePath of substratePaths) {
    if (!workStates.get(filePath)?.exists) {
      invalid('A declared substrate path is absent from the realization candidate.', {
        path: filePath,
      });
    }
  }
  for (const module of project.modules) {
    if (!module.ownership || selected.has(module.programPath)) continue;
    for (const { path: ownedPath } of module.ownership.files) {
      const claimant = owners.get(ownedPath);
      if (claimant) {
        invalid('A selected Program module cannot take an existing module ownership path.', {
          path: ownedPath,
          existingOwner: module.programPath,
          selectedOwner: claimant,
        });
      }
    }
    const legacy = new Set((manifest.substrate?.legacyOwnership || [])
      .filter(({ programPath }) => programPath === module.programPath)
      .map(({ path: filePath }) => filePath));
    const undeclaredOverlap = module.ownership.files.find(({ path: filePath }) => (
      substrateManifestPaths.has(filePath) && !legacy.has(filePath)
    ));
    if (undeclaredOverlap) {
      invalid('Final substrate authority overlaps established Program ownership.', {
        path: undeclaredOverlap.path,
        programPath: module.programPath,
      });
    }
  }
}

function assertSurfaceProvides(manifest, project) {
  const provideIdsByModule = new Map();
  for (const [provideId, provider] of project.program.providers) {
    const programPath = provider.module.programPath;
    if (!provideIdsByModule.has(programPath)) provideIdsByModule.set(programPath, new Set());
    provideIdsByModule.get(programPath).add(provideId);
  }
  for (const module of manifest.modules) {
    const accepted = provideIdsByModule.get(module.programPath) || new Set();
    for (const surface of module.surfaces) {
      const invalidProvide = surface.provideIds.find((provideId) => !accepted.has(provideId));
      if (invalidProvide) {
        invalid('A public surface cites a Provide outside its owning Program module.', {
          programPath: module.programPath,
          provideId: invalidProvide,
        });
      }
    }
  }
}

async function realizationProvenance(candidateRoot, project, stack, {
  auxiliaries,
  environment,
  primary,
  programPath,
}) {
  const [programRevision, policy, fileProvenance] = await Promise.all([
    expectedProgramRevisionAtRoot({
      analysis: project.program,
      environment,
      modules: project.modules,
      programPath,
      projectRoot: candidateRoot,
      stack,
    }),
    machineDeslopPolicyIdentity({
      environments: [environment],
      stack,
    }),
    captureOwnershipFileProvenance(
      candidateRoot,
      [primary, ...auxiliaries],
    ),
  ]);
  return {
    programRevision,
    qualityPolicyHash: policy.policyHash,
    fileProvenance,
  };
}

async function migrateLegacySubstrateOwnership(
  candidateRoot,
  input,
  substrate,
  project,
  stack,
) {
  if (!substrate || substrate.legacyOwnership.length === 0) return;
  const pathsByProgram = new Map();
  for (const { path: filePath, programPath } of substrate.legacyOwnership) {
    if (!pathsByProgram.has(programPath)) pathsByProgram.set(programPath, new Set());
    pathsByProgram.get(programPath).add(filePath);
  }
  for (const entry of input.ownership) {
    const removed = pathsByProgram.get(entry.programPath);
    if (!removed) continue;
    const primary = entry.value.files.find(({ role }) => role === 'primary')?.path;
    const auxiliaries = entry.value.files
      .filter(({ role, path: filePath }) => role === 'auxiliary' && !removed.has(filePath))
      .map(({ path: filePath }) => filePath);
    const environment = entry.value.environment
      || project.modules.find(({ programPath }) => programPath === entry.programPath)?.environment
      || 'project';
    const provenance = await realizationProvenance(candidateRoot, project, stack, {
      auxiliaries,
      environment,
      primary,
      programPath: entry.programPath,
    });
    const boundaryEvidence = entry.value.boundary
      && entry.value.schemaVersion === 1
      && (entry.value.boundaryEvidence || []).length === 0
      ? legacyBindingBoundaryEvidence(entry.programPath)
      : entry.value.boundaryEvidence || [];
    const migrated = buildOwnershipManifest(entry.programPath, auxiliaries, {
      boundary: entry.value.boundary || null,
      boundaryEvidence,
      environment,
      primaryPath: primary,
      ...([4, 5].includes(entry.value.schemaVersion)
        ? { publicSurfaces: entry.value.publicSurfaces }
        : {}),
      ...provenance,
    });
    const absolute = path.join(candidateRoot, ...entry.path.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true, mode: 0o700 });
    await writeFile(absolute, stableJson(migrated), { mode: 0o644 });
  }
}

async function writeCandidateMetadata(
  candidateRoot,
  manifest,
  input,
  quality,
  sharedQuality,
  substrateTransition,
) {
  const [initialProject, stack] = await Promise.all([
    readProjectIndex(candidateRoot, { reportMissing: false }),
    readTechnologyStack(candidateRoot),
  ]);
  await migrateLegacySubstrateOwnership(
    candidateRoot,
    input,
    manifest.substrate,
    initialProject,
    stack,
  );
  for (const module of manifest.modules) {
    const provenance = await realizationProvenance(
      candidateRoot,
      initialProject,
      stack,
      module,
    );
    const ownership = buildOwnershipManifest(module.programPath, module.auxiliaries, {
      boundaryEvidence: module.boundaryEvidence,
      environment: module.environment,
      primaryPath: module.primary,
      publicSurfaces: module.surfaces,
      ...provenance,
    });
    const relative = ownershipPathFor(module.programPath);
    const absolute = path.join(candidateRoot, ...relative.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true, mode: 0o700 });
    await writeFile(absolute, stableJson(ownership), { mode: 0o644 });
  }
  if (manifest.substrate) {
    const absolute = path.join(candidateRoot, ...SUBSTRATE_MANIFEST_PATH.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true, mode: 0o700 });
    await writeFile(absolute, stableJson(manifest.substrate.manifest), { mode: 0o644 });
  }
  const qualityPath = path.join(candidateRoot, ...SUBSTRATE_QUALITY_PATH.split('/'));
  const sharedSources = substrateSourcePaths(
    substrateTransition?.inventory || null,
    substrateTransition?.editableSharedKinds || [],
  );
  if (sharedSources.length === 0) {
    await rm(qualityPath, { force: true });
  } else if (sharedQuality !== null) {
    const authority = await buildSubstrateQuality({
      assessment: sharedQuality.assessment,
      deslop: sharedQuality.deslop,
      editableSharedKinds: substrateTransition.editableSharedKinds,
      inventory: substrateTransition.inventory,
      programFiles: input.receipt.value.programFiles,
      projectRoot: candidateRoot,
      stack: input.stack,
    });
    await mkdir(path.dirname(qualityPath), { recursive: true, mode: 0o700 });
    await writeFile(qualityPath, stableJson(authority), { mode: 0o644 });
  }
  const project = await readProjectIndex(candidateRoot, { reportMissing: false });
  assertSurfaceProvides(manifest, project);
  const indexPath = path.join(candidateRoot, ...REALIZATION_INDEX_PATH.split('/'));
  await mkdir(path.dirname(indexPath), { recursive: true, mode: 0o700 });
  await writeFile(indexPath, stableJson(buildRealizationIndex(project.modules)), { mode: 0o644 });
  return project;
}

async function materializeExistingOwnership(candidateRoot, input) {
  if (!Array.isArray(input.ownership)) return;
  for (const entry of input.ownership) {
    if (
      typeof entry?.path !== 'string'
      || typeof entry?.source !== 'string'
      || !entry.path.startsWith('.genesis/ownership/')
    ) invalid('Frozen realization ownership evidence is malformed.');
    const absolute = path.join(candidateRoot, ...entry.path.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true, mode: 0o700 });
    await writeFile(absolute, entry.source, { mode: 0o644 });
  }
}

async function verificationRecords({ input, manifest, processRunner, verify, workRoot }) {
  if (!verify) return [];
  const stack = await readTechnologyStack(workRoot, { required: true });
  // Reject missing native registrations before dependency preparation, broad
  // verification, server startup, browser work, or other expensive checks.
  await verifyRealizationPublicStructure({
    existingOwnership: input.ownership,
    projectRoot: workRoot,
    manifest,
    stack,
  });
  const commands = await executeStackCommands({
    projectRoot: workRoot,
    stack,
    kinds: ['prepare', 'verify'],
    processRunner,
    failureCode: (command) => `REALIZATION_${command.kind.toUpperCase()}_FAILED`,
  });
  const publicContracts = await verifyRealizationPublicContracts({
    existingOwnership: input.ownership,
    projectRoot: workRoot,
    manifest,
    stack,
    programFiles: input.programFiles,
    processRunner,
  });
  return [...commands, {
    kind: 'public-contracts',
    label: 'exhaustive public surfaces and mechanical Program contracts',
    status: 'passed',
    result: publicContracts,
  }];
}

async function captureQualitySourceStates(workRoot, quality, sharedQuality) {
  const states = new Map();
  const inspectedFiles = [...new Set([
    ...(quality?.inspectedFiles || []),
    ...(sharedQuality?.assessment.inspectedFiles || []),
    ...(sharedQuality?.deslop.inspectedFiles || []),
  ])].sort(compareText);
  for (const filePath of inspectedFiles) {
    const state = await pathState(path.join(workRoot, ...filePath.split('/')), false);
    if (!state.exists || state.symlink || state.special) {
      invalid('A Deslop-inspected Machine source is no longer a regular file.', {
        path: filePath,
      });
    }
    states.set(filePath, state);
  }
  return states;
}

function assertQualitySourcesUnchanged(expected, observed) {
  for (const [filePath, before] of expected) {
    const after = observed.get(filePath);
    if (
      !after?.exists
      || after.symlink
      || after.special
      || after.hash !== before.hash
      || after.mode !== before.mode
    ) {
      invalid('Stack preparation or verification changed a source after its mandatory Deslop pass.', {
        path: filePath,
        before: stateIdentity(before),
        after: stateIdentity(after),
      });
    }
  }
}

async function copyCapturedRealizationFiles(sourceRoot, destinationRoot, states) {
  for (const [filePath, expected] of [...states].sort(([left], [right]) => (
    compareText(left, right)
  ))) {
    if (!expected.exists) continue;
    const bytes = await readRegularFileInside(
      sourceRoot,
      filePath,
      'REALIZATION_CANDIDATE_INVALID',
    );
    const observed = await pathState(
      path.join(sourceRoot, ...filePath.split('/')),
      false,
    );
    if (
      sha256(bytes) !== expected.hash
      || observed.hash !== expected.hash
      || observed.mode !== expected.mode
    ) {
      invalid('Realization source changed while its exact candidate snapshot was copied.', {
        path: filePath,
        expected: stateIdentity(expected),
        observed: stateIdentity(observed),
      });
    }
    const destination = path.join(destinationRoot, ...filePath.split('/'));
    await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
    await writeFile(destination, bytes, { flag: 'wx', mode: expected.mode & 0o777 });
    await chmod(destination, expected.mode & 0o777);
    const copied = await pathState(destination, false);
    if (copied.hash !== expected.hash || copied.mode !== expected.mode) {
      invalid('Realization could not materialize its exact captured candidate bytes.', {
        path: filePath,
        expected: stateIdentity(expected),
        observed: stateIdentity(copied),
      });
    }
  }
}

async function materializeFromWork({
  candidateRoot,
  input,
  manifest,
  quality,
  sharedQuality,
  processRunner,
  projectRoot,
  substrateStrategies,
  verify,
  workRoot,
}) {
  if (quality !== null) machineQualityIdentity(quality);
  else if (selectedPaths(input).length > 0) {
    invalid('A source-producing realization candidate requires Machine quality evidence.');
  }
  const normalizedSharedQuality = normalizeSharedQuality(sharedQuality);
  const qualitySourceStates = await captureQualitySourceStates(
    workRoot,
    quality,
    normalizedSharedQuality,
  );
  const records = await verificationRecords({
    input,
    manifest,
    processRunner,
    verify,
    workRoot,
  });
  const workStates = await gitVisibleFileStates(workRoot, {
    includePath: (filePath) => !(
      filePath === '.genesis-builder'
      || filePath.startsWith('.genesis-builder/')
    ),
  });
  assertQualitySourcesUnchanged(qualitySourceStates, workStates);
  await assertManifestInventory(manifest, workStates);
  const beforeStates = statesFromInput(input);
  const observedChanges = compareFileStates(beforeStates, workStates).changed;
  const substrateTransition = await inspectSubstrateTransition({
    afterRoot: workRoot,
    afterProjectFiles: fileInventory(workStates),
    before: input.substrate,
    beforeRoot: projectRoot,
    beforeProjectPaths: input.projectFiles.map(({ path: filePath }) => filePath),
    changedPaths: observedChanges,
    operation: selectedPaths(input).length === 0
      && (
        quality !== null
        || normalizedSharedQuality !== null
        || input.substrate.quality.cleanupRequired === true
      )
      ? 'quality-review'
      : 'additive-realization',
    selectedProgramPaths: selectedPaths(input),
    stack: input.stack,
    substrateStrategies,
  });
  const sharedSources = substrateSourcePaths(
    substrateTransition.inventory,
    substrateTransition.editableSharedKinds,
  );
  const metadataOnlyMigration = selectedPaths(input).length === 0
    && (manifest.substrate?.legacyOwnership.length || 0) > 0;
  if (sharedSources.length > 0 && normalizedSharedQuality === null && !metadataOnlyMigration) {
    invalid('A shared-source realization requires ordered Program assessment and Deslop evidence.', {
      paths: sharedSources,
    });
  }
  if (sharedSources.length === 0 && normalizedSharedQuality !== null) {
    invalid('Shared Machine quality evidence is not applicable without editable shared source.');
  }
  const expectedSubstrate = substrateTransition.strategy === null
    ? null
    : {
      manifest: substrateTransition.manifest,
      changedPaths: substrateTransition.changedPaths,
      legacyOwnership: input.substrate.legacyOwnership,
      transitionHash: substrateTransition.transitionHash,
    };
  if (stableJson(manifest.substrate) !== stableJson(expectedSubstrate)) {
    invalid('Realization substrate evidence differs from the exact candidate transition.', {
      reason: REALIZATION_CANDIDATE_INVENTORY_CHANGED_REASON,
    });
  }
  const currentProject = await readProjectIndex(projectRoot, { reportMissing: false });
  await assertChangedPathsAccounted(input, manifest, workStates, currentProject);
  if ((await listRegularFiles(candidateRoot)).length > 0) {
    invalid('Realization candidate destination must be empty before materialization.');
  }
  await copyCapturedRealizationFiles(workRoot, candidateRoot, workStates);
  await materializeExistingOwnership(candidateRoot, input);
  await writeCandidateMetadata(
    candidateRoot,
    manifest,
    input,
    quality,
    normalizedSharedQuality,
    substrateTransition,
  );
  const checked = await checkProgramTree({
    capturedProjectFiles: fileInventory(workStates),
    projectRoot: candidateRoot,
    requireRealized: false,
    substrateStrategies,
    writeProjections: false,
  });
  if (checked.program !== 'ok' || checked.machine === 'invalid') {
    const diagnostics = [
      ...checked.diagnostics,
      ...checked.files.flatMap((file) => file.diagnostics || []),
    ];
    const first = diagnostics[0];
    invalid(
      first
        ? `Realization candidate is invalid: ${first.code}: ${first.message}`
        : 'Realization candidate does not preserve valid Program and realization metadata.',
      { diagnostics },
    );
  }
  const bundle = {
    schemaVersion: REALIZATION_CANDIDATE_SCHEMA_VERSION,
    inputIdentity: inputIdentity(input),
    input,
    manifest,
    quality,
    sharedQuality: normalizedSharedQuality,
    verification: records,
  };
  const bundlePath = path.join(candidateRoot, ...REALIZATION_PROPOSAL_PATH.split('/'));
  await mkdir(path.dirname(bundlePath), { recursive: true, mode: 0o700 });
  await writeFile(bundlePath, stableJson(bundle), { mode: 0o600 });
  return bundle;
}

async function readBundle(candidateRoot) {
  let value;
  try {
    value = JSON.parse(await readFile(
      path.join(candidateRoot, ...REALIZATION_PROPOSAL_PATH.split('/')),
      'utf8',
    ));
  } catch (error) {
    invalid('Ready realization proposal evidence is missing or malformed.', {
      cause: error?.code || error?.message || String(error),
    });
  }
  exactKeys(
    value,
    [
      'input',
      'inputIdentity',
      'manifest',
      'quality',
      'schemaVersion',
      'sharedQuality',
      'verification',
    ],
    'Ready realization proposal evidence',
  );
  if (
    value.schemaVersion !== REALIZATION_CANDIDATE_SCHEMA_VERSION
    || value.inputIdentity !== inputIdentity(value.input)
    || !Array.isArray(value.verification)
  ) invalid('Ready realization proposal evidence has an invalid identity.');
  if (value.quality !== null) machineQualityIdentity(value.quality);
  else if (selectedPaths(value.input).length > 0) {
    invalid('Source-producing realization evidence lacks Machine quality evidence.');
  }
  value.sharedQuality = normalizeSharedQuality(value.sharedQuality);
  value.manifest = normalizeManifest(value.manifest, value.input);
  return value;
}

/**
 * Reads only the frozen Machine proposal identity and original Program
 * selection needed to recompute proposal currency. It performs no candidate
 * preparation, verification command, or write.
 */
export async function inspectReadyRealizationProposalInput({ storeRoot } = {}) {
  if (
    typeof storeRoot !== 'string'
    || !path.isAbsolute(storeRoot)
    || path.resolve(storeRoot) !== storeRoot
  ) {
    invalid('Ready realization input inspection requires one absolute proposal-store root.');
  }
  const bundle = await readBundle(path.join(storeRoot, 'current', 'candidate'));
  const programPaths = bundle.input?.request?.programPaths;
  if (
    !Array.isArray(programPaths)
    || programPaths.length > 1
    || programPaths.some((programPath) => typeof programPath !== 'string' || !programPath)
  ) {
    invalid('Ready realization input has no valid original Program selection.');
  }
  return deepFreeze({
    inputIdentity: bundle.inputIdentity,
    programPaths: [...programPaths],
  });
}

async function operationFor(projectRoot, candidateRoot, filePath, before, after) {
  const beforeIdentity = before?.exists ? stateIdentity(before) : { exists: false, hash: null, mode: null };
  if (!after?.exists) return { action: 'delete', path: filePath, before: beforeIdentity };
  return {
    action: 'write',
    path: filePath,
    content: await readRegularFileInside(candidateRoot, filePath, 'REALIZATION_CANDIDATE_INVALID'),
    mode: after.mode,
    before: beforeIdentity,
  };
}

function operationOrder(left, right) {
  const rank = (filePath) => (
    filePath === REALIZATION_INDEX_PATH
      ? 2
      : (
        filePath === SUBSTRATE_MANIFEST_PATH
        || filePath === SUBSTRATE_QUALITY_PATH
        || filePath.startsWith('.genesis/ownership/')
      ) ? 1 : 0
  );
  return rank(left.path) - rank(right.path) || compareText(left.path, right.path);
}

async function candidateOperations(projectRoot, candidateRoot, input) {
  const candidateStates = await projectFileStates(candidateRoot, {
    ignoredPaths: new Set([REALIZATION_PROPOSAL_PATH]),
  });
  for (const filePath of [...candidateStates.keys()]) {
    if (isPrivateProposal(filePath)) candidateStates.delete(filePath);
  }
  const currentStates = new Map();
  const paths = new Set([
    ...input.projectFiles.map(({ path: filePath }) => filePath),
    ...candidateStates.keys(),
  ]);
  for (const filePath of paths) {
    currentStates.set(filePath, await pathState(path.join(projectRoot, ...filePath.split('/')), false));
  }
  const { changed } = compareFileStates(currentStates, candidateStates);
  const operations = [];
  for (const filePath of changed) {
    operations.push(await operationFor(
      projectRoot,
      candidateRoot,
      filePath,
      currentStates.get(filePath),
      candidateStates.get(filePath),
    ));
  }
  return operations.sort(operationOrder);
}

export async function realizationCandidateManifest(candidateRoot) {
  const files = [];
  for (const entry of await listRegularFiles(candidateRoot)) {
    if (entry.symlink || entry.special) {
      invalid('Ready realization candidate contains a symbolic or special path.', {
        path: entry.path,
      });
    }
    const bytes = await readRegularFileInside(
      candidateRoot,
      entry.path,
      'REALIZATION_CANDIDATE_INVALID',
    );
    const info = await lstat(path.join(candidateRoot, ...entry.path.split('/')));
    files.push({
      path: entry.path,
      contentHash: sha256(bytes),
      mode: info.mode & 0o177777,
    });
  }
  return files.sort((left, right) => compareText(left.path, right.path));
}

/**
 * Materializes or revalidates one whole-project realization candidate without
 * changing the public project.
 */
export async function prepareRealizationCandidate({
  candidateRoot,
  input = null,
  manifest = null,
  quality = null,
  sharedQuality = null,
  processRunner = undefined,
  projectRoot,
  substrateStrategies = null,
  verify = true,
  workRoot = null,
} = {}) {
  const project = path.resolve(projectRoot || '');
  const candidate = path.resolve(candidateRoot || '');
  let bundle;
  if (workRoot !== null) {
    if (!isNonArrayObject(input) || !isNonArrayObject(manifest)) {
      invalid('Initial realization candidate materialization requires frozen input and manifest.');
    }
    const normalized = normalizeManifest(manifest, input);
    bundle = await materializeFromWork({
      candidateRoot: candidate,
      input,
      manifest: normalized,
      quality,
      sharedQuality,
      processRunner,
      projectRoot: project,
      substrateStrategies,
      verify,
      workRoot: path.resolve(workRoot),
    });
  } else {
    bundle = await readBundle(candidate);
    if (input !== null && inputIdentity(input) !== bundle.inputIdentity) {
      invalid('Ready realization candidate belongs to different frozen inputs.');
    }
  }
  const operations = await candidateOperations(project, candidate, bundle.input);
  const changedFiles = operations.map(({ path: filePath }) => filePath);
  return deepFreeze({
    schemaVersion: REALIZATION_CANDIDATE_SCHEMA_VERSION,
    status: 'ready',
    inputIdentity: bundle.inputIdentity,
    input: bundle.input,
    selectedProgramPaths: selectedPaths(bundle.input),
    manifest: bundle.manifest,
    quality: bundle.quality,
    sharedQuality: bundle.sharedQuality,
    verification: bundle.verification,
    operations,
    changedFiles,
    diff: changedFiles.map((filePath) => `~ ${filePath}`).join('\n'),
    installationPlanHash: projectInstallPlanHash(operations),
    proposalHash: sha256(stableJson({
      inputIdentity: bundle.inputIdentity,
      manifest: bundle.manifest,
      quality: bundle.quality,
      sharedQuality: bundle.sharedQuality,
      verification: bundle.verification,
    })),
  });
}
