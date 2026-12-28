import { readFile } from 'node:fs/promises';

import { MASTER_PASS, PASSES } from './passes.js';

const root = new URL('../../', import.meta.url);
const assets = {
  start: new URL('prompts/start.txt', root),
  'start-new': new URL('prompts/start-new.txt', root),
  'start-existing': new URL('prompts/start-existing.txt', root),
  'start-existing-uninitialized': new URL('prompts/start-existing-uninitialized.txt', root),
  adopt: new URL('prompts/adopt.txt', root),
  work: new URL('prompts/work.txt', root),
  describe: new URL('prompts/describe.txt', root),
  ...Object.fromEntries(PASSES.map(({ task }) => [task, new URL(`prompts/${task}.txt`, root)])),
  [MASTER_PASS.task]: new URL('prompts/master-pass.txt', root),
  'pass-report': new URL('prompts/pass-report.txt', root),
  'pass-ledger': new URL('prompts/pass-ledger.txt', root),
  'pass-review': new URL('prompts/pass-review.txt', root),
  'pass-screenshots': new URL('prompts/pass-screenshots.txt', root),
  program: new URL('prompts/program.txt', root),
  blueprint: new URL('prompts/blueprint.txt', root),
  review: new URL('prompts/review.txt', root),
};

export async function readInstalledAsset(name) {
  // Own names only: an inherited one, such as toString, is no asset.
  const location = Object.hasOwn(assets, name) ? assets[name] : null;
  if (!location) throw new TypeError(`Unknown Genesis asset: ${name}.`);
  return readFile(location, 'utf8');
}
