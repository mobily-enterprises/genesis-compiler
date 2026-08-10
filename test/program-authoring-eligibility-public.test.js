import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { installedAssetPath } from '../src/index/assets.js';
import { readProgramGraph } from '../src/index/graph.js';
import { inspectProgramAuthoringEligibility } from '../src/index/program-authoring-eligibility.js';
import { buildProgramReceipt } from '../src/index/program-receipt.js';
import { loadSemanticDefaultCatalog } from '../src/index/semantic-default-catalog.js';
import { readBlueprint } from '../src/index/blueprint.js';
import { stableJson } from '../src/index/utils.js';

const BLUEPRINT = '# Blueprint\n\nTrack books.\n';
const PROGRAM = `# Books page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`BooksPage\`

The browser invokes this page at \`/books\`.
`;

async function project(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-program-eligibility-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await put(root, 'genesis/blueprint.md', BLUEPRINT);
  return root;
}

async function put(root, relative, source) {
  const absolute = path.join(root, ...relative.split('/'));
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, source);
}

async function acceptProgram(root) {
  const [blueprint, modules, catalog] = await Promise.all([
    readBlueprint(root, { required: true, requireDescription: true }),
    readProgramGraph(root),
    loadSemanticDefaultCatalog(installedAssetPath('semanticDefaultCatalog')),
  ]);
  const receipt = buildProgramReceipt({
    blueprint,
    modules,
    semanticDefaultCatalog: catalog,
  });
  await put(root, '.genesis/program.json', stableJson(receipt));
  return receipt;
}

test('a Blueprint-only project is one stable initial Program proposal input', async (t) => {
  const root = await project(t);
  const before = await fs.readdir(root);
  const first = await inspectProgramAuthoringEligibility({ projectRoot: root });
  const second = await inspectProgramAuthoringEligibility({ projectRoot: root });

  assert.equal(first.status, 'eligible');
  assert.equal(first.mode, 'initial');
  assert.equal(first.eligible, true);
  assert.deepEqual(first.programFiles, []);
  assert.equal(first.runInputs.blueprint.source, BLUEPRINT);
  assert.deepEqual(first.runInputs.assets.map(({ id }) => id), [
    'program-author',
    'program-proposal-schema',
    'semantic-default-catalog',
  ]);
  assert.match(first.runInputs.inputHash, /^sha256:[0-9a-f]{64}$/u);
  assert.deepEqual(second, first);
  assert.equal(Object.isFrozen(first), true);
  assert.deepEqual(await fs.readdir(root), before);
  await assert.rejects(fs.access(path.join(root, '.genesis')), { code: 'ENOENT' });
});

test('an exact accepted Program is unchanged without preparing model inputs', async (t) => {
  const root = await project(t);
  await put(root, 'genesis/books.md', PROGRAM);
  await acceptProgram(root);
  await put(root, 'src/books.js', 'export const books = [];\n');

  const result = await inspectProgramAuthoringEligibility({ projectRoot: root });
  assert.equal(result.status, 'unchanged');
  assert.equal(result.mode, 'unchanged');
  assert.equal(result.eligible, false);
  assert.deepEqual(result.programFiles, ['genesis/books.md']);
  assert.equal(result.receipt.status, 'current');
  assert.equal(result.runInputs, null);
});

test('a changed living Blueprint is eligible to update an exact Program even after realization', async (t) => {
  const root = await project(t);
  await put(root, 'genesis/books.md', PROGRAM);
  await acceptProgram(root);
  await Promise.all([
    put(root, 'genesis/blueprint.md', BLUEPRINT.replace('Track books.', 'Track books and authors.')),
    put(root, 'src/books.js', 'export const books = [];\n'),
    put(root, '.genesis/ownership/books.md.json', '{}\n'),
  ]);

  const result = await inspectProgramAuthoringEligibility({ projectRoot: root });
  assert.equal(result.status, 'eligible');
  assert.equal(result.mode, 'update');
  assert.equal(result.receipt.status, 'blueprint-stale');
  assert.equal(result.receipt.programCurrent, true);
  assert.equal(result.receipt.catalogCurrent, true);
  assert.deepEqual(result.programFiles, ['genesis/books.md']);
  assert.equal(result.runInputs.programFiles[0].source, PROGRAM);
  assert.deepEqual(result.inventory.implementationSources, ['src/books.js']);
  assert.deepEqual(result.inventory.ownershipPaths, [
    '.genesis/ownership/books.md.json',
  ]);
});

