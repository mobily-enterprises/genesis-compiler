import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import {
  DIRECT_CODEX_MAX_JSONL_BYTES,
  runDirectCodexRole,
} from './direct-codex-role.js';
import { buildCodexResponseFormatSchema } from './codex-response-schema.js';
import { isCodexThreadId } from './codex-identities.js';
import { GenesisError } from './errors.js';
import { assertEnvironmentDependency } from './execution-environments.js';
import { directFileDocumentTargets } from './file-document.js';
import { gitContext } from './git.js';
import { provideIdentity } from './graph.js';
import {
  buildOwnershipManifest,
  ownershipPathFor,
  preferredAuxiliaryOwner,
} from './ownership.js';
import { parseProgramSource } from './parser.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import {
  normalizeFileDocumentIdentity,
  normalizeHttpRouteMethod,
  normalizeHttpRoutePathTemplate,
} from './public-surface.js';
import { targetAdapterForPath } from './target-adapters.js';
import {
  captureGitVisibleProjectState,
  inspectRealizationInput,
  REALIZATION_INPUT_MAX_FILES,
  readRealizationBuilderAssets,
} from './realization-input.js';
import { REALIZATION_CANDIDATE_INVENTORY_CHANGED_REASON } from './realization-candidate.js';
import {
  inspectSubstrateTransition,
  SUBSTRATE_MANIFEST_PATH,
} from './substrate.js';
import {
  compareText,
  deepFreeze,
  listRegularFiles,
  normalizeRelative,
  readRegularFileInside,
  sha256,
  stableJson,
  stableObject,
  pathState,
} from './utils.js';

export const REALIZATION_PROPOSAL_SCHEMA_VERSION = 1;
export const REALIZATION_PROPOSAL_MAX_TURNS = 3;
export const REALIZATION_PROPOSAL_MAX_MODULES = 64;
export const REALIZATION_PROPOSAL_MAX_AUXILIARIES = REALIZATION_INPUT_MAX_FILES;
export const REALIZATION_PROPOSAL_MAX_SURFACES = 256;
export const REALIZATION_BUILDER_MAX_PROMPT_BYTES = 60 * 1024;

const MODE = 'REALIZE_PROJECT';
const PRIVATE_BUILDER_ROOT = '.genesis-builder';
const PRIVATE_SKILLS_ROOT = `${PRIVATE_BUILDER_ROOT}/skills`;
const PRIVATE_BUILDER_IGNORE_SOURCE = '*\n';
const HASH = /^sha256:[0-9a-f]{64}$/u;
const ENVIRONMENT = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const PROVIDE_ID = /^@\/(?!blueprint\.md#|stack\.md#|types\.md#)[a-z0-9][a-z0-9._/-]*\.md#[a-z0-9-]+$/u;
const SURFACE_KINDS = new Set([
  'browser',
  'command',
  'document',
  'file-document',
  'http',
  'package-export',
  'plugin',
]);
const MAX_DIAGNOSTICS = 32;
const MAX_CANDIDATE_STABILIZATION_PASSES = 2;
const MAX_DIAGNOSTIC_MESSAGE = 512;

function requestInvalid(message, details = {}) {
  throw new GenesisError('REALIZATION_BUILDER_REQUEST_INVALID', message, details);
}

function proposalInvalid(message, details = {}) {
  throw new GenesisError('REALIZATION_PROPOSAL_INVALID', message, details);
}

function exactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    proposalInvalid(`${label} must be an object.`);
  }
  const actual = Object.keys(value).sort(compareText);
  const wanted = [...expected].sort(compareText);
  if (stableJson(actual) !== stableJson(wanted)) {
    proposalInvalid(`${label} has unexpected or missing fields.`, { actual, expected: wanted });
  }
}

function safeImplementationPath(value, label) {
  let canonical;
  try {
    canonical = normalizeRelative(value);
  } catch {
    proposalInvalid(`${label} must be a safe canonical implementation path.`, { path: value });
  }
  const first = canonical.split('/')[0];
  if (
    typeof value !== 'string'
    || !canonical
    || canonical !== value
    || Buffer.byteLength(canonical, 'utf8') > 1_024
    || ['.git', '.genesis', 'genesis', 'node_modules'].includes(first)
    || /[\u0000-\u001f\u007f]/u.test(canonical)
  ) {
    proposalInvalid(`${label} must be a safe canonical implementation path.`, {
      path: value,
      canonical,
    });
  }
  return canonical;
}

function normalizedSurface(value, module, index) {
  exactKeys(value, ['kind', 'identity', 'provideIds'], `Surface ${index + 1} for ${module.programPath}`);
  if (
    !SURFACE_KINDS.has(value.kind)
    || typeof value.identity !== 'string'
    || value.identity.trim().length === 0
    || value.identity !== value.identity.trim()
    || Buffer.byteLength(value.identity, 'utf8') > 2_048
    || /[\u0000-\u001f\u007f]/u.test(value.identity)
    || !Array.isArray(value.provideIds)
    || value.provideIds.length === 0
    || value.provideIds.length > 64
  ) {
    proposalInvalid('A realization surface is malformed.', {
      programPath: module.programPath,
      surface: value,
    });
  }
  const provideIds = value.provideIds.map((provideId) => {
    if (!PROVIDE_ID.test(provideId) || !module.provideIds.includes(provideId)) {
      proposalInvalid('A realization surface must name an exact Provide from its Program module.', {
        programPath: module.programPath,
        provideId,
      });
    }
    return provideId;
  });
  if (
    new Set(provideIds).size !== provideIds.length
    || stableJson(provideIds) !== stableJson([...provideIds].sort(compareText))
  ) {
    proposalInvalid('Realization surface Provide ids must be unique and sorted.', {
      programPath: module.programPath,
      surface: value.identity,
    });
  }
  let identity = value.identity;
  if (value.kind === 'file-document') {
    try {
      identity = normalizeFileDocumentIdentity(identity);
    } catch (error) {
      proposalInvalid('A file-document surface must name one exact Markdown project path.', {
        programPath: module.programPath,
        identity,
        cause: error.message,
      });
    }
  }
  return {
    kind: value.kind,
    identity,
    provideIds,
  };
}

function surfaceOrder(left, right) {
  return compareText(left.kind, right.kind)
    || compareText(left.identity, right.identity)
    || compareText(left.provideIds.join('\0'), right.provideIds.join('\0'));
}

function normalizedModule(value, input, index) {
  exactKeys(value, [
    'programPath',
    'environment',
    'primary',
    'surfaces',
  ], `Realization module ${index + 1}`);
  if (!isOrdinaryProgramModulePath(value.programPath)) {
    proposalInvalid('A realization manifest names a non-ordinary Program path.', {
      programPath: value.programPath,
    });
  }
  const program = input.programFiles.find(({ path: filePath }) => filePath === value.programPath);
  const environments = new Set(input.stack.executionEnvironments.map(({ id }) => id));
  if (!program || !ENVIRONMENT.test(value.environment || '') || !environments.has(value.environment)) {
    proposalInvalid('A realization module must select one registered stack environment.', {
      programPath: value.programPath,
      environment: value.environment,
    });
  }
  const primary = safeImplementationPath(value.primary, 'Realization primary');
  if (!Array.isArray(value.surfaces) || value.surfaces.length > REALIZATION_PROPOSAL_MAX_SURFACES) {
    proposalInvalid('A realization module has an invalid surface list.', {
      programPath: value.programPath,
    });
  }
  const surfaces = value.surfaces.map((surface, surfaceIndex) => (
    normalizedSurface(surface, program, surfaceIndex)
  ));
  if (
    surfaces.some((surface, surfaceIndex) => (
      surfaceIndex > 0 && surfaceOrder(surfaces[surfaceIndex - 1], surface) >= 0
    ))
  ) {
    proposalInvalid('Realization surfaces must be unique and canonically sorted.', {
      programPath: value.programPath,
    });
  }
  const surfacedProvideIds = surfaces
    .flatMap(({ provideIds }) => provideIds)
    .sort(compareText);
  if (stableJson(surfacedProvideIds) !== stableJson(program.provideIds)) {
    proposalInvalid('Realization surfaces must cover every accepted Provide exactly once.', {
      programPath: value.programPath,
      expectedProvideIds: program.provideIds,
      observedProvideIds: surfacedProvideIds,
    });
  }
  const adapter = targetAdapterForPath(primary);
  const fileDocumentSurfaces = surfaces.filter(({ kind }) => kind === 'file-document');
  if (
    adapter?.id === 'document'
    && (
      program.boundary !== 'document'
      || surfaces.length !== 1
      || fileDocumentSurfaces.length !== 1
      || fileDocumentSurfaces[0].identity !== primary
      || stableJson(fileDocumentSurfaces[0].provideIds) !== stableJson(program.provideIds)
    )
  ) {
    proposalInvalid(
      'A Markdown primary must expose exactly its named document Provide at one exact file-document surface.',
      {
        programPath: value.programPath,
        primary,
        boundary: program.boundary,
        expectedProvideIds: program.provideIds,
        surfaces,
      },
    );
  }
  if (adapter?.id !== 'document' && fileDocumentSurfaces.length > 0) {
    proposalInvalid('A file-document surface requires a Markdown document primary.', {
      programPath: value.programPath,
      primary,
    });
  }
  return {
    programPath: value.programPath,
    environment: value.environment,
    primary,
    surfaces,
  };
}

function auxiliaryAnchor(modules) {
  const environmentPriority = new Map([
    ['server', 0],
    ['command-line', 1],
    ['build', 2],
  ]);
  return [...modules].sort((left, right) => (
    (environmentPriority.get(left.environment) ?? 3)
      - (environmentPriority.get(right.environment) ?? 3)
    || compareText(left.programPath, right.programPath)
  ))[0];
}

function callableSymbol(value) {
  return value.replace(/\(\)$/u, '');
}

