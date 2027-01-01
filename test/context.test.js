import assert from 'node:assert/strict';
import fsPromises, { mkdir, readdir, realpath, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { getContext } from '../src/index.js';
import { listStackCatalogPieces } from '../src/index/stack-catalog.js';
import { testProject, writeSubsystemMap } from './helpers.js';

async function programModule(root, subsystem, operation, sourcePath, contract) {
  const directory = path.join(root, 'genesis/program', subsystem);
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, `${operation}.md`), `# ${operation}\n\n## Sources\n\n- Main: \`${sourcePath}\`\n\n## Public contract\n\n${contract}\n`);
}

test('context resolves only Program modules that cite the requested paths', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: {
      'src/notes/list.js': 'export function listNotes() { return []; }\n',
      'src/shell/show.js': 'export function showShell() {}\n',
    },
  });
  await programModule(root, 'notes', 'list-notes', 'src/notes/list.js', '`listNotes()` returns notes.');
  await programModule(root, 'shell', 'show-shell', 'src/shell/show.js', '`showShell()` displays the shell.');

  await writeSubsystemMap(root, [['notes', ['genesis/program/notes/list-notes.md'], 'src/notes'], ['shell', ['genesis/program/shell/show-shell.md'], 'src/shell'], ['project', [], '.']]);
  const result = await getContext({ paths: ['notes/list.js'], projectRoot: path.join(root, 'src') });

  assert.deepEqual(result.modules.map(({ path: modulePath }) => modulePath), [
    'genesis/program/notes/list-notes.md',
  ]);
  assert.match(result.context, /listNotes\(\)` returns notes/u);
  assert.doesNotMatch(result.context, /showShell/u);
  assert.match(result.context, /No Stack components are selected/u);
});

test('context reports an unmapped path without guessing a subsystem', async (t) => {
  const root = await testProject(t, { stack: [], files: { 'src/value.js': 'export const value = 1;\n' } });
  const result = await getContext({ paths: ['src/value.js'], projectRoot: root });
  assert.deepEqual(result.modules, []);
  assert.match(result.context, /do not invent a subsystem mapping/u);
  // What else a project with no subsystem map, Stack, function or Verification in these paths is told.
  assert.match(result.context, /^Requested paths: `src\/value\.js`$/mu);
  assert.match(result.context, /## Relevant subsystems\n\nThe subsystem map needs authoring\. Before implementation, create genesis\/subsystems\.md/u);
  assert.match(result.context, /## Existing functions\n\nNo indexed function is declared in these paths\.\n/u);
  assert.match(result.context, /\n## Verification\n\nNo verification commands are configured\.\n$/u);
  assert.deepEqual([result.components, result.verificationCommands, result.subsystems], [[], [], []]);
});

test('context without a path is refused before it reads the project', async () => {
  for (const paths of [undefined, []]) {
    await assert.rejects(getContext({ paths, projectRoot: '/nonexistent-genesis-project' }), {
      code: 'CONTEXT_PATH_REQUIRED',
      message: 'Genesis context requires at least one project path.',
    });
  }
});

test('invalid optional Program material does not hide Stack context', async (t) => {
  const root = await testProject(t, { stack: [], files: { 'src/value.js': 'export const value = 1;\n' } });
  await mkdir(path.join(root, 'genesis/program/example'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/example/value.md'), '# Broken\n');
  await writeSubsystemMap(root, [['project', ['genesis/program/example/value.md'], '.']]);
  const result = await getContext({ paths: ['src/value.js'], projectRoot: root });
  assert.equal(result.warnings[0].code, 'PROGRAM_INVALID');
  assert.match(result.context, /Program could not be used: PROGRAM_INVALID/u);
  assert.match(result.context, /No Stack components are selected/u);
});

test('context includes effective selected Stack guidance', async (t) => {
  const root = await testProject(t, {
    stack: ['vue'],
    files: { 'src/screen.js': 'export function showScreen() {}\n' },
  });

  const result = await getContext({ paths: ['src/screen.js'], projectRoot: root });

  assert.match(result.context, /## Selected Stack guidance/u);
  assert.match(result.context, /### `vue`/u);
  assert.match(result.context, /https:\/\/vuejs\.org\/guide\//u);
  assert.match(result.context, /https:\/\/vuejs\.org\/api\//u);
  assert.match(result.context, /### Reactive state hydration/u);
  assert.match(result.context, /warm query cache/u);
  assert.equal(result.engineeringProfile, 'focused.v1');
  assert.match(result.context, /## Engineering approach/u);
  assert.match(result.context, /smallest targeted change/u);
});

// A piece that builds on another (rails on ruby, express on nodejs) may leave the integration guidance to the piece it
// requires, which every selection of it brings.
// 31 Dec 2026: one project and context per piece took 1.6 to 5 s each on a loaded host, 39 of them past the 60 s
// limit. Pieces that can be selected together share one project, so the catalogue takes three contexts, and each piece
// is checked in its own guidance section and those of the pieces it requires.
test('context delivers application integration ownership for every catalogue Stack', async (t) => {
  const entries = await readdir(new URL('../packages/genesis-stack/stacks/pieces/', import.meta.url));
  const catalogue = new Map((await listStackCatalogPieces({ projectRoot: fileURLToPath(new URL('..', import.meta.url)), stackPackages: ['genesis-stack'] }))
    .map((piece) => [piece.id, piece]));
  const groups = [];
  for (const piece of entries.filter((name) => name.endsWith('.md')).map((name) => name.slice(0, -3)).sort()) {
    const together = (other) => !catalogue.get(piece).conflicts.includes(other) && !catalogue.get(other).conflicts.includes(piece);
    const group = groups.find((members) => members.every(together));
    if (group) group.push(piece);
    else groups.push([piece]);
  }
  const closure = (piece) => [piece, ...catalogue.get(piece).requires.flatMap(closure)];
  for (const group of groups) {
    const root = await testProject(t, { stack: group, syncSkills: false, materializeContracts: false });
    const { context } = await getContext({ paths: ['genesis/stack.md'], projectRoot: root });
    const sections = new Map(context.split(/^(?=### `[a-z0-9-]+`$)/mu)
      .map((part) => [/^### `([a-z0-9-]+)`$/mu.exec(part)?.[1], part.split(/\n## /u)[0]]));
    for (const piece of group) {
      assert.ok(sections.has(piece), `${piece} has its own guidance section`);
      assert.ok(closure(piece).some((member) => sections.get(member)?.includes('integrations.json')), `${piece}'s guidance names integrations.json`);
    }
  }
});

