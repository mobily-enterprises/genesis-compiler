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
import { parseBlueprintSource, readBlueprint } from '../src/index/blueprint.js';
import { sha256, stableJson } from '../src/index/utils.js';

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-program-receipt-'));
  await mkdir(path.join(root, 'genesis'), { recursive: true });
  await mkdir(path.join(root, '.genesis'), { recursive: true });
  const blueprint = '# Blueprint\n\nA book editor.\n';
  const program = '# Books\n\n## Boundary\n\n`component`\n\n## Uses\n\n- Nothing outside this file.\n\n## Provides\n\n### `Books`\n\nA book editor.\n';
  await writeFile(path.join(root, 'genesis/blueprint.md'), blueprint);
  await writeFile(path.join(root, 'genesis/books.md'), program);
  return {
    root,
    blueprint,
    program,
    async cleanup() {
      await rm(root, { recursive: true, force: true });
    },
  };
}

function receiptFor({ blueprint, program, defaultReferences = [] }) {
  return {
    schemaVersion: 2,
    programLanguageVersion: 2,
    defaultCatalogVersion: 1,
    blueprint: { path: 'genesis/blueprint.md', contentHash: sha256(blueprint) },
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
      blueprintCurrent: null,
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
      blueprint: parseBlueprintSource(project.blueprint, { requireDescription: true }),
      modules: await readProgramGraph(project.root),
      semanticDefaultCatalog: catalog,
    });
    assert.deepEqual(receipt.programFiles, [{
      path: 'genesis/books.md',
      contentHash: sha256(project.program),
    }]);
    assert.deepEqual(receipt.defaultReferences, []);
    assert.equal(receipt.blueprint.contentHash, sha256(project.blueprint));
    assert.equal(receipt.defaultCatalogVersion, catalog.catalogVersion);
    assert.equal(Object.hasOwn(receipt, 'stackConstraints'), false);
    assert.deepEqual(validateProgramReceipt(receipt), receipt);
  } finally {
    await project.cleanup();
  }
});

test('receipt construction binds the exact Blueprint bytes read from disk', async () => {
  const project = await fixture();
  try {
    const blueprint = '# Blueprint\r\n\r\nA book editor.\r\n';
    await writeFile(path.join(project.root, 'genesis/blueprint.md'), blueprint);
    const catalog = await loadSemanticDefaultCatalog(installedAssetPath('semanticDefaultCatalog'));
    const receipt = buildProgramReceipt({
      blueprint: await readBlueprint(project.root, {
        required: true,
        requireDescription: true,
      }),
      modules: await readProgramGraph(project.root),
      semanticDefaultCatalog: catalog,
    });
    assert.equal(receipt.blueprint.contentHash, sha256(blueprint));
    await writeFile(path.join(project.root, PROGRAM_RECEIPT_PATH), stableJson(receipt));
    assert.equal((await readProgramReceipt(project.root, { catalog })).blueprintCurrent, true);
  } finally {
    await project.cleanup();
  }
});

test('receipt currency distinguishes Program, Blueprint, and catalog integrity', async () => {
  const project = await fixture();
  try {
    const value = receiptFor(project);
    await writeFile(path.join(project.root, PROGRAM_RECEIPT_PATH), stableJson(value));
    const current = await readProgramReceipt(project.root);
    assert.equal(current.valid, true);
    assert.equal(current.status, 'current');
    assert.equal(current.programCurrent, true);
    assert.equal(current.blueprintCurrent, true);
    assert.equal(current.catalogCurrent, true);

    await writeFile(path.join(project.root, 'genesis/books.md'), `${project.program}\nChanged.\n`);
    const changedProgram = await readProgramReceipt(project.root);
    assert.equal(changedProgram.valid, true);
    assert.equal(changedProgram.programCurrent, false);
    assert.equal(changedProgram.status, 'program-stale');
    assert.equal(changedProgram.blueprintCurrent, true);

    await writeFile(path.join(project.root, 'genesis/blueprint.md'), `${project.blueprint}\nChanged.\n`);
    const changedBlueprint = await readProgramReceipt(project.root);
    assert.equal(changedBlueprint.blueprintCurrent, false);
    assert.equal(changedBlueprint.status, 'program-and-blueprint-stale');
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

It is a [standard creation form](default:form.create@1) for [Book].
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
      semanticHash: semanticDefaultHash(catalog, 'form.create@1'),
      subject: {
        name: authored.subject.name,
        provider: authored.subject.provider,
      },
      source: authored.source,
    };
    const value = receiptFor({ ...project, defaultReferences: [reference] });
    await writeFile(path.join(project.root, PROGRAM_RECEIPT_PATH), stableJson(value));
    const additiveCatalog = await readProgramReceipt(project.root, { catalog });
    assert.equal(value.defaultCatalogVersion, 1);
    assert.equal(catalog.catalogVersion, 2);
    assert.equal(additiveCatalog.catalogCurrent, true);
    assert.equal(additiveCatalog.status, 'current');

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
    changedValue.entries.find((entry) => entry.id === 'form.create@1')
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

    assert.throws(
      () => validateProgramReceipt({
        ...receiptFor(project),
        schemaVersion: 1,
      }),
      (error) => error.code === 'PROGRAM_RECEIPT_UNSUPPORTED',
    );
  } finally {
    await project.cleanup();
  }
});
