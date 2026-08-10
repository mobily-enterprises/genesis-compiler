import { GenesisError } from './errors.js';
import {
  analyzeProgramGraph,
  provideIdentity,
  readProgramGraph,
} from './graph.js';
import { assertEnvironmentDependency } from './execution-environments.js';
import { matchingTransportBoundaryEvidence } from './ownership.js';
import { targetDetails } from './utils.js';

function publicName(symbol) {
  return symbol.name.replace(/\(\)$/u, '');
}

function plannedProvider(module, symbol) {
  const normalized = {
    ...symbol,
    name: publicName(symbol),
  };
  return {
    genesisFile: module.genesisFile,
    identity: provideIdentity(module.genesisFile, normalized),
    kind: symbol.kind,
    primary: module.primary,
    symbol: normalized.name,
  };
}

export function plannedModuleBoundary(plan, module) {
  void plan;
  return module.boundary;
}

export function externalPlannedProgramPaths(plan) {
  return (plan.semanticProposal?.modules || [])
    .filter((module) => plannedModuleBoundary(plan, module) === 'external')
    .map((module) => module.genesisFile)
    .sort();
}

export function plannedProgramProviders(plan) {
  return (plan.semanticProposal?.modules || [])
    .flatMap((module) => module.publicSymbols.map((symbol) => (
      plannedProvider(module, symbol)
    )))
    .sort((left, right) => left.identity.localeCompare(right.identity));
}

function plannedMinimumProductionConsumers(plan) {
  const minimums = new Map();
  for (const module of plan.semanticProposal?.modules || []) {
    const generatedValueBundle = (
      module.boundary === 'shared'
      && module.publicSymbols.length > 1
      && module.publicSymbols.every((symbol) => symbol.kind === 'value')
      && module.boundaryEvidence.some((evidence) => (
        evidence.kind === 'explicit-decision'
        && evidence.source === 'genesis/stack.md'
        && module.publicSymbols.every((symbol) => (
          evidence.symbols?.includes(symbol.name)
          || evidence.symbols?.includes(publicName(symbol))
        ))
      ))
    );
    if (!generatedValueBundle) continue;
    for (const symbol of module.publicSymbols) {
      minimums.set(plannedProvider(module, symbol).identity, 1);
    }
  }
  return minimums;
}

export async function existingProgramProviders(
  projectRoot,
  excludedProgramPaths = [],
) {
  const excluded = new Set(excludedProgramPaths);
  const modules = await readProgramGraph(projectRoot);
  return modules
    .filter((module) => !excluded.has(module.programPath))
    .flatMap((module) => module.parsed.provides.map((provide) => ({
      genesisFile: module.programPath,
      identity: provideIdentity(module.programPath, provide),
      kind: provide.kind,
      primary: module.target.targetFile,
      symbol: provide.owner
        ? `${provide.owner}.${publicName(provide)}`
        : publicName(provide),
    })))
    .sort((left, right) => left.identity.localeCompare(right.identity));
}

export function implementationClassifications(plan) {
  const classifications = new Map();
  for (const module of plan.semanticProposal?.modules || []) {
    for (const file of module.files) {
      for (const candidate of new Set([file.source, file.target])) {
        classifications.set(candidate, {
          classification: file.role === 'primary' ? 'module-primary' : 'module-auxiliary',
          genesisFile: module.genesisFile,
          primary: module.primary,
        });
      }
    }
  }
  for (const artifact of plan.semanticProposal?.finalArtifacts || []) {
    classifications.set(artifact.path, {
      classification: 'final-artifact',
      reason: artifact.reason,
    });
  }
  return [...classifications.entries()]
    .map(([file, classification]) => ({ file, ...classification }))
    .sort((left, right) => left.file.localeCompare(right.file));
}

export function conversionProgramContract(plan, establishedProviders = []) {
  const providers = new Map([
    ...plannedProgramProviders(plan),
    ...establishedProviders,
  ].map((provider) => [provider.identity, provider]));
  return {
    allowedProgramProviders: [...providers.values()]
      .sort((left, right) => left.identity.localeCompare(right.identity)),
    implementationClassifications: implementationClassifications(plan),
  };
}

