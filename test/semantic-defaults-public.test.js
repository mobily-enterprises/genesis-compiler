import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { checkSemanticProgramTree } from '../src/index/check.js';
import { readSemanticProjectIndex } from '../src/index/project-index.js';

const BOOK_TYPES = `# Shared types

## Uses

- Nothing outside this file.

## Provides

### \`Book\`

A retained book.

#### Fields

* \`id\` (\`identity\`, \`read-only\`): Stable identity.
* \`title\` (\`editable\`): Required title.
* \`author\` (\`editable\`): Displayed author.
* \`slug\` (\`generated\`, \`read-only\`): Generated slug.
`;

function componentProgram({ title, symbol, body, uses = '- Nothing outside this file.' }) {
  return `# ${title}

## Boundary

\`component\`

## Uses

${uses}

## Provides

### \`${symbol}\`

${body}
`;
}

function detailProgram({ symbol = 'BookDetailPage', route = '/books/:bookId' } = {}) {
  return componentProgram({
    title: `${symbol} page`,
    symbol,
    body: `The browser opens \`${route}\` to view one book.

It is a [standard detail page](default:page.detail@1) for [Book].`,
  });
}

function editProgram({ body, uses } = {}) {
  return componentProgram({
    title: 'Edit Book page',
    symbol: 'EditBookPage',
    uses: uses || '- [`BookDetailPage`](@/book-detail-page.md#bookdetailpage)',
    body: body || `The browser opens \`/books/:bookId/edit\` to edit one book.

It is a [standard editing form](default:form.edit@1) for [Book].`,
  });
}

async function project(t, files) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-semantic-defaults-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const [relative, source] of Object.entries(files)) {
    const absolute = path.join(root, ...relative.split('/'));
    await fs.mkdir(path.dirname(absolute), { recursive: true });
    await fs.writeFile(absolute, source, 'utf8');
  }
  return root;
}

function codes(analysis, programPath) {
  return analysis.diagnosticsByPath.get(programPath).map(({ code }) => code);
}

test('resolves an edit default from Program facts and writes the resolved projection', async (t) => {
  const root = await project(t, {
    'genesis/types.md': BOOK_TYPES,
    'genesis/book-detail-page.md': detailProgram(),
    'genesis/edit-book-page.md': editProgram(),
  });

  const checked = await checkSemanticProgramTree({ projectRoot: root });
  assert.equal(checked.status, 'ok', JSON.stringify(checked, null, 2));
  const projection = JSON.parse(await fs.readFile(
    path.join(root, '.genesis/index/edit-book-page.md.json'),
    'utf8',
  ));
  assert.equal(projection.schemaVersion, 4);
  assert.equal(projection.defaultReferences.length, 1);
  const [resolved] = projection.defaultReferences;
  assert.equal(resolved.id, 'form.edit@1');
  assert.match(resolved.semanticHash, /^sha256:[0-9a-f]{64}$/u);
  assert.deepEqual(resolved.includedDefaults, [
    'presentation.pending@1',
    'presentation.validation@1',
    'presentation.recoverable-error@1',
  ]);
  assert.deepEqual(resolved.selectedFields, ['title', 'author']);
  assert.deepEqual(resolved.navigation, {
    afterSave: '@/book-detail-page.md#bookdetailpage',
    onCancel: '@/book-detail-page.md#bookdetailpage',
  });
  assert.deepEqual(resolved.assertions.map(({ id, key }) => ({ id, key })), [
    { id: 'form.edit@1', key: 'load-current' },
    { id: 'form.edit@1', key: 'update-once' },
    { id: 'presentation.pending@1', key: 'pending-visible' },
    { id: 'presentation.validation@1', key: 'validation-feedback' },
    { id: 'presentation.recoverable-error@1', key: 'recoverable-error' },
  ]);
  assert.equal(Object.hasOwn(resolved, 'entry'), false);
  assert.equal(Object.hasOwn(resolved, 'technology'), false);
});

test('create v2 sends a created Book to its detail page but cancels without requiring bookId', async (t) => {
  const root = await project(t, {
    'genesis/types.md': BOOK_TYPES,
    'genesis/book-detail-page.md': detailProgram(),
    'genesis/add-book-page.md': componentProgram({
      title: 'Add Book page',
      symbol: 'AddBookPage',
      uses: '- [`BookDetailPage`](@/book-detail-page.md#bookdetailpage)',
      body: `The browser opens \`/books/new\` to add one book.

It is a [standard creation form](default:form.create@2) for [Book].`,
    }),
  });

  const indexed = await readSemanticProjectIndex(root);
  assert.deepEqual(codes(indexed.program, 'genesis/add-book-page.md'), []);
  const addBook = indexed.modules.find(({ programPath }) => (
    programPath === 'genesis/add-book-page.md'
  ));
  const [resolved] = addBook.projection.defaultReferences;
  assert.equal(resolved.id, 'form.create@2');
  assert.deepEqual(resolved.selectedFields, ['title', 'author']);
  assert.deepEqual(resolved.navigation, {
    afterSave: '@/book-detail-page.md#bookdetailpage',
    onCancel: 'stay',
  });
});

