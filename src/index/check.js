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
import { asDiagnostic } from './errors.js';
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

async function projectionStatus(projectRoot, module) {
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
  if (!current) await writeAtomically(projectRoot, projectionPath, expected);
  return {
    projectionPath,
    projectionCurrent: current,
    projectionUpdated: !current,
  };
}

async function stackProjectionStatus(projectRoot, stack) {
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
  if (!current) {
    await writeAtomically(projectRoot, STACK_PROJECTION_PATH, expected);
  }
  return {
    projectionPath: STACK_PROJECTION_PATH,
    projectionCurrent: current,
    projectionUpdated: !current,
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

export async function prepareModuleProjection(projectRoot, sourceRoot, programPath) {
  const source = (
    await readRegularFileInside(sourceRoot, programPath)
  ).toString('utf8');
  const { parseProgramSource } = await import('./parser.js');
  const { buildProjection } = await import('./projection.js');
  const parsed = parseProgramSource(source, { programPath });
  const projection = buildProjection({ parsedProgram: parsed, programPath, programSource: source });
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

async function removeOrphanedProjections(projectRoot, programPaths) {
  const removed = [];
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
    await rm(absolute);
    removed.push(entry.path);
  }
  return removed.sort();
}

export async function checkProgramTree({ projectRoot }) {
  const absoluteRoot = path.resolve(projectRoot);
  let stack = null;
  let stackProjection = null;
  const stackDiagnostics = [];
  try {
    stack = await readTechnologyStack(absoluteRoot);
    stackProjection = await stackProjectionStatus(absoluteRoot, stack);
  } catch (error) {
    stackDiagnostics.push(asDiagnostic(error));
  }
  const project = await readProjectIndex(absoluteRoot);
  const { modules } = project;
  const analysis = project.program;
  const files = [];
  for (const module of modules) {
    const projectionState = await projectionStatus(absoluteRoot, module);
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
      ],
      ...projectionState,
      ownershipPath: module.ownershipPath,
      ownership: module.ownership,
      uses: module.projection.uses,
      typeReferences: module.projection.typeReferences,
      provides,
    });
  }
  const removedProjectionPaths = await removeOrphanedProjections(
    absoluteRoot,
    new Set(modules.map((module) => module.programPath)),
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
    diagnostics: [
      ...stackDiagnostics,
      ...project.ownership.diagnostics.filter((entry) => (
        !files.some((file) => file.diagnostics.includes(entry))
      )),
    ],
    removedProjectionPaths,
  };
}
