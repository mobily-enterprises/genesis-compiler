import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { installedAssetPath } from '../src/index/assets.js';
import {
  buildProgramReceipt,
  PROGRAM_RECEIPT_PATH,
  readProgramReceipt,
  validateProgramReceipt,
} from '../src/index/program-receipt.js';
import {
  loadSemanticDefaultCatalog,
  semanticDefaultHash,
} from '../src/index/semantic-default-catalog.js';
import { readProgramGraph } from '../src/index/graph.js';
import { parseProgramSource } from '../src/index/parser.js';
import { parseSeedSource } from '../src/index/seed.js';
import { sha256, stableJson } from '../src/index/utils.js';

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-program-receipt-'));
  await mkdir(path.join(root, 'genesis'), { recursive: true });
  await mkdir(path.join(root, '.genesis'), { recursive: true });
  const seed = '# Seed\n\n## Provided\n\nA book editor.\n';
  const program = '# Books\n\n## Boundary\n\n`component`\n\n## Uses\n\n- Nothing outside this file.\n\n## Provides\n\n### `Books`\n\nA book editor.\n';
  await writeFile(path.join(root, 'genesis/seed.md'), seed);
  await writeFile(path.join(root, 'genesis/books.md'), program);
  return {
    root,
    seed,
    program,
    async cleanup() {
      await rm(root, { recursive: true, force: true });
    },
  };
}

function receiptFor({ seed, program, defaultReferences = [] }) {
  return {
    schemaVersion: 1,
    programLanguageVersion: 2,
    defaultCatalogVersion: 1,
    seed: { path: 'genesis/seed.md', contentHash: sha256(seed) },
    programFiles: [{ path: 'genesis/books.md', contentHash: sha256(program) }],
    defaultReferences,
  };
}

test('a missing accepted Program receipt is valid non-authoritative absence', async () => {
  const project = await fixture();
  try {
    assert.deepEqual(await readProgramReceipt(project.root), {
      path: PROGRAM_RECEIPT_PATH,
      status: 'absent',
      present: false,
      valid: true,
      programCurrent: null,
      seedCurrent: null,
      catalogCurrent: null,
      receipt: null,
      diagnostics: [],
    });
  } finally {
    await project.cleanup();
  }
});

test('receipt construction derives exact Program and catalog evidence', async () => {
  const project = await fixture();
  try {
    const catalog = await loadSemanticDefaultCatalog(installedAssetPath('semanticDefaultCatalog'));
    const receipt = buildProgramReceipt({
      seed: parseSeedSource(project.seed, { requireProvided: true }),
      modules: await readProgramGraph(project.root),
      semanticDefaultCatalog: catalog,
    });
    assert.deepEqual(receipt.programFiles, [{
      path: 'genesis/books.md',
      contentHash: sha256(project.program),
    }]);
    assert.deepEqual(receipt.defaultReferences, []);
    assert.equal(receipt.seed.contentHash, sha256(project.seed));
    assert.equal(receipt.defaultCatalogVersion, catalog.catalogVersion);
    assert.equal(Object.hasOwn(receipt, 'stackConstraints'), false);
    assert.deepEqual(validateProgramReceipt(receipt), receipt);
  } finally {
    await project.cleanup();
  }
});

test('receipt currency distinguishes Program, seed, and catalog integrity', async () => {
  const project = await fixture();
  try {
    const value = receiptFor(project);
    await writeFile(path.join(project.root, PROGRAM_RECEIPT_PATH), stableJson(value));
    const current = await readProgramReceipt(project.root);
    assert.equal(current.valid, true);
    assert.equal(current.status, 'current');
    assert.equal(current.programCurrent, true);
    assert.equal(current.seedCurrent, true);
    assert.equal(current.catalogCurrent, true);

    await writeFile(path.join(project.root, 'genesis/books.md'), `${project.program}\nChanged.\n`);
    const changedProgram = await readProgramReceipt(project.root);
    assert.equal(changedProgram.valid, true);
    assert.equal(changedProgram.programCurrent, false);
    assert.equal(changedProgram.status, 'program-stale');
    assert.equal(changedProgram.seedCurrent, true);

    await writeFile(path.join(project.root, 'genesis/seed.md'), `${project.seed}\nChanged.\n`);
    const changedSeed = await readProgramReceipt(project.root);
    assert.equal(changedSeed.seedCurrent, false);
    assert.equal(changedSeed.status, 'program-and-seed-stale');
  } finally {
    await project.cleanup();
  }
});

