import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

// Dependencies Genesis runs on project-controlled input stay outside the ranges of the advisories found against them.
// minimatch matches the workspace patterns a project's package.json declares: GHSA-g3hv-75wg-m249 (denial of service
// through globparts amplification, >=7.0.0 <11.0.1) and GHSA-c859-jr93-m5j4 (escape(), >=7.4.0 <=11.0.7).

const require = createRequire(import.meta.url);
const version = async (name) => JSON.parse(await readFile(require.resolve(`${name}/package.json`), 'utf8')).version;
const parts = (text) => text.split('.').map(Number);
const below = (text, limit) => {
  const [a, b] = [parts(text), parts(limit)];
  for (let index = 0; index < 3; index += 1) if (a[index] !== b[index]) return a[index] < b[index];
  return false;
};

test('minimatch, which matches a project\'s workspace patterns, is past its advisories', async () => {
  const installed = await version('minimatch');
  assert.ok(!below(installed, '11.0.8'), `minimatch ${installed} is within GHSA-g3hv-75wg-m249 or GHSA-c859-jr93-m5j4; use 11.0.8 or later`);
  const declared = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).dependencies.minimatch;
  assert.ok(!below(declared.replace(/^[^\d]*/u, ''), '11.0.8'), `package.json declares minimatch ${declared}`);
});