test('context exposes exact durable project Stack contracts on demand', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit-mysql'],
    files: { 'src/server.js': 'export function startServer() {}\n' },
  });

  const result = await getContext({ paths: ['src/server.js'], projectRoot: root });

  assert.match(result.context, /## Project Stack contracts/u);
  assert.match(result.context, /### `## Resources`/u);
  assert.match(result.context, /"database": "DB_NAME"/u);
  assert.match(result.context, /### `## Verification`/u);
  assert.match(result.context, /### `## Outputs`/u);
  assert.match(result.context, /Genesis executes only Verification/u);
  // The selection and its Verification commands, as the result gives them and as the context lists them.
  assert.deepEqual(result.components, ['nodejs', 'jskit', 'mysql', 'jskit-mysql']);
  assert.deepEqual(result.verificationCommands.find(({ label }) => label === 'lint'), { label: 'lint', argv: ['npm', 'run', 'lint'] });
  assert.match(result.context, /\n## Verification\n\n(?:- .+\n)*- lint: `npm` `run` `lint`\n/u);
  // The project's synced Agent Skills, with the path each is read from.
  assert.match(result.context, /\n## Agent Skills\n\nThe following Agent Skills are available[\s\S]*- `genesis-project` — [^\n]+\n {2}Path: `\.agents\/skills\/genesis-project\/SKILL\.md`/u);
});

test('context indexes only the requested paths, so it reads no file elsewhere however many there are', async (t) => {
  const outside = {};
  for (const count of [3, 300]) {
    const files = { 'src/catalog/list.js': 'export function listItems() {}\nfunction normalizeItem() {}\n' };
    for (let index = 0; index < count; index += 1) files[`src/other/part${index}.js`] = `export function part${index}() {}\n`;
    const root = await realpath(await testProject(t, { stack: ['nodejs'], files }));
    const opened = [];
    const { open, readFile } = fsPromises;
    const record = (file) => { if (String(file).startsWith(path.join(root, 'src', 'other') + path.sep)) opened.push(String(file)); };
    fsPromises.open = function countedOpen(file, ...rest) { record(file); return open.call(this, file, ...rest); };
    fsPromises.readFile = function countedRead(file, ...rest) { record(file); return readFile.call(this, file, ...rest); };
    syncBuiltinESMExports();
    let result;
    try { result = await getContext({ projectRoot: root, paths: ['src/catalog'] }); }
    finally {
      fsPromises.open = open;
      fsPromises.readFile = readFile;
      syncBuiltinESMExports();
    }
    assert.deepEqual(result.functions.map(({ name }) => name), ['listItems', 'normalizeItem']);
    outside[count] = opened.length;
  }
  assert.deepEqual(outside, { 3: 0, 300: 0 });
});

test('context lists the first 100 functions of its paths and points at the index for the rest', async (t) => {
  const source = Array.from({ length: 105 }, (_, index) => `export function step${String(index).padStart(3, '0')}() {}\n`).join('');
  const root = await testProject(t, { stack: ['nodejs'], files: { 'src/steps.js': source } });
  const result = await getContext({ projectRoot: root, paths: ['src/steps.js'] });
  assert.equal(result.functions.length, 105);
  const listed = result.context.split('\n').filter((line) => /^- \S+ `[^`]*step\d{3}\(\)`/u.test(line));
  assert.equal(listed.length, 100);
  assert.match(result.context, /\n- \.\.\. and 5 more; run the Genesis `index src\/steps\.js` operation\.\n/u);
});