test('selects create fields deterministically and applies only exact allowed overrides', async (t) => {
  const accountTypes = BOOK_TYPES.replace(
    /### `Book`[\s\S]*$/u,
    `### \`Account\`

An account supplied by a caller.

#### Fields

* \`code\` (\`identity\`, \`editable\`): Caller-selected code.
* \`name\` (\`editable\`): Account name.
* \`slug\` (\`generated\`, \`read-only\`): Generated slug.
`,
  );
  const create = componentProgram({
    title: 'Create Account page',
    symbol: 'CreateAccountPage',
    body: `The browser opens \`/accounts/new\` to create an account.

It is a [standard creation form](default:form.create@1) for [Account].`,
  });
  const edit = editProgram({
    uses: '- Nothing outside this file.',
    body: `The browser opens \`/books/:bookId/edit\` to edit one book.

It is a [standard editing form](default:form.edit@1) for [Book].

#### Overrides for \`form.edit@1\`

* Fields: \`title\`
* After save: stay
* On cancel: stay`,
  });
  const root = await project(t, {
    'genesis/types.md': `${BOOK_TYPES.trimEnd()}\n\n${accountTypes.split('## Provides\n')[1].trimStart()}`,
    'genesis/create-account-page.md': create,
    'genesis/edit-book-page.md': edit,
  });
  const indexed = await readSemanticProjectIndex(root);
  assert.deepEqual(codes(indexed.program, 'genesis/create-account-page.md'), []);
  assert.deepEqual(codes(indexed.program, 'genesis/edit-book-page.md'), []);
  const createModule = indexed.modules.find(({ programPath }) => (
    programPath === 'genesis/create-account-page.md'
  ));
  const editModule = indexed.modules.find(({ programPath }) => (
    programPath === 'genesis/edit-book-page.md'
  ));
  assert.deepEqual(
    createModule.projection.defaultReferences[0].selectedFields,
    ['code', 'name'],
  );
  assert.deepEqual(editModule.projection.defaultReferences[0].selectedFields, ['title']);
  assert.deepEqual(editModule.projection.defaultReferences[0].navigation, {
    afterSave: 'stay',
    onCancel: 'stay',
  });
});

test('diagnoses unknown, inapplicable, exclusive, and ineligible default meaning', async (t) => {
  const root = await project(t, {
    'genesis/types.md': BOOK_TYPES,
    'genesis/unknown-page.md': componentProgram({
      title: 'Unknown page',
      symbol: 'UnknownPage',
      body: `The browser opens \`/unknown\`.

It uses an [unknown behavior](default:form.unknown@1) for [Book].`,
    }),
    'genesis/service.md': `# Book service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`loadBook()\`

#### Parameters

* \`id\`: book identity

#### What it does

It is a [standard detail page](default:page.detail@1) for [Book].

#### Returns

The [Book].
`,
    'genesis/ambiguous-page.md': componentProgram({
      title: 'Ambiguous page',
      symbol: 'AmbiguousPage',
      body: `The browser opens \`/ambiguous\`.

It is a [standard list](default:page.list@1) for [Book] and a [standard detail](default:page.detail@1) for [Book].`,
    }),
    'genesis/invalid-override-page.md': editProgram({
      uses: '- Nothing outside this file.',
      body: `The browser opens \`/books/:bookId/edit\`.

It is a [standard editing form](default:form.edit@1) for [Book].

#### Overrides for \`form.edit@1\`

* Fields: \`slug\``,
    }),
  });
  const indexed = await readSemanticProjectIndex(root);
  assert.ok(codes(indexed.program, 'genesis/unknown-page.md').includes(
    'SEMANTIC_DEFAULT_UNKNOWN',
  ));
  assert.ok(codes(indexed.program, 'genesis/service.md').includes(
    'SEMANTIC_DEFAULT_INAPPLICABLE',
  ));
  assert.ok(codes(indexed.program, 'genesis/ambiguous-page.md').includes(
    'SEMANTIC_DEFAULT_AMBIGUOUS',
  ));
  assert.ok(codes(indexed.program, 'genesis/invalid-override-page.md').includes(
    'SEMANTIC_DEFAULT_OVERRIDE_INVALID',
  ));
});

test('requires an exact override when multiple same-subject detail Uses are available', async (t) => {
  const root = await project(t, {
    'genesis/types.md': BOOK_TYPES,
    'genesis/book-detail-page.md': detailProgram(),
    'genesis/book-preview-page.md': detailProgram({
      symbol: 'BookPreviewPage',
      route: '/books/:bookId/preview',
    }),
    'genesis/edit-book-page.md': editProgram({
      uses: `- [\`BookDetailPage\`](@/book-detail-page.md#bookdetailpage)
- [\`BookPreviewPage\`](@/book-preview-page.md#bookpreviewpage)`,
    }),
  });
  const indexed = await readSemanticProjectIndex(root);
  const diagnostics = indexed.program.diagnosticsByPath.get('genesis/edit-book-page.md');
  const ambiguous = diagnostics.find(({ code }) => code === 'SEMANTIC_DEFAULT_AMBIGUOUS');
  assert.ok(ambiguous, JSON.stringify(diagnostics, null, 2));
  assert.deepEqual(ambiguous.details.navigation, [
    {
      slot: 'afterSave',
      candidates: [
        '@/book-detail-page.md#bookdetailpage',
        '@/book-preview-page.md#bookpreviewpage',
      ],
    },
    {
      slot: 'onCancel',
      candidates: [
        '@/book-detail-page.md#bookdetailpage',
        '@/book-preview-page.md#bookpreviewpage',
      ],
    },
  ]);
});

test('legacy Program without defaults remains valid and has no resolved defaults', async (t) => {
  const root = await project(t, {
    'genesis/service.md': `# Clock service

## Boundary

\`service\`

## Uses

- Nothing outside this file.

## Provides

### \`now()\`

#### Parameters

No parameters.

#### What it does

It reports the current time.

#### Returns

The current time.
`,
  });
  const indexed = await readSemanticProjectIndex(root);
  assert.deepEqual(codes(indexed.program, 'genesis/service.md'), []);
  assert.deepEqual(indexed.modules[0].projection.defaultReferences, []);
});
