import { analyzeProgramGraph, readProgramGraph } from './graph.js';
import { ownershipPathFor, readOwnershipIndex } from './ownership.js';

export async function readProjectIndex(projectRoot) {
  const modules = await readProgramGraph(projectRoot);
  const [program, ownership] = await Promise.all([
    analyzeProgramGraph(projectRoot, modules),
    readOwnershipIndex(projectRoot, modules),
  ]);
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