function parsedProgramProviders(input) {
  const providers = new Map();
  for (const file of input.programFiles) {
    const parsed = parseProgramSource(file.source, { programPath: file.path });
    if (!parsed.valid) {
      requestInvalid('Frozen accepted Program source could not be parsed for transport evidence.', {
        programPath: file.path,
      });
    }
    for (const provide of parsed.provides) {
      const id = provideIdentity(file.path, provide);
      if (!file.provideIds.includes(id) || providers.has(id)) {
        requestInvalid('Frozen accepted Program Provides are inconsistent for transport evidence.', {
          programPath: file.path,
          provideId: id,
        });
      }
      providers.set(id, {
        programPath: file.path,
        symbol: provide.name,
      });
    }
  }
  return providers;
}

function realizationRecords(modules, input) {
  const records = new Map(input.ownership.map((entry) => [
    entry.programPath,
    {
      boundaryEvidence: entry.value.boundaryEvidence || [],
      environment: entry.value.environment,
      programPath: entry.programPath,
      publicSurfaces: [4, 5].includes(entry.value.schemaVersion)
        ? entry.value.publicSurfaces
        : null,
      selected: false,
    },
  ]));
  for (const module of modules) {
    records.set(module.programPath, {
      boundaryEvidence: [],
      environment: module.environment,
      programPath: module.programPath,
      publicSurfaces: module.surfaces,
      selected: true,
    });
  }
  return records;
}

function uniqueHttpSurface(realization, provideId) {
  if (!Array.isArray(realization.publicSurfaces)) {
    proposalInvalid('A cross-environment provider needs existing v4 public-surface ownership.', {
      programPath: realization.programPath,
      provideId,
    });
  }
  const matches = realization.publicSurfaces.filter((surface) => (
    surface.kind === 'http'
    && Array.isArray(surface.provideIds)
    && surface.provideIds.includes(provideId)
  ));
  if (matches.length !== 1) {
    proposalInvalid('A cross-environment Provide must map to exactly one HTTP public surface.', {
      programPath: realization.programPath,
      provideId,
      matches: matches.map(({ identity }) => identity).sort(compareText),
    });
  }
  const identity = matches[0].identity;
  const separator = identity.indexOf(' ');
  let method;
  let source;
  try {
    method = normalizeHttpRouteMethod(identity.slice(0, separator));
    source = normalizeHttpRoutePathTemplate(identity.slice(separator + 1));
  } catch {
    proposalInvalid('A cross-environment Provide has a malformed HTTP public surface.', {
      programPath: realization.programPath,
      provideId,
      identity,
    });
  }
  if (`${method} ${source}` !== identity) {
    proposalInvalid('A cross-environment Provide has a non-canonical HTTP public surface.', {
      programPath: realization.programPath,
      provideId,
      identity,
    });
  }
  return { identity, method, source };
}

function assertExistingTransportEvidence(realization, {
  kind,
  source,
  symbol,
}) {
  const matches = realization.boundaryEvidence.filter((entry) => (
    entry.kind === kind
    && entry.source === source
    && entry.symbols?.some((candidate) => (
      callableSymbol(candidate) === callableSymbol(symbol)
    ))
  ));
  if (matches.length !== 1) {
    proposalInvalid('Existing ownership has no unique matching transport evidence.', {
      programPath: realization.programPath,
      kind,
      source,
      symbol,
      matches: matches.length,
    });
  }
}

function derivedTransportEvidence(modules, input) {
  const providers = parsedProgramProviders(input);
  const realizations = realizationRecords(modules, input);
  const groupsByProgramPath = new Map(modules.map(({ programPath }) => [
    programPath,
    new Map(),
  ]));
  const addEvidence = (programPath, {
    identity,
    kind,
    source,
    symbol,
  }) => {
    const groups = groupsByProgramPath.get(programPath);
    const key = `${kind}\0${identity}`;
    if (!groups.has(key)) {
      groups.set(key, {
        identity,
        kind,
        source,
        symbols: new Set(),
      });
    }
    groups.get(key).symbols.add(symbol);
  };

  for (const consumerProgram of input.programFiles) {
    const consumer = realizations.get(consumerProgram.path);
    if (!consumer) continue;
    for (const use of consumerProgram.uses) {
      if (!use.provider.startsWith('@/')) continue;
      const provided = providers.get(use.provider);
      if (!provided) {
        requestInvalid('Frozen accepted Program Use has no exact provider.', {
          consumer: consumerProgram.path,
          provider: use.provider,
        });
      }
      const provider = realizations.get(provided.programPath);
      if (!provider || (!consumer.selected && !provider.selected)) continue;
      let dependency;
      try {
        dependency = assertEnvironmentDependency(
          input.stack,
          consumer.environment,
          provider.environment,
        );
      } catch (error) {
        proposalInvalid('Selected realization environments cannot satisfy an accepted Program Use.', {
          consumer: consumer.programPath,
          consumerEnvironment: consumer.environment,
          provider: provider.programPath,
          providerEnvironment: provider.environment,
          provideId: use.provider,
          causeCode: error?.code || null,
          cause: error?.message || String(error),
        });
      }
      if (dependency.mode !== 'transport') continue;
      const surface = uniqueHttpSurface(provider, use.provider);
      if (consumer.selected) {
        addEvidence(consumer.programPath, {
          ...surface,
          kind: 'transport-client',
          symbol: use.symbol,
        });
      } else {
        assertExistingTransportEvidence(consumer, {
          kind: 'transport-client',
          source: surface.source,
          symbol: use.symbol,
        });
      }
      if (provider.selected) {
        addEvidence(provider.programPath, {
          ...surface,
          kind: 'transport-server',
          symbol: provided.symbol,
        });
      } else {
        assertExistingTransportEvidence(provider, {
          kind: 'transport-server',
          source: surface.source,
          symbol: provided.symbol,
        });
      }
    }
  }

  return new Map([...groupsByProgramPath].map(([programPath, groups]) => [
    programPath,
    [...groups.values()]
      .sort((left, right) => (
        compareText(left.kind, right.kind)
        || compareText(left.source, right.source)
        || compareText(left.identity, right.identity)
      ))
      .map((group) => ({
        kind: group.kind,
        source: group.source,
        symbols: [...group.symbols].sort(compareText),
        reason: group.kind === 'transport-client'
          ? `Binds accepted cross-environment Uses through ${group.identity}.`
          : `Exposes accepted cross-environment Provides through ${group.identity}.`,
      })),
  ]));
}

function controllerOwnedModules(
  modules,
  auxiliaryPaths,
  input,
  documentAuxiliaryAnchors = new Map(),
) {
  if (auxiliaryPaths.length > REALIZATION_PROPOSAL_MAX_AUXILIARIES) {
    proposalInvalid('The controller-derived realization auxiliary list is too large.', {
      observed: auxiliaryPaths.length,
      limit: REALIZATION_PROPOSAL_MAX_AUXILIARIES,
    });
  }
  const anchor = auxiliaryAnchor(modules);
  const owners = new Map(modules.map(({ programPath }) => [programPath, []]));
  const candidates = modules.map(({ primary, programPath }) => ({
    primary,
    programPath,
  }));
  for (const auxiliaryPath of auxiliaryPaths) {
    const documentPrimary = documentAuxiliaryAnchors.get(auxiliaryPath) || null;
    const documentOwner = documentPrimary === null
      ? null
      : candidates.find(({ primary }) => primary === documentPrimary)?.programPath || null;
    if (documentPrimary !== null && documentOwner === null) {
      proposalInvalid('A linked document has no unique selected document owner.', {
        path: auxiliaryPath,
        primary: documentPrimary,
      });
    }
    const owner = documentOwner
      || preferredAuxiliaryOwner(candidates, auxiliaryPath)
      || anchor.programPath;
    owners.get(owner).push(auxiliaryPath);
  }
  const transportEvidence = derivedTransportEvidence(modules, input);
  return modules.map((module) => {
    const auxiliaries = owners.get(module.programPath).sort(compareText);
    let boundaryEvidence;
    try {
      boundaryEvidence = buildOwnershipManifest(module.programPath, auxiliaries, {
        environment: module.environment,
        primaryPath: module.primary,
        boundaryEvidence: transportEvidence.get(module.programPath),
      }).boundaryEvidence;
    } catch (error) {
      proposalInvalid('The controller could not derive a valid ownership manifest.', {
        programPath: module.programPath,
        causeCode: error?.code || null,
        cause: error?.message || String(error),
      });
    }
    return {
      ...module,
      auxiliaries,
      boundaryEvidence,
    };
  });
}

function candidateInventory(candidateFiles) {
  if (!Array.isArray(candidateFiles)) {
    requestInvalid('Realization proposal validation requires a candidate file inventory.');
  }
  return candidateFiles
    .filter(({ path: filePath }) => (
      filePath !== 'genesis'
      && !filePath.startsWith('genesis/')
      && filePath !== '.genesis'
      && !filePath.startsWith('.genesis/')
    ))
    .map((file) => {
      if (
        !file
        || !HASH.test(file.contentHash || '')
        || ![0o100644, 0o100755].includes(file.mode)
      ) {
        requestInvalid('Candidate inventory contains an invalid regular file.', { file });
      }
      return {
        path: safeImplementationPath(file.path, 'Candidate file'),
        contentHash: file.contentHash,
        mode: file.mode,
        bytes: file.bytes,
      };
    })
    .sort((left, right) => compareText(left.path, right.path));
}