test('receipt validates immutable semantic-default hashes without copying behavior', async () => {
  const project = await fixture();
  try {
    const catalog = await loadSemanticDefaultCatalog(installedAssetPath('semanticDefaultCatalog'));
    project.program = `# Books

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`Books\`

It is a [standard editing form](default:form.edit@1) for [Book].
`;
    await writeFile(path.join(project.root, 'genesis/books.md'), project.program);
    const parsed = parseProgramSource(project.program, {
      programPath: 'genesis/books.md',
    });
    assert.equal(parsed.valid, true, JSON.stringify(parsed.diagnostics));
    const authored = parsed.defaultReferences[0];
    const reference = {
      programFile: 'genesis/books.md',
      provide: authored.provide,
      id: authored.id,
      semanticHash: semanticDefaultHash(catalog, 'form.edit@1'),
      subject: {
        name: authored.subject.name,
        provider: authored.subject.provider,
      },
      source: authored.source,
    };
    const value = receiptFor({ ...project, defaultReferences: [reference] });
    await writeFile(path.join(project.root, PROGRAM_RECEIPT_PATH), stableJson(value));
    assert.equal((await readProgramReceipt(project.root, { catalog })).catalogCurrent, true);

    await writeFile(
      path.join(project.root, PROGRAM_RECEIPT_PATH),
      stableJson(receiptFor({ ...project, defaultReferences: [] })),
    );
    const omitted = await readProgramReceipt(project.root, { catalog });
    assert.equal(omitted.valid, false);
    assert.equal(omitted.status, 'invalid');
    assert.equal(omitted.diagnostics[0].code, 'PROGRAM_RECEIPT_INVALID');

    await writeFile(path.join(project.root, PROGRAM_RECEIPT_PATH), stableJson(value));

    const changedValue = JSON.parse(await readFile(
      installedAssetPath('semanticDefaultCatalog'),
      'utf8',
    ));
    changedValue.entries.find((entry) => entry.id === 'form.edit@1')
      .assertions[0].text = 'Changed under the same id.';
    const changedCatalogPath = path.join(project.root, 'catalog.json');
    await writeFile(changedCatalogPath, stableJson(changedValue));
    const changedCatalog = await loadSemanticDefaultCatalog(changedCatalogPath);
    assert.equal((await readProgramReceipt(project.root, { catalog: changedCatalog })).catalogCurrent, false);
    assert.equal((await readProgramReceipt(project.root, { catalog: changedCatalog })).status, 'catalog-mismatch');
  } finally {
    await project.cleanup();
  }
});

test('malformed present receipt is reported without invalidating Program bytes', async () => {
  const project = await fixture();
  try {
    await writeFile(path.join(project.root, PROGRAM_RECEIPT_PATH), '{not json');
    const state = await readProgramReceipt(project.root);
    assert.equal(state.present, true);
    assert.equal(state.status, 'invalid');
    assert.equal(state.valid, false);
    assert.equal(state.receipt, null);
    assert.equal(state.diagnostics[0].code, 'PROGRAM_RECEIPT_INVALID');

    const value = receiptFor(project);
    value.stackConstraints = [];
    assert.throws(
      () => validateProgramReceipt(value),
      (error) => error.code === 'PROGRAM_RECEIPT_INVALID',
    );
  } finally {
    await project.cleanup();
  }
});
