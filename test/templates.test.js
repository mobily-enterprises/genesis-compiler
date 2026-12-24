import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsPromises, { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { promisify } from 'node:util';
import { addStack, applyTemplate, check, initialize, inspectProject, listTemplates } from '../src/index.js';
import { resolveTemplate } from '../src/index/template-catalog.js';
import { readGitSnapshot } from '../src/index/template-source.js';
// Loaded for its Git isolation: this file's own Git commands read none of the machine's configuration.
import { runCliInProcess } from './helpers.js';

const exec = promisify(execFile);
const stackPackages = ['genesis-stack'];

// 11 Dec 2026: the JSKIT starters moved from four branches of seed-jskit to four folders of its main, so one
// connected copy reaches them all; the other frameworks keep their basic branch.
test('official catalogue offers the JSKIT starters first, then one basic starter per framework', async () => {
  const catalog = JSON.parse(await readFile(new URL('../packages/genesis-stack/genesis.templates.json', import.meta.url), 'utf8'));
  assert.deepEqual(catalog.templates.map(({ id, branch, folder, name }) => ({ id, branch, folder, name })), [
    { id: 'jskit/public', branch: 'main', folder: 'public', name: 'JSKIT · Basic app' },
    { id: 'jskit/database', branch: 'main', folder: 'database', name: 'JSKIT · App with no users, but a database' },
    { id: 'jskit/accounts', branch: 'main', folder: 'accounts', name: 'JSKIT · App with users' },
    { id: 'jskit/accounts-hub', branch: 'main', folder: 'accounts-hub', name: 'JSKIT · Accounts hub' },
    { id: 'django/basic', branch: 'basic', folder: undefined, name: 'Django · Basic app' },
    { id: 'rails/basic', branch: 'basic', folder: undefined, name: 'Rails · Basic app' },
    { id: 'spring-boot/basic', branch: 'basic', folder: undefined, name: 'Spring Boot · Basic app' },
    { id: 'express/basic', branch: 'basic', folder: undefined, name: 'Express · Basic app' },
    { id: 'nextjs/basic', branch: 'basic', folder: undefined, name: 'Next.js · Basic app' }
  ]);
  for (const { technology, repository } of catalog.templates) {
    assert.equal(repository, `https://github.com/vibe64-dev/seed-${technology}.git`);
  }
});
// One committed starter and one initialized destination, built once; each test edits its own copy.
let prepared;
after(async () => { if (prepared) await rm(await prepared, { force: true, recursive: true }); });
async function preparedFixture() {
  prepared ??= (async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-templates-prepared-'));
    await prepareFixture(path.join(root, 'source'), path.join(root, 'target'));
    return root;
  })();
  return prepared;
}
async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-templates-test-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  // Verbatim, the Claude skill links stay relative to their own project.
  await cp(await preparedFixture(), root, { recursive: true, verbatimSymlinks: true });
  const source = path.join(root, 'source');
  const target = path.join(root, 'target');
  const catalog = { schemaVersion: 1, templates: [{ id: 'nodejs/public', technology: 'nodejs', name: 'Public', repository: source, branch: 'public' }] };
  return { source, target, catalog, options: { projectRoot: target, stackPackages, templateId: 'test:nodejs/public', templateSources: [{ namespace: 'test', catalog }] } };
}
async function prepareFixture(source, target) {
  for (const cwd of [source, target]) {
    await mkdir(cwd);
    await exec('git', ['init', '--quiet', '--initial-branch=public'], { cwd });
    await initialize({ projectRoot: cwd, stackPackages });
  }
  await addStack({ projectRoot: source, stackPackages, pieces: ['nodejs'] });
  await writeFile(path.join(source, 'genesis/blueprint.md'), '# Blueprint\n\nA small command-line application.\n');
  await writeFile(path.join(source, 'app.js'), 'console.log("starter");\n');
  await writeFile(path.join(source, '.gitignore'), 'node_modules\n');
  await mkdir(path.join(source, 'genesis/program'), { recursive: true });
  await writeFile(path.join(source, 'genesis/program/run.md'), '# Run the application\n\nPrint the starter greeting.\n\n## Sources\n\n- Main: `app.js`\n\n## Public contract\n\nRunning the application prints a greeting.\n');
  await writeFile(path.join(source, 'genesis/subsystems.md'), '# Subsystems\n\n## `application` Application\n\nOwns the greeting.\n\n### Source\n\n- Directory `.`\n\n### Program\n\n- `genesis/program/run.md`\n\n### Data owned\n\n- Nothing.\n\n### Data used\n\n- Nothing.\n');
  await commit(source);
}
async function commit(cwd) {
  await exec('git', ['add', '-A'], { cwd });
  await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit', '--quiet', '-m', 'Template'], { cwd });
}

