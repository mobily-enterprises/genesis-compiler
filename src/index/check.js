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

import { readProjectIndex } from './project-index.js';
import { asDiagnostic, diagnostic } from './errors.js';
import {
  assertEnvironmentDependency,
  executionEnvironment,
} from './execution-environments.js';
import {
  buildRealizationIndex,
  REALIZATION_INDEX_PATH,
} from './realization.js';
import { matchingTransportBoundaryEvidence } from './ownership.js';
import {
  buildStackProjection,
  readTechnologyStack,
  STACK_PROJECTION_PATH,
} from './stack.js';
import {
  ensureNoSymlink,
  exists,
  listRegularFiles,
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

async function stackProjectionStatus(projectRoot, stack, { write = true } = {}) {
  await ensureNoSymlink(projectRoot, STACK_PROJECTION_PATH);
  const expected = stableJson(buildStackProjection(stack));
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
    if (programPaths.has(programPath)) continue;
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

export async function checkProgramTree({
  projectRoot,
  ignoredPaths = new Set(),
  writeProjections = true,
}) {
  const absoluteRoot = path.resolve(projectRoot);
  let stack = null;
  let stackProjection = null;
  const stackDiagnostics = [];
  try {
    stack = await readTechnologyStack(absoluteRoot);
    stackProjection = await stackProjectionStatus(absoluteRoot, stack, {
      write: writeProjections,
    });
  } catch (error) {
    stackDiagnostics.push(asDiagnostic(error));
  }
  const project = await readProjectIndex(absoluteRoot, { ignoredPaths });
  const { modules } = project;
  const realizationIndex = await realizationIndexStatus(absoluteRoot, modules, {
    write: writeProjections,
  });
  const analysis = project.program;
  const architectureDiagnostics = new Map();
  const addArchitectureDiagnostic = (programPath, value) => {
    if (!architectureDiagnostics.has(programPath)) {
      architectureDiagnostics.set(programPath, []);
    }
    architectureDiagnostics.get(programPath).push(value);
  };
  if (stack) {
    for (const module of modules) {
      if (
        module.programPath !== 'genesis/types.md'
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
      for (const use of module.parsed.uses) {
        const provided = analysis.providers.get(use.provider);
        const provider = provided?.module;
        if (!provider || provider.programPath === 'genesis/types.md') continue;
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
  const files = [];
  for (const module of modules) {
    const projectionState = await projectionStatus(absoluteRoot, module, {
      write: writeProjections,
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
      ownershipPath: module.ownershipPath,
      ownership: module.ownership,
      uses: module.projection.uses,
      typeReferences: module.projection.typeReferences,
      provides,
    });
  }
  const orphanedProjectionPaths = await orphanedProjectionStatus(
    absoluteRoot,
    new Set(modules.map((module) => module.programPath)),
    { remove: writeProjections },
  );
  return {
    status: (
      files.every((file) => file.diagnostics.length === 0)
      && project.ownership.diagnostics.length === 0
      && stackDiagnostics.length === 0
    ) ? 'ok' : 'invalid',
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
        ...stackProjection,
      }
      : null,
    files,
    realizationIndex,
    diagnostics: [
      ...stackDiagnostics,
      ...project.ownership.diagnostics.filter((entry) => (
        !files.some((file) => file.diagnostics.includes(entry))
      )),
    ],
    removedProjectionPaths: writeProjections ? orphanedProjectionPaths : [],
    orphanedProjectionPaths: writeProjections ? [] : orphanedProjectionPaths,
  };
}
