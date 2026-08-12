import path from 'node:path';

import { GenesisError } from './errors.js';
import { reachableProgramModules } from './graph.js';
import { technologyStackContext } from './stack.js';
import {
  compareText,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
} from './utils.js';

const HASH = /^sha256:[0-9a-f]{64}$/u;
const REGULAR_MODES = new Set([0o100644, 0o100755]);

function invalid(message, details = undefined) {
  throw new GenesisError('MACHINE_PROVENANCE_INVALID', message, details);
}

function semanticTypeValue(provide) {
  return {
    name: provide.name,
    kind: provide.kind,
    description: provide.description,
    typeReferences: [...(provide.typeReferences || [])].sort(compareText),
    ...(Object.hasOwn(provide, 'fields') ? { fields: provide.fields } : {}),
  };
}

function referencedTypes(programModules, typesModule) {
  if (!typesModule) return [];
  const byName = new Map((typesModule.parsed.provides || [])
    .filter(({ kind }) => kind === 'type')
    .map((provide) => [provide.name, provide]));
  const pending = programModules.flatMap((module) => (
    (module.parsed.typeReferences || []).map(({ name }) => name)
  ));
  const selected = new Map();
  while (pending.length > 0) {
    const name = pending.shift();
    if (selected.has(name)) continue;
    const provide = byName.get(name);
    if (!provide) continue;
    selected.set(name, provide);
    for (const nested of provide.typeReferences || []) {
      if (!selected.has(nested)) pending.push(nested);
    }
  }
  return [...selected.values()]
    .sort((left, right) => compareText(left.name, right.name))
    .map(semanticTypeValue);
}

function resolvedDefaults(programModules, analysis) {
  return programModules.flatMap((module) => (
    (analysis.resolvedDefaultsByPath.get(module.programPath) || []).map((reference) => ({
      programFile: module.programPath,
      reference,
    }))
  ));
}

function relevantStackAuthority(stack, environment, defaults) {
  if (!stack) return null;
  const context = technologyStackContext(stack, environment);
  const defaultIds = new Set(defaults.flatMap(({ reference }) => [
    reference.id,
    ...(reference.includedDefaults || []),
  ]));
  return {
    provided: context.provided,
    environment: context.environment,
    executionEnvironment: context.executionEnvironment,
    executionEnvironments: context.executionEnvironments,
    seeding: context.seeding,
    development: context.development,
    deslop: context.deslop,
    decided: context.decided,
    capabilities: context.capabilities,
    semanticDefaults: context.semanticDefaults.filter(({ id }) => defaultIds.has(id)),
    boundaryHarness: context.boundaryHarness,
    components: context.components,
    substrate: context.substrate || null,
    contextHash: context.contextHash,
  };
}

function semanticProgramModules({ analysis, modules, programPath }) {
  if (
    !analysis
    || !(analysis.providers instanceof Map)
    || !(analysis.resolvedDefaultsByPath instanceof Map)
    || !Array.isArray(modules)
    || typeof programPath !== 'string'
  ) {
    invalid('Expected Program revision requires loaded Program analysis and modules.');
  }
  const selected = modules.find((module) => module.programPath === programPath);
  if (!selected || typeof selected.source !== 'string' || !selected.parsed?.valid) {
    invalid('Expected Program revision requires one valid selected Program module.', {
      programPath,
      diagnostics: selected?.parsed?.diagnostics || [],
    });
  }
  const dependencies = reachableProgramModules(selected.parsed, modules, analysis)
    .filter((module) => module.programPath !== 'genesis/types.md');
  return [selected, ...dependencies]
    .sort((left, right) => compareText(left.programPath, right.programPath));
}

async function referencedAssets(projectRoot, programModules) {
  const paths = [...new Set(programModules.flatMap((module) => (
    module.parsed.uses
      .filter(({ provider }) => provider.startsWith('asset:'))
      .map(({ provider }) => provider.slice('asset:'.length))
  )))].sort(compareText);
  const assets = [];
  for (const assetPath of paths) {
    let content;
    try {
      content = await readRegularFileInside(projectRoot, assetPath);
    } catch (error) {
      invalid('Expected Program revision cannot read a referenced asset.', {
        path: assetPath,
        cause: error.code || error.message,
      });
    }
    const state = await pathState(path.join(projectRoot, assetPath), false);
    if (!state.exists || state.symlink || state.special || !REGULAR_MODES.has(state.mode)) {
      invalid('Expected Program revision requires referenced assets to be regular files.', {
        path: assetPath,
      });
    }
    assets.push({
      path: assetPath,
      contentHash: sha256(content),
      mode: state.mode,
    });
  }
  return assets;
}