export function finalArtifactDependencyConflicts({
  finalArtifacts = [],
  modules = [],
  sourceGraph = {},
}) {
  const ownerBySource = new Map();
  for (const module of modules) {
    for (const file of module.files) {
      ownerBySource.set(file.source, module);
    }
  }
  const finalByPath = new Map(
    finalArtifacts.map((artifact) => [artifact.path, artifact]),
  );
  return (sourceGraph.edges || [])
    .filter((edge) => !edge.test)
    .flatMap((edge) => {
      const module = ownerBySource.get(edge.from);
      const artifact = finalByPath.get(edge.to);
      if (!module || !artifact) return [];
      return [{
        code: 'PLANNED_MODULE_DEPENDS_ON_FINAL_ARTIFACT',
        message: `${edge.from} is assigned to ${module.genesisFile} but imports final artifact ${edge.to}.`,
        details: {
          genesisFile: module.genesisFile,
          importer: edge.from,
          finalArtifact: edge.to,
          importedNames: [...(edge.names || [])].sort(),
          finalArtifactReason: artifact.reason,
          requiredCorrection: `Assign ${edge.to} to its private owning module, make it a justified shared Program module, or return a blocked plan.`,
        },
      }];
    })
    .sort((left, right) => (
      left.details.importer.localeCompare(right.details.importer)
      || left.details.finalArtifact.localeCompare(right.details.finalArtifact)
    ));
}

export function plannedSourceEnvironmentConflicts({
  modules = [],
  sourceGraph = {},
  technologyStack = null,
}) {
  if (!technologyStack) return [];
  const ownerBySource = new Map();
  for (const module of modules) {
    for (const file of module.files) {
      ownerBySource.set(file.source, module);
    }
  }
  return (sourceGraph.edges || [])
    .filter((edge) => !edge.test)
    .flatMap((edge) => {
      const consumer = ownerBySource.get(edge.from);
      const provider = ownerBySource.get(edge.to);
      if (
        !consumer
        || !provider
        || consumer.genesisFile === provider.genesisFile
      ) {
        return [];
      }
      let dependency;
      try {
        dependency = assertEnvironmentDependency(
          technologyStack,
          consumer.environment || 'project',
          provider.environment || 'project',
        );
      } catch (error) {
        return [{
          code: error.code || 'IMPOSSIBLE_ENVIRONMENT_DEPENDENCY',
          message: `${edge.from} directly imports ${edge.to}, but their planned execution environments cannot depend in-process.`,
          details: {
            ...(error.details || {}),
            importer: edge.from,
            importedPath: edge.to,
            importedNames: [...(edge.names || [])].sort(),
            consumerProgram: consumer.genesisFile,
            consumerEnvironment: consumer.environment || 'project',
            providerProgram: provider.genesisFile,
            providerEnvironment: provider.environment || 'project',
            requiredCorrection: 'Choose the environment in which the complete owning module actually executes, regroup private files under that environment, or return a blocked plan. Do not hide the source dependency from Program.',
          },
        }];
      }
      if (dependency.mode !== 'transport') return [];
      return [{
        code: 'PLANNED_SOURCE_IMPORT_CROSSES_TRANSPORT',
        message: `${edge.from} directly imports ${edge.to}, but the planned environments may interact only through transport.`,
        details: {
          importer: edge.from,
          importedPath: edge.to,
          importedNames: [...(edge.names || [])].sort(),
          consumerProgram: consumer.genesisFile,
          consumerEnvironment: consumer.environment || 'project',
          providerProgram: provider.genesisFile,
          providerEnvironment: provider.environment || 'project',
          requiredCorrection: 'Preserve a real transport client/server boundary, or assign the files to their actual common execution environment when the direct import proves they run together.',
        },
      }];
    })
    .sort((left, right) => (
      left.details.importer.localeCompare(right.details.importer)
      || left.details.importedPath.localeCompare(right.details.importedPath)
    ));
}

export function assertConversionPlanContract(plan, technologyStack = null) {
  const finalArtifactConflicts = finalArtifactDependencyConflicts({
    finalArtifacts: plan.semanticProposal?.finalArtifacts,
    modules: plan.semanticProposal?.modules,
    sourceGraph: plan.sourceGraph,
  });
  const environmentConflicts = plannedSourceEnvironmentConflicts({
    modules: plan.semanticProposal?.modules,
    sourceGraph: plan.sourceGraph,
    technologyStack,
  });
  const diagnostics = [
    ...finalArtifactConflicts,
    ...environmentConflicts,
  ];
  if (diagnostics.length > 0) {
    throw new GenesisError(
      'CONVERSION_PLAN_CONFLICT',
      'The reviewed conversion plan conflicts with production dependencies.',
      {
        planId: plan.planId,
        diagnostics,
        guidance: 'Create a new conversion proposal. No Program or implementation action from this plan is safe to continue.',
      },
    );
  }
  return plan;
}

