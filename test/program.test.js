import assert from 'node:assert/strict';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { inspectProgram } from '../src/index/program.js';
import { testProject, writeSubsystemMap } from './helpers.js';

// The Program refusals subsystems.test.js leaves out, each with the module, its line, what to change and the guide.
const file = 'genesis/program/forms/render.md';
const guide = 'See Program modules in `genesis --help`.';
const module = (sources, rest = '## Public contract\nReturns a form.\n') => `# Render\n\n## Sources\n${sources}\n\n${rest}`;

async function project(t) {
  const root = await testProject(t, { stack: [], syncSkills: false, files: {
    'src/forms.js': 'export function render() {}\n',
    'src/shared/helper.js': 'export const helper = 1;\n',
    // A real file, so only its being agent material refuses it.
    '.agents/skills/genesis-project/SKILL.md': '# Genesis project\n',
    [file]: module('- Main: `src/forms.js`'),
  } });
  await writeSubsystemMap(root, [['forms', [file], '.']]);
  return root;
}

async function assertRefused(root, { code, where, line, phrases }) {
  await assert.rejects(inspectProgram(root), (error) => {
    assert.equal(error.code, code, error.message);
    assert.ok(error.message.startsWith(line === undefined ? `${where}: ` : `${where}:${line}: `), error.message);
    assert.equal(error.details.path, where, error.message);
    assert.equal(error.details.line, line, error.message);
    for (const phrase of phrases) assert.ok(error.message.includes(phrase), `${error.message}\nlacks: ${phrase}`);
    assert.ok(error.message.endsWith(guide), error.message);
    return true;
  });
}

test('each malformed module is refused, naming its line, what to change and where the format is', async (t) => {
  const root = await project(t);
  assert.equal((await inspectProgram(root)).modules[0].mainSource, 'src/forms.js');
  const cases = {
    'no title': ['\n## Sources\n- Main: `src/forms.js`\n\n## Public contract\nReturns a form.\n', 'PROGRAM_INVALID', undefined,
      ['has no title; start it with one `# <operation name>` line.']],
    'no Sources': ['# Render\n\n## Public contract\nReturns a form.\n', 'PROGRAM_INVALID', undefined,
      ['has no `## Sources` heading']],
    'a second Sources': [module('- Main: `src/forms.js`\n\n## Sources\n- `src/shared/helper.js`'), 'PROGRAM_INVALID', 6,
      ['has a second `## Sources` (the first is on line 3)']],
    'a second Public contract': [module('- Main: `src/forms.js`', '## Public contract\nReturns a form.\n\n## Public contract\nAgain.\n'),
      'PROGRAM_INVALID', 9, ['has a second `## Public contract` (the first is on line 6)']],
    'no source at all': ['# Render\n\n## Sources\n\n## Public contract\nReturns a form.\n', 'PROGRAM_MAIN_REQUIRED', 3,
      ['`## Sources` lists no source', '- Main: `path/to/source`']],
    'a second Implementation map': [module('- Main: `src/forms.js`',
      '## Public contract\nReturns a form.\n\n## Implementation map\n- a\n\n## Implementation map\n- b\n'),
    'PROGRAM_INVALID', 12, ['has a second `## Implementation map` (the first is on line 9); merge them into one.']],
    'a Genesis document as a source': [module('- Main: `src/forms.js`\n- `genesis/blueprint.md`'), 'PROGRAM_SOURCE_MISSING', 5,
      ['cites `genesis/blueprint.md`, which is Genesis or agent material, not a project source']],
    'an agent skill copy as a source': [module('- Main: `src/forms.js`\n- `.agents/skills/genesis-project/SKILL.md`'),
      'PROGRAM_SOURCE_MISSING', 5, ['cites `.agents/skills/genesis-project/SKILL.md`, which is Genesis or agent material']],
    'a folder as a source': [module('- Main: `src/forms.js`\n- `src/shared`'), 'PROGRAM_SOURCE_MISSING', 5,
      ['cites `src/shared`, which is not a file in the project']],
    'a file in a folder that does not exist': [module('- Main: `src/forms.js`\n- `src/gone/helper.js`'), 'PROGRAM_SOURCE_MISSING', 5,
      ['cites `src/gone/helper.js`, which is not a file in the project']],
  };
  for (const [name, [source, code, line, phrases]] of Object.entries(cases)) {
    await t.test(name, async () => {
      await writeFile(path.join(root, file), source);
      await assertRefused(root, { code, where: file, line, phrases });
    });
  }
});

test('a cited link counts as the file or folder it reaches', async (t) => {
  const root = await project(t);
  await symlink('shared/helper.js', path.join(root, 'src/helper-link.js'));
  await symlink('shared', path.join(root, 'src/shared-link'));
  await writeFile(path.join(root, file), module('- Main: `src/forms.js`\n- `src/helper-link.js`'));
  assert.deepEqual((await inspectProgram(root)).modules[0].sources, ['src/forms.js', 'src/helper-link.js']);
  await writeFile(path.join(root, file), module('- Main: `src/forms.js`\n- `src/shared-link`'));
  await assertRefused(root, { code: 'PROGRAM_SOURCE_MISSING', where: file, line: 5, phrases: ['cites `src/shared-link`, which is not a file'] });
});

test('the Program holds only Markdown modules under plain lowercase names', async (t) => {
  const root = await project(t);
  await t.test('a file that is not Markdown', async () => {
    const notes = 'genesis/program/forms/notes.txt';
    await writeFile(path.join(root, notes), 'Notes.\n');
    try {
      await assertRefused(root, { code: 'PROGRAM_INVALID', where: notes, line: undefined,
        phrases: ['Program holds only directories and Markdown modules (.md); move this file out of genesis/program/ or delete it.'] });
    } finally { await rm(path.join(root, notes)); }
  });
  for (const [name, segment] of [['genesis/program/forms/Render_Two.md', 'Render_Two'], ['genesis/program/Forms/render.md', 'Forms']]) {
    await t.test(`a module named ${name}`, async () => {
      await mkdir(path.dirname(path.join(root, name)), { recursive: true });
      await writeFile(path.join(root, name), module('- Main: `src/forms.js`'));
      try {
        await assertRefused(root, { code: 'PROGRAM_INVALID', where: name, line: undefined,
          phrases: [`\`${segment}\` in its path is not a plain lowercase name`, 'such as genesis/program/billing/create-invoice.md'] });
      } finally { await rm(path.join(root, name)); }
    });
  }
  assert.equal((await inspectProgram(root)).modules.length, 1);
});
