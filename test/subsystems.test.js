import assert from 'node:assert/strict';
import { mkdir, readFile, rename, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { inspectSubsystems, getContext, indexCodebase, generatePrompt, initialize, inspectProject } from '../src/index.js';
import { inspectProgram } from '../src/index/program.js';
import { checkProject } from '../src/index/check.js';
import { testProject } from './helpers.js';

const entry = (id, program = '- Nothing.', owned = '- Nothing.', used = '- Nothing.') => `## \`${id}\` ${id}\n\nOwns ${id}.\n\n### Source\n- Directory \`${id === 'forms' ? 'src' : id}\`\n\n### Program\n${program}\n\n### Data owned\n${owned}\n\n### Data used\n${used}\n`;
const map = (...entries) => `# Subsystems\n\n${entries.join('\n')}\n${entry('project').replace('- Directory `project`', '- Directory `.`')}`;
const file = 'genesis/program/unrelated/render.md';
async function fixture(t) {
  return testProject(t, { stack: ['jskit-mysql'], files: {
    'src/forms.js': 'export function render() {}\n',
    [file]: '# Render\n\nRenders forms.\n\n## Sources\n- Main: `src/forms.js`\n\n## Public contract\nReturns a form.\n',
    'genesis/subsystems.md': map(entry('forms', `- \`${file}\``, '- Table `database` `default` `forms`'), entry('accounts', '- Nothing.', '- Table `database` `default` `users`')),
  } });
}

test('authored membership connects operations, context and City independently of folders', async (t) => {
  const root = await fixture(t);
  const inspected = await inspectProgram(root);
  assert.equal(inspected.modules[0].subsystem, 'forms');
  assert.equal(inspected.modules[0].mainSource, 'src/forms.js');
  assert.deepEqual(inspected.subsystems, ['forms', 'accounts', 'project']);
  const context = await getContext({ projectRoot: root, paths: ['src/forms.js'] });
  assert.deepEqual(context.subsystems.map(({ id }) => id), ['forms']);
  assert.equal(context.subsystems[0].dataOwned[0].table, 'forms');
  const city = await indexCodebase({ projectRoot: root });
  assert.equal(city.program.districts.length, 3);
  assert.equal(city.program.buildings[0].districtId, 'subsystem:forms');
  assert.equal(city.program.buildings[0].mainSource, 'src/forms.js');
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
  await writeFile(path.join(root, file), `# Render\n\nRenders forms.\n\n## Sources\n- Main: \`src/forms.js\`\n\n## Public contract\n\n${publicContract}\n`);
  const inspected = await inspectProgram(root);
  assert.equal(inspected.subsystemMap.subsystems[0].description, description);
  assert.equal(inspected.modules[0].publicContract, publicContract);
  const city = await indexCodebase({ projectRoot: root });
  assert.equal(city.program.districts[0].description, description);
  assert.equal(city.program.buildings[0].publicContract, publicContract);
});

test('regenerated owners retain rich explanations and reconnect the same Program and main file', async t => {
  const root = await fixture(t);
  const before = (await indexCodebase({ projectRoot: root })).machine.architecture;
  const description = 'Builds and validates forms.\n\nOwns presentation and validation; account services supply identity.';
  await writeFile(path.join(root, 'genesis/subsystems.md'), map(
    entry('forms', `- \`${file}\``).replace('`forms` forms', '`form-editor` Form editor').replace('Owns forms.', description),
    entry('accounts'),
  ));
  const after = (await indexCodebase({ projectRoot: root })).machine.architecture;
  assert.equal(after.subsystems.find(owner => owner.root === 'src').authoredId, 'form-editor');
  assert.equal(after.subsystems.find(owner => owner.root === 'src').description, description);
  assert.equal(after.program.modules[0].id, before.program.modules[0].id);
  assert.equal(after.program.modules[0].subsystemId, after.files.find(file => file.path === 'src/forms.js').subsystemId);
  assert.equal(after.program.modules[0].mainSource, 'src/forms.js');
  assert.deepEqual(after.program.modules[0].sources, ['src/forms.js']);
});

test('preserving contract whitespace still rejects a blank public contract', async (t) => {
  const root = await fixture(t);
  await writeFile(path.join(root, file), '# Render\n\nRenders forms.\n\n## Sources\n- Main: `src/forms.js`\n\n## Public contract\n\n  \n\t\n');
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
  const table = '- Table `database` `default` `records`';
  // Each map breaks one rule, and its refusal names that rule.
  const invalid = [
    ['# Subsystems\n', 'An empty map must say - Nothing.'],
    ['Subsystems\n\n- Nothing.\n', 'Expected # Subsystems.'],
    ['# Subsystems\n\nStray text.\n', 'Expected a subsystem heading or - Nothing.'],
    [map(entry('a')).replace('Owns a.\n', ''), 'Subsystem a needs a responsibility'],
    [map(entry('a')).replace('### Source\n- Directory `a`\n\n', ''), 'Subsystem a needs a responsibility and Source, Program, Data owned, Data used sections.'],
    [map(entry('a')).replace('### Source\n- Directory `a`\n', '### Source\n'), 'Subsystem a Source requires one Directory.'],
    [map(entry('a')).replace('### Data used\n- Nothing.\n', '### Data used\n- Nothing.\n\n### Program\n- Nothing.\n'), 'Duplicate Program section.'],
    [map(entry('a')).replace('### Data used', '### Unknown'), 'Unexpected heading: ### Unknown'],
    ...['../a', '/a', 'a/./b', 'a//b', 'a\\b', 'a/'].map((directory) => [map(entry('a')).replace('- Directory `a`', `- Directory \`${directory}\``), 'Source requires exactly one canonical project-relative Directory.']),
    [map(entry('a')).replace('- Directory `a`', '- Directory `a`\n- Directory `b`'), 'Source requires exactly one canonical project-relative Directory.'],
    [map(entry('a', '- Nothing.\n- Nothing.')), 'Nothing must be the only section entry.'],
    [map(entry('a', `- Nothing.\n- \`${file}\``)), 'Nothing must be the only section entry.'],
    [map(entry('a', `- \`${file}\`\n- Nothing.`)), 'Nothing must be the only section entry.'],
    [map(entry('a', '')), 'a: empty sections must say - Nothing.'],
    [map(entry('a', '- Nothing.', `${table}\n${table}`)), 'a: duplicate dataOwned entry.'],
    [map(entry('a', '- Nothing.', '- Table `database` `records`')), 'Expected Table resource, schema, and table: - Table `database` `records`'],
    [map(entry('a', '- Nothing.', '- Table `unknown` `default` `forms`')), 'Undeclared Stack resource: unknown.'],
    [map(entry('forms'), entry('forms')), 'Duplicate subsystem forms.'],
    [map(entry('a'), entry('b').replace('- Directory `b`', '- Directory `a`')), 'Directory has multiple subsystem owners: a.'],
    [map(entry('a', `- \`${file}\``), entry('b', `- \`${file}\``)), `Program operation has multiple owners: ${file}.`],
    [map(entry('a', '- Nothing.', '- Table `database` `default` `forms`'), entry('b', '- Nothing.', '- Table `database` `default` `forms`')), 'Table has multiple owners:'],
    [map(entry('a', '- Nothing.', '- Nothing.', '- Table `database` `default` `unknown`')), 'a: Data used must reference a table owned by another declared subsystem.'],
    [map(entry('a', '- Nothing.', table, table)), 'a: Data used must reference a table owned by another declared subsystem.'],
    [map(entry('a', '- `../outside.md`')), 'Invalid Program reference: - `../outside.md`'],
    [map(entry('a', '- `genesis/program/Upper.md`')), 'Invalid Program reference: - `genesis/program/Upper.md`'],
  ];
  // Every map is tried, so one run names each rule that no longer refuses as it should.
  const wrong = [];
  for (const [source, reason] of invalid) {
    await writeFile(path.join(root, 'genesis/subsystems.md'), source);
    const outcome = await inspectSubsystems({ projectRoot: root }).then(() => 'accepted', (error) => (
      error.code === 'SUBSYSTEMS_INVALID' && error.message.startsWith('genesis/subsystems.md: ') && error.message.includes(reason)
        ? null : `${error.code}: ${error.message}`));
    if (outcome) wrong.push({ reason, outcome });
  }
  assert.deepEqual(wrong, []);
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
  await writeFile(path.join(root, 'genesis/subsystems.md'), map(entry('forms', `- \`${file}\``).replace('- Directory `src`', '- Directory `src/forms`'), entry('library').replace('- Directory `library`', '- Directory `src/library`')));
  await mkdir(path.join(root, 'src/forms'));
  await mkdir(path.join(root, 'src/library'));
  await rename(path.join(root, 'src/forms.js'), path.join(root, 'src/forms/render.js'));
  await writeFile(path.join(root, 'src/library/math.rs'), 'pub fn support() {}\n');
  await writeFile(path.join(root, file), '# Render\n\nRenders forms.\n\n## Sources\n- `src/library/math.rs`\n- Main: `src/forms/render.js`\n\n## Public contract\nReturns a form.\n');
  const result = await inspectProgram(root);
  assert.equal(result.modules[0].subsystem, 'forms');
  assert.deepEqual(result.modules[0].sources, ['src/library/math.rs', 'src/forms/render.js']);
  assert.equal(result.modules[0].mainSource, 'src/forms/render.js');
});

test('Program requires exactly one explicit main source, never the first source by default', async t => {
  const root = await fixture(t);
  for (const sources of ['- `src/forms.js`', '- Main: `src/forms.js`\n- Main: `src/forms.js`']) {
    await writeFile(path.join(root, file), `# Render\n\n## Sources\n${sources}\n\n## Public contract\nReturns a form.\n`);
    await assert.rejects(inspectProgram(root), error => error.code === 'PROGRAM_MAIN_REQUIRED' && error.message.includes('- Main:'));
  }
});

test('the main source belongs to the exact directory owner, including nested subsystems', async t => {
  const root = await fixture(t);
  await writeFile(path.join(root, 'genesis/subsystems.md'), map(entry('forms', `- \`${file}\``), entry('library').replace('- Directory `library`', '- Directory `src/nested`')));
  await mkdir(path.join(root, 'src/nested'));
  await writeFile(path.join(root, 'src/nested/helper.py'), 'def helper(): pass\n');
  await writeFile(path.join(root, file), '# Render\n\n## Sources\n- `src/forms.js`\n- Main: `src/nested/helper.py`\n\n## Public contract\nReturns a form.\n');
  await assert.rejects(inspectProgram(root), { code: 'PROGRAM_MAIN_OWNER' });
  await writeFile(path.join(root, file), '# Render\n\n## Sources\n- `src/nested/helper.py`\n- Main: `src/forms.js`\n\n## Public contract\nReturns a form.\n');
  assert.equal((await inspectProgram(root)).modules[0].mainSource, 'src/forms.js');
  await writeFile(path.join(root, file), '# Render\n\n## Sources\n- Main: `src/missing.go`\n\n## Public contract\nReturns a form.\n');
  await assert.rejects(inspectProgram(root), { code: 'PROGRAM_SOURCE_MISSING' });
});

test('a project-root owner cannot take a one-letter subsystem anchor', async t => {
  const root = await fixture(t);
  await mkdir(path.join(root, 'a'));
  await rename(path.join(root, 'src/forms.js'), path.join(root, 'a/forms.js'));
  await writeFile(path.join(root, 'genesis/subsystems.md'), `# Subsystems\n\n${entry('project').replace('- Directory `project`', '- Directory `.`')}\n${entry('forms', `- \`${file}\``).replace('- Directory `src`', '- Directory `a`')}`);
  await writeFile(path.join(root, file), '# Render\n\n## Sources\n- Main: `a/forms.js`\n\n## Public contract\nReturns a form.\n');
  assert.equal((await inspectProgram(root)).modules[0].mainSource, 'a/forms.js');
});

test('lines inside fenced code blocks are content, never a module\'s title or sections', async t => {
  const root = await fixture(t);
  // A session stopped at "has a second `# ` title" for a gitignore comment quoted in a module's contract.
  const contract = 'Adds this block:\n\n```gitignore\n# Generated copies\n/build/\n```\n\n~~~~markdown\n## Sources\n```\n## Public contract\n~~~~\n\nDone.';
  await writeFile(path.join(root, file), `# Render\n\n## Sources\n- Main: \`src/forms.js\`\n\n## Public contract\n${contract}\n\n## Implementation map\n- render\n`);
  const [module] = (await inspectProgram(root)).modules;
  assert.equal(module.title, 'Render');
  assert.equal(module.publicContract, contract);
  assert.equal(module.implementationMap, '- render');
});