test('catalogue namespaces retain competing offers and require an explicit selection', async (t) => {
  const { target, catalog } = await fixture(t);
  const sources = ['official', 'company'].map((namespace) => ({ namespace, catalog }));
  const { templates } = await listTemplates({ projectRoot: target, templateSources: sources });
  assert.equal(templates.length, 2);
  assert.throws(() => resolveTemplate(templates, 'nodejs/public'), { code: 'TEMPLATE_AMBIGUOUS' });
  assert.equal(resolveTemplate(templates, 'company:nodejs/public').namespace, 'company');
  await assert.rejects(listTemplates({ projectRoot: target, templateSources: [sources[0], sources[0]] }), { code: 'TEMPLATE_CATALOG_INVALID' });
  await assert.rejects(listTemplates({ projectRoot: target, templateSources: [{ namespace: 'bad', catalog: { ...catalog, templates: [...catalog.templates, ...catalog.templates] } }] }), { code: 'TEMPLATE_CATALOG_INVALID' });
});

test('applying a template preserves authored context and history and records the resolved branch commit', async (t) => {
  const { source, target, options } = await fixture(t);
  const intent = '# Blueprint\n\nA tool for managing my library.\n';
  await writeFile(path.join(target, 'genesis/blueprint.md'), intent);
  await commit(target);
  const before = (await exec('git', ['rev-parse', 'HEAD'], { cwd: target })).stdout.trim();
  const result = await applyTemplate(options);
  assert.equal(result.status, 'applied');
  assert.equal(result.source.branch, 'public');
  assert.equal(result.source.revision, (await exec('git', ['rev-parse', 'HEAD'], { cwd: source })).stdout.trim());
  assert.equal(await readFile(path.join(target, 'genesis/blueprint.md'), 'utf8'), intent);
  assert.equal(await readFile(path.join(target, 'app.js'), 'utf8'), 'console.log("starter");\n');
  assert.equal(await readFile(path.join(target, '.gitignore'), 'utf8'),
    'node_modules\n/.genesis/machine-city.json\n/.genesis/program-city.json\n/.genesis/call-web.json\n'
      + '# Genesis writes its own Agent Skill copies here, from the Genesis that runs it; genesis skills sync regenerates them\n'
      + '/.agents/skills/genesis-*/\n/.agents/skills/.genesis-managed.json\n/.claude/skills/genesis-*\n'
      + '/.opencode/plugins/genesis-project-guidance.js\n',
    'The starter keeps its ignores and initialization re-adds the City lines and the managed copies\' block');
  assert.equal(await readFile(path.join(target, 'genesis/subsystems.md'), 'utf8'),
    await readFile(path.join(source, 'genesis/subsystems.md'), 'utf8'),
    'The empty destination bootstrap must not replace the starter map that owns its Program');
  assert.equal((await exec('git', ['rev-parse', 'HEAD'], { cwd: target })).stdout.trim(), before);
  assert.equal((await inspectProject({ projectRoot: target, stackPackages })).state, 'ready');
  for (const name of ['genesis-project', 'genesis-program', 'genesis-deslop', 'genesis-ui-pass', 'genesis-identity-pass', 'genesis-quality-pass', 'genesis-data-pass', 'genesis-security-pass', 'genesis-ux-pass', 'genesis-speed-pass', 'genesis-test-pass', 'genesis-ui-masterclass-pass', 'genesis-review', 'genesis-master-pass']) {
    const link = path.join(target, '.claude/skills', name);
    assert.equal((await lstat(link)).isSymbolicLink(), true);
    assert.equal(await readlink(link), `../../.agents/skills/${name}`);
    assert.match(await readFile(path.join(link, 'SKILL.md'), 'utf8'), /Genesis/);
  }
  await assert.rejects(applyTemplate(options), { code: 'TEMPLATE_PROJECT_NOT_EMPTY' });
});

