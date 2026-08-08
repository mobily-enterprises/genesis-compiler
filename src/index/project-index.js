import { analyzeProgramGraph, readProgramGraph } from './graph.js';
import { ownershipPathFor, readOwnershipIndex } from './ownership.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import { realizedModuleTarget } from './realization.js';
import { buildProjection } from './projection.js';

export async function readSemanticProjectIndex(projectRoot) {
  const modules = await readProgramGraph(projectRoot);
  const program = await analyzeProgramGraph(projectRoot, modules, {
    realizationEvidence: false,
  });
  return { modules, program };
}

export async function readProjectIndex(projectRoot, options = {}) {
  const modules = await readProgramGraph(projectRoot);
  const ownership = await readOwnershipIndex(projectRoot, modules, options);
  const realizedModules = modules.map((module) => {
    const realization = ownership.manifests.get(module.programPath)?.value || null;
    return {
      ...module,
      environment: realization?.environment || 'project',
      ownership: realization,
      ownershipPath: isOrdinaryProgramModulePath(module.programPath)
        ? ownershipPathFor(module.programPath)
        : null,
      projection: buildProjection({
        parsedProgram: module.parsed,
        programPath: module.programPath,
        programSource: module.source,
        realization,
      }),
      target: realizedModuleTarget(module, realization),
    };
  });
  const externalProgramPaths = realizedModules
    .filter((module) => (
      ownership.manifests.get(module.programPath)?.value.boundary === 'external'
    ))
    .map((module) => module.programPath);
  const program = await analyzeProgramGraph(projectRoot, realizedModules, {
    externalProgramPaths,
  });
  return {
    modules: realizedModules,
    ownership,
    program,
  };
}
