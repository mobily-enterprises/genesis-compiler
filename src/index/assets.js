import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const packageRoot = new URL('../../', import.meta.url);

export const assetUrls = {
  programAuthor: new URL('prompts/program-author.txt', packageRoot),
  agent: new URL('prompts/agent.txt', packageRoot),
  initializer: new URL('prompts/init.txt', packageRoot),
  initializationReviewer: new URL('prompts/init-review.txt', packageRoot),
  stackSelector: new URL('prompts/stack-selector.txt', packageRoot),
  stackResolver: new URL('prompts/stack-resolver.txt', packageRoot),
  stackSeeder: new URL('prompts/stack-seeder.txt', packageRoot),
  conversionPlanner: new URL('prompts/conversion-planner.txt', packageRoot),
  conversionProgram: new URL('prompts/conversion-program.txt', packageRoot),
  conversionImplementation: new URL('prompts/conversion-implementation.txt', packageRoot),
  atomic: new URL('prompts/atomic-base.txt', packageRoot),
  javascript: new URL('prompts/javascript.txt', packageRoot),
  python: new URL('prompts/python.txt', packageRoot),
  html: new URL('prompts/html.txt', packageRoot),
  vue: new URL('prompts/vue.txt', packageRoot),
  schema: new URL('schemas/synchronizer-result.schema.json', packageRoot),
  nodejsStackPiece: new URL('stacks/pieces/nodejs.md', packageRoot),
  mysqlStackPiece: new URL('stacks/pieces/mysql.md', packageRoot),
  jskitStackPiece: new URL('stacks/pieces/jskit.md', packageRoot),
  jskitMysqlStackPiece: new URL('stacks/pieces/jskit-mysql.md', packageRoot),
};

export function installedAssetPath(name) {
  return fileURLToPath(assetUrls[name]);
}

export async function readInstalledAsset(name) {
  return readFile(assetUrls[name], 'utf8');
}

export async function readCompilerAssets() {
  const [atomic, javascript, python, html, vue, schema] = await Promise.all([
    readInstalledAsset('atomic'),
    readInstalledAsset('javascript'),
    readInstalledAsset('python'),
    readInstalledAsset('html'),
    readInstalledAsset('vue'),
    readInstalledAsset('schema'),
  ]);
  return { atomic, javascript, python, html, vue, schema };
}