test('living-Blueprint updates use one canonical ordering for punctuation-heavy Program paths', async (t) => {
  const root = await project(t);
  const variants = [
    ['genesis/a-b.md', 'DashPage', '/dash'],
    ['genesis/a.b.md', 'DotPage', '/dot'],
    ['genesis/a_b.md', 'UnderscorePage', '/underscore'],
  ];
  for (const [programPath, symbol, route] of variants) {
    await put(root, programPath, PROGRAM
      .replaceAll('BooksPage', symbol)
      .replaceAll('/books', route));
  }
  await acceptProgram(root);
  await put(root, 'genesis/blueprint.md', BLUEPRINT.replace('Track books.', 'Track books over time.'));

  const result = await inspectProgramAuthoringEligibility({ projectRoot: root });
  assert.equal(result.status, 'eligible');
  assert.equal(result.mode, 'update');
  assert.deepEqual(result.programFiles, variants.map(([programPath]) => programPath));
  assert.deepEqual(
    result.runInputs.programFiles.map(({ path: programPath }) => programPath),
    variants.map(([programPath]) => programPath),
  );
});

test('Program-without-receipt, implementation-first, and stale accepted Program fail closed', async (t) => {
  await t.test('Program without receipt', async (subtest) => {
    const root = await project(subtest);
    await put(root, 'genesis/books.md', PROGRAM);
    await assert.rejects(
      inspectProgramAuthoringEligibility({ projectRoot: root }),
      (error) => error.code === 'PROGRAM_RECEIPT_REQUIRED',
    );
  });

  await t.test('implementation first', async (subtest) => {
    const root = await project(subtest);
    await put(root, 'native/main.c', 'int main(void) { return 0; }\n');
    await assert.rejects(
      inspectProgramAuthoringEligibility({ projectRoot: root }),
      (error) => error.code === 'PROGRAM_AUTHORING_REQUIRES_CONVERSION'
        && error.details.implementationSources.includes('native/main.c'),
    );
  });

  await t.test('Program changed outside its receipt', async (subtest) => {
    const root = await project(subtest);
    await put(root, 'genesis/books.md', PROGRAM);
    await acceptProgram(root);
    await put(root, 'genesis/books.md', PROGRAM.replace('/books', '/library'));
    await assert.rejects(
      inspectProgramAuthoringEligibility({ projectRoot: root }),
      (error) => error.code === 'PROGRAM_AUTHORING_STATE_INVALID'
        && error.details.receipt.status === 'program-stale',
    );
  });

  await t.test('invalid receipt', async (subtest) => {
    const root = await project(subtest);
    await put(root, '.genesis/program.json', '{}\n');
    await assert.rejects(
      inspectProgramAuthoringEligibility({ projectRoot: root }),
      (error) => error.code === 'PROGRAM_AUTHORING_STATE_INVALID'
        && error.details.receipt.status === 'invalid',
    );
  });
});

test('only the explicit Blueprint-winner lifecycle may author through simultaneous divergence', async (t) => {
  const root = await project(t);
  await put(root, 'genesis/books.md', PROGRAM);
  await acceptProgram(root);
  await Promise.all([
    put(root, 'genesis/blueprint.md', BLUEPRINT.replace('Track books.', 'Track books and authors.')),
    put(root, 'genesis/books.md', PROGRAM.replace('/books', '/library')),
  ]);

  await assert.rejects(
    inspectProgramAuthoringEligibility({ projectRoot: root }),
    (error) => error.code === 'PROGRAM_AUTHORING_STATE_INVALID'
      && error.details.receipt.status === 'program-and-blueprint-stale',
  );
  const explicit = await inspectProgramAuthoringEligibility({
    authority: 'blueprint',
    projectRoot: root,
  });
  assert.equal(explicit.status, 'eligible');
  assert.equal(explicit.mode, 'update');
  assert.equal(explicit.authority, 'blueprint');
  assert.equal(explicit.receipt.status, 'program-and-blueprint-stale');
  assert.equal(explicit.runInputs.programFiles[0].source.includes('/library'), true);
});

test('symbolic project inputs fail before eligibility is returned', async (t) => {
  const root = await project(t);
  await fs.symlink('genesis/blueprint.md', path.join(root, 'blueprint-link.md'));
  await assert.rejects(
    inspectProgramAuthoringEligibility({ projectRoot: root }),
    (error) => error.code === 'PROGRAM_AUTHORING_PATH_INVALID'
      && error.details.path === 'blueprint-link.md',
  );
});