/**
 * Computes the exact semantic input revision for one Program-owned Machine
 * module from an already-loaded Program analysis and technology stack.
 * Unrelated Program modules are deliberately absent from the identity.
 */
export function expectedProgramRevision({
  analysis,
  assets = [],
  environment = 'project',
  modules,
  programPath,
  stack = null,
}) {
  if (
    !analysis
    || !(analysis.providers instanceof Map)
    || !(analysis.resolvedDefaultsByPath instanceof Map)
    || !Array.isArray(modules)
    || !Array.isArray(assets)
    || typeof programPath !== 'string'
    || typeof environment !== 'string'
  ) {
    invalid('Expected Program revision requires loaded Program analysis, modules, and environment.');
  }
  const programModules = semanticProgramModules({ analysis, modules, programPath });
  const defaults = resolvedDefaults(programModules, analysis);
  const typesModule = modules.find((module) => module.programPath === 'genesis/types.md');
  return sha256(stableJson({
    schemaVersion: 1,
    module: programPath,
    environment,
    programs: programModules.map((module) => ({
      path: module.programPath,
      contentHash: sha256(module.source),
    })),
    assets,
    types: referencedTypes(programModules, typesModule),
    defaults,
    stack: relevantStackAuthority(stack, environment, defaults),
  }));
}

/** Computes the same revision while freezing exact referenced asset inputs. */
export async function expectedProgramRevisionAtRoot({
  analysis,
  environment = 'project',
  modules,
  programPath,
  projectRoot,
  stack = null,
}) {
  if (typeof projectRoot !== 'string' || projectRoot.length === 0) {
    invalid('Expected Program revision requires a project root for asset inspection.');
  }
  const programModules = semanticProgramModules({ analysis, modules, programPath });
  const assets = await referencedAssets(projectRoot, programModules);
  return expectedProgramRevision({
    analysis,
    assets,
    environment,
    modules,
    programPath,
    stack,
  });
}

/** Normalizes provenance for consumers without exposing ownership writers. */
export function bindingProvenance(binding) {
  if (!binding || ![5, 6].includes(binding.schemaVersion)) {
    return Object.freeze({
      status: 'unproven',
      programRevision: null,
      qualityPolicyHash: null,
      files: Object.freeze((binding?.files || []).map(({ path, role }) => Object.freeze({
        path,
        role,
        contentHash: null,
        mode: null,
      }))),
    });
  }
  if (!HASH.test(binding.programRevision || '')) {
    invalid('A proven Machine binding has no valid Program revision.');
  }
  if (
    binding.qualityPolicyHash !== undefined
    && !HASH.test(binding.qualityPolicyHash || '')
  ) {
    invalid('A proven Machine binding has an invalid Machine quality policy identity.');
  }
  const allowedRoles = binding.schemaVersion === 6
    ? new Set(['auxiliary', 'primary', 'resource'])
    : new Set(['auxiliary', 'primary']);
  const files = binding.files.map((file) => {
    if (
      !allowedRoles.has(file.role)
      || !HASH.test(file.contentHash || '')
      || !REGULAR_MODES.has(file.mode)
    ) {
      invalid('A proven Machine binding has invalid file provenance.', {
        path: file.path,
      });
    }
    return Object.freeze({
      path: file.path,
      role: file.role,
      contentHash: file.contentHash,
      mode: file.mode,
    });
  });
  if (
    binding.schemaVersion === 6
    && !files.some((file) => file.role === 'resource')
  ) {
    invalid('A version-six Machine binding has no immutable resource provenance.');
  }
  return Object.freeze({
    status: 'proven',
    programRevision: binding.programRevision,
    qualityPolicyHash: binding.qualityPolicyHash || null,
    files: Object.freeze(files),
  });
}
