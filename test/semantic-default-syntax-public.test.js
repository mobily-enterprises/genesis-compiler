import assert from 'node:assert/strict';
import test from 'node:test';

import { buildProgramProjection, parseProgram } from '../src/index.js';

function componentProgram(body, { uses = '- Nothing outside this file.' } = {}) {
  return `# Edit Book page

## Boundary

\`component\`

## Uses

${uses}

## Provides

### \`EditBookPage\`

${body}
`;
}

test('parses and projects canonical structured semantic type fields', () => {
  const source = `# Shared types

## Uses

- Nothing outside this file.

## Provides

### \`Book\`

A retained book.

#### Fields

* \`id\` (\`identity\`, \`read-only\`): Stable identity.
* \`title\` (\`editable\`): Required title.
  It is displayed to readers.
* \`slug\` (\`generated\`, \`read-only\`): Generated slug.

### \`Legacy value\`

A legacy semantic type without structured fields.
`;
  const parsed = parseProgram(source, { programPath: 'genesis/types.md' });
  assert.equal(parsed.valid, true, JSON.stringify(parsed.diagnostics));
  assert.deepEqual(parsed.provides[0].fields, [
    {
      name: 'id',
      description: 'Stable identity.',
      identity: true,
      generated: false,
      access: 'read-only',
      source: { line: 15 },
    },
    {
      name: 'title',
      description: 'Required title.\nIt is displayed to readers.',
      identity: false,
      generated: false,
      access: 'editable',
      source: { line: 16 },
    },
    {
      name: 'slug',
      description: 'Generated slug.',
      identity: false,
      generated: true,
      access: 'read-only',
      source: { line: 18 },
    },
  ]);
  assert.equal(Object.hasOwn(parsed.provides[1], 'fields'), false);

  const projection = buildProgramProjection({
    parsedProgram: parsed,
    programPath: 'genesis/types.md',
  });
  assert.equal(projection.schemaVersion, 4);
  assert.deepEqual(projection.provides[0].fields, parsed.provides[0].fields);
  assert.equal(Object.hasOwn(projection.provides[1], 'fields'), false);
  assert.deepEqual(projection.defaultReferences, []);
});

test('diagnoses malformed, duplicate, and misplaced structured fields', () => {
  const malformed = `# Shared types

## Uses

- Nothing outside this file.

## Provides

### \`Book\`

#### Fields

* \`id\` (\`read-only\`, \`identity\`): Wrong order.
* \`title\` (\`editable\`): Title.
* \`title\` (\`editable\`): Repeated title.
`;
  const parsed = parseProgram(malformed, { programPath: 'genesis/types.md' });
  assert.equal(parsed.valid, false);
  assert.equal(parsed.diagnostics.some(({ code }) => code === 'INVALID_TYPE_FIELD_TRAITS'), true);
  assert.equal(parsed.diagnostics.some(({ code }) => code === 'DUPLICATE_TYPE_FIELD'), true);

  const misplaced = parseProgram(componentProgram(`A page.

#### Fields

* \`title\` (\`editable\`): Title.`), {
    programPath: 'genesis/edit-book-page.md',
  });
  assert.equal(misplaced.valid, false);
  assert.equal(misplaced.diagnostics.some(({ code }) => code === 'INVALID_TYPE_FIELDS'), true);
});

test('parses exact default links, adjacent subjects, spans, and overrides', () => {
  const source = componentProgram(
    `It is a [standard editing form](default:form.edit@1) for [Book].

#### Overrides for \`form.edit@1\`

* Fields: \`title\`, \`author\`
* After save: [\`BookDetailPage\`](@/book-detail-page.md#bookdetailpage)
* On cancel: stay`,
    { uses: '- [`BookDetailPage`](@/book-detail-page.md#bookdetailpage)' },
  );
  const parsed = parseProgram(source, { programPath: 'genesis/edit-book-page.md' });
  assert.equal(parsed.valid, true, JSON.stringify(parsed.diagnostics));
  assert.equal(parsed.defaultReferences.length, 1);
  assert.deepEqual(parsed.defaultReferences[0], {
    id: 'form.edit@1',
    label: 'standard editing form',
    provide: '@/edit-book-page.md#editbookpage',
    source: {
      start: { line: 15, column: 9 },
      end: { line: 15, column: 53 },
    },
    subject: {
      name: 'Book',
      provider: '@/types.md#book',
      source: {
        start: { line: 15, column: 58 },
        end: { line: 15, column: 64 },
      },
    },
    overrides: {
      fields: ['title', 'author'],
      afterSave: '@/book-detail-page.md#bookdetailpage',
      onCancel: 'stay',
    },
  });
  const projection = buildProgramProjection({
    parsedProgram: parsed,
    programPath: 'genesis/edit-book-page.md',
  });
  assert.deepEqual(projection.defaultReferences, parsed.defaultReferences);
});