export async function deriveDocumentAuxiliaryAnchors(
  candidateRoot,
  value,
  candidateFiles,
  input,
) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.modules)) return new Map();
  const visible = new Set(candidateFiles.map(({ path: filePath }) => filePath));
  const selectedPrimaries = new Set();
  for (const module of value.modules) {
    try {
      selectedPrimaries.add(safeImplementationPath(module?.primary, 'Realization primary'));
    } catch {
      // The proposal validator reports malformed primaries with its canonical diagnostic.
    }
  }
  const establishedPaths = new Set((input?.ownership || []).flatMap((entry) => (
    entry.value.files.map(({ path: filePath }) => filePath)
  )));
  const candidates = new Map();
  for (const module of value.modules) {
    let primary;
    try {
      primary = safeImplementationPath(module?.primary, 'Realization primary');
    } catch {
      continue;
    }
    if (targetAdapterForPath(primary)?.id !== 'document' || !visible.has(primary)) continue;
    const source = (
      await readRegularFileInside(candidateRoot, primary, 'REALIZATION_PROPOSAL_INVALID')
    ).toString('utf8');
    for (const target of directFileDocumentTargets(source, primary)) {
      if (
        !visible.has(target)
        || selectedPrimaries.has(target)
        || establishedPaths.has(target)
        || targetAdapterForPath(target)?.id !== 'document'
      ) continue;
      if (!candidates.has(target)) candidates.set(target, new Set());
      candidates.get(target).add(primary);
    }
  }
  const ambiguous = [...candidates]
    .filter(([, anchors]) => anchors.size !== 1)
    .map(([filePath, anchors]) => ({
      path: filePath,
      primaries: [...anchors].sort(compareText),
    }))
    .sort((left, right) => compareText(left.path, right.path));
  if (ambiguous.length > 0) {
    proposalInvalid('A linked Markdown support file has more than one selected document owner.', {
      ambiguous,
    });
  }
  return new Map([...candidates].map(([filePath, anchors]) => [
    filePath,
    [...anchors][0],
  ]));
}

function changedCandidatePaths(input, files) {
  const before = new Map(input.projectFiles
    .filter(({ path: filePath }) => (
      !filePath.startsWith('genesis/') && !filePath.startsWith('.genesis/')
    ))
    .map((file) => [file.path, file]));
  const after = new Map(files.map((file) => [file.path, file]));
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort(compareText);
  return paths.filter((filePath) => {
    const left = before.get(filePath);
    const right = after.get(filePath);
    return !left
      || !right
      || left.contentHash !== right.contentHash
      || left.mode !== right.mode;
  });
}

function assertProtectedInputs(input, candidateFiles, missingCandidatePaths, {
  inPlace = false,
} = {}) {
  const before = new Map(input.projectFiles.map((file) => [file.path, file]));
  const after = new Map(candidateFiles.map((file) => [file.path, file]));
  const controllerOwnedPaths = new Set([
    ...input.ownership.map(({ path: filePath }) => filePath),
    ...input.request.selectedProgramPaths.map(ownershipPathFor),
    '.genesis/index/realizations.json',
    '.genesis/substrate.json',
    '.genesis/substrate-quality.json',
  ]);
  const protectedPaths = [...before.keys()].filter((filePath) => (
    filePath.startsWith('genesis/')
    || filePath.startsWith('.genesis/')
      && !(inPlace && controllerOwnedPaths.has(filePath))
  ));
  const changed = protectedPaths.find((filePath) => {
    const left = before.get(filePath);
    const right = after.get(filePath);
    return !right
      || left.contentHash !== right.contentHash
      || left.mode !== right.mode;
  });
  const added = candidateFiles.find(({ path: filePath }) => (
    (filePath.startsWith('genesis/') || filePath.startsWith('.genesis/'))
    && !before.has(filePath)
    && !(inPlace && controllerOwnedPaths.has(filePath))
  ));
  const missingAdded = missingCandidatePaths.find((filePath) => (
    (filePath.startsWith('genesis/') || filePath.startsWith('.genesis/'))
    && !input.missingProjectPaths.includes(filePath)
    && !(inPlace && controllerOwnedPaths.has(filePath))
  ));
  if (changed || added || missingAdded) {
    proposalInvalid('The realization builder changed frozen Genesis authority.', {
      path: changed || added?.path || missingAdded,
    });
  }
}

/**
 * Normalizes the model's small primary/surface manifest and binds it to the
 * exact controller-derived candidate file inventory.
 */
export function validateRealizationProposal(value, {
  candidateFiles,
  documentAuxiliaryAnchors = new Map(),
  inPlace = false,
  input,
  missingCandidatePaths = [],
  substrateTransition = null,
} = {}) {
  if (!input || !HASH.test(input.inputIdentity || '')) {
    requestInvalid('Realization proposal validation requires one frozen input snapshot.');
  }
  if (value?.status === 'blocked') {
    exactKeys(
      value,
      ['schemaVersion', 'status', 'modules', 'code', 'message'],
      'Blocked realization report',
    );
    if (
      value.schemaVersion !== REALIZATION_PROPOSAL_SCHEMA_VERSION
      || !Array.isArray(value.modules)
      || value.modules.length !== 0
      || typeof value.code !== 'string'
      || !/^[A-Z][A-Z0-9_]*$/u.test(value.code)
      || typeof value.message !== 'string'
      || !value.message.trim()
      || value.message.trim() !== value.message
      || Buffer.byteLength(value.message, 'utf8') > 4_096
    ) proposalInvalid('The blocked realization report is malformed.');
    return deepFreeze({
      status: 'blocked',
      code: value.code,
      message: value.message,
    });
  }
  exactKeys(
    value,
    ['schemaVersion', 'status', 'modules', 'code', 'message'],
    'Realization proposal',
  );
  if (value.schemaVersion !== REALIZATION_PROPOSAL_SCHEMA_VERSION) {
    proposalInvalid('Realization proposal schema version is unsupported.', {
      expected: REALIZATION_PROPOSAL_SCHEMA_VERSION,
      observed: value.schemaVersion,
    });
  }
  if (value.status !== 'ready' || value.code !== '' || value.message !== '') {
    proposalInvalid('A ready realization proposal has invalid status or diagnostic fields.');
  }
  if (
    !Array.isArray(value.modules)
    || value.modules.length === 0
    || value.modules.length > REALIZATION_PROPOSAL_MAX_MODULES
  ) {
    proposalInvalid('A realization proposal must contain a bounded non-empty module list.');
  }
  const modelModules = value.modules.map((module, index) => normalizedModule(module, input, index));
  const expectedPaths = input.request.selectedProgramPaths;
  const observedPaths = modelModules.map(({ programPath }) => programPath);
  if (stableJson(observedPaths) !== stableJson(expectedPaths)) {
    proposalInvalid('The realization manifest must exactly cover the frozen selected Program closure.', {
      expectedProgramPaths: expectedPaths,
      observedProgramPaths: observedPaths,
    });
  }

  const files = candidateInventory(candidateFiles);
  assertProtectedInputs(input, candidateFiles, missingCandidatePaths, { inPlace });
  const candidateByPath = new Map(files.map((file) => [file.path, file]));
  const existingOwners = new Map(input.ownership.flatMap((entry) => (
    entry.value.files.map((file) => [file.path, entry.programPath])
  )));
  const frozenDirtyPaths = new Set(input.dirtyProjectPaths || []);
  const substrateSelected = input.substrate?.selection !== null
    && input.substrate?.selection !== undefined;
  if (substrateSelected !== (substrateTransition?.strategy !== null && substrateTransition !== null)) {
    proposalInvalid('Realization substrate transition evidence does not match the selected stack.', {
      selectedStrategy: input.substrate?.selection?.strategy || null,
      transitionStrategy: substrateTransition?.strategy || null,
    });
  }
  if (
    substrateSelected
    && (
      substrateTransition.strategy !== input.substrate.selection.strategy
      || substrateTransition.manifest?.strategy !== input.substrate.selection.strategy
      || typeof substrateTransition.transitionHash !== 'string'
    )
  ) {
    proposalInvalid('Realization substrate transition evidence is malformed.', {
      selectedStrategy: input.substrate.selection.strategy,
    });
  }
  const substratePaths = new Set(
    substrateTransition?.manifest?.files.map(({ path: filePath }) => filePath) || [],
  );
  const substrateChangedPaths = new Set(substrateTransition?.changedPaths || []);
  const legacySubstrateOwners = new Map((input.substrate?.legacyOwnership || []).map((entry) => [
    entry.path,
    entry.programPath,
  ]));
  const primaryClaims = new Map();
  for (const module of modelModules) {
    const filePath = module.primary;
    if (!candidateByPath.has(filePath)) {
      proposalInvalid('A realization module claims a primary absent from the candidate.', {
        programPath: module.programPath,
        path: filePath,
      });
    }
    if (frozenDirtyPaths.has(filePath)) {
      proposalInvalid('A realization primary may not adopt a dirty project file.', {
        programPath: module.programPath,
        path: filePath,
      });
    }
    if (existingOwners.has(filePath)) {
      proposalInvalid('A new realization module may not claim an existing module-owned path.', {
        programPath: module.programPath,
        existingOwner: existingOwners.get(filePath),
        path: filePath,
      });
    }
    if (substratePaths.has(filePath)) {
      proposalInvalid('A Program primary cannot claim a stack-managed substrate path.', {
        programPath: module.programPath,
        path: filePath,
      });
    }
    if (primaryClaims.has(filePath)) {
      proposalInvalid('Every installed realization primary must have exactly one selected owner.', {
        path: filePath,
        owners: [primaryClaims.get(filePath), module.programPath],
      });
    }
    primaryClaims.set(filePath, module.programPath);
  }
  for (const [filePath, primary] of documentAuxiliaryAnchors) {
    if (
      !candidateByPath.has(filePath)
      || targetAdapterForPath(filePath)?.id !== 'document'
      || !primaryClaims.has(primary)
      || targetAdapterForPath(primary)?.id !== 'document'
    ) {
      proposalInvalid('A linked document support mapping must name visible Markdown and one selected document primary.', {
        path: filePath,
        primary,
      });
    }
  }

  const changedPaths = changedCandidatePaths(input, files);
  const deletedPaths = changedPaths.filter((filePath) => !candidateByPath.has(filePath));
  if (deletedPaths.length > 0) {
    proposalInvalid('Realization may not delete a baseline project file.', {
      path: deletedPaths[0],
      deletedPaths,
    });
  }
  for (const filePath of changedPaths) {
    if (frozenDirtyPaths.has(filePath)) {
      proposalInvalid('Realization may not overwrite a dirty project file frozen into its input.', {
        path: filePath,
      });
    }
    const existingOwner = existingOwners.get(filePath);
    if (
      existingOwner
      && !(
        substrateChangedPaths.has(filePath)
        && legacySubstrateOwners.get(filePath) === existingOwner
      )
    ) {
      proposalInvalid('Realization changed a path owned by an already-realized module.', {
        path: filePath,
        programPath: existingOwner,
      });
    }
  }
  const changedAuxiliaryPaths = changedPaths.filter((filePath) => (
    candidateByPath.has(filePath)
    && !primaryClaims.has(filePath)
    && !existingOwners.has(filePath)
    && !substrateChangedPaths.has(filePath)
  ));
  const selectedDocumentAuxiliaryAnchors = new Map(
    [...documentAuxiliaryAnchors].filter(([filePath]) => (
      !primaryClaims.has(filePath)
      && !existingOwners.has(filePath)
      && !substratePaths.has(filePath)
    )),
  );
  const dirtyDocumentAuxiliary = [...selectedDocumentAuxiliaryAnchors.keys()].find(
    (filePath) => frozenDirtyPaths.has(filePath),
  );
  if (dirtyDocumentAuxiliary) {
    proposalInvalid('A realization document may not adopt a dirty linked support file.', {
      path: dirtyDocumentAuxiliary,
      primary: selectedDocumentAuxiliaryAnchors.get(dirtyDocumentAuxiliary),
    });
  }
  const auxiliaryPaths = [...new Set([
    ...changedAuxiliaryPaths,
    ...selectedDocumentAuxiliaryAnchors.keys(),
  ])].sort(compareText);
  const modules = controllerOwnedModules(
    modelModules,
    auxiliaryPaths,
    input,
    selectedDocumentAuxiliaryAnchors,
  );
  for (const module of modules) {
    if (targetAdapterForPath(module.primary)?.id !== 'document') continue;
    const unexpected = module.auxiliaries.find((filePath) => {
      if (targetAdapterForPath(filePath)?.id !== 'document') return true;
      return documentAuxiliaryAnchors.get(filePath) !== module.primary;
    });
    if (unexpected) {
      proposalInvalid(
        'A file-document realization may own only directly referenced Markdown supporting documents.',
        {
          programPath: module.programPath,
          primary: module.primary,
          path: unexpected,
          referencedBy: documentAuxiliaryAnchors.get(unexpected) || null,
        },
      );
    }
    const expected = [...selectedDocumentAuxiliaryAnchors]
      .filter(([, primary]) => primary === module.primary)
      .map(([filePath]) => filePath)
      .sort(compareText);
    if (stableJson(module.auxiliaries) !== stableJson(expected)) {
      proposalInvalid(
        'A file-document realization must own exactly its directly referenced Markdown support files.',
        {
          programPath: module.programPath,
          primary: module.primary,
          expected,
          observed: module.auxiliaries,
        },
      );
    }
  }
  const surfaces = new Map();
  for (const module of modules) {
    for (const surface of module.surfaces) {
      const key = `${surface.kind}\0${surface.identity}`;
      if (surfaces.has(key)) {
        proposalInvalid('A public surface identity may appear only once in a realization manifest.', {
          kind: surface.kind,
          identity: surface.identity,
          modules: [surfaces.get(key), module.programPath],
        });
      }
      surfaces.set(key, module.programPath);
    }
  }

  const identity = {
    schemaVersion: REALIZATION_PROPOSAL_SCHEMA_VERSION,
    modules,
    files,
    substrate: substrateSelected
      ? {
        manifest: substrateTransition.manifest,
        changedPaths: [...substrateChangedPaths].sort(compareText),
        legacyOwnership: input.substrate.legacyOwnership,
        transitionHash: substrateTransition.transitionHash,
      }
      : null,
  };
  return deepFreeze({
    ...identity,
    candidateIdentity: sha256(stableJson({
      files,
      missingPaths: [...missingCandidatePaths].sort(compareText),
    })),
    changedPaths,
    deletedPaths,
    proposalHash: sha256(stableJson(identity)),
  });
}