// 11 Dec 2026: one repository holds several starters, each in a folder of one branch (seed-jskit's public, database,
// accounts and accounts-hub), so one connection reaches them all. The template's folder is the project's root.
test('a template may name a folder of its branch: only that folder arrives, at the project root', async (t) => {
  const { source, target, catalog, options } = await fixture(t);
  await mkdir(path.join(source, 'a'));
  const { stdout } = await exec('git', ['ls-tree', '--name-only', 'HEAD'], { cwd: source });
  for (const name of stdout.split('\n').filter(Boolean)) await exec('git', ['mv', name, `a/${name}`], { cwd: source });
  await mkdir(path.join(source, 'b'));
  await writeFile(path.join(source, 'b/other.js'), 'console.log("other starter");\n');
  await commit(source);
  const inFolder = (folder) => ({ ...options, templateSources: [{ namespace: 'test',
    catalog: { ...catalog, templates: [{ ...catalog.templates[0], folder }] } }] });
  const result = await applyTemplate(inFolder('a'));
  assert.equal(result.status, 'applied');
  assert.equal(result.source.folder, 'a');
  assert.equal(await readFile(path.join(target, 'app.js'), 'utf8'), 'console.log("starter");\n');
  assert.deepEqual((await readdir(target)).filter((name) => ['a', 'b', 'other.js'].includes(name)), [], 'no other starter, no folder');
  for (const folder of ['../a', '.git', 'a/../b', '/a', 'a\\b']) {
    await assert.rejects(listTemplates({ projectRoot: target, templateSources: inFolder(folder).templateSources }), { code: 'TEMPLATE_CATALOG_INVALID' }, folder);
  }
});

test('a template folder with no files on its branch is refused, and nothing is applied', async (t) => {
  const { target, catalog, options } = await fixture(t);
  const missing = { ...options, templateSources: [{ namespace: 'test', catalog: { ...catalog, templates: [{ ...catalog.templates[0], folder: 'missing' }] } }] };
  await assert.rejects(applyTemplate(missing), { code: 'TEMPLATE_TREE_INVALID', message: /folder missing holds no files/u });
  await assert.rejects(readFile(path.join(target, 'app.js'), 'utf8'), { code: 'ENOENT' });
});

test('a starter Stack that predates a component proposal applies complete, never pending', async (t) => {
  const { source, target, options } = await fixture(t);
  const stackPath = path.join(source, 'genesis/stack.md');
  const starterStack = await readFile(stackPath, 'utf8');
  const proposed = '## Connected development\n\n- Default package type: `npm`\n';
  assert.ok(starterStack.includes(proposed), 'The fixture component proposes the section this test removes');
  await writeFile(stackPath, starterStack.replace(proposed, ''));
  await commit(source);
  const before = await check({ projectRoot: source, stackPackages });
  assert.ok(before.diagnostics.some(({ code }) => code === 'STACK_SECTION_PROPOSALS_PENDING'), 'The starter alone leaves the proposal pending');
  assert.equal((await applyTemplate(options)).status, 'applied');
  assert.ok((await readFile(path.join(target, 'genesis/stack.md'), 'utf8')).includes(proposed));
  const after = await check({ projectRoot: target, stackPackages });
  assert.equal(after.diagnostics.some(({ code }) => code === 'STACK_SECTION_PROPOSALS_PENDING'), false);
  assert.equal((await inspectProject({ projectRoot: target, stackPackages })).state, 'ready');
});

test('source repositories without Genesis cannot accidentally receive a template', async (t) => {
  const { target, options } = await fixture(t);
  await rm(path.join(target, 'genesis'), { recursive: true });
  await writeFile(path.join(target, 'README.md'), 'Existing project');
  await assert.rejects(applyTemplate(options), { code: 'TEMPLATE_PROJECT_NOT_EMPTY' });
  assert.equal(await readFile(path.join(target, 'README.md'), 'utf8'), 'Existing project');
});