test('public projection accepts only exact ordered resolved defaults', () => {
  const source = componentProgram(
    'It is a [standard editing form](default:form.edit@1) for [Book].',
  );
  const parsed = parseProgram(source, { programPath: 'genesis/edit-book-page.md' });
  const resolved = {
    ...parsed.defaultReferences[0],
    subject: parsed.defaultReferences[0].subject,
    semanticHash: `sha256:${'1'.repeat(64)}`,
    includedDefaults: [
      'presentation.pending@1',
      'presentation.validation@1',
      'presentation.recoverable-error@1',
    ],
    selectedFields: ['title'],
    navigation: { afterSave: 'stay', onCancel: 'stay' },
    assertions: [{
      id: 'form.edit@1',
      key: 'update-once',
      text: 'A valid submission updates the current subject once.',
    }],
  };
  const projection = buildProgramProjection({
    parsedProgram: parsed,
    programPath: 'genesis/edit-book-page.md',
    resolvedDefaults: [resolved],
  });
  assert.deepEqual(projection.defaultReferences, [resolved]);

  assert.throws(
    () => buildProgramProjection({
      parsedProgram: parsed,
      programPath: 'genesis/edit-book-page.md',
      resolvedDefaults: [{ ...resolved, provide: '@/elsewhere.md#editbookpage' }],
    }),
    (error) => error.code === 'SEMANTIC_DEFAULT_REFERENCE_INVALID',
  );
  assert.throws(
    () => buildProgramProjection({
      parsedProgram: parsed,
      programPath: 'genesis/edit-book-page.md',
      resolvedDefaults: [],
    }),
    (error) => error.code === 'SEMANTIC_DEFAULT_REFERENCE_INVALID',
  );
});

test('keeps code, fences, and ordinary links inert while diagnosing default-like malformed links', () => {
  const inert = parseProgram(componentProgram(`An [ordinary link](https://example.test/default:reference) is ordinary.
The literal \`[not a default](default:form.edit@1)\` remains code.

\`\`\`markdown
[also not a default](default:form.edit@1)
\`\`\``), { programPath: 'genesis/edit-book-page.md' });
  assert.equal(inert.valid, true, JSON.stringify(inert.diagnostics));
  assert.deepEqual(inert.defaultReferences, []);

  for (const malformed of [
    '[editing](default:Form.edit@1)',
    '[editing](default:form.edit@0)',
    '[editing](default:form.edit@1#changed)',
    '[editing](default:form.edit@1 "title")',
    '[editing][default:form.edit@1]',
    '\\[editing](default:form.edit@1)',
    '[editing](\ndefault:form.edit@1)',
  ]) {
    const parsed = parseProgram(componentProgram(malformed), {
      programPath: 'genesis/edit-book-page.md',
    });
    assert.equal(parsed.valid, false, malformed);
    assert.equal(parsed.diagnostics.some(({ code }) => (
      code === 'SEMANTIC_DEFAULT_REFERENCE_INVALID'
    )), true, malformed);
  }
});

test('diagnoses duplicate references and override blocks without matching references or Uses', () => {
  const duplicate = parseProgram(componentProgram(
    `[editing](default:form.edit@1) for [Book].
[editing again](default:form.edit@1) for [Book].`,
  ), { programPath: 'genesis/edit-book-page.md' });
  assert.equal(duplicate.valid, false);
  assert.equal(duplicate.defaultReferences.length, 2);
  assert.equal(duplicate.diagnostics.some(({ code }) => (
    code === 'SEMANTIC_DEFAULT_REFERENCE_INVALID'
  )), true);

  const orphan = parseProgram(componentProgram(`A page.

#### Overrides for \`form.edit@1\`

* After save: [\`BookDetailPage\`](@/book-detail-page.md#bookdetailpage)`), {
    programPath: 'genesis/edit-book-page.md',
  });
  assert.equal(orphan.valid, false);
  assert.equal(orphan.diagnostics.some(({ code }) => (
    code === 'SEMANTIC_DEFAULT_REFERENCE_MISSING'
  )), true);
  assert.equal(orphan.diagnostics.some(({ code }) => (
    code === 'SEMANTIC_DEFAULT_OVERRIDE_INVALID'
  )), true);
});