function compactMessage(value) {
  const message = String(value || 'Realization proposal failed deterministic validation.')
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return message.length <= MAX_DIAGNOSTIC_MESSAGE
    ? message
    : `${message.slice(0, MAX_DIAGNOSTIC_MESSAGE - 3)}...`;
}

function compactDiagnostic(value) {
  const rawPath = value?.path || value?.details?.path || null;
  let diagnosticPath = null;
  if (typeof rawPath === 'string') {
    try {
      const canonical = normalizeRelative(rawPath);
      if (canonical === rawPath) diagnosticPath = canonical;
    } catch {
      // An unsafe diagnostic path is deliberately omitted.
    }
  }
  return {
    code: typeof value?.code === 'string' && /^[A-Z][A-Z0-9_]*$/u.test(value.code)
      ? value.code
      : 'REALIZATION_VALIDATION_FAILED',
    path: diagnosticPath,
    line: Number.isSafeInteger(value?.line) && value.line > 0 ? value.line : null,
    message: compactMessage(value?.message),
  };
}

function boundedDiagnostics(values) {
  const normalized = values.map(compactDiagnostic).sort((left, right) => (
    compareText(String(left.path), String(right.path))
    || (left.line ?? Number.MAX_SAFE_INTEGER) - (right.line ?? Number.MAX_SAFE_INTEGER)
    || compareText(left.code, right.code)
    || compareText(left.message, right.message)
  ));
  const unique = normalized.filter((entry, index) => (
    index === 0 || stableJson(entry) !== stableJson(normalized[index - 1])
  ));
  if (unique.length <= MAX_DIAGNOSTICS) return deepFreeze(unique);
  return deepFreeze([
    ...unique.slice(0, MAX_DIAGNOSTICS - 1),
    {
      code: 'REALIZATION_DIAGNOSTICS_TRUNCATED',
      path: null,
      line: null,
      message: `${unique.length - (MAX_DIAGNOSTICS - 1)} additional diagnostics were omitted.`,
    },
  ]);
}

function usageCounter() {
  const totals = {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
  };
  let measuredTurns = 0;
  const aliases = {
    inputTokens: ['input_tokens', 'inputTokens'],
    cachedInputTokens: ['cached_input_tokens', 'cachedInputTokens'],
    outputTokens: ['output_tokens', 'outputTokens'],
    reasoningOutputTokens: ['reasoning_output_tokens', 'reasoningOutputTokens'],
  };
  return {
    observe(event) {
      if (event?.code !== 'CODEX_TURN_COMPLETED') return;
      const raw = event.details?.usage;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      let measured = false;
      for (const [target, sources] of Object.entries(aliases)) {
        const count = sources.map((source) => raw[source]).find((entry) => (
          Number.isSafeInteger(entry) && entry >= 0
        ));
        if (!Number.isSafeInteger(count)) continue;
        totals[target] = Math.max(totals[target], count);
        measured = true;
      }
      if (measured) measuredTurns += 1;
    },
    summary({
      activityObserved,
      attempts,
      budgetObserved,
      deterministicStartedAt,
      modelMilliseconds,
      status,
    }) {
      return deepFreeze({
        modelTurns: attempts,
        repairCount: Math.max(0, attempts - 1),
        firstProposalPassed: attempts === 0 ? null : status === 'ready' && attempts === 1,
        tokenUsage: measuredTurns === 0 ? null : { measuredTurns, ...totals },
        modelMilliseconds: Math.max(0, Math.round(modelMilliseconds)),
        deterministicToolMilliseconds: Math.max(
          0,
          Math.round(performance.now() - deterministicStartedAt - modelMilliseconds),
        ),
        activity: { ...activityObserved },
        budget: {
          limits: { ...REALIZATION_BUDGET_LIMITS },
          observed: { ...budgetObserved },
        },
      });
    },
  };
}

function programPathFromProvide(provider) {
  const match = /^@\/(.+\.md)#[a-z0-9-]+$/u.exec(provider || '');
  return match ? `genesis/${match[1]}` : null;
}

function modelProgramPaths(input) {
  const byPath = new Map(input.programFiles.map((program) => [program.path, program]));
  const selected = new Set(input.request.selectedProgramPaths);
  const included = new Set(selected);
  const queue = [...selected];
  const referencesByProgram = new Map();
  for (const reference of input.receipt.value.defaultReferences) {
    if (!referencesByProgram.has(reference.programFile)) {
      referencesByProgram.set(reference.programFile, []);
    }
    referencesByProgram.get(reference.programFile).push(reference);
  }
  const include = (programPath) => {
    if (!programPath || !byPath.has(programPath) || included.has(programPath)) return;
    included.add(programPath);
    queue.push(programPath);
  };
  while (queue.length > 0) {
    const current = byPath.get(queue.shift());
    for (const use of current?.uses || []) {
      include(programPathFromProvide(use.provider));
    }
    for (const reference of referencesByProgram.get(current?.path) || []) {
      include(programPathFromProvide(reference.subject?.provider));
    }
  }
  return { selected, included };
}

function modelSemanticDefaults(input, includedProgramPaths) {
  let catalog;
  try {
    catalog = JSON.parse(input.semanticDefaultCatalog.source);
  } catch {
    requestInvalid('The frozen semantic-default catalog cannot form a model view.');
  }
  const references = input.receipt.value.defaultReferences
    .filter(({ programFile }) => includedProgramPaths.has(programFile))
    .map(({ programFile, provide, id, subject }) => ({
      programFile,
      provide,
      id,
      subject,
    }));
  const entriesById = new Map((catalog.entries || []).map((entry) => [entry.id, entry]));
  const includedIds = new Set(references.map(({ id }) => id));
  const queue = [...includedIds];
  while (queue.length > 0) {
    const entry = entriesById.get(queue.shift());
    if (!entry) requestInvalid('A frozen semantic-default reference is missing from its catalog.');
    for (const id of entry.includes || []) {
      if (!includedIds.has(id)) {
        includedIds.add(id);
        queue.push(id);
      }
    }
  }
  return {
    catalogVersion: catalog.catalogVersion,
    references,
    entries: (catalog.entries || []).filter(({ id }) => includedIds.has(id)),
  };
}

