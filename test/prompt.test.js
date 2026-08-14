import assert from 'node:assert/strict';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { generatePrompt } from '../src/index.js';
import { testProject } from './helpers.js';

test('work prompt combines request, Blueprint, Program, Stack knowledge, and concrete warnings', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People keep a persistent collection of notes.',
    stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'],
    files: { 'src/notes.js': 'export function listNotes() { return []; }\n' },
  });
  await mkdir(path.join(root, 'genesis/program/notes'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/notes/list-notes.md'), `# List notes

Lists notes.

## Sources

- \`src/notes.js\`

## Public contract

\`listNotes()\` returns notes.

## Implementation map

- \`listNotes()\` — reads the current note collection.
`);

  const result = await generatePrompt({
    environment: {},
    projectRoot: root,
    request: 'Add title filtering.',
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.task, 'work');
  assert.match(result.prompt, /Add title filtering\./u);
  assert.match(result.prompt, /People keep a persistent collection of notes\./u);
  assert.match(result.prompt, /genesis\/program\/notes\/list-notes\.md/u);
  assert.match(result.prompt, /selected Stack knowledge/iu);
  assert.match(result.prompt, /DB_CLIENT \+ DB_HOST/u);
  assert.equal(result.warnings.some(({ code }) => code === 'STACK_RESOURCE_MISSING'), true);
  await assert.rejects(access(path.join(root, '.genesis')));
});

test('deslop prompt uses Stack cleanup guidance', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const result = await generatePrompt({
    projectRoot: root,
    task: 'deslop',
    request: 'Review only src/server.',
  });
  assert.match(result.prompt, /Review only src\/server\./u);
  assert.match(result.prompt, /Keep single-consumer helpers private/u);
  assert.match(result.prompt, /junior programmer/u);
});

test('deslop prompt needs no Stack and retains the default cleanup contract', async (t) => {
  const root = await testProject(t, { stack: [] });
  const result = await generatePrompt({ projectRoot: root, task: 'deslop' });
  assert.match(result.prompt, /no repeated helpers/u);
  assert.match(result.prompt, /unclear or hard to reason about/u);
  assert.match(result.prompt, /obviously wrong code/u);
  assert.match(result.prompt, /best practices/u);
  assert.match(result.prompt, /established patterns in the codebase/u);
  assert.match(result.prompt, /junior programmer/u);
  assert.doesNotMatch(result.prompt, /SELECTED STACK CLEANUP GUIDANCE/u);
});

test('Program prompt repairs invalid explanation without blocking prompt generation', async (t) => {
  const root = await testProject(t, { files: { 'src/value.js': 'export const value = 1;\n' } });
  await mkdir(path.join(root, 'genesis/program/example'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/example/value.md'), '# Broken\n');
  const result = await generatePrompt({ projectRoot: root, task: 'program' });
  assert.equal(result.status, 'ready');
  assert.equal(result.warnings[0].code, 'PROGRAM_INVALID');
  assert.match(result.prompt, /Edit only explanatory Markdown below `genesis\/program\/`/u);
  assert.match(result.prompt, /not tests or fixtures/u);
});

test('describe prompt can create the complete Blueprint and Program from an undescribed codebase', async (t) => {
  const root = await testProject(t, {
    blueprint: '',
    stack: [],
    files: { 'src/notes.js': 'export function listNotes() { return []; }\n' },
  });
  const result = await generatePrompt({
    projectRoot: root,
    task: 'describe',
    request: 'This is a personal notes application.',
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.task, 'describe');
  assert.match(result.prompt, /complete explanatory Blueprint and Program/u);
  assert.match(result.prompt, /This is a personal notes application\./u);
  assert.match(result.prompt, /one module for each meaningful public operation/u);
  assert.match(result.prompt, /Tests are evidence, not implementation/u);
  assert.match(result.prompt, /use subagents\s+as you judge appropriate/u);
  assert.match(result.prompt, /responsible for producing one coherent Blueprint\s+and Program/u);
  assert.match(result.prompt, /"source": "# Blueprint\\n/u);
  assert.equal(result.verificationCommands.length, 0);
});

test('Blueprint prompt requires and preserves explicit user intent', async (t) => {
  const root = await testProject(t, { blueprint: 'People can list notes.' });
  await assert.rejects(
    generatePrompt({ projectRoot: root, task: 'blueprint' }),
    (error) => error.code === 'PROMPT_REQUEST_REQUIRED',
  );
  const result = await generatePrompt({
    projectRoot: root,
    task: 'blueprint',
    request: 'The app starts with the note list.',
  });
  assert.match(result.prompt, /The app starts with the note list\./u);
  assert.match(result.prompt, /People can list notes\./u);
  assert.equal(await readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'), '# Blueprint\n\nPeople can list notes.\n');
});

test('review prompt compares intent, implementation, explanation, and tests without editing', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People can list notes.',
    files: { 'src/notes.js': 'export function listNotes() { return []; }\n' },
  });
  const result = await generatePrompt({ projectRoot: root, task: 'review' });
  assert.equal(result.task, 'review');
  assert.match(result.prompt, /Compare them in both directions/u);
  assert.match(result.prompt, /This task is read-only/u);
  assert.match(result.prompt, /"verificationEvidence": \{/u);
  assert.match(result.prompt, /"status": "unconfigured"/u);
  assert.match(result.prompt, /People can list notes\./u);
  assert.equal(await readFile(path.join(root, 'src/notes.js'), 'utf8'), 'export function listNotes() { return []; }\n');
});