test('an authored destination subsystem map is preserved when it conflicts with the starter', async (t) => {
  const { source, target, options } = await fixture(t);
  const authored = (await readFile(path.join(source, 'genesis/subsystems.md'), 'utf8'))
    .replace('Owns the greeting.', 'Owns the planned project.')
    .replace('- `genesis/program/run.md`', '- Nothing.');
  await writeFile(path.join(target, 'genesis/subsystems.md'), authored);
  await assert.rejects(applyTemplate(options), { code: 'TEMPLATE_PROJECT_INVALID' });
  assert.equal(await readFile(path.join(target, 'genesis/subsystems.md'), 'utf8'), authored);
  await assert.rejects(readFile(path.join(target, 'app.js')), { code: 'ENOENT' });
});

test('templates containing links cannot write outside the destination', async (t) => {
  const { source, options } = await fixture(t);
  await symlink('/tmp', path.join(source, 'escape'));
  await commit(source);
  await assert.rejects(applyTemplate(options), { code: 'TEMPLATE_TREE_INVALID' });
});

// Hosts may confine Git to the project, as hosted Vibe64 sessions do for their
// agents; a scratch repository under the system temporary directory was refused.
test('applying a template runs every Git command inside the destination and leaves no scratch', async (t) => {
  const { target, options } = await fixture(t);
  const projectRoot = await realpath(target);
  const realGit = (await exec('sh', ['-c', 'command -v git'])).stdout.trim();
  const shim = await mkdtemp(path.join(os.tmpdir(), 'genesis-confined-git-'));
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'genesis-confined-tmp-'));
  t.after(() => Promise.all([shim, temporary].map((location) => rm(location, { force: true, recursive: true }))));
  await writeFile(path.join(shim, 'git'), `#!/bin/sh
case "$(pwd -P)/" in "${projectRoot}"/*) exec "${realGit}" "$@" ;; esac
echo "git refused outside the project: $(pwd -P)" >&2
exit 1
`);
  await chmod(path.join(shim, 'git'), 0o755);
  const environment = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR };
  t.after(() => {
    for (const [name, value] of Object.entries(environment)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.PATH = `${shim}${path.delimiter}${process.env.PATH}`;
  process.env.TMPDIR = temporary;

  assert.equal((await applyTemplate(options)).status, 'applied');
  assert.equal(await readFile(path.join(target, 'app.js'), 'utf8'), 'console.log("starter");\n');
  assert.deepEqual(await readdir(temporary), []);
  await assert.rejects(lstat(path.join(target, '.git/genesis-template.lock')), { code: 'ENOENT' });
});

test('a linked worktree destination keeps its scratch in its own Git directory and removes it', async (t) => {
  const { target, options } = await fixture(t);
  await commit(target);
  const linked = `${target}-linked`;
  t.after(() => rm(linked, { force: true, recursive: true }));
  await exec('git', ['worktree', 'add', '--quiet', '-b', 'linked', linked], { cwd: target });
  const lockPath = path.resolve(linked, (await exec('git', ['rev-parse', '--git-path', 'genesis-template.lock'], { cwd: linked })).stdout.trim());
  assert.ok(lockPath.startsWith(path.join(await realpath(target), '.git', 'worktrees') + path.sep), lockPath);

  assert.equal((await applyTemplate({ ...options, projectRoot: linked })).status, 'applied');
  assert.equal(await readFile(path.join(linked, 'app.js'), 'utf8'), 'console.log("starter");\n');
  await assert.rejects(lstat(lockPath), { code: 'ENOENT' });
});

test('a failed template application removes its scratch with its lock', async (t) => {
  const { source, target, options } = await fixture(t);
  await writeFile(path.join(source, '.env'), 'SECRET=1\n');
  await commit(source);
  await assert.rejects(applyTemplate(options), { code: 'TEMPLATE_TREE_INVALID' });
  await assert.rejects(lstat(path.join(target, '.git/genesis-template.lock')), { code: 'ENOENT' });
});

test('two template requests never both apply', async (t) => {
  const { target, options } = await fixture(t);
  const results = await Promise.allSettled([applyTemplate(options), applyTemplate(options)]);
  assert.equal(results.filter(({ status }) => status === 'fulfilled').length, 1);
  // The other is refused by the lock or by the project the first one filled, never by anything else.
  const [refused] = results.filter(({ status }) => status === 'rejected');
  assert.ok(['TEMPLATE_PROJECT_BUSY', 'TEMPLATE_PROJECT_NOT_EMPTY'].includes(refused.reason.code), refused.reason.stack);
  assert.equal(await readFile(path.join(target, 'app.js'), 'utf8'), 'console.log("starter");\n');
  await assert.rejects(lstat(path.join(target, '.git/genesis-template.lock')), { code: 'ENOENT' });
});

test('a bare Git destination receives regenerated Claude links without following template links', async (t) => {
  const { target, options } = await fixture(t);
  await rm(target, { recursive: true });
  await mkdir(target);
  await exec('git', ['init', '--quiet'], { cwd: target });
  await applyTemplate(options);
  assert.equal(await readlink(path.join(target, '.claude/skills/genesis-project')), '../../.agents/skills/genesis-project');
  assert.match(await readFile(path.join(target, '.claude/skills/genesis-project/SKILL.md'), 'utf8'), /Genesis/);
});

test('generated-looking links with another destination remain rejected in source and target', async (t) => {
  for (const side of ['source', 'target']) {
    const fixtureState = await fixture(t);
    const location = path.join(fixtureState[side], '.claude/skills/genesis-project');
    await rm(location);
    await symlink('/tmp', location);
    if (side === 'source') await commit(fixtureState.source);
    await assert.rejects(applyTemplate(fixtureState.options), { code: side === 'source' ? 'TEMPLATE_TREE_INVALID' : 'TEMPLATE_DESTINATION_CONFLICT' });
    await assert.rejects(readFile(path.join(fixtureState.target, 'app.js')), { code: 'ENOENT' });
    assert.equal(await readlink(location), '/tmp');
  }
});

// Listing reads the one catalogue file, so an unrelated link elsewhere in the catalogue repository cannot refuse it.
test('a remote catalogue lists its templates whatever else its branch holds', async (t) => {
  const { source, target, catalog } = await fixture(t);
  await writeFile(path.join(source, 'genesis.templates.json'), JSON.stringify(catalog));
  await symlink('/tmp', path.join(source, 'escape'));
  await commit(source);
  const { templates } = await listTemplates({ projectRoot: target, templateSources: [{ namespace: 'remote', repository: source, branch: 'public' }] });
  assert.deepEqual(templates.map(({ id }) => id), ['remote:nodejs/public']);
});

test('genesis templates apply applies the named template of a --template-source catalogue', async (t) => {
  const { source, target, catalog } = await fixture(t);
  // The catalogue on a branch of its own, beside the starter's public branch.
  await exec('git', ['switch', '--quiet', '--create', 'catalogue'], { cwd: source });
  await writeFile(path.join(source, 'genesis.templates.json'), JSON.stringify(catalog));
  await commit(source);
  const revision = (await exec('git', ['rev-parse', 'public'], { cwd: source })).stdout.trim();
  // As text, list gives each template's id, name and description on its line, after the installed catalogue's.
  const listed = await runCliInProcess(['templates', 'list', '--project-root', target, '--template-source', `remote=${source}#catalogue`]);
  assert.match(listed.stdout, /^official:jskit\/public: JSKIT · Basic app — Adaptive shell[^\n]*\n[^]*^remote:nodejs\/public: Public — \n$/mu, listed.stderr);
  const result = await runCliInProcess(['templates', 'apply', 'remote:nodejs/public', '--project-root', target,
    '--template-source', `remote=${source}#catalogue`]);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, new RegExp(`^Applied remote:nodejs/public from .+ \\(public at ${revision}\\)\\.\\nChanged files:\\n {2}- `, 'mu'));
  assert.equal(await readFile(path.join(target, 'app.js'), 'utf8'), 'console.log("starter");\n');
});