function modelStack(input) {
  return {
    components: input.stack.projection.components.map(({
      id,
      requires,
      agentSkill,
      technologyProfile,
    }) => ({
      id,
      requires,
      agentSkill: agentSkill?.name || agentSkill,
      technologyProfile: technologyProfile?.name || technologyProfile,
    })),
    capabilities: input.stack.capabilities.map(({ id, kind, subject, version }) => ({
      id,
      kind,
      subject,
      version,
    })),
    executionEnvironments: input.stack.executionEnvironments.map(({
      id,
      kind,
      owner,
      dependencies,
      constraints,
    }) => ({ id, kind, owner, dependencies, constraints })),
    ...(input.substrate.selection === null
      ? {}
      : {
        substrate: {
          strategy: input.substrate.selection.strategy,
          files: input.substrate.inventory.files.map(({ path: filePath, kind }) => ({
            path: filePath,
            kind,
          })),
          legacyOwnership: input.substrate.legacyOwnership,
        },
      }),
  };
}

function knowledgeResourcePlan(input) {
  const skills = input.knowledge.components
    .filter(({ agentSkill }) => agentSkill !== null)
    .map(({ component, agentSkill }) => {
      const directoryFiles = new Map(agentSkill.directoryManifest.map((file) => [
        file.path,
        file,
      ]));
      const resourceRoot = `${PRIVATE_SKILLS_ROOT}/${component}`;
      const resources = agentSkill.referencedResources.map((resource) => {
        const directoryFile = directoryFiles.get(resource.path);
        if (
          !directoryFile
          || directoryFile.contentHash !== resource.contentHash
          || !Number.isSafeInteger(directoryFile.size)
          || directoryFile.size < 0
        ) {
          requestInvalid('A frozen Agent Skill reference differs from its directory manifest.', {
            component,
            path: resource.path,
          });
        }
        return {
          path: resource.path,
          candidatePath: `${resourceRoot}/${resource.path}`,
          contentHash: resource.contentHash,
          size: directoryFile.size,
          sourceRoot: path.join(
            agentSkill.packageRoot,
            ...agentSkill.directory.split('/'),
          ),
        };
      });
      return {
        component,
        resourceRoot,
        directoryHash: agentSkill.directoryHash,
        resources,
      };
    });
  return { skills };
}

function modelKnowledge(input) {
  const skillPlans = new Map(
    knowledgeResourcePlan(input).skills.map((skill) => [skill.component, skill]),
  );
  return {
    components: input.knowledge.components
      .filter(({ agentSkill, technologyProfile }) => agentSkill || technologyProfile)
      .map(({ component, agentSkill, technologyProfile }) => ({
        component,
        agentSkill: agentSkill === null ? null : {
          name: agentSkill.name,
          description: agentSkill.description,
          packageName: agentSkill.packageName,
          packageVersion: agentSkill.packageVersion,
          directoryHash: agentSkill.directoryHash,
          instructions: agentSkill.instructions,
          resourceRoot: skillPlans.get(component).resourceRoot,
          referencedResources: skillPlans.get(component).resources.map((resource) => ({
            path: resource.path,
            contentHash: resource.contentHash,
          })),
        },
        technologyProfile: technologyProfile === null ? null : {
          name: technologyProfile.name,
          packageName: technologyProfile.packageName,
          packageVersion: technologyProfile.packageVersion,
          instructions: technologyProfile.instructions,
        },
      })),
  };
}

async function assertMaterializedKnowledge(candidateRoot, input, code) {
  const plan = knowledgeResourcePlan(input);
  const expected = [
    {
      path: `${PRIVATE_BUILDER_ROOT}/.gitignore`,
      contentHash: sha256(PRIVATE_BUILDER_IGNORE_SOURCE),
      size: Buffer.byteLength(PRIVATE_BUILDER_IGNORE_SOURCE),
    },
    ...plan.skills.flatMap(({ resources }) => resources.map((resource) => ({
      path: resource.candidatePath,
      contentHash: resource.contentHash,
      size: resource.size,
    }))),
  ].sort((left, right) => compareText(left.path, right.path));
  const observed = (await listRegularFiles(candidateRoot, PRIVATE_BUILDER_ROOT))
    .sort((left, right) => compareText(left.path, right.path));
  if (
    observed.some(({ symlink, special }) => symlink || special)
    || stableJson(observed.map(({ path: filePath }) => filePath))
      !== stableJson(expected.map(({ path: filePath }) => filePath))
  ) {
    throw new GenesisError(
      code,
      'The realization builder changed its controller-owned Agent Skill resources.',
      {
        expectedPaths: expected.map(({ path: filePath }) => filePath),
        observedPaths: observed.map(({ path: filePath }) => filePath),
      },
    );
  }
  for (const resource of expected) {
    let bytes;
    try {
      bytes = await readRegularFileInside(
        candidateRoot,
        resource.path,
        code,
        resource.size,
      );
    } catch (error) {
      if (error?.code === code) throw error;
      throw new GenesisError(
        code,
        'The realization builder changed its controller-owned Agent Skill resources.',
        { path: resource.path, causeCode: error?.code || null },
      );
    }
    const observedHash = sha256(bytes);
    if (bytes.length !== resource.size || observedHash !== resource.contentHash) {
      throw new GenesisError(
        code,
        'The realization builder changed its controller-owned Agent Skill resources.',
        {
          path: resource.path,
          expectedHash: resource.contentHash,
          observedHash,
        },
      );
    }
  }
}

async function materializeKnowledge(candidateRoot, input) {
  const plan = knowledgeResourcePlan(input);
  const privateRoot = path.join(candidateRoot, PRIVATE_BUILDER_ROOT);
  await rm(privateRoot, { recursive: true, force: true });
  await mkdir(privateRoot, { recursive: true, mode: 0o700 });
  await writeFile(
    path.join(privateRoot, '.gitignore'),
    PRIVATE_BUILDER_IGNORE_SOURCE,
    { flag: 'wx', mode: 0o444 },
  );
  for (const skill of plan.skills) {
    await mkdir(
      path.join(candidateRoot, ...skill.resourceRoot.split('/')),
      { recursive: true, mode: 0o700 },
    );
    for (const resource of skill.resources) {
      let bytes;
      try {
        bytes = await readRegularFileInside(
          resource.sourceRoot,
          resource.path,
          'REALIZATION_BUILDER_INPUT_CHANGED',
          resource.size,
        );
      } catch (error) {
        throw new GenesisError(
          'REALIZATION_BUILDER_INPUT_CHANGED',
          'A frozen Agent Skill resource changed before REALIZE_PROJECT could read it.',
          {
            component: skill.component,
            path: resource.path,
            expectedHash: resource.contentHash,
            causeCode: error?.code || null,
          },
        );
      }
      const observedHash = sha256(bytes);
      if (bytes.length !== resource.size || observedHash !== resource.contentHash) {
        throw new GenesisError(
          'REALIZATION_BUILDER_INPUT_CHANGED',
          'A frozen Agent Skill resource changed before REALIZE_PROJECT could read it.',
          {
            component: skill.component,
            path: resource.path,
            expectedHash: resource.contentHash,
            observedHash,
          },
        );
      }
      const destination = path.join(candidateRoot, ...resource.candidatePath.split('/'));
      await mkdir(path.dirname(destination), { recursive: true, mode: 0o700 });
      await writeFile(destination, bytes, { flag: 'wx', mode: 0o444 });
    }
  }
  await assertMaterializedKnowledge(
    candidateRoot,
    input,
    'REALIZATION_BUILDER_CANDIDATE_STALE',
  );
}

function modelOwnership(input, includedProgramPaths) {
  const migrating = new Set(
    input.substrate.legacyOwnership.map(({ path: filePath }) => filePath),
  );
  return input.ownership
    .filter(({ programPath }) => includedProgramPaths.has(programPath))
    .map(({ programPath, value }) => ({
    programPath,
    environment: value.environment,
    ...(value.boundary === undefined ? {} : { boundary: value.boundary }),
    files: value.files.filter(({ path: filePath }) => !migrating.has(filePath)),
    publicSurfaces: value.publicSurfaces || [],
    }));
}

function boundedBuilderPrompt(source, phase) {
  const bytes = Buffer.byteLength(source, 'utf8');
  if (bytes > REALIZATION_BUILDER_MAX_PROMPT_BYTES) {
    throw new GenesisError(
      'REALIZATION_BUILDER_PROMPT_TOO_LARGE',
      `The bounded realization ${phase} prompt exceeds ${REALIZATION_BUILDER_MAX_PROMPT_BYTES} bytes. Target one smaller Program closure.`,
      { phase, bytes, maximumBytes: REALIZATION_BUILDER_MAX_PROMPT_BYTES },
    );
  }
  return source;
}

function compactStableJson(value) {
  return JSON.stringify(stableObject(value));
}

function initialPrompt({ assets, input }) {
  const { selected, included } = modelProgramPaths(input);
  const authority = {
    schemaVersion: 2,
    inputIdentity: input.inputIdentity,
    blueprint: { path: input.blueprint.path, source: input.blueprint.source },
    program: input.programFiles
      .filter(({ path: programPath }) => included.has(programPath))
      .map(({ path: programPath, source, boundary, provideIds, uses }) => ({
        path: programPath,
        selected: selected.has(programPath),
        source,
        boundary,
        provideIds,
        uses,
      })),
    semanticDefaults: modelSemanticDefaults(input, included),
    stack: modelStack(input),
    activatedKnowledge: modelKnowledge(input),
    existingOwnership: modelOwnership(input, included),
    request: input.request,
  };
  return boundedBuilderPrompt(
    `${assets.instructions.trim()}\n\nREALIZE_PROJECT INVOCATION\n\nThe JSON below is the bounded task-relevant view of frozen authority. The controller retains the complete receipt, hashes, Git inventory, and stack projection under inputIdentity; those omitted facts still invalidate a stale proposal. The private worktree contains the exact project bytes. Inspect and edit it without changing Genesis authority. Agent Skill SKILL.md instructions are included under activatedKnowledge. Their linked resources are deliberately omitted from this prompt: resolve each listed path beneath that skill's resourceRoot and read only a resource relevant to this task. The listed hashes bind those controller-owned, read-only files to the frozen skill directory. When stack.substrate is present, its files are the current shared seams. Selected native tooling may create new substrate seams and add or update its records as required; the controller discovers and attests those exact changes. Never hand-edit unrelated existing records. legacyOwnership lists exact auxiliaries the controller will migrate out of Program ownership. Return manifest entries only for Program records with selected=true.\n\n${compactStableJson(authority)}`,
    'initial',
  );
}

