import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import * as api from '../src/index.js';
import descriptor from '../package.descriptor.mjs';

test('public surface is prompt generation plus deterministic project operations', () => {
  assert.deepEqual(Object.keys(api).sort(), [
    'addStack',
    'adoptProject',
    'check',
    'generatePrompt',
    'getContext',
    'initialize',
    'installCodex',
    'listStackPieces',
    'verify',
  ]);
});

test('package manifest keeps a narrow prompt and verification surface', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(manifest.dependencies), ['@jskit-ai/agent-docs']);
  assert.equal(manifest.version, '0.3.0');
  assert.equal(descriptor.version, manifest.version);
  assert.equal(manifest.files.includes('.agents/plugins/marketplace.json'), true);
  assert.equal(manifest.files.includes('plugins/genesis'), true);
  assert.deepEqual(manifest.files.filter((entry) => entry.startsWith('prompts/')).sort(), [
    'prompts/blueprint.txt',
    'prompts/describe.txt',
    'prompts/deslop.txt',
    'prompts/program.txt',
    'prompts/reconcile.txt',
    'prompts/review.txt',
    'prompts/work.txt',
  ]);
});
