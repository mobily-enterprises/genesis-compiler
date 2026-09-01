import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import * as api from '../src/index.js';

test('public surface is prompt generation plus deterministic project operations', () => {
  assert.deepEqual(Object.keys(api).sort(), [
    'GENESIS_CONTRACTS',
    'addStack',
    'adoptProject',
    'check',
    'generatePrompt',
    'getContext',
    'indexCodebase',
    'initialize',
    'inspectDerivedArtifacts',
    'inspectEngineering',
    'inspectEnvironment',
    'inspectStackSection',
    'installCodex',
    'listEngineeringProfiles',
    'listStackPieces',
    'migrate',
    'setEngineeringProfile',
    'verify',
  ]);
});

test('package manifest publishes prompts, skills, and the shared structural index engine', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.dependencies['@ast-grep/napi'], '^0.45.1');
  assert.equal(Object.keys(manifest.dependencies).filter((name) => name.startsWith('@ast-grep/lang-')).length, 11);
  assert.equal(manifest.version, '1.2.29');
  assert.equal(Object.keys(manifest.dependencies).some((name) => name.startsWith('@jskit-ai/')), false);
  assert.equal(Object.hasOwn(manifest, 'jskit'), false);
  assert.equal(manifest.files.includes('package.descriptor.mjs'), false);
  assert.equal(manifest.files.includes('.agents/plugins/marketplace.json'), true);
  assert.equal(manifest.files.includes('plugins/genesis'), true);
  assert.equal(manifest.files.includes('plugins/opencode'), true);
  assert.equal(manifest.files.includes('profiles'), true);
  assert.equal(manifest.files.includes('skills'), true);
  assert.equal(manifest.files.includes('stacks/pieces'), false);
  assert.equal(manifest.files.includes('docs/preview-identity-command.md'), false);
  assert.deepEqual(manifest.files.filter((entry) => entry.startsWith('prompts/')).sort(), [
    'prompts/adopt.txt',
    'prompts/blueprint.txt',
    'prompts/describe.txt',
    'prompts/deslop.txt',
    'prompts/program.txt',
    'prompts/review.txt',
    'prompts/start-existing-uninitialized.txt',
    'prompts/start-existing.txt',
    'prompts/start-new.txt',
    'prompts/start.txt',
    'prompts/work.txt',
  ]);
});
