import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const assets = {
  start: new URL('prompts/start.txt', root),
  adopt: new URL('prompts/adopt.txt', root),
  work: new URL('prompts/work.txt', root),
  describe: new URL('prompts/describe.txt', root),
  reconcile: new URL('prompts/reconcile.txt', root),
  deslop: new URL('prompts/deslop.txt', root),
  finalSummary: new URL('prompts/final-summary.txt', root),
  program: new URL('prompts/program.txt', root),
  blueprint: new URL('prompts/blueprint.txt', root),
  review: new URL('prompts/review.txt', root),
};

export async function readInstalledAsset(name) {
  const location = assets[name];
  if (!location) throw new TypeError(`Unknown Genesis asset: ${name}.`);
  return readFile(location, 'utf8');
}