function repairPrompt(proposal, diagnostics) {
  const previous = proposal
    ? {
      proposalHash: proposal.proposalHash,
      candidateIdentity: proposal.candidateIdentity,
    }
    : '(The prior response was not a structurally usable realization proposal.)';
  return boundedBuilderPrompt(
    `Your previous implementation candidate remains in this same private worktree and failed deterministic validation. Inspect and repair it in place. Return the entire corrected realization proposal, not a patch. Do not change frozen Genesis authority or already-owned modules. For the built-in runner, the initial call's raw-JSONL bound continues; it does not reset.\n\nPREVIOUS CANDIDATE IDENTITY\n\n${typeof previous === 'string' ? previous : stableJson(previous)}\nDETERMINISTIC DIAGNOSTICS\n\n${stableJson(diagnostics)}`,
    'repair',
  );
}

function observedSessionId(value) {
  const sessionId = value?.runner?.sessionId;
  return isCodexThreadId(sessionId) ? sessionId : null;
}

async function defaultRealizationBuilderRunner({
  availableBounds,
  mode,
  onEvent,
  outputSchemaPath,
  persistent,
  prompt,
  resultPath,
  roleStateDirectory,
  sessionId,
  workspaceRoot,
}) {
  if (!persistent || typeof roleStateDirectory !== 'string') {
    requestInvalid('REALIZE_PROJECT requires one invocation-private persistent role state.');
  }
  return runDirectCodexRole({
    disableTools: false,
    failureCode: 'REALIZATION_BUILDER_ROLE_FAILED',
    maxJsonlBytes: availableBounds.jsonlBytes,
    mode,
    onEvent,
    outputSchemaPath,
    prompt,
    resultPath,
    resultInvalidCode: 'REALIZATION_BUILDER_RESULT_INVALID',
    roleStateDirectory,
    sessionId,
    workspaceRoot,
  });
}

const REALIZATION_BUDGET_LIMITS = Object.freeze({
  jsonlBytes: DIRECT_CODEX_MAX_JSONL_BYTES,
});
const REALIZATION_COUNT_BUDGETS = Object.freeze([
  'jsonlBytes',
]);
const REALIZATION_ACTIVITY_COUNTS = Object.freeze([
  'modelStartedActions',
  'commandToolActions',
  'fileChangeActions',
  'toolResultBytes',
]);

function realizationBudgetExceeded(budget, observed, counts = null) {
  return new GenesisError(
    'DIRECT_CODEX_BUDGET_EXCEEDED',
    `${MODE} exhausted its ${budget} budget (${observed} observed; limit ${REALIZATION_BUDGET_LIMITS[budget]}).`,
    {
      mode: MODE,
      budget,
      limit: REALIZATION_BUDGET_LIMITS[budget],
      observed,
      ...(counts === null ? {} : { counts }),
    },
  );
}

function returnedRunnerCounts(value, names) {
  const runner = value?.runner;
  const result = {};
  for (const name of names) {
    const count = runner?.[name];
    result[name] = Number.isSafeInteger(count) && count >= 0 ? count : 0;
  }
  return result;
}

function thrownRunnerCounts(error, names) {
  const supplied = error?.details?.counts;
  const exhausted = error?.details?.budget;
  const result = {};
  for (const name of names) {
    const count = supplied?.[name];
    const fallback = name === exhausted ? error?.details?.observed : 0;
    result[name] = Number.isSafeInteger(count) && count >= 0
      ? count
      : Number.isSafeInteger(fallback) && fallback >= 0 ? fallback : 0;
  }
  return result;
}

function remapRealizationBudgetError(error, consumed) {
  if (error?.code !== 'DIRECT_CODEX_BUDGET_EXCEEDED') return error;
  const budget = error.details?.budget;
  if (!Object.hasOwn(REALIZATION_BUDGET_LIMITS, budget)) return error;
  const countNames = [
    ...REALIZATION_COUNT_BUDGETS,
    ...REALIZATION_ACTIVITY_COUNTS,
  ];
  const partial = thrownRunnerCounts(error, countNames);
  const counts = {};
  for (const name of countNames) {
    counts[name] = (consumed[name] || 0) + partial[name];
  }
  const reportedObserved = Math.ceil(
    (consumed[budget] || 0) + (error.details?.observed || 0),
  );
  if (Object.hasOwn(counts, budget)) {
    counts[budget] = Math.max(counts[budget], reportedObserved);
  }
  return realizationBudgetExceeded(budget, reportedObserved, counts);
}

async function canonicalRoots(projectRoot, candidateRoot) {
  let project;
  let candidate;
  try {
    [project, candidate] = await Promise.all([
      realpath(path.resolve(projectRoot)),
      realpath(path.resolve(candidateRoot)),
    ]);
  } catch (error) {
    requestInvalid('Realization builder project and candidate roots must already exist.', {
      cause: error?.code || error?.message || String(error),
    });
  }
  const candidateGit = await gitContext(candidate);
  if (candidateGit.projectRoot !== candidate) {
    requestInvalid('candidateRoot must be the exact root of its private Git worktree.', {
      candidateRoot: candidate,
      gitProjectRoot: candidateGit.projectRoot,
    });
  }
  return { project, candidate, candidateGit };
}

function exactCandidateBaseline(input, state) {
  if (
    input.projectStateIdentity !== state.identity
    || stableJson(input.projectFiles) !== stableJson(state.files)
    || stableJson(input.missingProjectPaths) !== stableJson(state.missingPaths)
  ) {
    throw new GenesisError(
      'REALIZATION_BUILDER_CANDIDATE_STALE',
      'The private realization worktree is not an exact copy of the frozen Git-visible project.',
      {
        expectedIdentity: input.projectStateIdentity,
        observedIdentity: state.identity,
      },
    );
  }
}

async function assertCandidateAuthorities(candidateRoot, input, code) {
  const authorities = [
    input.blueprint,
    input.receipt,
    { path: input.stack.path, contentHash: input.stack.contentHash },
    { path: input.stack.projectionPath, contentHash: input.stack.projectionHash },
    ...input.programFiles,
    ...input.ownership,
    ...(input.substrate.manifest === null ? [] : [input.substrate.manifest]),
  ];
  for (const authority of authorities) {
    let observedHash = null;
    try {
      observedHash = sha256(await readRegularFileInside(
        candidateRoot,
        authority.path,
        code,
        32 * 1024 * 1024,
      ));
    } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
    }
    if (observedHash !== authority.contentHash) {
      throw new GenesisError(
        code,
        code === 'REALIZATION_BUILDER_CANDIDATE_STALE'
          ? 'The private realization worktree is missing exact frozen Genesis authority.'
          : 'The realization builder changed frozen Genesis authority.',
        {
          path: authority.path,
          expectedHash: authority.contentHash,
          observedHash,
        },
      );
    }
  }
  if (input.substrate.manifest === null) {
    const state = await pathState(path.join(
      candidateRoot,
      ...SUBSTRATE_MANIFEST_PATH.split('/'),
    ));
    if (state.exists) {
      throw new GenesisError(
        code,
        'The realization builder created controller-owned substrate authority.',
        { path: SUBSTRATE_MANIFEST_PATH },
      );
    }
  }
}

async function assertInputCurrent({
  expected,
  packageRoots,
  programPaths,
  projectRoot,
  substrateStrategies,
}) {
  let observed;
  try {
    observed = await inspectRealizationInput({
      projectRoot,
      programPaths,
      packageRoots,
      substrateStrategies,
    });
  } catch (error) {
    throw new GenesisError(
      'REALIZATION_BUILDER_INPUT_CHANGED',
      'Frozen realization input became invalid while REALIZE_PROJECT was running.',
      {
        expectedInputIdentity: expected,
        causeCode: error?.code || null,
        cause: error?.message || String(error),
      },
    );
  }
  if (observed.inputIdentity !== expected) {
    throw new GenesisError(
      'REALIZATION_BUILDER_INPUT_CHANGED',
      'Blueprint, accepted Program, stack, Agent Skills, technology profiles, ownership, or Git-visible project files changed while REALIZE_PROJECT was running.',
      { expectedInputIdentity: expected, observedInputIdentity: observed.inputIdentity },
    );
  }
}

async function substrateTransitionForState({
  candidateRoot,
  input,
  projectRoot,
  state,
  substrateStrategies,
}) {
  const files = candidateInventory(state.files);
  const changedPaths = changedCandidatePaths(input, files);
  try {
    return await inspectSubstrateTransition({
      afterRoot: candidateRoot,
      afterProjectFiles: state.files,
      before: input.substrate,
      beforeRoot: projectRoot,
      beforeProjectPaths: input.projectFiles.map(({ path: filePath }) => filePath),
      changedPaths,
      operation: 'additive-realization',
      selectedProgramPaths: input.request.selectedProgramPaths,
      stack: input.stack,
      substrateStrategies,
    });
  } catch (error) {
    if (error instanceof GenesisError) {
      const causeCode = typeof error.code === 'string'
        && /^[A-Z][A-Z0-9_]*$/u.test(error.code)
        ? error.code
        : 'SUBSTRATE_STRATEGY_FAILED';
      const causeDetails = error.details
        && typeof error.details === 'object'
        && !Array.isArray(error.details)
        ? error.details
        : {};
      proposalInvalid(`${causeCode}: ${error.message}`, {
        ...causeDetails,
        causeCode,
      });
    }
    throw error;
  }
}