export function validatePlannedSurface(parsed, module) {
  const actual = new Set(
    parsed.provides
      .filter((provide) => !provide.owner)
      .map((provide) => publicName(provide)),
  );
  const planned = new Set(module.publicSymbols.map(publicName));
  const missing = [...planned].filter((name) => !actual.has(name)).sort();
  const extra = [...actual].filter((name) => !planned.has(name)).sort();
  if (missing.length > 0 || extra.length > 0) {
    throw new GenesisError(
      'CONVERSION_MODULE_INVALID',
      `Genesis public surface does not match the reviewed module ${module.genesisFile}.`,
      {
        genesisFile: module.genesisFile,
        expected: [...planned].sort(),
        actual: [...actual].sort(),
        missing,
        extra,
      },
    );
  }
}

function implementationPathForProvider(provider) {
  if (!provider.startsWith('@/')) return null;
  const withoutRoot = provider.slice(2).split('#', 1)[0];
  if (!withoutRoot.endsWith('.md')) return null;
  return targetDetails(`genesis/${withoutRoot}`).targetFile;
}

function classificationForProvider(provider, classifications) {
  const implementationPath = implementationPathForProvider(provider);
  if (!implementationPath) return null;
  return classifications.find((entry) => entry.file === implementationPath) || null;
}

export function validateDraftProgramUses({
  existingProviderIdentities = [],
  module,
  parsed,
  plan,
  technologyStack = null,
}) {
  const contract = conversionProgramContract(plan);
  const planned = new Map(
    contract.allowedProgramProviders.map((provider) => [provider.identity, provider]),
  );
  const plannedModules = new Map(
    (plan.semanticProposal?.modules || [])
      .map((candidate) => [candidate.genesisFile, candidate]),
  );
  const existing = new Set(existingProviderIdentities);
  const diagnostics = [];
  for (const use of parsed.uses) {
    if (!use.provider.startsWith('@/')) continue;
    const provider = planned.get(use.provider);
    if (provider && provider.genesisFile !== module.genesisFile) {
      const providerModule = plannedModules.get(provider.genesisFile);
      if (!technologyStack || !providerModule) continue;
      try {
        const dependency = assertEnvironmentDependency(
          technologyStack,
          module.environment || 'project',
          providerModule.environment || 'project',
        );
        if (dependency.mode !== 'transport') continue;
        const matches = matchingTransportBoundaryEvidence({
          consumer: module,
          consumerSymbol: use.symbol,
          provider: providerModule,
          providerProvideId: use.provider,
          providerSymbol: provider.symbol,
        });
        if (matches.length === 1) continue;
        const servers = (providerModule.boundaryEvidence || []).filter((entry) => (
          entry.kind === 'transport-server'
          && entry.symbols?.includes(provider.symbol)
        ));
        const serverResources = new Set(servers.map((entry) => entry.source));
        const clients = (module.boundaryEvidence || []).filter((entry) => (
          entry.kind === 'transport-client'
          && serverResources.has(entry.source)
        ));
        diagnostics.push({
          code: 'TRANSPORT_BINDING_MISSING',
          message: `Cross-environment Use ${use.symbol} does not match one reviewed transport-client symbol.`,
          line: use.source.line,
          details: {
            symbol: use.symbol,
            provider: use.provider,
            providerSymbol: provider.symbol,
            consumerEnvironment: module.environment || 'project',
            providerEnvironment: providerModule.environment || 'project',
            permittedLocalSymbols: [...new Set(
              clients.flatMap((entry) => entry.symbols || []),
            )].sort(),
            permittedResources: [...new Set(clients.map((entry) => entry.source))].sort(),
            matches: matches.map((match) => match.resource),
            requiredCorrection: 'Use one exact permitted local symbol as the Uses link text while preserving the reviewed provider anchor.',
          },
        });
      } catch (error) {
        diagnostics.push({
          code: error.code || 'IMPOSSIBLE_ENVIRONMENT_DEPENDENCY',
          message: error.message,
          line: use.source.line,
          details: {
            ...(error.details || {}),
            symbol: use.symbol,
            provider: use.provider,
          },
        });
      }
      continue;
    }
    if (!provider && existing.has(use.provider)) continue;
    const classification = classificationForProvider(
      use.provider,
      contract.implementationClassifications,
    );
    const selfReference = provider?.genesisFile === module.genesisFile;
    diagnostics.push({
      code: selfReference
        ? 'PROGRAM_USE_SELF_REFERENCE'
        : classification
          ? 'PROGRAM_USE_IS_IMPLEMENTATION_DETAIL'
          : 'PROGRAM_USE_NOT_PLANNED',
      message: selfReference
        ? `${use.symbol} is provided by the same Program module and must remain an internal call.`
        : classification
          ? `${use.symbol} cannot appear under Uses because ${classification.file} is classified as ${classification.classification}.`
          : `${use.symbol} does not name a provider in the reviewed conversion plan.`,
      line: use.source.line,
      details: {
        symbol: use.symbol,
        provider: use.provider,
        classification,
        allowedProgramProviders: contract.allowedProgramProviders,
        requiredCorrection: classification
          ? 'Describe the resulting public behavior without naming this implementation operation, or stop with CONVERSION_PLAN_CONFLICT when it is genuinely a missing public module.'
          : selfReference
            ? 'Remove the self-reference and describe the behavior as part of this public operation.'
            : 'Use one exact allowed Program provider, or stop with CONVERSION_PLAN_CONFLICT when the reviewed plan is incomplete.',
      },
    });
  }
  if (diagnostics.length > 0) {
    throw new GenesisError(
      'CONVERSION_PROGRAM_USE_INVALID',
      `Program Uses do not conform to the reviewed architecture: ${module.genesisFile}`,
      {
        genesisFile: module.genesisFile,
        diagnostics,
      },
    );
  }
  return contract;
}

