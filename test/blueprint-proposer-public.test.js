import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { installedAssetPath } from '../src/index/assets.js';
import {
  BLUEPRINT_PROPOSAL_MAX_BYTES,
  BLUEPRINT_PROPOSAL_MAX_TURNS,
  inspectBlueprintProposalInput,
  proposeBlueprint,
  validateBlueprintProposal,
} from '../src/index/blueprint-proposer.js';
import { readBlueprint } from '../src/index/blueprint.js';
import { buildCodexResponseFormatSchema } from '../src/index/codex-response-schema.js';
import {
  DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
  DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
} from '../src/index/direct-codex-role.js';
import { readProgramGraph } from '../src/index/graph.js';
import { buildProgramReceipt } from '../src/index/program-receipt.js';
import { loadSemanticDefaultCatalog } from '../src/index/semantic-default-catalog.js';
import { stableJson } from '../src/index/utils.js';

const ACCEPTED_BLUEPRINT = `# Blueprint

BLUEPRINT_LOSER_SENTINEL: greet a named person.
`;

const ACCEPTED_PROGRAM = `# Greeting service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`greet()\`

#### Parameters

* \`name\`: the recipient name as text

#### What it does

It returns Hello followed by \`name\`.

#### Returns

The greeting text.
`;

const WINNING_PROGRAM = ACCEPTED_PROGRAM.replace('Hello', 'Welcome');
const PROPOSED_BLUEPRINT = `# Blueprint

The application welcomes a named person and returns the resulting greeting text.
`;

async function put(root, relative, source) {
  const absolute = path.join(root, ...relative.split('/'));
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, source);
}

async function fixture(t) {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-blueprint-proposer-'));
  const privateRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-blueprint-private-'));
  t.after(() => Promise.all([
    fs.rm(projectRoot, { recursive: true, force: true }),
    fs.rm(privateRoot, { recursive: true, force: true }),
  ]));
  await Promise.all([
    put(projectRoot, 'genesis/blueprint.md', ACCEPTED_BLUEPRINT),
    put(projectRoot, 'genesis/greeting.md', ACCEPTED_PROGRAM),
    put(projectRoot, 'genesis/stack.md', '# Stack\n\nSTACK_SENTINEL\n'),
    put(projectRoot, 'src/greeting.js', 'export const MACHINE_SOURCE_SENTINEL = true;\n'),
    put(projectRoot, '.genesis/ownership/greeting.md.json', 'OWNERSHIP_SENTINEL\n'),
  ]);
  const [blueprint, modules, catalog] = await Promise.all([
    readBlueprint(projectRoot, { required: true, requireDescription: true }),
    readProgramGraph(projectRoot),
    loadSemanticDefaultCatalog(installedAssetPath('semanticDefaultCatalog')),
  ]);
  await put(projectRoot, '.genesis/program.json', stableJson(buildProgramReceipt({
    blueprint,
    modules,
    semanticDefaultCatalog: catalog,
  })));
  await put(projectRoot, 'genesis/greeting.md', WINNING_PROGRAM);
  return { privateRoot, projectRoot };
}

function withSession(value, sessionId = 'blueprint-reconciler-session', counts = {}) {
  Object.defineProperty(value, 'runner', {
    configurable: false,
    enumerable: false,
    writable: false,
    value: Object.freeze({ sessionId, ...counts }),
  });
  return value;
}

test('the full-Blueprint schema and validator enforce one bounded complete document', async () => {
  const schema = JSON.parse(await fs.readFile(
    new URL('../schemas/blueprint-proposal.schema.json', import.meta.url),
    'utf8',
  ));
  assert.deepEqual(schema.required, ['schemaVersion', 'source']);
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.source.maxLength, BLUEPRINT_PROPOSAL_MAX_BYTES);
  const response = buildCodexResponseFormatSchema(schema, 'Blueprint proposal');
  assert.deepEqual(response.required, ['schemaVersion', 'source']);

  const valid = validateBlueprintProposal({
    schemaVersion: 1,
    source: PROPOSED_BLUEPRINT,
  });
  assert.equal(valid.source, PROPOSED_BLUEPRINT);
  assert.match(valid.proposalHash, /^sha256:[0-9a-f]{64}$/u);
  for (const invalid of [
    { schemaVersion: 1, source: '# Blueprint\n\n' },
    { schemaVersion: 2, source: PROPOSED_BLUEPRINT },
    { schemaVersion: 1, source: PROPOSED_BLUEPRINT, merge: true },
    { schemaVersion: 1, source: `# Product\n\nWrong title.\n` },
  ]) {
    assert.throws(
      () => validateBlueprintProposal(invalid),
      (error) => error.code === 'BLUEPRINT_PROPOSAL_INVALID',
    );
  }
});