function staleCandidateInventoryDiagnostic(value) {
  return value?.code === 'REALIZATION_CANDIDATE_INVALID'
    && (
      value?.reason === REALIZATION_CANDIDATE_INVENTORY_CHANGED_REASON
      || value?.details?.reason === REALIZATION_CANDIDATE_INVENTORY_CHANGED_REASON
    );
}

function candidateStabilizationError() {
  return new GenesisError(
    'REALIZATION_CANDIDATE_INVALID',
    `Deterministic candidate validation did not reach a stable file inventory after ${MAX_CANDIDATE_STABILIZATION_PASSES} controller passes.`,
    { stabilizationPasses: MAX_CANDIDATE_STABILIZATION_PASSES },
  );
}

async function candidateValidation({
  candidateGit,
  finalizeCandidate,
  inPlace,
  input,
  projectRoot,
  returned,
  substrateStrategies,
  validateCandidate,
  turn,
}) {
  if (returned?.status === 'blocked') {
    const blocked = validateRealizationProposal(returned, {
      candidateFiles: [],
      input,
    });
    return {
      proposal: null,
      diagnostics: boundedDiagnostics([new GenesisError(blocked.code, blocked.message)]),
      state: await captureGitVisibleProjectState(candidateGit.projectRoot, { context: candidateGit }),
      terminal: true,
    };
  }
  const diagnostics = [];
  let proposal = null;
  let quality = null;
  let terminal = false;
  try {
    await assertCandidateAuthorities(
      candidateGit.projectRoot,
      input,
      'REALIZATION_PROPOSAL_INVALID',
    );
    await assertMaterializedKnowledge(
      candidateGit.projectRoot,
      input,
      'REALIZATION_PROPOSAL_INVALID',
    );
  } catch (error) {
    if (error?.code !== 'REALIZATION_PROPOSAL_INVALID') throw error;
    return {
      proposal: null,
      diagnostics: boundedDiagnostics([error]),
      state: await captureGitVisibleProjectState(candidateGit.projectRoot, { context: candidateGit }),
    };
  }
  let state = await captureGitVisibleProjectState(candidateGit.projectRoot, { context: candidateGit });
  try {
    const substrateTransition = await substrateTransitionForState({
      candidateRoot: candidateGit.projectRoot,
      input,
      projectRoot,
      state,
      substrateStrategies,
    });
    proposal = validateRealizationProposal(returned, {
      input,
      inPlace,
      candidateFiles: state.files,
      documentAuxiliaryAnchors: await deriveDocumentAuxiliaryAnchors(
        candidateGit.projectRoot,
        returned,
        state.files,
        input,
      ),
      missingCandidatePaths: state.missingPaths,
      substrateTransition,
    });
  } catch (error) {
    if (error?.code !== 'REALIZATION_PROPOSAL_INVALID') throw error;
    diagnostics.push(error);
    return { proposal, diagnostics: boundedDiagnostics(diagnostics), state };
  }

  if (finalizeCandidate) {
    try {
      quality = await finalizeCandidate({
        candidateRoot: candidateGit.projectRoot,
        input,
        proposal,
        turn,
      });
      state = await captureGitVisibleProjectState(candidateGit.projectRoot, { context: candidateGit });
      const substrateTransition = await substrateTransitionForState({
        candidateRoot: candidateGit.projectRoot,
        input,
        projectRoot,
        state,
        substrateStrategies,
      });
      proposal = validateRealizationProposal(returned, {
        input,
        inPlace,
        candidateFiles: state.files,
        documentAuxiliaryAnchors: await deriveDocumentAuxiliaryAnchors(
          candidateGit.projectRoot,
          returned,
          state.files,
          input,
        ),
        missingCandidatePaths: state.missingPaths,
        substrateTransition,
      });
    } catch (error) {
      diagnostics.push(error);
      return {
        proposal,
        quality,
        diagnostics: boundedDiagnostics(diagnostics),
        state,
      };
    }
  }

  if (validateCandidate) {
    for (let pass = 1; pass <= MAX_CANDIDATE_STABILIZATION_PASSES; pass += 1) {
      const beforeIdentity = state.identity;
      let reported;
      try {
        reported = await validateCandidate({
          candidateRoot: candidateGit.projectRoot,
          input,
          proposal,
          quality,
          turn,
        });
      } catch (error) {
        reported = [error];
      }
      if (!Array.isArray(reported)) {
        requestInvalid('validateCandidate must return an array of deterministic diagnostics.');
      }
      const passDiagnostics = [...reported];
      try {
        await assertCandidateAuthorities(
          candidateGit.projectRoot,
          input,
          'REALIZATION_PROPOSAL_INVALID',
        );
        await assertMaterializedKnowledge(
          candidateGit.projectRoot,
          input,
          'REALIZATION_PROPOSAL_INVALID',
        );
      } catch (error) {
        if (error?.code !== 'REALIZATION_PROPOSAL_INVALID') throw error;
        passDiagnostics.push(error);
      }
      state = await captureGitVisibleProjectState(candidateGit.projectRoot, { context: candidateGit });
      try {
        const substrateTransition = await substrateTransitionForState({
          candidateRoot: candidateGit.projectRoot,
          input,
          projectRoot,
          state,
          substrateStrategies,
        });
        proposal = validateRealizationProposal(returned, {
          input,
          inPlace,
          candidateFiles: state.files,
          documentAuxiliaryAnchors: await deriveDocumentAuxiliaryAnchors(
            candidateGit.projectRoot,
            returned,
            state.files,
            input,
          ),
          missingCandidatePaths: state.missingPaths,
          substrateTransition,
        });
      } catch (error) {
        if (error?.code !== 'REALIZATION_PROPOSAL_INVALID') throw error;
        passDiagnostics.push(error);
        proposal = null;
      }

      const candidateChanged = state.identity !== beforeIdentity;
      if (!candidateChanged) {
        diagnostics.push(...passDiagnostics);
        break;
      }

      // Prepare or Verify may refresh a tracked generated artifact. Rebind the
      // controller-owned manifest to that post-command tree without charging a
      // model repair, but never discard an actual command or contract failure.
      const genuineDiagnostics = passDiagnostics.filter((entry) => (
        !staleCandidateInventoryDiagnostic(entry)
      ));
      diagnostics.push(...genuineDiagnostics);
      if (genuineDiagnostics.length > 0 || proposal === null) break;
      if (pass === MAX_CANDIDATE_STABILIZATION_PASSES) {
        diagnostics.push(candidateStabilizationError());
        terminal = true;
      }
    }
  }
  return {
    proposal,
    quality,
    diagnostics: boundedDiagnostics(diagnostics),
    state,
    terminal,
  };
}

function proposalResult({ attempts, diagnostics, input, proposal, quality = null, sessionId, status, usage }) {
  return deepFreeze({
    status,
    attempts,
    sessionId,
    inputIdentity: input.inputIdentity,
    proposalHash: proposal?.proposalHash || null,
    candidateIdentity: proposal?.candidateIdentity || null,
    modules: proposal?.modules || [],
    files: proposal?.files || [],
    changedPaths: proposal?.changedPaths || [],
    deletedPaths: proposal?.deletedPaths || [],
    substrate: proposal?.substrate || null,
    quality,
    diagnostics,
    usage,
  });
}

/**
 * Runs the REALIZE_PROJECT role. Repairs use the same model session and
 * workspace. The caller may retain both after a failed invocation and resume
 * them through `initialSessionId` and `resume`.
 */
