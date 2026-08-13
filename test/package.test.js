import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import * as api from '../src/index.js';
import descriptor from '../package.descriptor.mjs';

test('public surface is the small companion API', () => {
  assert.deepEqual(Object.keys(api).sort(), [
    'addStack',
    'check',
    'createProjectAppServerRunner',
    'initializeBlueprint',
    'inspectProjectActiveRun',
    'interruptProjectActiveRun',
    'listStackPieces',
    'realizeProject',
    'refreshProgram',
    'swayProjectActiveRun',
  ]);
});

test('package no longer ships compiler dependencies or old state stores', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(manifest.dependencies), ['@jskit-ai/agent-docs']);
  assert.equal(manifest.version, '0.2.0');
  assert.equal(descriptor.version, manifest.version);
  assert.equal(manifest.files.includes('.genesis/ownership'), false);
  assert.equal(manifest.files.includes('semantic-defaults'), false);
});
