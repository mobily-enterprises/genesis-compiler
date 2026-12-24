import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { listTemplates } from '../src/index.js';
// Loaded for its Git isolation: this file's own Git commands read none of the machine's configuration.
import { initGitRepository } from './helpers.js';

const exec = promisify(execFile);
const starter = { id: 'nodejs/public', technology: 'nodejs', name: 'Public', repository: 'https://example.test/seed.git', branch: 'main' };

// A folder of this file's own, outside any Genesis project: explicit catalogues need none.
async function folder(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'genesis-template-catalog-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

const refusal = (message) => (error) => {
  assert.equal(error.code, 'TEMPLATE_CATALOG_INVALID', error.message);
  assert.equal(error.message, message);
  return true;
};

test('a catalogue entry lists as its namespaced id, technology, variant and trimmed name and description', async (t) => {
  const root = await folder(t);
  const catalog = { schemaVersion: 1, templates: [
    { ...starter, name: '  Public  ', description: '  A public app.  ' },
    { ...starter, id: 'nodejs/accounts', name: 'Accounts', folder: 'accounts', description: 7 },
  ] };
  const listed = await listTemplates({ projectRoot: root, templateSources: [{ namespace: 'company', catalog }] });
  assert.deepEqual(listed.templates, [
    { id: 'company:nodejs/public', namespace: 'company', technology: 'nodejs', variant: 'public', name: 'Public',
      description: 'A public app.', repository: starter.repository, branch: 'main' },
    { id: 'company:nodejs/accounts', namespace: 'company', technology: 'nodejs', variant: 'accounts', name: 'Accounts',
      description: '', repository: starter.repository, branch: 'main', folder: 'accounts' },
  ]);
});

test('a catalogue without schemaVersion 1 and a templates list is refused', async (t) => {
  const root = await folder(t);
  const message = 'A template catalogue requires a namespace, schemaVersion 1, and templates.';
  for (const catalog of [{ schemaVersion: 2, templates: [starter] }, { templates: [starter] }, { schemaVersion: 1 }, { schemaVersion: 1, templates: {} }]) {
    await assert.rejects(listTemplates({ projectRoot: root, templateSources: [{ namespace: 'company', catalog }] }), refusal(message), JSON.stringify(catalog));
  }
});

test('each malformed catalogue entry is refused, naming its id', async (t) => {
  const root = await folder(t);
  const entries = {
    'an id without a variant': { ...starter, id: 'nodejs' },
    'an id in capitals': { ...starter, id: 'NodeJS/public' },
    'a blank name': { ...starter, name: '   ' },
    'no name': { ...starter, name: undefined },
    'no repository': { ...starter, repository: '' },
    'no branch': { ...starter, branch: undefined },
    'a technology its id does not name': { ...starter, technology: 'python' },
    'a folder that is not a string': { ...starter, folder: 3 },
  };
  for (const [name, entry] of Object.entries(entries)) {
    await t.test(name, () => assert.rejects(
      listTemplates({ projectRoot: root, templateSources: [{ namespace: 'company', catalog: { schemaVersion: 1, templates: [entry] } }] }),
      refusal(`Invalid or duplicate template in company: ${entry.id}.`)));
  }
  await t.test('no id', () => assert.rejects(
    listTemplates({ projectRoot: root, templateSources: [{ namespace: 'company', catalog: { schemaVersion: 1, templates: [{ ...starter, id: undefined }] } }] }),
    refusal('Invalid or duplicate template in company: (missing id).')));
});

test('a source namespace that is not a plain lowercase name is refused', async (t) => {
  const root = await folder(t);
  for (const namespace of ['Company', 'company:x', '', '9company']) {
    await assert.rejects(listTemplates({ projectRoot: root, templateSources: [{ namespace, catalog: { schemaVersion: 1, templates: [starter] } }] }),
      refusal(`Duplicate or invalid template source namespace: ${namespace}.`), namespace);
  }
});

test('an installed Stack package contributes its declared catalogue, and a missing, misdeclared or absent one is refused', async (t) => {
  const root = await folder(t);
  const install = async (name, genesis, catalog) => {
    const directory = path.join(root, 'node_modules', name);
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'package.json'), JSON.stringify({ name, ...(genesis ? { genesis } : {}) }));
    if (catalog) await writeFile(path.join(directory, 'genesis.templates.json'), JSON.stringify(catalog));
  };
  const declared = { templates: { namespace: 'company', path: 'genesis.templates.json' } };
  await install('company-stack', declared, { schemaVersion: 1, templates: [starter] });
  await install('plain-stack', { stackPieces: 'stacks' });
  await install('elsewhere-stack', { templates: { namespace: 'elsewhere', path: 'catalogue.json' } }, { schemaVersion: 1, templates: [starter] });
  await install('unnamed-stack', { templates: { namespace: 'Bad', path: 'genesis.templates.json' } }, { schemaVersion: 1, templates: [starter] });
  await install('empty-stack', { templates: { namespace: 'empty', path: 'genesis.templates.json' } });

  const listed = await listTemplates({ projectRoot: root, stackPackages: ['company-stack', 'plain-stack'] });
  assert.deepEqual(listed.templates.map(({ id }) => id), ['company:nodejs/public'], 'a package that declares no catalogue adds none');
  const refused = {
    'missing-stack': 'Configured Stack package is not installed: missing-stack.',
    'elsewhere-stack': 'Invalid template declaration in elsewhere-stack.',
    'unnamed-stack': 'Invalid template declaration in unnamed-stack.',
    'empty-stack': 'empty-stack/genesis.templates.json is missing or not valid JSON.',
  };
  for (const [name, message] of Object.entries(refused)) {
    await t.test(name, () => assert.rejects(listTemplates({ projectRoot: root, stackPackages: [name] }), refusal(message)));
  }
});

test('a repository source without genesis.templates.json on its branch is refused, naming the source', async (t) => {
  const root = await folder(t);
  const repository = path.join(root, 'starters');
  await mkdir(repository);
  await initGitRepository(repository);
  await writeFile(path.join(repository, 'README.md'), 'Starters.\n');
  await exec('git', ['add', '-A'], { cwd: repository });
  await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--quiet', '-m', 'Starters'], { cwd: repository });
  const branch = (await exec('git', ['branch', '--show-current'], { cwd: repository })).stdout.trim();
  await assert.rejects(listTemplates({ projectRoot: root, scratchRoot: root, templateSources: [{ namespace: 'company', repository, branch }] }),
    refusal('company does not contain genesis.templates.json.'));
  await writeFile(path.join(repository, 'genesis.templates.json'), '{ "schemaVersion": 1, ');
  await exec('git', ['add', '-A'], { cwd: repository });
  await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--quiet', '-m', 'Catalogue'], { cwd: repository });
  await assert.rejects(listTemplates({ projectRoot: root, scratchRoot: root, templateSources: [{ namespace: 'company', repository, branch }] }),
    refusal('company/genesis.templates.json is not valid JSON.'));
});