export async function proposeRealization({
  candidateRoot,
  expectedInputIdentity = null,
  finalizeCandidate = null,
  frozenInput = null,
  inPlace = false,
  allowDirtyInPlace = false,
  initialSessionId = null,
  resume = false,
  onEvent = null,
  packageRoots,
  programPaths = [],
  projectRoot,
  runner = null,
  substrateStrategies = null,
  validateCandidate = null,
} = {}) {
  if (
    typeof projectRoot !== 'string'
    || !projectRoot
    || typeof candidateRoot !== 'string'
    || !candidateRoot
    || (expectedInputIdentity !== null && !HASH.test(expectedInputIdentity))
    || (frozenInput !== null && frozenInput?.inputIdentity !== expectedInputIdentity)
    || typeof inPlace !== 'boolean'
    || typeof allowDirtyInPlace !== 'boolean'
    || (initialSessionId !== null && !isCodexThreadId(initialSessionId))
    || typeof resume !== 'boolean'
    || (onEvent !== null && typeof onEvent !== 'function')
    || (finalizeCandidate !== null && typeof finalizeCandidate !== 'function')
    || (runner !== null && typeof runner !== 'function')
    || (validateCandidate !== null && typeof validateCandidate !== 'function')
  ) {
    requestInvalid('Realization builder requires projectRoot, candidateRoot, and valid optional hooks.');
  }

  const deterministicStartedAt = performance.now();
  const usage = usageCounter();
  const observeEvent = async (event) => {
    usage.observe(event);
    await onEvent?.(event);
  };
  let modelMilliseconds = 0;
  const consumedBudget = {
    jsonlBytes: 0,
  };
  const observedActivity = {
    modelStartedActions: 0,
    commandToolActions: 0,
    fileChangeActions: 0,
    toolResultBytes: 0,
  };
  const roots = await canonicalRoots(projectRoot, candidateRoot);
  const assets = await readRealizationBuilderAssets();
  if (!inPlace && roots.project === roots.candidate) {
    requestInvalid('Realization builder candidateRoot must be a private Git worktree unless inPlace is explicit.');
  }
  if (inPlace && roots.project !== roots.candidate) {
    requestInvalid('In-place realization must use the exact real project as its candidate root.');
  }
  const input = frozenInput || await inspectRealizationInput({
    projectRoot: roots.project,
    programPaths,
    packageRoots,
    assets: assets.identities,
    substrateStrategies,
  });
  if (expectedInputIdentity !== null && input.inputIdentity !== expectedInputIdentity) {
    throw new GenesisError(
      'REALIZATION_BUILDER_INPUT_CHANGED',
      'Expected realization input no longer matches the current project.',
      { expectedInputIdentity, observedInputIdentity: input.inputIdentity },
    );
  }
  if (inPlace && !resume && !allowDirtyInPlace && input.dirtyProjectPaths.length > 0) {
    throw new GenesisError(
      'REALIZATION_IN_PLACE_DIRTY',
      'In-place realization requires a clean Git-visible worktree before its first turn.',
      { paths: input.dirtyProjectPaths },
    );
  }
  const initialCandidateState = await captureGitVisibleProjectState(
    roots.candidate,
    { context: roots.candidateGit },
  );
  if (!resume) exactCandidateBaseline(input, initialCandidateState);
  await assertCandidateAuthorities(
    roots.candidate,
    input,
    'REALIZATION_BUILDER_CANDIDATE_STALE',
  );

  if (input.request.selectedProgramPaths.length === 0) {
    await assertInputCurrent({
      expected: input.inputIdentity,
      packageRoots,
      programPaths,
      projectRoot: roots.project,
      substrateStrategies,
    });
    const candidateFiles = candidateInventory(initialCandidateState.files);
    const result = proposalResult({
      status: 'unchanged',
      attempts: 0,
      sessionId: null,
      input,
      proposal: {
        proposalHash: null,
        candidateIdentity: initialCandidateState.identity,
        modules: [],
        files: candidateFiles,
        changedPaths: [],
        deletedPaths: [],
      },
      diagnostics: deepFreeze([]),
      usage: null,
    });
    return deepFreeze({
      ...result,
      usage: usage.summary({
        activityObserved: observedActivity,
        attempts: 0,
        budgetObserved: consumedBudget,
        deterministicStartedAt,
        modelMilliseconds,
        status: 'unchanged',
      }),
    });
  }

  const stageRoot = await mkdtemp(path.join(path.dirname(roots.candidate), 'realization-builder-'));
  const roleStateDirectory = path.join(stageRoot, 'role-state');
  const schemaPath = path.join(stageRoot, 'realization-proposal.schema.json');
  await writeFile(
    schemaPath,
    stableJson(buildCodexResponseFormatSchema(
      assets.schemaSource,
      'Realization proposal schema',
    )),
    { flag: 'wx', mode: 0o400 },
  );
  await mkdir(roleStateDirectory, { recursive: true, mode: 0o700 });
  const usesBuiltInRunner = runner === null;
  const invokeBuilder = runner || defaultRealizationBuilderRunner;
  let attempts = 0;
  let sessionId = initialSessionId;
  let previousFailureHash = null;
  let prompt = null;
  let lastProposal = null;
  let lastQuality = null;
  let lastDiagnostics = deepFreeze([]);
  const exhaustedBudgetObserved = {};
  try {
    prompt = resume
      ? repairPrompt(null, [{
        code: 'REALIZATION_RESUMED',
        message: 'Genesis retained this exact workspace after the prior attempt failed. Inspect all existing work, continue from it, and return one complete corrected proposal.',
      }])
      : initialPrompt({ assets, input });
    const blockedByBudget = (error) => {
      const partialActivity = thrownRunnerCounts(error, REALIZATION_ACTIVITY_COUNTS);
      for (const name of REALIZATION_ACTIVITY_COUNTS) {
        observedActivity[name] += partialActivity[name];
      }
      for (const budget of Object.keys(REALIZATION_BUDGET_LIMITS)) {
        const observed = budget === error.details.budget
          ? error.details.observed
          : error.details.counts?.[budget];
        if (!Number.isSafeInteger(observed) || observed < 0) continue;
        exhaustedBudgetObserved[budget] = Math.max(
          exhaustedBudgetObserved[budget] || 0,
          observed,
        );
      }
      return proposalResult({
        status: 'blocked',
        attempts,
        sessionId,
        input,
        proposal: lastProposal,
        diagnostics: boundedDiagnostics([error]),
        usage: usage.summary({
          activityObserved: observedActivity,
          attempts,
          budgetObserved: { ...consumedBudget, ...exhaustedBudgetObserved },
          deterministicStartedAt,
          modelMilliseconds,
          status: 'blocked',
        }),
      });
    };
    while (attempts < REALIZATION_PROPOSAL_MAX_TURNS) {
      const remainingJsonlBytes = DIRECT_CODEX_MAX_JSONL_BYTES
        - consumedBudget.jsonlBytes;
      if (usesBuiltInRunner && remainingJsonlBytes < 1) {
        return blockedByBudget(
          realizationBudgetExceeded('jsonlBytes', consumedBudget.jsonlBytes),
        );
      }
      attempts += 1;
      await materializeKnowledge(roots.candidate, input);
      const resultPath = path.join(stageRoot, `realization-proposal-turn-${attempts}.json`);
      const availableBounds = deepFreeze({
        jsonlBytes: Math.max(0, remainingJsonlBytes),
      });
      const modelStartedAt = performance.now();
      let returned;
      try {
        returned = await invokeBuilder(Object.freeze({
          workspaceRoot: roots.candidate,
          prompt,
          mode: MODE,
          outputSchemaPath: schemaPath,
          resultPath,
          allowedOutputPaths: Object.freeze([resultPath]),
          availableBounds,
          onEvent: observeEvent,
          persistent: true,
          sessionId,
          roleStateDirectory,
          turn: attempts,
          inputIdentity: input.inputIdentity,
        }));
      } catch (error) {
        modelMilliseconds += performance.now() - modelStartedAt;
        const mapped = usesBuiltInRunner
          ? remapRealizationBudgetError(error, consumedBudget)
          : error;
        if (
          mapped?.code === 'DIRECT_CODEX_BUDGET_EXCEEDED'
          && Object.hasOwn(REALIZATION_BUDGET_LIMITS, mapped.details?.budget)
        ) {
          return blockedByBudget(mapped);
        }
        if (
          sessionId !== null
          && [
            'CODEX_APP_SERVER_SESSION_RESUME_FAILED',
            'CODEX_CONTEXT_EXHAUSTED',
          ].includes(mapped?.code)
        ) {
          sessionId = null;
          attempts -= 1;
          await observeEvent({
            type: 'genesis.realization',
            code: 'REALIZATION_SESSION_ROLLED_OVER',
            message: 'Genesis is continuing the retained realization workspace in a fresh Codex session.',
            details: { reason: mapped.code },
          });
          continue;
        }
        if (!usesBuiltInRunner) throw error;
        throw mapped;
      }
      modelMilliseconds += performance.now() - modelStartedAt;
      const turnActivity = returnedRunnerCounts(returned, REALIZATION_ACTIVITY_COUNTS);
      for (const name of REALIZATION_ACTIVITY_COUNTS) {
        observedActivity[name] += turnActivity[name];
      }
      const turnBudget = returnedRunnerCounts(returned, REALIZATION_COUNT_BUDGETS);
      for (const budget of Object.keys(consumedBudget)) {
        consumedBudget[budget] += turnBudget[budget];
        if (
          usesBuiltInRunner
          && consumedBudget[budget] > REALIZATION_BUDGET_LIMITS[budget]
        ) {
          return blockedByBudget(
            realizationBudgetExceeded(budget, consumedBudget[budget]),
          );
        }
      }
      const returnedSessionId = observedSessionId(returned);
      if (returnedSessionId === null) {
        throw new GenesisError(
          'REALIZATION_BUILDER_SESSION_REQUIRED',
          'REALIZE_PROJECT must return one valid session id on every turn.',
          { attempts },
        );
      }
      if (sessionId !== null && returnedSessionId !== sessionId) {
        throw new GenesisError(
          'REALIZATION_BUILDER_SESSION_CHANGED',
          'REALIZE_PROJECT changed model session during deterministic repair.',
          { expectedSessionId: sessionId, observedSessionId: returnedSessionId },
        );
      }
      if (sessionId === null) sessionId = returnedSessionId;

      const validated = await candidateValidation({
        candidateGit: roots.candidateGit,
        finalizeCandidate,
        inPlace,
        input,
        projectRoot: roots.project,
        returned,
        substrateStrategies,
        validateCandidate,
        turn: attempts,
      });
      lastProposal = validated.proposal;
      lastQuality = validated.quality;
      lastDiagnostics = validated.diagnostics;
      if (lastDiagnostics.length === 0 && lastProposal) {
        if (!inPlace) {
          await assertInputCurrent({
            expected: input.inputIdentity,
            packageRoots,
            programPaths,
            projectRoot: roots.project,
            substrateStrategies,
          });
        } else {
          await assertCandidateAuthorities(
            roots.candidate,
            input,
            'REALIZATION_BUILDER_INPUT_CHANGED',
          );
        }
        return proposalResult({
          status: 'ready',
          attempts,
          sessionId,
          input,
          proposal: lastProposal,
          quality: lastQuality,
          diagnostics: lastDiagnostics,
          usage: usage.summary({
            activityObserved: observedActivity,
            attempts,
            budgetObserved: consumedBudget,
            deterministicStartedAt,
            modelMilliseconds,
            status: 'ready',
          }),
        });
      }
      if (validated.terminal) break;

      const failureHash = sha256(stableJson(lastDiagnostics));
      if (
        attempts === REALIZATION_PROPOSAL_MAX_TURNS
        || failureHash === previousFailureHash
      ) break;
      previousFailureHash = failureHash;
      prompt = repairPrompt(lastProposal, lastDiagnostics);
    }
    return proposalResult({
      status: 'blocked',
      attempts,
      sessionId,
      input,
      proposal: lastProposal,
      quality: lastQuality,
      diagnostics: lastDiagnostics,
      usage: usage.summary({
        activityObserved: observedActivity,
        attempts,
        budgetObserved: consumedBudget,
        deterministicStartedAt,
        modelMilliseconds,
        status: 'blocked',
      }),
    });
  } catch (error) {
    if (error && typeof error === 'object' && sessionId !== null) {
      error.details = {
        ...(error.details && typeof error.details === 'object' ? error.details : {}),
        sessionId,
      };
    }
    throw error;
  } finally {
    await Promise.all([
      rm(stageRoot, { recursive: true, force: true }),
      rm(path.join(roots.candidate, PRIVATE_BUILDER_ROOT), { recursive: true, force: true }),
    ]);
  }
}