test('an installed package whose template catalogue is not valid JSON is refused as a template catalogue', async (t) => {
  const { target } = await fixture(t);
  const directory = path.join(target, 'node_modules/broken-stack');
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({
    name: 'broken-stack', genesis: { templates: { namespace: 'broken', path: 'genesis.templates.json' } },
  }));
  await writeFile(path.join(directory, 'genesis.templates.json'), '{ "schemaVersion": 1, ');
  await assert.rejects(listTemplates({ projectRoot: target, stackPackages: ['broken-stack'] }),
    (error) => error.code === 'TEMPLATE_CATALOG_INVALID' && error.message.includes('broken-stack'));
});

// A lock a killed process left behind is named, with when it may be removed, so the person is never stuck.
test('a held template lock names its path and when it may be removed', async (t) => {
  const { target, options } = await fixture(t);
  const lockPath = path.join(await realpath(target), '.git/genesis-template.lock');
  await mkdir(lockPath);
  await assert.rejects(applyTemplate(options), (error) => error.code === 'TEMPLATE_PROJECT_BUSY'
    && error.details.lockPath === lockPath && error.message.includes(lockPath) && /no template operation is running/u.test(error.message));
});

test('a template id no catalogue offers is refused as not found', async (t) => {
  const { target, catalog } = await fixture(t);
  const { templates } = await listTemplates({ projectRoot: target, templateSources: [{ namespace: 'test', catalog }] });
  assert.throws(() => resolveTemplate(templates, 'nodejs/missing'), (error) => error.code === 'TEMPLATE_NOT_FOUND'
    && error.message === 'No configured template matches nodejs/missing.');
  assert.throws(() => resolveTemplate(templates, 'other:nodejs/public'), { code: 'TEMPLATE_NOT_FOUND' });
});

