import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { prepareProgramCandidate } from '../src/index/program-candidate.js';

const BLUEPRINT = '# Blueprint\n\nCreate a small books application.\n';

function page(title, symbol, route, uses = '- Nothing outside this file.') {
  return `# ${title}

## Boundary

\`component\`

## Uses

${uses}

## Provides

### \`${symbol}\`

The browser invokes this page at \`${route}\`.
`;
}

async function fixture(t) {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-program-candidate-'));
  const projectRoot = path.join(parent, 'project');
  const candidateRoot = path.join(parent, 'candidate');
  await Promise.all([
    fs.mkdir(path.join(projectRoot, 'genesis'), { recursive: true }),
    fs.mkdir(path.join(candidateRoot, 'genesis'), { recursive: true }),
  ]);
  await fs.writeFile(path.join(projectRoot, 'genesis/blueprint.md'), BLUEPRINT);
  t.after(() => fs.rm(parent, { recursive: true, force: true }));
  return { candidateRoot, projectRoot };
}

async function put(root, relative, source) {
  const absolute = path.join(root, ...relative.split('/'));
  await fs.mkdir(path.dirname(absolute), { recursive: true });
  await fs.writeFile(absolute, source);
}

async function applyOperations(root, operations) {
  for (const operation of operations) {
    const absolute = path.join(root, ...operation.path.split('/'));
    if (operation.action === 'delete') {
      await fs.rm(absolute);
    } else {
      await fs.mkdir(path.dirname(absolute), { recursive: true });
      await fs.writeFile(absolute, operation.content, { mode: operation.mode });
    }
  }
}

test('an exact ready Program becomes one ordered Program/projection/receipt promotion', async (t) => {
  const { candidateRoot, projectRoot } = await fixture(t);
  const oldProgram = page('Old page', 'OldPage', '/old');
  const newProgram = page('Books page', 'BooksPage', '/books');
  await Promise.all([
    put(projectRoot, 'genesis/old-page.md', oldProgram),
    put(projectRoot, '.genesis/index/old-page.md.json', '{"stale":true}\n'),
    put(projectRoot, '.genesis/program.json', '{"stale":true}\n'),
    put(candidateRoot, 'genesis/books-page.md', newProgram),
  ]);

  const result = await prepareProgramCandidate({ projectRoot, candidateRoot });

  assert.equal(result.status, 'ready');
  assert.deepEqual(result.programFiles, ['genesis/books-page.md']);
  assert.deepEqual(result.candidateFiles.map(({ path: filePath }) => filePath), result.programFiles);
  assert.deepEqual(result.changedFiles, [
    'genesis/books-page.md',
    'genesis/old-page.md',
    '.genesis/index/books-page.md.json',
    '.genesis/index/old-page.md.json',
    '.genesis/program.json',
  ]);
  assert.deepEqual(result.operations.map(({ action, path: operationPath }) => ({
    action,
    path: operationPath,
  })), [
    { action: 'write', path: 'genesis/books-page.md' },
    { action: 'delete', path: 'genesis/old-page.md' },
    { action: 'write', path: '.genesis/index/books-page.md.json' },
    { action: 'delete', path: '.genesis/index/old-page.md.json' },
    { action: 'write', path: '.genesis/program.json' },
  ]);
  assert.match(result.diff, /\+\+\+ b\/genesis\/books-page\.md/u);
  assert.match(result.diff, /\+\+\+ \/dev\/null/u);
  assert.doesNotMatch(result.diff, /\.genesis/u);
  assert.equal(Object.hasOwn(result.receipt, 'stackConstraints'), false);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.operations), true);
  assert.equal(Object.isFrozen(result.candidateFiles[0]), true);
  await assert.rejects(fs.access(path.join(projectRoot, 'genesis/books-page.md')), {
    code: 'ENOENT',
  });

  await applyOperations(projectRoot, result.operations);
  const unchanged = await prepareProgramCandidate({ projectRoot, candidateRoot });
  assert.deepEqual(unchanged.changedFiles, []);
  assert.deepEqual(unchanged.operations, []);
  assert.equal(unchanged.diff, '');
});

test('candidate loading rejects any non-Program, symbolic, or malformed ready tree', async (t) => {
  await t.test('non-Program file', async (subtest) => {
    const roots = await fixture(subtest);
    await put(roots.candidateRoot, 'genesis/books.md', page('Books', 'BooksPage', '/books'));
    await put(roots.candidateRoot, 'notes.txt', 'not Program\n');
    await assert.rejects(
      prepareProgramCandidate(roots),
      (error) => error.code === 'PROGRAM_PROPOSAL_INVALID',
    );
  });

  await t.test('symbolic file', async (subtest) => {
    const roots = await fixture(subtest);
    await put(roots.candidateRoot, 'genesis/books.md', page('Books', 'BooksPage', '/books'));
    await fs.symlink('books.md', path.join(roots.candidateRoot, 'genesis/linked.md'));
    await assert.rejects(
      prepareProgramCandidate(roots),
      (error) => error.code === 'PROGRAM_CANDIDATE_INVALID'
        && /symbolic or special/u.test(error.message),
    );
  });

  await t.test('invalid Program syntax', async (subtest) => {
    const roots = await fixture(subtest);
    await put(roots.candidateRoot, 'genesis/books.md', '# Not a Program\n');
    await assert.rejects(
      prepareProgramCandidate(roots),
      (error) => error.code === 'PROGRAM_CANDIDATE_INVALID'
        && error.details.diagnostics.some(({ code }) => code === 'PROGRAM_BOUNDARY_REQUIRED'),
    );
  });
});

test('install-time validation uses the proposer dependency-cycle authority', async (t) => {
  const roots = await fixture(t);
  await put(
    roots.candidateRoot,
    'genesis/a.md',
    page('A page', 'APage', '/a', '- [`BPage`](@/b.md#bpage)'),
  );
  await put(
    roots.candidateRoot,
    'genesis/b.md',
    page('B page', 'BPage', '/b', '- [`APage`](@/a.md#apage)'),
  );

  await assert.rejects(
    prepareProgramCandidate(roots),
    (error) => error.code === 'PROGRAM_CANDIDATE_INVALID'
      && error.details.diagnostics.some(({ code }) => code === 'PROGRAM_GRAPH_CYCLE'),
  );
});
