import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const packageRoot = new URL('../../', import.meta.url);

export const assetUrls = {
  blueprintReconciler: new URL('prompts/blueprint-reconciler.txt', packageRoot),
  programAuthor: new URL('prompts/program-author.txt', packageRoot),
  realizationBuilder: new URL('prompts/realization-builder.txt', packageRoot),
  agent: new URL('prompts/agent.txt', packageRoot),
  conversionPlanner: new URL('prompts/conversion-planner.txt', packageRoot),
  conversionProgram: new URL('prompts/conversion-program.txt', packageRoot),
  conversionImplementation: new URL('prompts/conversion-implementation.txt', packageRoot),
  atomic: new URL('prompts/atomic-base.txt', packageRoot),
  javascript: new URL('prompts/javascript.txt', packageRoot),
  python: new URL('prompts/python.txt', packageRoot),
  html: new URL('prompts/html.txt', packageRoot),
  vue: new URL('prompts/vue.txt', packageRoot),
  schema: new URL('schemas/synchronizer-result.schema.json', packageRoot),
  semanticDefaultCatalog: new URL('semantic-defaults/catalog.v1.json', packageRoot),
  semanticDefaultCatalogSchema: new URL('schemas/semantic-default-catalog.schema.json', packageRoot),
  programReceiptSchema: new URL('schemas/program-receipt.schema.json', packageRoot),
  programProposalSchema: new URL('schemas/program-proposal.schema.json', packageRoot),
  blueprintProposalSchema: new URL('schemas/blueprint-proposal.schema.json', packageRoot),
  realizationProposalSchema: new URL('schemas/realization-proposal.schema.json', packageRoot),
  boundaryHarnessSchema: new URL('schemas/boundary-harness.schema.json', packageRoot),
  substrateSchema: new URL('schemas/substrate.schema.json', packageRoot),
  nodejsStackPiece: new URL('stacks/pieces/nodejs.md', packageRoot),
  mysqlStackPiece: new URL('stacks/pieces/mysql.md', packageRoot),
  jskitStackPiece: new URL('stacks/pieces/jskit.md', packageRoot),
  jskitMysqlStackPiece: new URL('stacks/pieces/jskit-mysql.md', packageRoot),
  nodejsAgentSkill: new URL('skills/nodejs/SKILL.md', packageRoot),
  nodejsAgentMetadata: new URL('skills/nodejs/agents/openai.yaml', packageRoot),
  nodejsTechnologyProfile: new URL('technology-profiles/nodejs.md', packageRoot),
  jskitTechnologyProfile: new URL('technology-profiles/jskit.md', packageRoot),
};

export function installedAssetPath(name) {
  return fileURLToPath(assetUrls[name]);
}

export async function readInstalledAsset(name) {
  return readFile(assetUrls[name], 'utf8');
}

export async function readCompilerAssets() {
  const [
    atomic,
    javascript,
    python,
    html,
    vue,
    schema,
    semanticDefaultCatalog,
    semanticDefaultCatalogSchema,
  ] = await Promise.all([
    readInstalledAsset('atomic'),
    readInstalledAsset('javascript'),
    readInstalledAsset('python'),
    readInstalledAsset('html'),
    readInstalledAsset('vue'),
    readInstalledAsset('schema'),
    readInstalledAsset('semanticDefaultCatalog'),
    readInstalledAsset('semanticDefaultCatalogSchema'),
  ]);
  return {
    atomic,
    javascript,
    python,
    html,
    vue,
    schema,
    semanticDefaultCatalog,
    semanticDefaultCatalogSchema,
  };
}