test('every Program refusal names the module, its line, what to change and where the format is', async t => {
  const root = await fixture(t);
  const guide = 'See Program modules in `genesis --help`.';
  const module = (sources, contract = 'Returns a form.') => `# Render\n\nRenders forms.\n\n## Sources\n${sources}\n\n## Public contract\n${contract}\n`;
  const cases = [
    // A session stopped at "needs distinct backticked source bullets" for function names after the paths.
    [module('- Main: `src/forms.js`\n- `src/library/render.js` render(), validate()'), 'PROGRAM_INVALID', 7, ['"render(), validate()" after its path', '- `path/to/source`', '- Main: `path/to/source`']],
    [module('- Main: `src/forms.js`\n* `src/library/render.js`'), 'PROGRAM_INVALID', 7, ['"* `src/library/render.js`" is not a Sources bullet', '- `path/to/source`']],
    [module('- Main: `src/forms.js`\n- `src/forms.js`'), 'PROGRAM_INVALID', 7, ['cites `src/forms.js` again (first on line 6)']],
    [module('- Main: `src/forms.js`\n- `./src/forms.js`'), 'PROGRAM_INVALID', 7, ['cites `src/forms.js` again (first on line 6)']],
    [module('- Main: `src/forms.js`\n- `../outside.js`'), 'PROGRAM_INVALID', 7, ['cites `../outside.js`, which is outside the project', '- `path/to/source`']],
    [module('- Main: `/etc/forms.js`'), 'PROGRAM_INVALID', 6, ['cites `/etc/forms.js`, which is outside the project']],
    // 24 Dec 2026 (test pass): a path that is not canonical (a backslash, a NUL) had no test.
    [module('- Main: `src\\forms.js`'), 'PROGRAM_INVALID', 6, ['cites `src\\forms.js`, which is outside the project']],
    [module('- Main: `src/forms.js\0`'), 'PROGRAM_INVALID', 6, ['cites `src/forms.js\0`, which is outside the project']],
    [module('- `src/forms.js`'), 'PROGRAM_MAIN_REQUIRED', 5, ['has no Main source bullet', '- Main: `path/to/source`']],
    [module('- Main: `src/forms.js`\n- Main: `src/forms.js`'), 'PROGRAM_MAIN_REQUIRED', 7, ['second Main source bullet (the first is on line 6)', '- Main:']],
    [module('- Main: `src/forms.js`', ''), 'PROGRAM_INVALID', 8, ['`## Public contract` is empty']],
    [module('- Main: `src/forms.js`\n- `src/missing.js`'), 'PROGRAM_SOURCE_MISSING', 7, ['cites `src/missing.js`, which is not a file in the project']],
    ['# Render\n\n# Again\n\n## Sources\n- Main: `src/forms.js`\n\n## Public contract\nReturns a form.\n', 'PROGRAM_INVALID', 3, ['second `# ` title (the first is on line 1)']],
    ['# Render\n\n## Public contract\nReturns a form.\n\n## Sources\n- Main: `src/forms.js`\n', 'PROGRAM_INVALID', 6, ['`## Sources` comes after `## Public contract` (line 3)']],
    ['# Render\n\n## Sources\n- Main: `src/forms.js`\n', 'PROGRAM_INVALID', undefined, ['has no `## Public contract` heading']],
  ];
  for (const [source, code, line, phrases] of cases) {
    await writeFile(path.join(root, file), source);
    await assert.rejects(inspectProgram(root), (error) => {
      assert.equal(error.code, code, source);
      assert.ok(error.message.startsWith(line === undefined ? `${file}: ` : `${file}:${line}: `), error.message);
      assert.equal(error.details.line, line, error.message);
      for (const phrase of phrases) assert.ok(error.message.includes(phrase), `${error.message}\nlacks: ${phrase}`);
      assert.ok(error.message.endsWith(guide), error.message);
      return true;
    });
  }
  // A Main source outside the module's subsystem names that line and the directory it must come from.
  await writeFile(path.join(root, 'genesis/subsystems.md'), map(entry('forms', `- \`${file}\``), entry('library').replace('- Directory `library`', '- Directory `src/nested`')));
  await mkdir(path.join(root, 'src/nested'));
  await writeFile(path.join(root, 'src/nested/helper.py'), 'def helper(): pass\n');
  await writeFile(path.join(root, file), module('- `src/forms.js`\n- Main: `src/nested/helper.py`'));
  await assert.rejects(inspectProgram(root), (error) => error.code === 'PROGRAM_MAIN_OWNER'
    && error.message.startsWith(`${file}:7: its Main source \`src/nested/helper.py\` belongs to subsystem \`library\``)
    && error.message.includes('which owns directory `src`'));
});

// The map's Tables are checked against the Stack the caller reads, with the Stack packages it passes.
test('the subsystem map reads the Stack with the Stack packages its caller passes', async (t) => {
  const root = await fixture(t);
  const stackPath = path.join(root, 'genesis/stack.md');
  const source = await readFile(stackPath, 'utf8');
  const unlisted = source.replace(/## Stack packages\n- `genesis-stack`\n\n/u, '');
  assert.notEqual(unlisted, source);
  await writeFile(stackPath, unlisted);
  const checked = await checkProject({ projectRoot: root, stackPackages: ['genesis-stack'] });
  assert.equal(checked.stack, 'valid');
  assert.equal(checked.program, 'valid', JSON.stringify(checked.diagnostics));
  assert.equal((await inspectSubsystems({ projectRoot: root, stackPackages: ['genesis-stack'] })).status, 'valid');
});
