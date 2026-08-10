import {
  chmod,
  lstat,
  mkdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

import { readProjectIndex, readSemanticProjectIndex } from './project-index.js';
import { asDiagnostic, diagnostic } from './errors.js';
import {
  assertEnvironmentDependency,
  executionEnvironment,
} from './execution-environments.js';
import {
  buildRealizationIndex,
  REALIZATION_INDEX_PATH,
} from './realization.js';
import { captureGitVisibleProjectState } from './realization-input.js';
import { matchingTransportBoundaryEvidence } from './ownership.js';
import {
  isOrdinaryProgramModulePath,
  isProjectableProgramPath,
} from './program-paths.js';
import { readProgramReceipt } from './program-receipt.js';
import { resolveStackKnowledge } from './stack-knowledge.js';
import {
  buildStackProjection,
  readTechnologyStack,
  STACK_PROJECTION_PATH,
} from './stack.js';
import {
  assertSubstrateInventoryProjectState,
  assertSubstrateOwnershipPartition,
  inspectSubstrate,
} from './substrate.js';
import {
  ensureNoSymlink,
  exists,
  listRegularFiles,
  pathState,
  readRegularFileInside,
  stableJson,
} from './utils.js';

export function projectionPathFor(programPath) {
  return `.genesis/index/${programPath.replace(/^genesis\//, '')}.json`;
}

async function writeAtomically(projectRoot, relativePath, content) {
  await ensureNoSymlink(projectRoot, relativePath);
  const filePath = path.join(projectRoot, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await ensureNoSymlink(projectRoot, relativePath);
  const temporary = `${filePath}.tmp-${process.pid}-${randomBytes(12).toString('hex')}`;
  try {
    await writeFile(temporary, content, { mode: 0o644, flag: 'wx' });
    await chmod(temporary, 0o644);
    await rename(temporary, filePath);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function projectionStatus(projectRoot, module, { write = true } = {}) {
  const projectionPath = projectionPathFor(module.programPath);
  await ensureNoSymlink(projectRoot, projectionPath);
  const expected = stableJson(module.projection);
  let current = false;
  try {
    current = (
      await readRegularFileInside(projectRoot, projectionPath)
    ).toString('utf8') === expected;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  if (!current && write) {
    await writeAtomically(projectRoot, projectionPath, expected);
  }
  return {
    projectionPath,
    projectionCurrent: current,
    projectionUpdated: !current && write,
  };
}

async function stackProjectionStatus(projectRoot, stack, {
  knowledge = null,
  write = true,
} = {}) {
  await ensureNoSymlink(projectRoot, STACK_PROJECTION_PATH);
  const expected = stableJson(buildStackProjection(
    stack,
    knowledge === null ? {} : { knowledge },
  ));
  let current = false;
  try {
    current = (
      await readRegularFileInside(projectRoot, STACK_PROJECTION_PATH)
    ).toString('utf8') === expected;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  if (!current && write) {
    await writeAtomically(projectRoot, STACK_PROJECTION_PATH, expected);
  }
  return {
    projectionPath: STACK_PROJECTION_PATH,
    projectionCurrent: current,
    projectionUpdated: !current && write,
  };
}

async function realizationIndexStatus(projectRoot, modules, { write = true } = {}) {
  await ensureNoSymlink(projectRoot, REALIZATION_INDEX_PATH);
  const expected = stableJson(buildRealizationIndex(modules));
  let current = false;
  try {
    current = (
      await readRegularFileInside(projectRoot, REALIZATION_INDEX_PATH)
    ).toString('utf8') === expected;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  if (!current && write) {
    await writeAtomically(projectRoot, REALIZATION_INDEX_PATH, expected);
  }
  return {
    path: REALIZATION_INDEX_PATH,
    current,
    updated: !current && write,
  };
}

export async function refreshModuleProjection(projectRoot, programPath) {
  const source = (
    await readRegularFileInside(projectRoot, programPath)
  ).toString('utf8');
  const { parseProgramSource } = await import('./parser.js');
  const { buildProjection } = await import('./projection.js');
  const parsed = parseProgramSource(source, { programPath });
  const module = {
    programPath,
    projection: buildProjection({ parsedProgram: parsed, programPath, programSource: source }),
  };
  return projectionStatus(projectRoot, module);
}

export async function prepareModuleProjection(
  projectRoot,
  sourceRoot,
  programPath,
  { realization = null } = {},
) {
  const source = (
    await readRegularFileInside(sourceRoot, programPath)
  ).toString('utf8');
  const { parseProgramSource } = await import('./parser.js');
  const { buildProjection } = await import('./projection.js');
  const parsed = parseProgramSource(source, { programPath });
  const projection = buildProjection({
    parsedProgram: parsed,
    programPath,
    programSource: source,
    realization,
  });
  const relative = projectionPathFor(programPath);
  await ensureNoSymlink(projectRoot, relative);
  const absolute = path.join(projectRoot, relative);
  const content = stableJson(projection);
  let observed = null;
  try {
    observed = (
      await readRegularFileInside(projectRoot, relative)
    ).toString('utf8');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  return {
    relative,
    content,
    changed: observed !== content,
    expectedState: await import('./utils.js').then(({ pathState }) => pathState(absolute)),
  };
}

async function orphanedProjectionStatus(
  projectRoot,
  programPaths,
  { remove = true } = {},
) {
  const orphaned = [];
  await ensureNoSymlink(projectRoot, '.genesis/index');
  const entries = await listRegularFiles(projectRoot, '.genesis/index');
  for (const entry of entries) {
    if (entry.symlink) {
      await ensureNoSymlink(projectRoot, entry.path);
      continue;
    }
    if (!entry.path.endsWith('.md.json')) continue;
    const relative = entry.path.slice('.genesis/index/'.length, -'.json'.length);
    const programPath = `genesis/${relative}`;
    if (isProjectableProgramPath(programPath) && programPaths.has(programPath)) continue;
    if (!isProjectableProgramPath(programPath)) {
      const absolute = path.join(projectRoot, entry.path);
      await ensureNoSymlink(projectRoot, entry.path);
      const info = await lstat(absolute);
      if (!info.isFile()) continue;
      if (remove) await rm(absolute);
      orphaned.push(entry.path);
      continue;
    }
    const sourceExists = await exists(path.join(projectRoot, programPath));
    if (sourceExists) continue;
    const absolute = path.join(projectRoot, entry.path);
    await ensureNoSymlink(projectRoot, entry.path);
    const info = await lstat(absolute);
    if (!info.isFile()) continue;
    if (remove) await rm(absolute);
    orphaned.push(entry.path);
  }
  return orphaned.sort();
}

export async function checkSemanticProgramTree({
  projectRoot,
  writeProjections = true,
}) {
  const absoluteRoot = path.resolve(projectRoot);
  const [project, programReceipt] = await Promise.all([
    readSemanticProjectIndex(absoluteRoot),
    readProgramReceipt(absoluteRoot),
  ]);
  const files = [];
  for (const module of project.modules) {
    files.push({
      module,
      programPath: module.programPath,
      diagnostics: [...project.program.diagnosticsByPath.get(module.programPath)],
      bindingPath: null,
      binding: null,
      uses: module.projection.uses,
      typeReferences: module.projection.typeReferences,
      defaultReferences: module.projection.defaultReferences || [],
      provides: module.projection.provides.map((provide) => {
        const analyzed = project.program.providers.get(provide.id);
        return {
          ...provide,
          productionConsumers: analyzed?.productionConsumers || [],
          testConsumers: analyzed?.testConsumers || [],
          externallyInvoked: analyzed?.externallyInvoked || false,
        };
      }),
    });
  }
  const program = files.every((file) => file.diagnostics.length === 0)
    ? 'ok'
    : 'invalid';
  const metadataValid = programReceipt.valid
    && programReceipt.catalogCurrent !== false;
  for (const file of files) {
    Object.assign(file, await projectionStatus(absoluteRoot, file.module, {
      write: writeProjections && program === 'ok' && metadataValid,
    }));
    delete file.module;
  }
  const unboundModules = project.modules
    .filter((module) => (
      isOrdinaryProgramModulePath(module.programPath)
      && !module.target.targetFile
    ))
    .map((module) => module.programPath)
    .sort();
  const hasRealizableModules = project.modules.some((module) => (
    isOrdinaryProgramModulePath(module.programPath)
  ));
  const orphanedProjectionPaths = await orphanedProjectionStatus(
    absoluteRoot,
    new Set(project.modules.map((module) => module.programPath)),
    { remove: writeProjections && program === 'ok' && metadataValid },
  );
  return {
    status: program === 'ok' && metadataValid ? 'ok' : 'invalid',
    program,
    machine: hasRealizableModules ? 'incomplete' : 'complete',
    unboundModules,
    programReceipt,
    stack: null,
    files,
    bindingIndex: null,
    diagnostics: [...programReceipt.diagnostics],
    removedProjectionPaths: writeProjections && program === 'ok' && metadataValid
      ? orphanedProjectionPaths
      : [],
    orphanedProjectionPaths: writeProjections && program === 'ok' && metadataValid
      ? []
      : orphanedProjectionPaths,
  };
}

export async function checkProgramTree({
  capturedProjectFiles = null,
  projectRoot,
  ignoredPaths = new Set(),
  packageRoots,
  requireRealized = true,
  substrateStrategies = null,
  writeProjections = true,
}) {
  const absoluteRoot = path.resolve(projectRoot);
  const programReceipt = await readProgramReceipt(absoluteRoot);
  let stack = null;
  let stackKnowledge = null;
  let stackProjection = null;
  const stackDiagnostics = [];
  try {
    stack = await readTechnologyStack(absoluteRoot, { required: requireRealized });
  } catch (error) {
    stackDiagnostics.push(asDiagnostic(error));
  }
  if (stack?.format === 'ledger' && stack.catalogResolved === true) {
    try {
      stackKnowledge = await resolveStackKnowledge(stack, { packageRoots });
    } catch (error) {
      stackDiagnostics.push(asDiagnostic(error));
    }
  }
  const project = await readProjectIndex(absoluteRoot, {
    ignoredPaths,
    reportMissing: requireRealized,
  });
  const { modules } = project;
  const realizedModules = modules.filter((module) => module.ownership);
  let substrate = null;
  const substrateDiagnostics = [];
  if (stack) {
    try {
      substrate = await inspectSubstrate({
        operation: 'check',
        projectRoot: absoluteRoot,
        stack,
        substrateStrategies,
      });
      if (substrate.inventory?.files.length > 0) {
        const projectFiles = capturedProjectFiles === null
          ? (await captureGitVisibleProjectState(absoluteRoot)).files
          : capturedProjectFiles;
        await assertSubstrateInventoryProjectState({
          inventory: substrate.inventory,
          projectFiles,
          projectRoot: absoluteRoot,
        });
      }
      assertSubstrateOwnershipPartition(
        substrate,
        [...project.ownership.manifests.entries()].map(([programPath, entry]) => ({
          programPath,
          value: entry.value,
        })),
      );
    } catch (error) {
      substrateDiagnostics.push(asDiagnostic(error));
    }
  }
  let realizationIndex = null;
  const analysis = project.program;
  const architectureDiagnostics = new Map();
  const addArchitectureDiagnostic = (programPath, value) => {
    if (!architectureDiagnostics.has(programPath)) {
      architectureDiagnostics.set(programPath, []);
    }
    architectureDiagnostics.get(programPath).push(value);
  };
  for (const module of modules) {
    if (
      module.ownership
      && module.target.targetFile
      && !module.target.targetAdapter
    ) {
      addArchitectureDiagnostic(
        module.programPath,
        diagnostic(
          'TARGET_ADAPTER_UNAVAILABLE',
          `No installed target adapter recognizes ${module.target.targetFile}.`,
          undefined,
          {
            programFile: module.programPath,
            targetPath: module.target.targetFile,
          },
        ),
      );
    }
  }
  if (stack) {
    for (const module of modules) {
      if (
        module.ownership
        && !executionEnvironment(stack, module.environment)
      ) {
        addArchitectureDiagnostic(
          module.programPath,
          diagnostic(
            'REALIZATION_ENVIRONMENT_MISSING',
            `Realization refers to undeclared execution environment ${module.environment}.`,
            undefined,
            {
              programFile: module.programPath,
              environment: module.environment,
            },
          ),
        );
      }
      for (const use of module.parsed.uses) {
        const provided = analysis.providers.get(use.provider);
        const provider = provided?.module;
        if (
          !module.ownership
          || !provider?.ownership
          || provider.programPath === 'genesis/types.md'
        ) continue;
        try {
          const dependency = assertEnvironmentDependency(
            stack,
            module.environment,
            provider.environment,
          );
          if (dependency.mode === 'transport') {
            const matches = matchingTransportBoundaryEvidence({
              consumer: module.ownership,
              consumerSymbol: use.symbol,
              provider: provider.ownership,
              providerSymbol: provided.provide.name,
            });
            if (matches.length !== 1) {
              addArchitectureDiagnostic(
                module.programPath,
                diagnostic(
                  'TRANSPORT_BINDING_MISSING',
                  `Cross-environment Use ${use.symbol} has no unique reviewed transport binding.`,
                  use.source?.line,
                  {
                    consumer: module.programPath,
                    consumerEnvironment: module.environment,
                    provider: provider.programPath,
                    providerEnvironment: provider.environment,
                    symbol: use.symbol,
                    providerSymbol: provided.provide.name,
                    matches: matches.map((match) => match.resource),
                  },
                ),
              );
            }
          }
        } catch (error) {
          addArchitectureDiagnostic(
            module.programPath,
            diagnostic(
              error.code || 'IMPOSSIBLE_ENVIRONMENT_DEPENDENCY',
              error.message,
              use.source?.line,
              {
                ...error.details,
                symbol: use.symbol,
                provider: use.provider,
              },
            ),
          );
        }
      }
    }
  }
  const program = modules.every((module) => (
    analysis.diagnosticsByPath.get(module.programPath).length === 0
  )) ? 'ok' : 'invalid';
  const unboundModules = modules
    .filter((module) => (
      isOrdinaryProgramModulePath(module.programPath)
      && !module.ownership
      && !module.target.targetFile
    ))
    .map((module) => module.programPath)
    .sort();
  const architectureInvalid = [...architectureDiagnostics.values()]
    .some((entries) => entries.length > 0);
  const incompleteCodes = new Set([
    'OWNERSHIP_MANIFEST_MISSING',
    'REALIZATION_MISSING',
    'STACK_REQUIRED',
  ]);
  const realizationMetadataInvalid = (
    project.ownership.diagnostics.some((entry) => !incompleteCodes.has(entry.code))
    || stackDiagnostics.some((entry) => !incompleteCodes.has(entry.code))
    || substrateDiagnostics.some((entry) => !incompleteCodes.has(entry.code))
    || architectureInvalid
  );
  const hasRealizableModules = modules.some((module) => (
    isOrdinaryProgramModulePath(module.programPath)
  ));
  const missingRealizationMetadata = modules.some((module) => (
    isOrdinaryProgramModulePath(module.programPath) && !module.ownership
  ));
  const missingRequiredStack = stackDiagnostics.some((entry) => (
    entry.code === 'STACK_REQUIRED'
  ));
  const missingSubstrateAuthority = substrate?.selection !== null
    && substrate?.manifest === null
    && realizedModules.length > 0;
  const realization = realizationMetadataInvalid
    ? 'invalid'
    : (
      unboundModules.length > 0
      || missingRealizationMetadata
      || (hasRealizableModules && !stack)
      || missingRequiredStack
      || missingSubstrateAuthority
    )
      ? 'incomplete'
      : 'complete';
  const generatedStateValid = program === 'ok'
    && !realizationMetadataInvalid
    && programReceipt.valid
    && programReceipt.catalogCurrent !== false;
  const updateGeneratedState = writeProjections && generatedStateValid;
  const staleGeneratedPaths = [];
  if (
    stack
    && (
      stack.format !== 'ledger'
      || stack.catalogResolved !== true
      || stackKnowledge !== null
    )
  ) {
    stackProjection = await stackProjectionStatus(absoluteRoot, stack, {
      knowledge: stackKnowledge,
      write: updateGeneratedState,
    });
  } else if (stack) {
    stackProjection = {
      projectionPath: STACK_PROJECTION_PATH,
      projectionCurrent: false,
      projectionUpdated: false,
    };
  } else {
    const state = await pathState(path.join(absoluteRoot, STACK_PROJECTION_PATH));
    if (state.exists) {
      await ensureNoSymlink(absoluteRoot, STACK_PROJECTION_PATH);
      const info = await lstat(path.join(absoluteRoot, STACK_PROJECTION_PATH));
      if (info.isFile()) {
        if (updateGeneratedState) {
          await rm(path.join(absoluteRoot, STACK_PROJECTION_PATH));
        }
        staleGeneratedPaths.push(STACK_PROJECTION_PATH);
      }
    }
  }
  if (realizedModules.length > 0 && !realizationMetadataInvalid) {
    realizationIndex = await realizationIndexStatus(absoluteRoot, realizedModules, {
      write: updateGeneratedState,
    });
  } else if (realizedModules.length === 0) {
    const state = await pathState(path.join(absoluteRoot, REALIZATION_INDEX_PATH));
    if (state.exists) {
      await ensureNoSymlink(absoluteRoot, REALIZATION_INDEX_PATH);
      const info = await lstat(path.join(absoluteRoot, REALIZATION_INDEX_PATH));
      if (info.isFile()) {
        if (updateGeneratedState) {
          await rm(path.join(absoluteRoot, REALIZATION_INDEX_PATH));
        }
        staleGeneratedPaths.push(REALIZATION_INDEX_PATH);
      }
    }
  }
  const files = [];
  for (const module of modules) {
    const projectionState = await projectionStatus(absoluteRoot, module, {
      write: updateGeneratedState,
    });
    const provides = module.projection.provides.map((provide) => {
      const analyzed = analysis.providers.get(provide.id);
      return {
        ...provide,
        productionConsumers: analyzed?.productionConsumers || [],
        testConsumers: analyzed?.testConsumers || [],
        externallyInvoked: analyzed?.externallyInvoked || false,
      };
    });
    files.push({
      programPath: module.programPath,
      diagnostics: [
        ...analysis.diagnosticsByPath.get(module.programPath),
        ...(project.ownership.diagnosticsByProgram.get(module.programPath) || []),
        ...(architectureDiagnostics.get(module.programPath) || []),
      ],
      ...projectionState,
      bindingPath: module.ownershipPath,
      binding: module.ownership,
      uses: module.projection.uses,
      typeReferences: module.projection.typeReferences,
      defaultReferences: module.projection.defaultReferences || [],
      provides,
    });
  }
  const orphanedProjectionPaths = await orphanedProjectionStatus(
    absoluteRoot,
    new Set(modules.map((module) => module.programPath)),
    { remove: updateGeneratedState },
  );
  const generatedProjectionPaths = [
    ...staleGeneratedPaths,
    ...orphanedProjectionPaths,
  ].sort();
  return {
    status: (
      program === 'ok'
      && !realizationMetadataInvalid
      && programReceipt.valid
      && programReceipt.catalogCurrent !== false
      && (!requireRealized || realization === 'complete')
    ) ? 'ok' : 'invalid',
    program,
    machine: realization,
    unboundModules,
    programReceipt,
    stack: stack
      ? {
        path: stack.path,
        format: stack.format,
        providedHash: stack.providedHash,
        sourceHash: stack.sourceHash,
        contextHash: stack.contextHash,
        contextFiles: stack.contextFiles.map((file) => ({
          label: file.label,
          path: file.path,
          sourceHash: file.sourceHash,
        })),
        commands: stack.commands.map(({ kind, label, argv }) => ({
          kind,
          label,
          argv,
        })),
        capabilities: stack.capabilities.map((capability) => ({
          id: capability.id,
          kind: capability.kind,
          subject: capability.subject,
          version: capability.version,
          source: capability.source,
        })),
        ...stackProjection,
      }
      : null,
    substrate: substrate === null
      ? null
      : {
        strategy: substrate.selection?.strategy || null,
        component: substrate.selection?.component || null,
        manifestPath: substrate.manifest?.path || null,
        inventoryHash: substrate.inventory?.inventoryHash || null,
        migrationRequired: missingSubstrateAuthority,
      },
    files,
    bindingIndex: realizationIndex,
    diagnostics: [
      ...programReceipt.diagnostics,
      ...stackDiagnostics,
      ...substrateDiagnostics,
      ...project.ownership.diagnostics.filter((entry) => (
        !files.some((file) => file.diagnostics.includes(entry))
      )),
    ],
    removedProjectionPaths: updateGeneratedState ? generatedProjectionPaths : [],
    orphanedProjectionPaths: updateGeneratedState ? [] : generatedProjectionPaths,
  };
}
