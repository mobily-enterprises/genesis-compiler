import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const assets = Object.freeze({
  companionBuild: new URL('prompts/companion-build.txt', root),
  companionDeslop: new URL('prompts/companion-deslop.txt', root),
  companionProgram: new URL('prompts/companion-program.txt', root),
  companionResultSchema: new URL('schemas/companion-result.schema.json', root),
});

export async function readInstalledAsset(name) {
  const location = assets[name];
  if (!location) throw new TypeError(`Unknown Genesis asset: ${name}.`);
  return readFile(location, 'utf8');
}