test('a starter whose Stack lacks its advertised technology is refused, and nothing is applied', async (t) => {
  const { target, catalog, options } = await fixture(t);
  const python = { ...options, templateId: 'test:python/public', templateSources: [{ namespace: 'test',
    catalog: { ...catalog, templates: [{ ...catalog.templates[0], id: 'python/public', technology: 'python' }] } }] };
  await assert.rejects(applyTemplate(python), { code: 'TEMPLATE_STACK_MISMATCH' });
  await assert.rejects(readFile(path.join(target, 'app.js')), { code: 'ENOENT' });
});

// A starter never brings installed dependencies or private environment files; .env.example is the one shareable one.
for (const file of ['node_modules/left-pad/index.js', 'config/.env', 'config/.env.production']) {
  test(`a starter holding ${file} is refused, and nothing is applied`, async (t) => {
    const { source, target, options } = await fixture(t);
    await mkdir(path.dirname(path.join(source, file)), { recursive: true });
    await writeFile(path.join(source, file), 'private\n');
    await exec('git', ['add', '--force', file], { cwd: source });
    await commit(source);
    await assert.rejects(applyTemplate(options), (error) => error.code === 'TEMPLATE_TREE_INVALID'
      && error.message === `Template contains private environment or installed dependencies: ${file}.`);
    await assert.rejects(readFile(path.join(target, 'app.js')), { code: 'ENOENT' });
  });
}

test('a starter brings its shareable .env.example', async (t) => {
  const { source, target, options } = await fixture(t);
  await writeFile(path.join(source, '.env.example'), 'PORT=3000\n');
  await commit(source);
  assert.equal((await applyTemplate(options)).status, 'applied');
  assert.equal(await readFile(path.join(target, '.env.example'), 'utf8'), 'PORT=3000\n');
});

test('a starter keeps the executable bit of its scripts, and only theirs', async (t) => {
  const { source, target, options } = await fixture(t);
  await mkdir(path.join(source, 'bin'));
  await writeFile(path.join(source, 'bin/start'), '#!/bin/sh\nnode app.js\n');
  await chmod(path.join(source, 'bin/start'), 0o755);
  await commit(source);
  assert.equal((await applyTemplate(options)).status, 'applied');
  assert.notEqual((await lstat(path.join(target, 'bin/start'))).mode & 0o111, 0, 'bin/start stays executable');
  assert.equal((await lstat(path.join(target, 'app.js'))).mode & 0o111, 0, 'app.js does not become executable');
});