export async function existingProviderIdentities(projectRoot, excludedProgramPaths = []) {
  return (
    await existingProgramProviders(projectRoot, excludedProgramPaths)
  ).map((provider) => provider.identity);
}

export async function validateCompletePlannedProgramGraph(
  projectRoot,
  plan,
  technologyStack = null,
) {
  const modules = await readProgramGraph(projectRoot);
  const byPath = new Map(modules.map((module) => [module.programPath, module]));
  const missing = [];
  const invalid = [];
  for (const planned of plan.semanticProposal?.modules || []) {
    const module = byPath.get(planned.genesisFile);
    if (!module) {
      missing.push(planned.genesisFile);
      continue;
    }
    if (!module.parsed.valid) {
      invalid.push({
        genesisFile: planned.genesisFile,
        diagnostics: module.parsed.diagnostics,
      });
      continue;
    }
    try {
      validatePlannedSurface(module.parsed, planned);
    } catch (error) {
      invalid.push({
        genesisFile: planned.genesisFile,
        diagnostic: {
          code: error.code,
          message: error.message,
          details: error.details,
        },
      });
    }
  }
  if (missing.length > 0 || invalid.length > 0) {
    throw new GenesisError(
      'CONVERSION_PROGRAM_GRAPH_INVALID',
      'The drafted Program does not implement every reviewed module interface.',
      { missing, invalid },
    );
  }
  const plannedPaths = new Set(
    (plan.semanticProposal?.modules || []).map((module) => module.genesisFile),
  );
  const existingIdentities = await existingProviderIdentities(
    projectRoot,
    [...plannedPaths],
  );
  for (const planned of plan.semanticProposal?.modules || []) {
    validateDraftProgramUses({
      existingProviderIdentities: existingIdentities,
      module: planned,
      parsed: byPath.get(planned.genesisFile).parsed,
      plan,
      technologyStack,
    });
  }
  const analysis = await analyzeProgramGraph(projectRoot, modules, {
    externalProgramPaths: externalPlannedProgramPaths(plan),
    minimumProductionConsumers: plannedMinimumProductionConsumers(plan),
  });
  const diagnostics = [...plannedPaths]
    .flatMap((programPath) => analysis.diagnosticsByPath.get(programPath) || []);
  if (diagnostics.length > 0) {
    throw new GenesisError(
      'CONVERSION_PROGRAM_GRAPH_INVALID',
      'The complete drafted Program graph contains unresolved or invalid architecture.',
      { diagnostics },
    );
  }
  return {
    modules: plannedPaths.size,
    providers: plannedProgramProviders(plan).length,
  };
}
