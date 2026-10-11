import assert from 'node:assert/strict';
import { writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { inspectSubsystems, getContext, indexCodebase, generatePrompt, initialize, inspectProject } from '../src/index.js';
import { inspectProgram } from '../src/index/program.js';
import { testProject } from './helpers.js';

const entry = (id, program = '- Nothing.', owned = '- Nothing.', used = '- Nothing.') => `## \`${id}\` ${id}\n\nOwns ${id}.\n\n### Source\n- Directory \`${id === 'forms' ? 'src' : id}\`\n\n### Program\n${program}\n\n### Data owned\n${owned}\n\n### Data used\n${used}\n`;
const map = (...entries) => `# Subsystems\n\n${entries.join('\n')}\n${entry('project').replace('- Directory `project`', '- Directory `.`')}`;
const file = 'genesis/program/unrelated/render.md';
async function fixture(t) {
  return testProject(t, { stack: ['jskit-mysql'], files: {
    'src/forms.js': 'export function render() {}\n',
    [file]: '# Render\n\nRenders forms.\n\n## Sources\n- `src/forms.js`\n\n## Public contract\nReturns a form.\n',
    'genesis/subsystems.md': map(entry('forms', `- \`${file}\``, '- Table `database` `default` `forms`'), entry('accounts', '- Nothing.', '- Table `database` `default` `users`')),
  } });
}

test('authored membership connects operations, context and City independently of folders', async (t) => {
  const root = await fixture(t);
  const inspected = await inspectProgram(root);
  assert.equal(inspected.modules[0].subsystem, 'forms');
  assert.deepEqual(inspected.subsystems, ['forms', 'accounts', 'project']);
  const context = await getContext({ projectRoot: root, paths: ['src/forms.js'] });
  assert.deepEqual(context.subsystems.map(({ id }) => id), ['forms']);
  assert.equal(context.subsystems[0].dataOwned[0].table, 'forms');
  const city = await indexCodebase({ projectRoot: root });
  assert.equal(city.program.districts.length, 3);
  assert.equal(city.program.buildings[0].districtId, 'subsystem:forms');
  const before = city.program.programHash;
  await writeFile(path.join(root, 'genesis/subsystems.md'), map(entry('forms', `- \`${file}\``, '- Table `database` `default` `definitions`')));
  assert.notEqual((await indexCodebase({ projectRoot: root })).program.programHash, before);
  const prompt = await generatePrompt({ projectRoot: root, task: 'program' });
  assert.match(prompt.prompt, /definitions/);
});

test('inspection and City preserve authored Markdown paragraphs and list spacing', async (t) => {
  const root = await fixture(t);
  const description = 'Owns forms.\n\nKeeps **validation** beside the form.\n\n- One responsibility\n  with a continued line.\n- Another responsibility';
  const publicContract = 'Submit a form.\n\nValidation errors stay beside their fields.\n\n- Keep the input.\n  Keep its order.\n\n```js\nconst first = 1;\n\nconst second = 2;\n```';
  const source = map(entry('forms', `- \`${file}\``)).replace('Owns forms.', description);
  await writeFile(path.join(root, 'genesis/subsystems.md'), source.replaceAll('\n', '\r\n'));
  await writeFile(path.join(root, file), `# Render\n\nRenders forms.\n\n## Sources\n- \`src/forms.js\`\n\n## Public contract\n\n${publicContract}\n`);
  const inspected = await inspectProgram(root);
  assert.equal(inspected.subsystemMap.subsystems[0].description, description);
  assert.equal(inspected.modules[0].publicContract, publicContract);
  const city = await indexCodebase({ projectRoot: root });
  assert.equal(city.program.districts[0].description, description);
  assert.equal(city.program.buildings[0].publicContract, publicContract);
});

test('preserving contract whitespace still rejects a blank public contract', async (t) => {
  const root = await fixture(t);
  await writeFile(path.join(root, file), '# Render\n\nRenders forms.\n\n## Sources\n- `src/forms.js`\n\n## Public contract\n\n  \n\t\n');
  await assert.rejects(inspectProgram(root), { code: 'PROGRAM_INVALID' });
});

test('Program requires a subsystem owner even when the map is missing or empty', async (t) => {
  const root = await fixture(t);
  await rm(path.join(root, 'genesis/subsystems.md'));
  await assert.rejects(inspectProgram(root), { code: 'SUBSYSTEMS_REQUIRED' });
  await writeFile(path.join(root, 'genesis/subsystems.md'), '# Subsystems\n\n- Nothing.\n');
  await assert.rejects(inspectProgram(root), { code: 'SUBSYSTEMS_REQUIRED' });
  await writeFile(path.join(root, 'genesis/subsystems.md'), map(entry('other')));
  await assert.rejects(inspectProgram(root), { code: 'SUBSYSTEMS_PROGRAM_UNASSIGNED' });
});

test('invalid ownership, references, and grammar fail explicitly', async (t) => {
  const root = await fixture(t);
  const invalid = [
    '# Subsystems\n',
    map(entry('a')).replace('### Source\n- Directory `a`\n\n', ''),
    map(entry('a', '- Nothing.', '- Table `unknown` `default` `forms`')),
    map(entry('forms'), entry('forms')),
    map(entry('a', `- \`${file}\``), entry('b', `- \`${file}\``)),
    map(entry('a', '- Nothing.', '- Table `database` `default` `forms`'), entry('b', '- Nothing.', '- Table `database` `default` `forms`')),
    map(entry('a', '- Nothing.', '- Nothing.', '- Table `database` `default` `unknown`')),
    map(entry('a', '- `../outside.md`')),
    map(entry('a')).replace('### Data used', '### Unknown'),
  ];
  for (const source of invalid) {
    await writeFile(path.join(root, 'genesis/subsystems.md'), source);
    await assert.rejects(inspectSubsystems({ projectRoot: root }), { code: 'SUBSYSTEMS_INVALID' });
  }
  await writeFile(path.join(root, 'genesis/subsystems.md'), map(entry('a', '- `genesis/program/missing.md`')));
  await assert.rejects(inspectProgram(root), { code: 'SUBSYSTEMS_PROGRAM_MISSING' });
});

test('initialization creates an empty map and preserves authored declarations', async (t) => {
  const root = await testProject(t, { stack: ['jskit-mysql'] });
  await initialize({ projectRoot: root });
  assert.equal((await inspectSubsystems({ projectRoot: root })).status, 'empty');
  await writeFile(path.join(root, 'genesis/subsystems.md'), map(entry('data', '- Nothing.', '- Table `database` `default` `records`')));
  await initialize({ projectRoot: root });
  assert.equal((await inspectSubsystems({ projectRoot: root })).subsystems[0].id, 'data');
  const city = await indexCodebase({ projectRoot: root });
  assert.equal(city.program.status, 'valid');
  assert.equal(city.program.districts[0].id, 'subsystem:data');
});

test('shared data use retains distinct resource and schema identities', async (t) => {
  const root = await fixture(t);
  await writeFile(path.join(root, 'genesis/subsystems.md'), map(
    entry('owner', `- \`${file}\``, '- Table `database` `first` `records`\n- Table `database` `second` `records`'),
    entry('reader', '- Nothing.', '- Nothing.', '- Table `database` `first` `records`'),
  ));
  const result = await inspectSubsystems({ projectRoot: root });
  assert.equal(result.subsystems[0].dataOwned.length, 2);
  assert.deepEqual(result.subsystems[1].dataUsed, [{ resource: 'database', schema: 'first', table: 'records' }]);
});


test('a Program has one owner while its sources may cite another subsystem library', async t => {
  const root = await fixture(t);
  await writeFile(path.join(root, 'src/library.js'), 'export function support() {}\n');
  await writeFile(path.join(root, file), '# Render\n\nRenders forms.\n\n## Sources\n- `src/forms.js`\n- `src/library.js`\n\n## Public contract\nReturns a form.\n');
  await writeFile(path.join(root, 'genesis/subsystems.md'), map(entry('forms', `- \`${file}\``).replace('- Directory `src`', '- Directory `.`'), entry('library').replace('- Directory `library`', '- Directory `src`')).replace(/\n## `project`[\s\S]*$/, ''));
  const result = await inspectProgram(root);
  assert.equal(result.modules[0].subsystem, 'forms');
  assert.deepEqual(result.modules[0].sources, ['src/forms.js', 'src/library.js']);
});