test('Program-winner inspection and proposal exclude Blueprint, Machine, Stack, and ownership content', async (t) => {
  const { privateRoot, projectRoot } = await fixture(t);
  const inspected = await inspectBlueprintProposalInput({ projectRoot });
  assert.equal(inspected.inputs.receipt.status, 'program-stale');
  assert.equal(inspected.inputs.programFiles[0].source, WINNING_PROGRAM);
  assert.equal(Object.hasOwn(inspected.inputs.blueprint, 'source'), false);
  assert.deepEqual(inspected.assets.map(({ id }) => id), [
    'blueprint-reconciler',
    'blueprint-proposal-schema',
    'semantic-default-catalog',
  ]);

  const requests = [];
  const result = await proposeBlueprint({
    projectRoot,
    privateRoot,
    expectedInputHash: inspected.inputHash,
    runner: async (request) => {
      requests.push(request);
      return withSession({ schemaVersion: 1, source: PROPOSED_BLUEPRINT });
    },
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 1);
  assert.equal(result.source, PROPOSED_BLUEPRINT);
  assert.equal(requests[0].mode, 'RECONCILE_BLUEPRINT_FROM_PROGRAM');
  assert.equal(
    requests[0].availableBounds.jsonlBytes,
    DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
  );
  assert.equal(
    requests[0].availableBounds.modelMilliseconds <= DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
    true,
  );
  assert.equal(requests[0].availableBounds.modelMilliseconds > 0, true);
  assert.deepEqual(requests[0].allowedOutputPaths, ['output/blueprint-proposal.json']);
  assert.match(requests[0].prompt, /Welcome/u);
  assert.match(requests[0].prompt, /do not transcribe or paraphrase it provision by provision/u);
  assert.match(requests[0].prompt, /substantially smaller and less detailed than the Program/u);
  assert.match(requests[0].prompt, /English product description, never a technical specification/u);
  assert.match(requests[0].prompt, /rather than prescribing\s+an architecture that resembles the current Program/u);
  assert.match(requests[0].prompt, /exact API or function names/u);
  assert.match(requests[0].prompt, /only the current implementation could be reconstructed/u);
  for (const sentinel of [
    'BLUEPRINT_LOSER_SENTINEL',
    'STACK_SENTINEL',
    'MACHINE_SOURCE_SENTINEL',
    'OWNERSHIP_SENTINEL',
  ]) assert.doesNotMatch(requests[0].prompt, new RegExp(sentinel, 'u'));
  assert.deepEqual(await fs.readdir(privateRoot), []);
  assert.equal(
    await fs.readFile(path.join(projectRoot, 'genesis/blueprint.md'), 'utf8'),
    ACCEPTED_BLUEPRINT,
  );
});

test('deterministic Blueprint repair stays bounded in one session', async (t) => {
  const { privateRoot, projectRoot } = await fixture(t);
  const requests = [];
  const result = await proposeBlueprint({
    projectRoot,
    privateRoot,
    runner: async (request) => {
      requests.push(request);
      return withSession(
        {
          schemaVersion: 1,
          source: requests.length === 1 ? '# Blueprint\n\n' : PROPOSED_BLUEPRINT,
        },
        'blueprint-reconciler-session',
        requests.length === 1 ? { jsonlBytes: 100 } : {},
      );
    },
  });
  assert.equal(result.status, 'ready');
  assert.equal(result.attempts, 2);
  assert.equal(requests[0].sessionId, null);
  assert.equal(requests[1].sessionId, 'blueprint-reconciler-session');
  assert.equal(
    requests[1].availableBounds.jsonlBytes,
    DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
  );
  assert.equal(
    requests[1].availableBounds.modelMilliseconds,
    DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
  );
  assert.match(requests[1].prompt, /DETERMINISTIC DIAGNOSTICS/u);
  assert.match(requests[1].prompt, /not a patch or provision-by-provision Program restatement/u);
  assert.equal(requests.length <= BLUEPRINT_PROPOSAL_MAX_TURNS, true);
});