test('a starter without its own genesis/stack.md is refused, and nothing is applied', async (t) => {
  const { source, target, options } = await fixture(t);
  await exec('git', ['rm', '--quiet', 'genesis/stack.md'], { cwd: source });
  await commit(source);
  await assert.rejects(applyTemplate(options), (error) => error.code === 'TEMPLATE_STACK_REQUIRED'
    && error.message === 'A template must contain its complete genesis/stack.md.');
  await assert.rejects(readFile(path.join(target, 'app.js')), { code: 'ENOENT' });
});

// The destination's own Stack sections stay whole; its components and Stack packages join the starter's.
test('applying a template merges the destination Stack into the starter Stack', async (t) => {
  const { target, options } = await fixture(t);
  await writeFile(path.join(target, 'genesis/stack.md'),
    '# Stack\n\n## Stack packages\n- `genesis-stack`\n\n## Components\n- `sqlite`\n\n## Release notes\n\n- Ship on Fridays.\n- Never on a holiday.\n');
  assert.equal((await applyTemplate(options)).status, 'applied');
  const stack = await readFile(path.join(target, 'genesis/stack.md'), 'utf8');
  assert.match(stack, /^## Stack packages\n\n?- `genesis-stack`\n\n/mu);
  assert.match(stack, /^## Components\n\n?- `nodejs`\n- `sqlite`\n\n/mu);
  assert.match(stack, /^## Release notes\n\n?- Ship on Fridays\.\n- Never on a holiday\.\n/mu);
  assert.equal((await inspectProject({ projectRoot: target, stackPackages })).state, 'ready');
});

// A branch built straight from Git objects: `count` entries of one blob, so the limits are reached without writing them.
async function branchOfOneBlob(t, { count, bytes }) {
  const repository = await mkdtemp(path.join(os.tmpdir(), 'genesis-templates-large-'));
  t.after(() => rm(repository, { force: true, recursive: true }));
  await exec('git', ['init', '--quiet', '--bare'], { cwd: repository });
  const blobFile = path.join(repository, 'blob');
  await writeFile(blobFile, Buffer.alloc(bytes));
  const blob = (await exec('git', ['hash-object', '-w', blobFile], { cwd: repository })).stdout.trim();
  const entries = Array.from({ length: count }, (_, index) => `100644 blob ${blob}\tfile${index}\n`).join('');
  const tree = await new Promise((resolve, reject) => {
    const child = execFile('git', ['mktree'], { cwd: repository }, (error, stdout) => (error ? reject(error) : resolve(stdout.trim())));
    child.stdin.end(entries);
  });
  const commitId = (await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', 'commit-tree', tree, '-m', 'Large'], { cwd: repository })).stdout.trim();
  await exec('git', ['update-ref', 'refs/heads/large', commitId], { cwd: repository });
  return repository;
}

test('a starter of more than 10,000 files is refused before any is read', async (t) => {
  const scratchRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-templates-scratch-'));
  t.after(() => rm(scratchRoot, { force: true, recursive: true }));
  const within = await branchOfOneBlob(t, { count: 10_000, bytes: 1 });
  assert.equal((await readGitSnapshot({ repository: within, branch: 'large', scratchRoot })).files.length, 10_000);
  const over = await branchOfOneBlob(t, { count: 10_001, bytes: 1 });
  await assert.rejects(readGitSnapshot({ repository: over, branch: 'large', scratchRoot }), (error) => error.code === 'TEMPLATE_TREE_TOO_LARGE'
    && error.message === 'Template exceeds the source size limit.');
});

test('a starter of more than 64 MiB is refused before any is read', async (t) => {
  const scratchRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-templates-scratch-'));
  t.after(() => rm(scratchRoot, { force: true, recursive: true }));
  const over = await branchOfOneBlob(t, { count: 3, bytes: 22 * 1024 * 1024 });
  await assert.rejects(readGitSnapshot({ repository: over, branch: 'large', scratchRoot }), (error) => error.code === 'TEMPLATE_TREE_TOO_LARGE'
    && error.message === 'Template exceeds the source size limit.');
});

// Replaces fs/promises functions for the run of `operation`, live in every module that imported them.
async function withFileSystem(replacements, operation) {
  const originals = Object.fromEntries(Object.keys(replacements).map((name) => [name, fsPromises[name]]));
  Object.assign(fsPromises, Object.fromEntries(Object.entries(replacements).map(([name, replace]) => [name, replace(originals[name])])));
  syncBuiltinESMExports();
  try { return await operation(); } finally {
    Object.assign(fsPromises, originals);
    syncBuiltinESMExports();
  }
}

// Every file of the project outside .git, with its contents or link target.
async function projectFiles(root) {
  const files = {};
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const location = path.join(entry.parentPath, entry.name);
    const name = path.relative(root, location);
    if (name === '.git' || name.startsWith(`.git${path.sep}`)) continue;
    if (entry.isSymbolicLink()) files[name] = `-> ${await readlink(location)}`;
    else if (entry.isFile()) files[name] = await readFile(location, 'utf8');
  }
  return files;
}

// A new project file the copy writes: not Git's, not the lock's scratch, not an atomic write's temporary file.
const copiedFile = (root, file, options) => options?.flag === 'wx' && String(file).startsWith(root + path.sep)
  && !String(file).startsWith(path.join(root, '.git') + path.sep) && !String(file).endsWith('.tmp');

test('a project changed while its template was prepared is refused, and nothing is applied', async (t) => {
  const { target, options } = await fixture(t);
  const root = await realpath(target);
  const city = path.join(root, '.genesis/program-city.json');
  await withFileSystem({
    mkdtemp: (original) => async function changingMkdtemp(prefix, ...rest) {
      if (String(prefix).endsWith('genesis-template-project-')) {
        await mkdir(path.dirname(city), { recursive: true });
        await writeFile(city, '{"changed":true}\n');
      }
      return original.call(this, prefix, ...rest);
    },
  }, async () => {
    await assert.rejects(applyTemplate(options), (error) => error.code === 'TEMPLATE_DESTINATION_CHANGED'
      && error.message.startsWith('Project context changed while the template was being prepared'));
  });
  await assert.rejects(readFile(path.join(target, 'app.js')), { code: 'ENOENT' });
  assert.equal(await readFile(city, 'utf8'), '{"changed":true}\n');
});

test('project content that appears while a template is copied is kept, and the copy is undone', async (t) => {
  const { target, options } = await fixture(t);
  const root = await realpath(target);
  const before = await projectFiles(root);
  const appeared = { 'app.js': 'console.log("mine");\n', 'genesis/program/run.md': '# Mine\n' };
  let first = null;
  await withFileSystem({
    writeFile: (original) => async function racingWriteFile(file, data, writeOptions) {
      if (first === null && copiedFile(root, file, writeOptions)) {
        first = path.relative(root, String(file));
        for (const [name, contents] of Object.entries(appeared)) {
          if (name === first) continue;
          await mkdir(path.dirname(path.join(root, name)), { recursive: true });
          await original(path.join(root, name), contents);
        }
      }
      return original.call(this, file, data, writeOptions);
    },
  }, async () => {
    await assert.rejects(applyTemplate(options), (error) => error.code === 'TEMPLATE_DESTINATION_CHANGED'
      && /^Existing project content was preserved: (app\.js|genesis\/program\/run\.md)\.$/u.test(error.message));
  });
  assert.ok(first, 'the copy wrote a file before it met the project content');
  const kept = Object.fromEntries(Object.entries(appeared).filter(([name]) => name !== first));
  assert.deepEqual(await projectFiles(root), { ...before, ...kept });
});

test('a copy that fails part way removes every file it had written', async (t) => {
  const { target, options } = await fixture(t);
  const root = await realpath(target);
  const before = await projectFiles(root);
  const written = [];
  await withFileSystem({
    writeFile: (original) => async function failingWriteFile(file, data, writeOptions) {
      if (copiedFile(root, file, writeOptions)) {
        written.push(path.relative(root, String(file)));
        if (written.length === 2) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      }
      return original.call(this, file, data, writeOptions);
    },
  }, async () => {
    await assert.rejects(applyTemplate(options), { code: 'ENOSPC' });
  });
  assert.equal(written.length, 2, 'one file was written before the failure');
  assert.deepEqual(await projectFiles(root), before);
});
