import { analyzeProgramGraph, readProgramGraph } from './graph.js';
import { ownershipPathFor, readOwnershipIndex } from './ownership.js';

export async function readProjectIndex(projectRoot) {
  const modules = await readProgramGraph(projectRoot);
  const ownership = await readOwnershipIndex(projectRoot, modules);
  const externalProgramPaths = modules
    .filter((module) => (
      ownership.manifests.get(module.programPath)?.value.boundary === 'external'
    ))
    .map((module) => module.programPath);
  const program = await analyzeProgramGraph(projectRoot, modules, {
    externalProgramPaths,
  });
  return {
    modules: modules.map((module) => ({
      ...module,
      ownership: ownership.manifests.get(module.programPath)?.value || null,
      ownershipPath: module.target.targetFile
        ? ownershipPathFor(module.programPath)
        : null,
    })),
    ownership,
    program,
  };
}
