import assert from 'node:assert/strict';
import { ChildProcess, execFile } from 'node:child_process';
import fsPromises, { access, cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { promisify } from 'node:util';

import * as genesis from '../src/index.js';
import { GENESIS_CONTRACTS, generatePrompt, inspectPasses, inspectPromptTasks, recordPassDone } from '../src/index.js';
import { readInstalledAsset } from '../src/index/assets.js';
import { masterSelection } from '../src/index/master-pass.js';
import { MASTER_PASS, PASSES } from '../src/index/passes.js';
import { stableJson } from '../src/index/utils.js';
import { initGitRepository, runCliInProcess, testProject, writeSubsystemMap } from './helpers.js';

const execFileAsync = promisify(execFile);
// The GENESIS CONTEXT JSON a prompt carries.
const promptContext = (prompt) => {
  const start = prompt.indexOf('GENESIS CONTEXT\n\n```json\n') + 'GENESIS CONTEXT\n\n```json\n'.length;
  return JSON.parse(prompt.slice(start, prompt.indexOf('\n```', start)));
};

test('work prompt combines request, explanations, Stack, Agent Skills, and concrete warnings', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People keep a persistent collection of notes.',
    stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql', 'vue'],
    files: { 'src/notes.js': 'export function listNotes() { return []; }\n' },
  });
  await writeSubsystemMap(root, [['notes', ['genesis/program/notes/list-notes.md'], '.']]);
  await mkdir(path.join(root, 'genesis/program/notes'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/notes/list-notes.md'), `# List notes

Lists notes.

## Sources

- Main: \`src/notes.js\`

## Public contract

\`listNotes()\` returns notes.

## Implementation map

- \`listNotes()\` — reads the current note collection.
`);

  const result = await generatePrompt({
    environment: {},
    projectRoot: path.join(root, 'src'),
    request: 'Add title filtering.',
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.task, 'work');
  assert.match(result.prompt, /Add title filtering\./u);
  assert.match(result.prompt, /People keep a persistent collection of notes\./u);
  assert.match(result.prompt, /genesis\/program\/notes\/list-notes\.md/u);
  assert.match(result.prompt, /AVAILABLE AGENT SKILLS/u);
  assert.doesNotMatch(result.prompt, /\.agents\/skills\/jskit\/SKILL\.md/u);
  assert.doesNotMatch(result.prompt, /# JSKIT application operations/u);
  assert.match(result.prompt, /"host": "DB_HOST"/u);
  assert.match(result.prompt, /"port": "DB_PORT"/u);
  assert.match(result.prompt, /"name": "DB_CLIENT"/u);
  assert.match(result.prompt, /"value": "mysql2"/u);
  assert.match(result.prompt, /SELECTED STACK GUIDANCE/u);
  assert.match(result.prompt, /ENGINEERING APPROACH/u);
  assert.match(result.prompt, /COLLABORATION APPROACH/u);
  assert.match(result.prompt, /including progress updates and final responses/u);
  assert.match(result.prompt, /Do not announce that you are following project, UI, Stack, or Agent Skill guidance/u);
  assert.match(result.prompt, /Be warm, encouraging/u);
  assert.match(result.prompt, /smallest targeted change/u);
  assert.match(result.prompt, /ask the user to approve or clarify/u);
  assert.match(result.prompt, /warm query cache/u);
  assert.match(result.prompt, /https:\/\/mobily-enterprises\.github\.io\/jskit-ai\/guide\//u);
  assert.match(result.prompt, /https:\/\/mobily-enterprises\.github\.io\/jskit-ai\/patterns\//u);
  assert.match(result.prompt, /one smallest JSKIT lane/u);
  assert.match(result.prompt, /login-required records use the shell, authentication/u);
  assert.match(result.prompt, /AUTH_LOCAL_SESSION_SECRET/u);
  assert.match(result.prompt, /one\s+smallest\s+implementation path/u);
  assert.match(result.prompt, /anything not proven/u);
  assert.match(result.prompt, /\/guide\/framework\/material-3/u);
  assert.match(result.prompt, /non-layout-shifting action\s+feedback\/snackbar path/u);
  assert.match(result.prompt, /geometry-preserving Material skeletons/u);
  assert.match(result.prompt, /A control's own loading\s+state is the right signal and stays/u);
  assert.equal(result.warnings.some(({ code }) => code === 'STACK_RESOURCE_MISSING'), true);
  await assert.rejects(access(path.join(root, '.genesis')));
});

test('persistent hosts can omit stable engineering and collaboration guidance from task prompts', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People can keep notes.',
    files: { 'src/notes.js': 'export function listNotes() { return []; }\n' },
  });
  const result = await generatePrompt({
    projectRoot: root,
    request: 'Add title filtering.',
    sessionContextInstalled: true,
  });

  assert.match(result.prompt, /Add title filtering\./u);
  assert.doesNotMatch(result.prompt, /ENGINEERING APPROACH/u);
  assert.doesNotMatch(result.prompt, /COLLABORATION APPROACH/u);
  assert.doesNotMatch(result.prompt, /"engineering":/u);
  assert.doesNotMatch(result.prompt, /"collaboration":/u);
});

test('a prompt checks resource inputs against the Env the host passes, and without one calls them unknown, never missing', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People keep notes.',
    stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'],
    files: { 'package.json': '{}\n' },
  });
  // A host that passes no Env: Genesis cannot see the one the project's commands receive, and its own process's
  // environment is not it, so a work or pass prompt reports the inputs unknown and warns of nothing missing.
  for (const task of ['work', 'security-pass']) {
    const hidden = await generatePrompt({ projectRoot: root, task, sessionContextInstalled: true });
    assert.deepEqual(promptContext(hidden.prompt).resourceInputs, { status: 'unknown', reason: 'Env not visible to Genesis' }, task);
    assert.equal(hidden.warnings.some(({ code }) => code === 'STACK_RESOURCE_MISSING'), false, task);
  }
  // The Env a host passes is the one checked: the session's managed database makes it present, and its absence missing.
  const database = { DB_HOST: 'db', DB_PORT: '3306', DB_NAME: 'notes', DB_USER: 'notes', DB_PASSWORD: 'pw-7f3k9' };
  const present = await generatePrompt({ environment: database, projectRoot: root, task: 'security-pass' });
  assert.deepEqual(promptContext(present.prompt).resourceInputs, { status: 'present' });
  assert.doesNotMatch(present.prompt, /pw-7f3k9/u);
  const missing = await generatePrompt({ environment: {}, projectRoot: root, task: 'security-pass' });
  assert.equal(promptContext(missing.prompt).resourceInputs.status, 'missing');
  assert.equal(missing.warnings.some(({ code }) => code === 'STACK_RESOURCE_MISSING'), true);
  // A Stack that declares no resource needs no Env to say nothing is missing.
  const plain = await testProject(t, { blueprint: 'People keep notes.' });
  assert.deepEqual(promptContext((await generatePrompt({ projectRoot: plain })).prompt).resourceInputs, { status: 'present' });
});

test('a resource the host creates at the session\'s first command is pending in the prompt, never missing', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People keep notes.',
    stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'],
    files: { 'package.json': '{}\n' },
  });
  // A project's Stack owns its resources once selected, so a host names them as the Stack reports them.
  const created = [{ component: 'project', id: 'database' }];
  // The session's database is declared but not created yet: the Env its commands receive has no DB_* until the first
  // command creates it, so the prompt says when it comes and warns of nothing missing.
  for (const task of ['work', 'security-pass', 'adopt']) {
    const result = await generatePrompt({ environment: {}, pendingResources: created, projectRoot: root, task });
    assert.deepEqual(promptContext(result.prompt).resourceInputs, {
      status: 'pending',
      pending: [{
        component: 'project',
        resource: 'database',
        message: 'The Stack\'s database resource is created at the session\'s first command, which then receives its inputs.',
      }],
    }, task);
    assert.equal(result.warnings.some(({ code }) => code === 'STACK_RESOURCE_MISSING'), false, task);
  }
  // Only a named resource is pending: the database stays missing when the host names another.
  const other = await generatePrompt({
    environment: {}, pendingResources: [{ component: 'project', id: 'cache' }], projectRoot: root, task: 'security-pass',
  });
  assert.equal(promptContext(other.prompt).resourceInputs.status, 'missing');
  assert.equal(Object.hasOwn(promptContext(other.prompt).resourceInputs, 'pending'), false);
  assert.equal(other.warnings.some(({ code }) => code === 'STACK_RESOURCE_MISSING'), true);
  // Inputs the Env already holds are present, whatever the host names.
  const database = { DB_HOST: 'db', DB_PORT: '3306', DB_NAME: 'notes', DB_USER: 'notes', DB_PASSWORD: 'pw' };
  const present = await generatePrompt({ environment: database, pendingResources: created, projectRoot: root });
  assert.deepEqual(promptContext(present.prompt).resourceInputs, { status: 'present' });
  await assert.rejects(generatePrompt({ environment: {}, pendingResources: ['database'], projectRoot: root }), TypeError);
});

test('start prompt owns new-project questions and exposes the live Stack catalog', async (t) => {
  const root = await testProject(t, { blueprint: '', stack: [] });
  const instructions = [
    await readFile(new URL('../prompts/start.txt', import.meta.url), 'utf8'),
    await readFile(new URL('../prompts/start-new.txt', import.meta.url), 'utf8'),
  ].join('\n');
  const result = await generatePrompt({
    projectRoot: root,
    request: 'I want to make something useful.',
    task: 'start',
  });

  assert.equal(result.task, 'start');
  assert.match(result.prompt, /"projectKind": "new"/u);
  assert.match(result.prompt, /"availableStackPieces": \[/u);
  assert.doesNotMatch(result.prompt, /"codeIndex"/u);
  assert.match(result.prompt, /"availableEngineeringProfiles": \[/u);
  assert.match(result.prompt, /"id": "high-assurance\.v1"/u);
  assert.match(result.prompt, /default `focused\.v1` engineering profile/u);
  assert.match(result.prompt, /Genesis `engineering set\s+<profile>` operation/u);
  assert.match(result.prompt, /"id": "jskit"/u);
  assert.doesNotMatch(result.prompt, /genesis-stack/u);
  assert.match(result.prompt, /https:\/\/mobily-enterprises\.github\.io\/jskit-ai\//u);
  assert.match(result.prompt, /https:\/\/vuejs\.org\//u);
  assert.match(result.prompt, /what is being built, who or what will use\s+or invoke it/u);
  assert.match(result.prompt, /first observable\s+useful outcome/u);
  assert.match(result.prompt, /Stack choice is not product intent/u);
  assert.match(result.prompt, /do not repeat\s+facts already supplied by the user/u);
  assert.match(result.prompt, /one\s+smallest\s+implementation path/u);
  assert.match(result.prompt, /authoritative documentation without inventing a component/u);
  assert.match(result.prompt, /Never silently select one/u);
  assert.match(result.prompt, /Genesis\s+`stack add <piece\.\.\.>` operation/u);
  assert.match(result.prompt, /Do not run the Genesis `verify` operation before implementation/u);
  assert.match(result.prompt, /Genesis `stack list` operation first/u);
  assert.match(result.prompt, /ask whether to\s+add it and prepare the project with its official guidance/u);
  assert.match(result.prompt, /On confirmation, run\s+the Genesis `stack add/u);
  assert.match(result.prompt, /then run `context \.`/u);
  assert.match(result.prompt, /load any\s+applicable installed skill/u);
  assert.match(result.prompt, /Never infer an install command\s+from a component id/u);
  assert.match(result.prompt, /If the user declines, do not ask again/u);
  assert.doesNotMatch(result.prompt, /The project already exists/u);
  assert.doesNotMatch(result.prompt, /existing project without Genesis project context/u);
  assert.doesNotMatch(result.prompt, /AVAILABLE AGENT SKILLS/u);
  assert.doesNotMatch(instructions, /\bJSKIT\b/u);
  assert.doesNotMatch(instructions, /\bGodot\b/u);
  // 24 Dec 2026 (review): literal `genesis ...` commands bypassed the invocation rule every other prompt follows.
  assert.doesNotMatch(instructions, /`genesis /u);
  assert.match(result.prompt, /through the Genesis `templates list` operation when helpful/u);
  assert.match(result.prompt, /use the Genesis `templates apply <catalogue:technology\/variant>`\s+operation/u);
});

test('a host-supplied catalog is available before a new project records its Stack package', async (t) => {
  const root = await testProject(t, { blueprint: '', stack: [] });
  await writeFile(path.join(root, 'genesis/stack.md'), '# Stack\n\n## Components\n');

  const result = await generatePrompt({
    projectRoot: root,
    request: 'Start a new project.',
    stackPackages: ['genesis-stack'],
    task: 'start',
  });

  assert.match(result.prompt, /"availableStackPieces": \[/u);
  assert.match(result.prompt, /"id": "cpp"/u);
  assert.match(result.prompt, /"id": "jskit"/u);
  assert.doesNotMatch(result.prompt, /"stackPackages": \[\s+"genesis-stack"/u);
});

test('a host may hide a Stack piece from onboarding without removing it from operations', async (t) => {
  const root = await testProject(t, { blueprint: '', stack: [] });
  await writeFile(path.join(root, 'genesis/stack.md'), '# Stack\n\n## Components\n');

  const result = await generatePrompt({
    hiddenStackPieces: ['vue'],
    projectRoot: root,
    stackPackages: ['genesis-stack'],
    task: 'start',
  });

  assert.match(result.prompt, /"id": "jskit"/u);
  assert.doesNotMatch(result.prompt, /"id": "vue"/u);
});

test('a host-supplied catalog remains available while building an existing project prompt', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People keep a persistent collection of notes.',
    files: { 'src/notes.js': 'export function listNotes() { return []; }\n' },
    stack: ['nodejs', 'jskit', 'vue'],
  });
  const stackPath = path.join(root, 'genesis/stack.md');
  const stack = await readFile(stackPath, 'utf8');
  await writeFile(stackPath, stack.replace(/\n## Stack packages\n- `genesis-stack`\n/u, ''));

  const result = await generatePrompt({
    projectRoot: root,
    request: 'Continue the existing work.',
    stackPackages: ['genesis-stack'],
    task: 'work',
  });

  assert.equal(result.task, 'work');
  assert.match(result.prompt, /Continue the existing work\./u);
  assert.match(result.prompt, /SELECTED STACK GUIDANCE/u);
});

test('work prompt keeps an implementation-free empty-Stack project in onboarding', async (t) => {
  const root = await testProject(t, {
    blueprint: 'Readers keep a personal catalogue of books.',
    stack: [],
  });
  const result = await generatePrompt({
    projectRoot: root,
    request: 'Continue with the technology choice.',
    task: 'work',
  });

  assert.equal(result.task, 'start');
  assert.match(result.prompt, /Continue with the technology choice\./u);
  assert.match(result.prompt, /"projectKind": "new"/u);
  assert.match(result.prompt, /"availableStackPieces": \[/u);
  assert.match(result.prompt, /present the relevant Stack choices in this same\s+turn/u);
});

test('start prompt asks what to do with an existing explained project', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People can keep notes.',
    files: { 'src/notes.js': 'export function listNotes() { return []; }\n' },
    stack: ['nodejs'],
  });
  await writeSubsystemMap(root, [['notes', ['genesis/program/notes/list-notes.md'], '.']]);
  await mkdir(path.join(root, 'genesis/program/notes'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/notes/list-notes.md'), `# List notes

Lists notes.

## Sources

- Main: \`src/notes.js\`

## Public contract

\`listNotes()\` returns notes.
`);
  const result = await generatePrompt({ projectRoot: root, task: 'start' });

  assert.match(result.prompt, /"projectKind": "existing"/u);
  assert.match(result.prompt, /"id": "nodejs"/u);
  assert.match(result.prompt, /"moduleCount": 1/u);
  assert.match(result.prompt, /"subsystems": \[\s+"notes"/u);
  assert.doesNotMatch(result.prompt, /"availableStackPieces"/u);
  assert.doesNotMatch(result.prompt, /"availableEngineeringProfiles"/u);
  assert.doesNotMatch(result.prompt, /"id": "jskit"/u);
  assert.doesNotMatch(result.prompt, /"codeIndex"/u);
  assert.doesNotMatch(result.prompt, /"files":/u);
  assert.doesNotMatch(result.prompt, /"modules":/u);
  assert.doesNotMatch(result.prompt, /"sources":/u);
  assert.doesNotMatch(result.prompt, /"guidance":/u);
  assert.doesNotMatch(result.prompt, /AVAILABLE AGENT SKILLS/u);
  assert.doesNotMatch(result.prompt, /what is being built/u);
  assert.doesNotMatch(result.prompt, /first observable useful outcome/u);
  assert.match(result.prompt, /Genesis `stack list`\s+operation first/u);
  assert.match(result.prompt, /Otherwise ask what the person wants to understand or change/u);
  assert.match(result.prompt, /selecting a component does not port an\s+older implementation/u);
  assert.match(result.prompt, /Preserve evidenced project-owned contracts/u);
  assert.match(result.prompt, /context <relevant-path\.\.\.>/u);
});

test('existing start keeps full selected guidance once and labels every contributing component', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People keep a private collection of records.',
    files: { 'src/records.js': 'export function listRecords() { return []; }\n' },
    stack: ['jskit', 'vue'],
  });

  const result = await generatePrompt({ projectRoot: root, task: 'start' });
  const jskitHeading = result.prompt.indexOf('### `jskit`');
  const vueHeading = result.prompt.indexOf('### `vue`');

  assert.match(result.prompt, /SELECTED STACK GUIDANCE/u);
  assert.equal(jskitHeading > 0, true);
  assert.equal(vueHeading > jskitHeading, true);
  assert.match(result.prompt, /one smallest JSKIT lane/u);
  assert.match(result.prompt, /https:\/\/vuejs\.org\/guide\//u);
  assert.match(result.prompt, /https:\/\/vuejs\.org\/api\//u);
  assert.match(result.prompt, /match the installed Vue major version/u);
  assert.match(result.prompt, /warm query cache/u);
  assert.equal(result.prompt.match(/one smallest JSKIT lane/gu)?.length, 1);
  assert.doesNotMatch(result.prompt, /"guidance":/u);
  assert.doesNotMatch(result.prompt, /existing-application-migration/u);
  assert.doesNotMatch(result.prompt, /"availableStackPieces"/u);
  assert.doesNotMatch(result.prompt, /AVAILABLE AGENT SKILLS/u);
});

test('work, pass and adoption prompts carry each component\'s guidance once, in its section, and adoption guidance only when adopting', async (t) => {
  const stack = ['jskit-mysql', 'vue'];
  const root = await testProject(t, { blueprint: 'People keep a private collection of records.', stack });
  const adopting = await testProject(t, { blueprint: '', stack });
  const security = PASSES.find(({ task }) => task === 'security-pass');
  const prompts = {
    work: await generatePrompt({ environment: {}, projectRoot: root, request: 'Add filtering.' }),
    'security-pass': await generatePrompt({ environment: {}, projectRoot: root, task: 'security-pass', request: security.request }),
    adopt: await generatePrompt({ environment: {}, projectRoot: adopting, task: 'adopt', request: 'Continue the approved import.' }),
  };
  for (const [label, { prompt }] of Object.entries(prompts)) {
    // The context names each component; its guidance is not repeated there.
    for (const component of promptContext(prompt).stack.components) {
      assert.deepEqual(Object.keys(component).sort(), ['description', 'id', 'requires'], `${label}: ${component.id}`);
    }
    assert.equal(prompt.match(/one smallest JSKIT lane/gu)?.length, 1, label);
    assert.ok(prompt.indexOf('one smallest JSKIT lane') > prompt.indexOf('\nSELECTED STACK GUIDANCE\n'), label);
    if (label === 'adopt') {
      assert.ok(prompt.indexOf('existing-application-migration') > prompt.indexOf('\nSELECTED STACK ADOPTION GUIDANCE\n'), label);
    } else {
      assert.doesNotMatch(prompt, /existing-application-migration/u, label);
    }
  }
});

test('start classifies existing content without depending on a selected structural indexer', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People keep custom records.',
    files: { 'src/records.custom': 'existing project content\n' },
    stack: [],
  });

  const result = await generatePrompt({ projectRoot: root, task: 'start' });

  assert.match(result.prompt, /"projectKind": "existing-uninitialized"/u);
  assert.doesNotMatch(result.prompt, /"availableStackPieces"/u);
  assert.match(result.prompt, /"initialized": true/u);
  assert.doesNotMatch(result.prompt, /what is being built/u);
});

test('composing a prompt never builds or reads the code index, so its work does not grow with the codebase', async (t) => {
  const files = { 'package.json': '{}\n' };
  for (let index = 0; index < 12; index++) {
    files[`src/area${index}/records.js`] = `export function listRecords${index}() { return []; }\n`;
  }
  const root = await testProject(t, { blueprint: 'People keep records.', files });
  await writeSubsystemMap(root, [['records', ['genesis/program/records/list-records.md'], '.']]);
  await mkdir(path.join(root, 'genesis/program/records'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/records/list-records.md'), [
    '# List records', '', 'Lists records.', '', '## Sources', '', '- Main: `src/area0/records.js`', '',
    '## Public contract', '', '`listRecords0()` returns records.', '', '## Implementation map', '',
    '- `listRecords0()` — returns the records.', '',
  ].join('\n'));
  const tasks = ['work', 'review', 'security-pass', 'describe', 'program', 'adopt'];
  const compose = (task) => generatePrompt({ projectRoot: root, request: 'Add record filtering.', task });
  const expected = {
    machineCity: { path: '.genesis/machine-city.json', indexers: ['javascript'] },
    programCity: { path: '.genesis/program-city.json', status: 'valid', operations: 1 },
    query: 'Genesis index operation: <function-or-path...>',
  };
  const contexts = [];
  for (const task of tasks) contexts.push(promptContext((await compose(task)).prompt).codeIndex);
  // Building the index extracts each source file into the repository's extraction cache: no prompt extracted one.
  await assert.rejects(access(path.join(root, '.git/genesis-cache')), { code: 'ENOENT' });
  tasks.forEach((task, index) => assert.deepEqual(contexts[index], expected, task));
  // Nor does a prompt open the Machine City, which on a large project is tens of megabytes: one no read can open
  // changes nothing.
  await mkdir(path.join(root, '.genesis/machine-city.json'), { recursive: true });
  for (const task of tasks) assert.deepEqual(promptContext((await compose(task)).prompt).codeIndex, expected, task);
});

test('start prompt owns adoption guidance for an existing uninitialized project', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-start-existing-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/app.js'), 'export const app = true;\n');

  const result = await generatePrompt({ projectRoot: root, task: 'start' });

  assert.match(result.prompt, /"projectKind": "existing-uninitialized"/u);
  assert.match(result.prompt, /Ask what this project does and which\s+application, command, or output/u);
  assert.match(result.prompt, /Recommend preparing the project for guided editing/u);
  assert.match(result.prompt, /Do not require the person to know Genesis terminology/u);
  assert.match(result.prompt, /Otherwise, run it when they approve/u);
  assert.doesNotMatch(result.prompt, /what is being built/u);
  assert.doesNotMatch(result.prompt, /"availableEngineeringProfiles"/u);
  assert.doesNotMatch(result.prompt, /"program"/u);
});

test('work prompt routes an existing uninitialized project to adoption onboarding', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-work-existing-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);
  await writeFile(path.join(root, 'app.js'), 'export const app = true;\n');

  const result = await generatePrompt({
    projectRoot: root,
    request: 'Help me understand this application.',
    task: 'work',
  });

  assert.equal(result.task, 'start');
  assert.match(result.prompt, /"projectKind": "existing-uninitialized"/u);
  assert.match(result.prompt, /Recommend preparing the project for guided editing/u);
});

test('adoption prompt composes selected technology import requirements without executing them', async (t) => {
  const root = await testProject(t, {
    blueprint: '',
    stack: ['jskit-mysql', 'vue'],
    files: {
      'package.json': JSON.stringify({
        scripts: { start: 'node server.js', migrate: 'node migrate.js' },
      }),
      'host.project.json': JSON.stringify({
        capabilities: {
          previewIdentity: {
            command: ['tools/preview-identity'],
            protocol: 'example.identity-command.v1',
          },
        },
      }),
    },
  });

  const result = await generatePrompt({
    environment: {},
    projectRoot: root,
    request: 'Continue the approved import.',
    task: 'adopt',
  });

  assert.equal(result.task, 'adopt');
  // 24 Dec 2026 (review): the edit boundary left out the subsystem map the same prompt tells the agent to create.
  assert.match(result.prompt, /You may edit `genesis\/blueprint\.md`,\s+`genesis\/stack\.md`, `genesis\/subsystems\.md`,/u);
  assert.match(result.prompt, /SELECTED STACK ADOPTION GUIDANCE/u);
  assert.match(result.prompt, /\/guide\/app-setup\/existing-application-migration/u);
  assert.match(result.prompt, /real package scripts with JSKIT's current Workspace setup/u);
  assert.match(result.prompt, /Never infer `db:prepare`/u);
  assert.match(result.prompt, /host-saved identity name\/value is not a\s+substitute/u);
  assert.match(result.prompt, /retained ledger prevents\s+historical migrations from rerunning/u);
  assert.match(result.prompt, /app-owned idempotent seed/u);
  assert.match(result.prompt, /Do not install dependencies, prepare a database/u);
  assert.match(result.prompt, /retired\s+or tool-specific manifests as evidence/u);
  assert.match(result.prompt, /project contract may therefore own complete `## Resources`,\s+`## Environment defaults`, `## Environment files`, `## Verification`,\s+and any\s+evidence-backed consumer-owned opaque sections/u);
  assert.match(result.prompt, /Replace the complete section for that concern/u);
  assert.match(result.prompt, /Program sources must be current Git-visible files/u);
  assert.doesNotMatch(result.prompt, /do-not-return-this/u);
});

test('deslop prompt uses general Stack guidance and cleanup guidance', async (t) => {
  const root = await testProject(t, { stack: ['vue'] });
  const result = await generatePrompt({
    projectRoot: root,
    task: 'deslop',
    request: 'Review only src/server.',
  });
  assert.match(result.prompt, /Review only src\/server\./u);
  assert.match(result.prompt, /\.agents\/skills\/genesis-deslop\/SKILL\.md/u);
  assert.match(result.prompt, /SELECTED STACK GUIDANCE/u);
  assert.match(result.prompt, /SELECTED STACK CLEANUP GUIDANCE/u);
  assert.match(result.prompt, /warm query cache/u);
  assert.match(result.prompt, /Keep single-consumer helpers private/u);
  assert.match(result.prompt, /Stack guidance may improve\s+technology-specific cleanup/u);
});

test('work prompt composes Post-change guidance into the implementation turn', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: nodejs

## Add

### Post-change

- Refresh the generated public command list before reporting completion.
`);
  const result = await generatePrompt({
    projectRoot: root,
    request: 'Add one command.',
    task: 'work',
  });

  assert.match(result.prompt, /SELECTED STACK POST-CHANGE GUIDANCE/u);
  assert.match(result.prompt, /Refresh the generated public command list/u);
  assert.match(result.prompt, /belongs to this implementation turn/u);
  assert.doesNotMatch(result.prompt, /separate reconciliation turn/u);
});

test('work prompt carries preview identity declarations but no environment values', async (t) => {
  const root = await testProject(t, {
    sections: [{
      name: 'Host capability',
      lines: [
        '### Target `app`: Run app',
        '- Default.',
        '- Ready when: `GET` `/api/health` returns `200`',
        '- Serve `Start`: `npm` `start`',
        '',
        '#### Preview identity',
        '- Command: `tools/preview-identity`',
        '- Protocol: `example.identity-command.v1`',
        '- Identity types: `email`',
        '- Secret environment: `APP_PREVIEW_IDENTITY_SECRET`',
      ],
    }],
  });
  const result = await generatePrompt({
    environment: { APP_PREVIEW_IDENTITY_SECRET: 'do-not-return-this' },
    projectRoot: root,
  });

  assert.match(result.prompt, /example\.identity-command\.v1/u);
  assert.match(result.prompt, /APP_PREVIEW_IDENTITY_SECRET/u);
  assert.doesNotMatch(result.prompt, /do-not-return-this/u);
});

test('deslop prompt needs no Stack and delegates the default contract to its skill', async (t) => {
  const root = await testProject(t, { stack: [] });
  const result = await generatePrompt({ projectRoot: root, task: 'deslop' });
  assert.match(
    result.prompt,
    /Read and follow `\.agents\/skills\/genesis-deslop\/SKILL\.md`\s+completely/u,
  );
  assert.match(result.prompt, /USER REQUEST\n\nDeslop your own changes for the current task\./u);
  assert.match(result.prompt, /committed or uncommitted/u);
  assert.match(result.prompt, /explicit commit.*takes precedence/su);
  assert.doesNotMatch(result.prompt, /SELECTED STACK CLEANUP GUIDANCE/u);
  const skill = await readFile(path.join(root, '.agents/skills/genesis-deslop/SKILL.md'), 'utf8');
  assert.match(skill, /With no stated scope, select only your own changes for the current task/u);
  assert.match(skill, /preceding turns/u);
  assert.match(skill, /staged and unstaged edits,\s+new untracked files, and already-committed/u);
  assert.match(skill, /task and edit history/u);
  assert.match(skill, /including edits in the\s+same files/u);
  assert.match(skill, /If ownership cannot be established, ask/u);
  assert.match(skill, /nothing to\s+deslop/u);
  assert.match(skill, /regardless of who authored/u);
  assert.match(skill, /dirty worktree is allowed/u);
  assert.match(skill, /Preserve the\s+existing index/u);
  assert.doesNotMatch(skill, /require a clean worktree|With no stated scope, use the latest commit/u);
  assert.match(skill, /last commit.*HEAD.*first parent/su);
  assert.match(skill, /last N commits.*net surviving change/su);
  assert.match(skill, /explicit commit range means exactly that range/u);
  assert.match(skill, /no\s+repeated helpers/u);
  assert.match(skill, /unclear or hard to reason about/u);
  assert.match(skill, /established patterns in the codebase/u);
  assert.match(skill, /junior\s+programmer/u);
  assert.match(skill, /Cleanup is not a second implementation pass/u);
  assert.match(skill, /Before editing, list the behaviors of the code in scope/u);
  assert.match(skill, /walk the list again: every item must still hold/u);
  assert.match(skill, /"Refactors\s+keep behavior" section of\s+`\.agents\/skills\/genesis-project\/references\/sanity-checks\.md`/u);
  assert.match(skill, /A behavior no\s+test covers is a test gap, fixed as below, never permission to drop it\./u);
  assert.match(result.prompt, /the behaviors checked before\s+and after/u);
  assert.match(skill, /may not complete, correct, or extend\s+behavior/u);
  // Cleanups keep behaviour; a real defect it finds is fixed apart from them, its own test seen to fail first.
  assert.match(skill, /A real defect found within the scope \(wrong or missing behavior, a\s+contract mismatch, a test gap\) is fixed as a separate fix, not a cleanup: its\s+own test, seen to fail first, then the fix, kept apart from the cleanups and\s+reported as a fix\./u);
  assert.match(skill, /Never alter a test to accommodate a cleanup\./u);
  assert.match(skill, /Deslop's limits hold in a pass run: cleanups keep behaviour as it is, and a\s+defect found is fixed in its own commit, with its own test, reported as a fix\./u);
  assert.doesNotMatch(skill, /follow-up finding|left unchanged|leave it\s+unchanged/u);
  assert.match(result.prompt, /each defect fixed apart from\s+the cleanups with its test, and what lies outside this scope\./u);
  assert.doesNotMatch(result.prompt, /left for follow-up/u);
  assert.match(skill, /Leave the cleanup as ordinary uncommitted work/u);
  assert.match(skill, /Never amend or rewrite the selected commits/u);
  assert.match(skill, /Stack guidance enriches this contract/u);
  assert.match(skill, /prompt --task deslop/u);
  assert.match(skill, /contains `GENESIS CONTEXT` whose task is `deslop`/u);
  assert.match(skill, /pass that exact request as one safely quoted argument/u);
  assert.match(skill, /do not generate it again/u);
  assert.doesNotMatch(skill, /no\s+obviously wrong code/u);
  const metadata = await readFile(path.join(root, '.agents/skills/genesis-deslop/agents/openai.yaml'), 'utf8');
  assert.match(metadata, /default_prompt: "Use \$genesis-deslop to Deslop your own changes for the current task\."/u);
});

// 24 Dec 2026 (review): Deslop's whole-app scope said to work one subsystem at a time, against PASS LEDGER, which
// shares the ledger's files among agents working at once.
test('no pass skill works through the whole app one subsystem at a time', async () => {
  for (const name of PASSES.map(({ task }) => task)) {
    const skill = (await readFile(new URL(`../skills/genesis-${name}/SKILL.md`, import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
    assert.doesNotMatch(skill, /one subsystem at a time/u, name);
  }
  const deslop = (await readFile(new URL('../skills/genesis-deslop/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  assert.ok(deslop.includes('Work through it as `PASS LEDGER` says, its files shared along the Program\'s subsystem map.'));
});

test('ui-pass prompt composes Stack UI pass guidance and passes its scope as request text', async (t) => {
  const root = await testProject(t, { stack: ['vue'] });
  for (const [request, expected] of [
    [undefined, 'UI pass your own changes for the current task.'],
    ['UI pass the last commit', 'UI pass the last commit'],
    ['UI pass the Suppliers section', 'UI pass the Suppliers section'],
    ['UI pass the whole app', 'UI pass the whole app'],
  ]) {
    const result = await generatePrompt({ projectRoot: root, task: 'ui-pass', request });
    assert.equal(result.task, 'ui-pass');
    assert.equal(result.prompt.split('USER REQUEST\n\n')[1].split('\n\nGENESIS CONTEXT')[0], expected);
  }
  const result = await generatePrompt({ projectRoot: root, task: 'ui-pass' });
  assert.match(result.prompt, /Read and follow `\.agents\/skills\/genesis-ui-pass\/SKILL\.md`\s+completely/u);
  assert.match(result.prompt, /A named\s+section or "the whole app" in USER REQUEST selects that scope instead/u);
  assert.match(result.prompt, /SELECTED STACK UI PASS GUIDANCE/u);
  assert.match(result.prompt, /guide\/framework\/material-3/u);
  assert.match(result.prompt, /guide\/framework\/ui-pass/u);
  assert.doesNotMatch(result.prompt, /SELECTED STACK CLEANUP GUIDANCE/u);
  assert.doesNotMatch((await generatePrompt({ projectRoot: root, task: 'deslop' })).prompt, /SELECTED STACK UI PASS GUIDANCE/u);

  const skill = await readFile(path.join(root, '.agents/skills/genesis-ui-pass/SKILL.md'), 'utf8');
  for (const scope of [/\*\*The changes \(default\)\.\*\*/u, /\*\*A section\.\*\*/u, /\*\*The whole app\.\*\*/u]) {
    assert.match(skill, scope);
  }
  assert.match(skill, /contains `GENESIS CONTEXT` whose task is\s+`ui-pass`/u);
  assert.match(skill, /prompt --task ui-pass/u);
  assert.match(skill, /Behavior stays as it is/u);
  assert.match(skill, /A defect, missing behavior,\s+contract mismatch or test gap you notice within the scope is fixed as a\s+separate fix with its own test, reported as a fix\./u);
  assert.match(skill, /\*\*Fix at the owner\.\*\*[^*]*?under\s+"Outside\s+this\s+scope"/u);
  assert.doesNotMatch(skill, /follow-up finding|left\s+unchanged/u);
  assert.match(result.prompt, /what lies outside this scope\./u);
  assert.doesNotMatch(result.prompt, /left for\s+follow-up/u);
  assert.match(skill, /must-fix \(such as navigation\s+rules\) are fixed at every scope/u);
  assert.match(skill, /at the shared screenshot widths and themes the SCREENSHOTS section names/u);
  assert.match(skill, /\*\*Count what renders\.\*\* When you count or report what is left/u);
  assert.match(skill, /count what the screen draws, not the props or attributes/u);
  assert.match(skill, /\*\*Quote the rule\.\*\* Before saying a choice was kept or made because the\s+project's rules require it, quote the rule/u);
  assert.match(skill, /quote both and\s+ask the person which holds, recommending one, instead of quietly choosing\s+one\./u);
  assert.match(skill, /Never amend or rewrite the selected commits/u);
  // Visual quality as well as compliance: a screen that breaks no rule can still be flat, lifeless or text-only.
  assert.match(skill, /\*\*Finished, not only compliant\.\*\* A screen that follows every rule but looks\s+flat, lifeless or text-only is a finding, fixed like any other: one neutral\s+surface everywhere, no icons, no colour role carrying hierarchy, identity or\s+state, no focal point, or plainer than a well-made app on the same design\s+system\./u);
  assert.match(skill, /Judge every screenshot for visual quality as well as compliance/u);
  assert.match(skill, /the Stack's UI guidance says how its design system carries these/u);
  const metadata = await readFile(path.join(root, '.agents/skills/genesis-ui-pass/agents/openai.yaml'), 'utf8');
  assert.match(metadata, /default_prompt: "Use \$genesis-ui-pass to UI pass your own changes for the current task\."/u);
});

const requestOf = (prompt) => prompt.split('USER REQUEST\n\n')[1].split('\n\nGENESIS CONTEXT')[0];
// A pass prompt's own Stack guidance: the text under its heading, up to the pass run or report.
const passSection = (prompt, heading) => prompt.split(`\n${heading}\n\n`)[1]
  .split(/\n\n(?:PASS RUN|PASS LEDGER|MASTER PASS|PASS REPORT)\n\n/u)[0];

test('identity, quality, data, security, user experience, speed and test passes compose their own Stack guidance and take their scope as request text', async (t) => {
  const jskit = await testProject(t, { stack: ['jskit-postgresql'] });
  const bare = await testProject(t, { stack: [] });
  for (const [task, heading, request, page] of [
    ['identity-pass', 'SELECTED STACK IDENTITY PASS GUIDANCE', 'Give the whole app its visual identity.', 'visual-identity'],
    ['quality-pass', 'SELECTED STACK QUALITY PASS GUIDANCE', 'Quality pass the whole app.', 'quality-pass'],
    ['data-pass', 'SELECTED STACK DATA PASS GUIDANCE', 'Data pass the whole app.', 'data-pass'],
    ['security-pass', 'SELECTED STACK SECURITY PASS GUIDANCE', 'Security pass the whole app.', 'security-pass'],
    ['ux-pass', 'SELECTED STACK UX PASS GUIDANCE', 'User experience pass the whole app.', 'ux-pass'],
    ['speed-pass', 'SELECTED STACK SPEED PASS GUIDANCE', 'Speed pass the whole app.', 'speed-pass'],
    ['test-pass', 'SELECTED STACK TEST PASS GUIDANCE', 'Test pass the whole app.', 'test-pass'],
  ]) {
    // The bare task is the pass: its run over the whole app, every file read, ending with its report.
    const composed = await generatePrompt({ projectRoot: jskit, task });
    assert.equal(composed.task, task);
    assert.equal(requestOf(composed.prompt), request);
    assert.match(composed.prompt, /\nPASS RUN\n[\s\S]*\nPASS LEDGER\n[\s\S]*\nPASS REPORT\n/u, task);
    assert.match(composed.prompt, new RegExp(`Read and follow\\s+\`\\.agents/skills/genesis-${task}/SKILL\\.md\`\\s+completely`, 'u'));
    assert.match(composed.prompt, /With no stated scope it\s+covers\s+the\s+whole\s+app\./u);
    assert.match(composed.prompt, new RegExp(`${heading}\n\n### \`jskit\``, 'u'));
    assert.match(composed.prompt, new RegExp(`guide/framework/${page}`, 'u'));
    assert.equal(composed.prompt.match(/SELECTED STACK (?:CLEANUP|[A-Z]+ PASS) GUIDANCE/gu).length, 1);
    const narrowed = await generatePrompt({ projectRoot: bare, task, request: 'Pass the Orders section' });
    assert.equal(requestOf(narrowed.prompt), 'Pass the Orders section');
    assert.doesNotMatch(narrowed.prompt, /SELECTED STACK (?:CLEANUP|[A-Z]+ PASS) GUIDANCE/u);

    const skill = await readFile(path.join(bare, `.agents/skills/genesis-${task}/SKILL.md`), 'utf8');
    for (const scope of [/\*\*The whole app \(default\)\.\*\*/u, /\*\*A section\.\*\*/u, /\*\*The changes\.\*\*/u]) {
      assert.match(skill, scope);
    }
    assert.match(skill, new RegExp(`contains \`GENESIS CONTEXT\` whose task is\\s+\`${task}\``, 'u'));
    assert.match(skill, new RegExp(`prompt --task ${task}`, 'u'));
    assert.match(skill, /`\.agents\/skills\/genesis-project\/references\/sanity-checks\.md`/u);
    assert.match(skill, /Never amend or rewrite selected commits/u);
    // It fixes what it finds within its scope: nothing found is left for later, and what lies outside goes in one list.
    assert.doesNotMatch(skill, /follow-up finding|findings left unchanged|left unfixed|finding with a recommendation/u, task);
    assert.match(skill, /what lies\s+outside\s+this\s+scope/u, task);
    assert.doesNotMatch(composed.prompt, /left for\s+follow-up|left unfixed|findings left unchanged|hand those paths/u, task);
    assert.match(composed.prompt, /what lies\s+outside\s+this\s+scope/u, task);
    if (task !== 'security-pass') assert.match(skill, /\*\*Fix at the owner\.\*\*[^*]*?under\s+"Outside\s+this\s+scope"/u, task);
    const metadata = await readFile(path.join(bare, `.agents/skills/genesis-${task}/agents/openai.yaml`), 'utf8');
    assert.match(metadata, new RegExp(`default_prompt: "Use \\$genesis-${task} to `, 'u'));
  }
  const data = await generatePrompt({ projectRoot: jskit, task: 'data-pass' });
  assert.match(data.prompt, /### `jskit-postgresql`\n\n- Apply the PostgreSQL part of JSKIT's data pass page/u);

  const identity = await readFile(path.join(bare, '.agents/skills/genesis-identity-pass/SKILL.md'), 'utf8');
  assert.match(identity, /\*\*Calm interface, energetic artwork\.\*\* The default for content apps/u);
  assert.match(identity, /\*\*Quiet tool\.\*\*/u);
  assert.match(identity, /function randomFor\(kind, seed\)/u);
  assert.match(identity, /Update the Blueprint with a short paragraph describing the look/u);
  assert.match(identity, /A defect, missing behavior or test gap you notice\s+within the scope is fixed as a separate fix with its own test, reported as a\s+fix\./u);
  assert.match(identity, /list the rest of the app, which does not have the identity yet, under "Outside\s+this scope"/u);
  const quality = await readFile(path.join(bare, '.agents/skills/genesis-quality-pass/SKILL.md'), 'utf8');
  assert.match(quality, /\*\*Every refusal explained\.\*\*/u);
  assert.match(quality, /A refusal stays\s+a refusal/u);
  assert.match(quality, /Verification is using the software as a person does/u);
  assert.match(quality, /a fix that needs one is a question for the person\. A larger\s+gap within the scope is fixed like any other\./u);
  assert.match(quality, /a slow or dropped connection\. Fix what breaks\.\n/u);
  const dataSkill = await readFile(path.join(bare, '.agents/skills/genesis-data-pass/SKILL.md'), 'utf8');
  assert.match(dataSkill, /\*\*Every constraint enforced, and each one tried\.\*\*/u);
  assert.match(dataSkill, /one that has run\s+anywhere is never edited/u);
  assert.match(dataSkill, /Add no speculative index/u);
  assert.match(dataSkill, /A fix that needs a missing feature\s+is a question for the person\./u);
  const security = await readFile(path.join(bare, '.agents/skills/genesis-security-pass/SKILL.md'), 'utf8');
  for (const area of ['Authorization', 'Authentication and sessions', 'Input', 'Secrets', 'Production', 'Dependencies and outbound calls', 'Try each finding']) {
    assert.match(security, new RegExp(`^## ${area}$`, 'mu'));
  }
  assert.match(security, /\*\*Decide access first\.\*\*/u);
  assert.match(security, /never from an id, role or tenant the client sends/u);
  assert.match(security, /\*\*The first visitor cannot take it over\.\*\*/u);
  assert.match(security, /server-side request forgery/u);
  assert.match(security, /Watch\s+it fail once without the fix/u);
  assert.match(security, /\*\*Never weaken a protection to make something pass\.\*\*/u);
  assert.match(security, /\*\*Report what it can't fix\.\*\*/u);
  assert.match(security, /A product decision is a question for the\s+person, with a recommended answer\. A secret to replace at its issuer, a\s+hosting setting and a vulnerable dependency with no fix go under "Outside\s+this scope", each with what it needs and who must act\./u);
  assert.match(security, /Never probe a production deployment/u);
  const securityPrompt = await generatePrompt({ projectRoot: jskit, task: 'security-pass' });
  assert.match(securityPrompt.prompt, /Never weaken a protection\s+to make something pass\./u);
  assert.match(securityPrompt.prompt, /`expectScoped\(\)`/u);
  const ux = await readFile(path.join(bare, '.agents/skills/genesis-ux-pass/SKILL.md'), 'utf8');
  for (const area of ['Walk each task before changing anything', 'Fewer steps and decisions', 'Easy to find', 'Words', 'First use', 'Forgiving', 'Consistent', 'Walk again and prove it']) {
    assert.match(ux, new RegExp(`^## ${area}$`, 'mu'));
  }
  assert.match(ux, /once as a new person with no\s+data/u);
  assert.match(ux, /\*\*Undo over confirm\.\*\*/u);
  assert.match(ux, /\*\*The path changes, the product doesn't\.\*\*/u);
  assert.match(ux, /\*\*Never trade safety for a step\.\*\*/u);
  assert.match(ux, /each task's counts\s+before and after/u);
  assert.match(ux, /a game shows its controls/u);
  assert.match(ux, /a choice only the person can make\s+is a question for the person, with a recommended answer\./u);
  assert.match(ux, /This pass does not search\s+for them, but fixes what it notices there within the scope\./u);
  assert.doesNotMatch(ux, /findings for those passes/u);
  const uxPrompt = await generatePrompt({ projectRoot: jskit, task: 'ux-pass' });
  assert.match(uxPrompt.prompt, /Never remove a permission, a validation or the confirmation of an irreversible\s+action to save a step\./u);
  assert.match(uxPrompt.prompt, /`CrudDeleteAction`/u);
  const speed = await readFile(path.join(bare, '.agents/skills/genesis-speed-pass/SKILL.md'), 'utf8');
  for (const area of ['Measure first', 'Client speed', 'Server speed', 'Measure again, and keep it']) {
    assert.match(speed, new RegExp(`^## ${area}$`, 'mu'));
  }
  // The test suite's speed moved to the Test pass, which one pass owns; the speed pass points there.
  assert.doesNotMatch(speed, /^## Test speed$/mu);
  assert.doesNotMatch(speed, /\*\*Prepare once per run\.\*\*|\*\*Run files in parallel within the machine's test budget\.\*\*/u);
  assert.match(speed, /the Test pass owns/u);
  // The Test pass starts a slow suite's fix from one whole run of it; the speed pass's pointer says so.
  assert.match(speed, /starting\s+from\s+one\s+whole\s+run\s+of\s+the\s+suite,\s+read\s+for\s+where\s+its\s+time\s+goes/u);
  assert.match(speed, /`\.agents\/skills\/genesis-test-pass\/SKILL\.md`/u);
  // Portable guidance names no host's own command.
  assert.doesNotMatch(speed, /vibe64-helper/u);
  assert.match(speed, /Never raise a time limit, add retries, or shrink realistic data or coverage to\s+get faster/u);
  assert.match(speed, /\*\*Load what the screen needs\.\*\*/u);
  assert.match(speed, /\*\*Drop needless polling\.\*\*/u);
  assert.match(speed, /\*\*Nothing runs without real use\.\*\*/u);
  assert.match(speed, /the data pass owns the cure/u);
  assert.match(speed, /`\.agents\/skills\/genesis-data-pass\/SKILL\.md`/u);
  assert.match(speed, /or list the path\s+under "Outside this scope" when it lies beyond the scope/u);
  assert.match(speed, /A product decision is a question for the\s+person, with a recommended answer; a slow outside service or a hosting limit\s+goes under "Outside this scope"/u);
  assert.doesNotMatch(speed, /data pass finding|paths handed to the data pass/u);
  assert.match(speed, /\*\*Never weaken anything to get faster\.\*\*/u);
  assert.match(speed, /a game measures frame times/u);
  const speedPrompt = await generatePrompt({ projectRoot: jskit, task: 'speed-pass' });
  assert.match(speedPrompt.prompt, /Never raise a time limit, add retries, or shrink\s+realistic data or coverage to get faster\./u);
  // The test budget is the Test pass's guidance; the Node.js piece's general guidance still names it for every task.
  assert.doesNotMatch(passSection(speedPrompt.prompt, 'SELECTED STACK SPEED PASS GUIDANCE'), /`V64_TEST_CONCURRENCY`/u);
  assert.match(speedPrompt.prompt, /The test suite's time is the Test pass's/u);
  const tests = await readFile(path.join(bare, '.agents/skills/genesis-test-pass/SKILL.md'), 'utf8');
  for (const area of [
    'Map the suite', 'Measure the run', 'Each test proves a behavior', 'Each file owns what it uses',
    'Each run takes the time its work needs', 'Every run reports every failure', 'The guidance says how the suite runs',
  ]) {
    assert.match(tests, new RegExp(`^## ${area}$`, 'mu'), area);
  }
  const flatTests = tests.replace(/\s+/gu, ' ');
  for (const phrase of [
    // Correctness: each behavior's test fails without it, seen by breaking the behavior.
    'break the behavior',
    'A test whose double answers what the test then asserts proves only the double',
    'A test that is mostly its own setup around one check',
    // Isolation is proved by running, not by reading code.
    'one run of each part with outbound network refused',
    "never the whole environment of the shell that started them",
    // Speed, moved from the speed pass.
    '**Prepare once per run.**',
    "**Run files in parallel within the machine's test budget.**",
    '**Wait for events, not time.**',
    "Take these numbers from one whole run of each part of the suite, its files in parallel at the machine's real test budget",
    "A single-file run is for one change's red and green, never the way to take a baseline or a before-and-after table",
    'never one of serial runs queued one after another',
    "the host's test machine, and for browser tests the host's managed browser runner on a test target with its own database, when the host offers them",
    // Each run is bounded and kept, as the engineering profile's own test loop says.
    'Bound each run by a time limit so a hang ends it, keep its full output and exit status in a file',
    '**Time limits from measured need.**',
    'A test or file that truly needs longer has a written exception holding its measured time and reason',
    '**Split the part that bounds the run.**',
    // A part's script names no test folder, so a failed check reruns only what failed.
    '**A part runs only the files it is given.**',
    'Prove it: run the part with one file named and count what runs',
    'reruns, chunks and partial runs are reported as partial',
    'a time taken while other work loads the machine is reported as such and never used as a baseline',
    'Never raise a time limit, add retries, or shrink realistic data or coverage to get faster',
    // The run fails on any failed part and names it, proved by failing one on purpose.
    'exits non-zero when any part fails and names the part',
    // The whole-suite rule, stated exactly: the pass's own per-part measurement is the pass; a final whole run needs the OK.
    "The pass's own measurement, one run of each part before the work and one after, is part of the pass the person asked for",
    "A final whole-suite run needs the person's OK",
    // Guidance and tooling.
    'agent skill copies Genesis writes are ignored and regenerated from the Genesis that serves the project',
    // The run is read for repeated work, and each cut has its proof.
    'From that run, rank the time by file and by parametrized test (a test\'s variants summed)',
    'take each test\'s time before its first check',
    '**Variants repeat only what varies.**',
    '**The cost before the first check is paid once.**',
    '**No real installs, clones or builds per test.**',
    '**Split the file that bounds the run.**',
    '**One pool across packages.**',
    '**Nothing runs twice.**',
    'Prove it with the minutes in repeated parts, from the run before and the run after',
    'see each suite, build and check start once in one whole run\'s output',
    // A pass run starts from one whole run, read for what is wrong, and fixes from its evidence.
    'A pass run starts by running the whole suite once, as the project\'s final run runs it',
    'Fix from that run\'s evidence, never from guesses or partial runs, and prove each fix against its numbers',
  ]) {
    assert.ok(flatTests.includes(phrase), phrase);
  }
  assert.doesNotMatch(tests, /vibe64-helper|jskit/iu, 'the Test pass skill is portable');
  const testPrompt = await generatePrompt({ projectRoot: jskit, task: 'test-pass' });
  assert.match(passSection(testPrompt.prompt, 'SELECTED STACK TEST PASS GUIDANCE'), /`V64_TEST_CONCURRENCY`/u);
  assert.match(testPrompt.prompt, /Never weaken a test to make it pass or to make it faster/u);
  assert.match(testPrompt.prompt, /the\s+slowest\s+files\s+and\s+parametrized\s+tests,\s+the\s+minutes\s+repeated\s+across\s+variants\s+and\s+spent\s+before\s+tests'\s+first\s+checks,\s+and\s+the\s+test\s+counts/u);
  assert.match(speedPrompt.prompt, /Query counts, narrowing and indexes\s+follow the data pass's method; apply it to those paths\./u);
  assert.match(testPrompt.prompt, /Query counts follow the data pass's method/u);
});

// The passes added since genesis-compiler 1.10.21, recorded in genesis/passes-added.json.
const ADDED_PASSES = ['review', 'test-pass', 'ui-masterclass-pass'];
// The passes that run only when a person names them: recommended on request alone, with no run over a base a host
// chooses, and left out of a Master pass that names no passes, in their Master order.
const ONLY_WHEN_NAMED = ['identity-pass', 'ui-masterclass-pass'];
// When a host suggests a person ask for the identity pass: it decides the app's look once.
const IDENTITY_HINT = 'only when a person asks for it by name: once a first working version exists, and again only for a rebrand or a big new area, named as its scope';

test('passes list each pass with its metadata and whether the selected Stack guides it', async (t) => {
  // The project's own source, which every pass run covers.
  const root = await testProject(t, { stack: ['jskit'], files: { 'src/main.js': 'export const answer = 42;\n' } });
  const listed = await inspectPasses({ projectRoot: root });
  assert.equal(listed.contract, 'genesis.passes.v1');
  assert.deepEqual(listed.passes.map(({ id }) => id), ['deslop', 'ui-pass', 'identity-pass', 'quality-pass', 'data-pass', 'security-pass', 'ux-pass', 'speed-pass', 'review', 'test-pass', 'ui-masterclass-pass']);
  assert.equal(listed.unavailable, null);
  for (const pass of listed.passes) {
    assert.deepEqual(Object.keys(pass), ['id', 'title', 'description', 'recommend', 'request', 'skill', 'stackGuidance', 'screenshots', 'lastRun', 'unavailable', 'runs', 'sinceBase']);
    // 21 Dec 2026: the passes that take screenshots say so, for the shared screenshot rules and a Master pass's group.
    assert.equal(pass.screenshots, ['quality-pass', 'ux-pass', 'identity-pass', 'ui-masterclass-pass', 'ui-pass'].includes(pass.id), pass.id);
    assert.equal(pass.skill, `genesis-${pass.id}`);
    // jskit guides every pass but the review, which needs no technology of its own.
    assert.equal(pass.stackGuidance, pass.id !== 'review');
    assert.equal(pass.lastRun, null);
    assert.equal(pass.unavailable, null);
    assert.deepEqual(pass.sinceBase, ONLY_WHEN_NAMED.includes(pass.id) ? null : {
      request: `${pass.title}: the changes since base commit {base}, judged against the whole app.`,
      deep: `${pass.title}: the changes since commit {base}, judged against the whole app.`,
    }, pass.id);
    assert.ok((ONLY_WHEN_NAMED.includes(pass.id) ? ['on-request'] : ['after-change', 'periodic']).includes(pass.recommend.when), pass.id);
    // A pass names the whole app, and a project with no completed run offers one run: the whole app, every file read.
    assert.match(pass.request, /the whole app/u);
    const whole = pass.request;
    // 24 Dec 2026: unsized, so a listing never costs what the codebase costs.
    assert.deepEqual(pass.runs, [{ id: 'whole', label: 'Whole app', request: whole }]);
    const { prompt } = await generatePrompt({ projectRoot: root, task: pass.id, request: whole });
    assert.equal(requestOf(prompt), whole);
    assert.match(prompt, new RegExp(`PASS RUN\n\nThis request is a ${pass.title} run over the whole app: the project's own source`, 'u'));
    assert.match(prompt, /\nPASS LEDGER\n/u, pass.id);
    // It ends with its report: the person, or the host on their behalf, records the pass once they declare it finished.
    assert.match(prompt, /\nPASS REPORT\n/u, pass.id);
    assert.doesNotMatch(prompt, /PASS RECORD|passes done/u, pass.id);
    // The form Genesis wrote before 1.10.63, with "deeply", is the same run.
    assert.match((await generatePrompt({ projectRoot: root, task: pass.id, request: pass.request.replace(/\.$/u, ' deeply.') })).prompt, /\nPASS LEDGER\n/u, pass.id);
    const skill = await readFile(path.join(root, `.agents/skills/genesis-${pass.id}/SKILL.md`), 'utf8');
    // Its skill offers no lighter run beside the pass.
    assert.doesNotMatch(skill, /deep run of this pass|Deep request|or a deep run\)|an uncommitted change that lands/u, pass.id);
    assert.ok(skill.replace(/\s+/gu, ' ').includes(`, \`${whole}\`, exactly; Genesis then adds the pass's \`PASS RUN\` and \`PASS LEDGER\` sections.`), pass.id);
    // A pass that runs only when named has no run over a base, and its skill never describes one.
    if (ONLY_WHEN_NAMED.includes(pass.id)) {
      assert.doesNotMatch(skill, /run over the changes since a base commit/u, pass.id);
      assert.ok(skill.replace(/\s+/gu, ' ').includes('This pass has no run over a base commit a host chooses.'), pass.id);
    } else {
      assert.ok(skill.replace(/\s+/gu, ' ').includes('or a run over the changes since a base commit the request names'), pass.id);
    }
    // Its skill has the pass record itself only with its own last step, `pass finish`, once every step holds.
    assert.doesNotMatch(skill, /PASS RECORD|passes done/u, pass.id);
    assert.ok(skill.replace(/\s+/gu, ' ').includes(`${pass.id === 'review' ? 'The review' : 'The pass'} records itself only with its own last step: it ends with its report, and it is finished once the Genesis \`pass finish\` operation records it, when every step its \`PASS LEDGER\` names holds; a run without that section is never recorded.`), pass.id);
    // The whole suite runs once, at the end, only with the person's OK.
    assert.ok(skill.replace(/\s+/gu, ' ').includes("The whole suite runs once, at the end, only with the person's OK, as `PASS REPORT` says; until the end, run focused checks only."), pass.id);
    // Its report ends with what its own test loop cost, so an agent that reruns after every edit shows it.
    const who = { deslop: 'cleanup', review: 'review' }[pass.id] || 'pass';
    assert.ok(skill.replace(/\s+/gu, ' ').includes(`End the report with one line: how many test runs the ${who} made, their total time and its longest single run.`), pass.id);
    // Where every pass says how it runs its checks, it points at the engineering approach's own test loop: after the
    // pass, lint and the tests covering its changes in one run, a Data pass's database tests among them.
    const after = pass.id === 'data-pass'
      ? 'then lint, the tests covering the pass\'s changes and the database tests in one run'
      : 'then lint and the tests covering the pass\'s changes in one run';
    assert.ok(skill.replace(/\s+/gu, ' ').includes(`run focused checks only. Work as the engineering approach's "Your own test loop" says: fix in groups, run the narrow files that cover each group once, ${after}, and leave the full run to the pass's end.`), pass.id);
  }
  assert.doesNotMatch((await generatePrompt({ projectRoot: root, task: 'work' })).prompt, /PASS RECORD|passes done/u);
  // A bare Deslop or UI pass keeps the task's own default, the agent's own changes, and is not the pass.
  for (const [task, request] of [['deslop', 'Deslop your own changes for the current task.'], ['ui-pass', 'UI pass your own changes for the current task.']]) {
    const bare = await generatePrompt({ projectRoot: root, task });
    assert.equal(requestOf(bare.prompt), request);
    assert.doesNotMatch(bare.prompt, /PASS RUN|PASS RECORD|passes done/u, task);
  }
  const byId = Object.fromEntries(listed.passes.map((pass) => [pass.id, pass]));
  // The review fixes what it finds, each defect after its failing test, rather than changing only tests.
  assert.match(byId.review.description, /fixing each defect after its failing test\.$/u);
  assert.equal(byId['identity-pass'].title, 'Visual identity');
  assert.deepEqual(byId['identity-pass'].recommend, { when: 'on-request', hint: IDENTITY_HINT });
  for (const id of ['quality-pass', 'data-pass']) {
    assert.deepEqual(byId[id].recommend, {
      when: 'periodic',
      hint: 'after a stretch of changes, about every few weeks of active work',
    });
  }
  assert.equal(byId['security-pass'].title, 'Security pass');
  assert.equal(byId['security-pass'].request, 'Security pass the whole app.');
  assert.deepEqual(byId['security-pass'].recommend, {
    when: 'periodic',
    hint: 'after a stretch of changes, about every few weeks of active work, and before a first release',
  });
  assert.equal(byId['ux-pass'].title, 'User experience pass');
  assert.equal(byId['ux-pass'].request, 'User experience pass the whole app.');
  assert.deepEqual(byId['ux-pass'].recommend, {
    when: 'periodic',
    hint: 'after a stretch of changes, about every few weeks of active work, and before new people start using the app',
  });
  assert.equal(byId['speed-pass'].title, 'Speed pass');
  assert.equal(byId['speed-pass'].request, 'Speed pass the whole app.');
  assert.deepEqual(byId['speed-pass'].recommend, {
    when: 'periodic',
    hint: 'after a stretch of changes, about every few weeks of active work, and whenever pages, saves or startup feel slow',
  });
  assert.equal(byId['test-pass'].title, 'Test pass');
  assert.equal(byId['test-pass'].request, 'Test pass the whole app.');
  assert.deepEqual(byId['test-pass'].recommend, {
    when: 'periodic',
    hint: 'after a stretch of changes, about every few weeks of active work, and whenever tests are slow, flaky or hard to trust',
  });
  const nodejs = await inspectPasses({ projectRoot: await testProject(t, { stack: ['nodejs'] }) });
  assert.deepEqual(
    nodejs.passes.filter(({ stackGuidance }) => stackGuidance).map(({ id }) => id),
    ['deslop'],
  );
});

// What every report of a pass states, whatever its scope: one of two endings, the fixes of what it found within its
// scope, what lies outside it in one list, and no more coverage than the run had.
const PASS_REPORT = [
  /PASS REPORT\n\nA pass report is how the person learns what was checked, so it never claims\nmore coverage than the run had\./u,
  // Two endings only.
  /A pass ends in one of two ways:\n\n- \*\*Finished:\*\* everything found within the scope is fixed and proven, each\s+fix by a test seen to fail first/u,
  /- \*\*Questions for the person:\*\* numbered, each with a recommended answer; the\s+pass finishes once they are answered\./u,
  /Nothing else is an ending: not "partial", "for later", "not run here", "worth\s+knowing" or a follow-up left unchanged\./u,
  /A pass that runs out of room says what\s+it has not covered yet and carries on in its next turn, from its checklist\s+when\s+it has one\./u,
  /A check that cannot run is made to run, or becomes a question; a\s+broken setup is a question that blocks the pass\./u,
  /When the person said to pick\s+the recommendation, pick it, record the choice in the report and finish\s+without asking\./u,
  // The whole suite runs once, at the end, only with the person's OK, and the pass is recorded only after it.
  /The whole test suite runs once, at the end, and only with the person's OK\.\s+Run focused checks during the pass\. Once the work is complete, run lint and the\s+tests covering what it changed in one run, as the engineering approach's "Your\s+own test loop" says after each pass\. Once they pass, ask the person whether to\s+run the whole suite, saying what will run and roughly how long; run it only on\s+their explicit OK, never detached without a way to follow and stop\s+it\./u,
  /That question is the person's alone: picking the\s+recommendation never answers it\./u,
  /Explain every failure; never call one\s+pre-existing or environmental: a missing tool or an environment's refusal is\s+a defect to fix, reported with what is missing\./u,
  // Until prompt.js substitutes the host's pass command, the prompt names it by its placeholder.
  /The report states whether that\s+run passed or the person explicitly accepted ending without it, which leaves a\s+pass's own run open at its verified step\. The report records nothing: a pass's\s+own run is recorded only by its last step, `(?:genesis pass|\{passCommand\}) finish`, once every\s+step of that run holds, and no other run is recorded\./u,
  // Fix what it finds within the scope; list only what lies outside it.
  /The pass decides what it looks for, not what it may fix: fix what you find\s+within the scope\. In a run over the whole app, almost everything is in scope\./u,
  /Only what lies outside it is left unchanged: in a run over\s+changes, what those changes neither touch nor cause; another repository; a\s+setting only the person can change\./u,
  /Open with the ending reached, then list the fixes, the choices made for the\s+person, the questions, and last one short "Outside this scope" list, never\s+mixed in with the fixes\./u,
  /State the method: which parts of the scope you read in full, line by line,\s+and which you only searched or sampled, naming what each search looked for\./u,
  /State the coverage in numbers[\s\S]*?for example "41 of 107 files read in full;\s+the rest searched for/u,
  /Call the run "whole app", "complete" or "full" only when every item in its\s+scope was covered\. Until then it is not finished: name what is still to\s+cover and carry on there\./u,
];

test('every pass ends finished or with questions, fixes what it finds within its scope, lists what is outside it, and reports its method and coverage', async (t) => {
  const root = await testProject(t, { stack: [] });
  for (const pass of (await inspectPasses({ projectRoot: root })).passes) {
    // The pass's own run, the task's default request and a narrowed one alike.
    for (const request of [pass.request, undefined, `${pass.title} the Orders section`]) {
      const { prompt } = await generatePrompt({ projectRoot: root, task: pass.id, request });
      for (const requirement of PASS_REPORT) assert.match(prompt, requirement, `${pass.id}: ${request}`);
      assert.doesNotMatch(prompt, /call it partial/u, `${pass.id}: ${request}`);
    }
  }
  assert.doesNotMatch((await generatePrompt({ projectRoot: root, task: 'work' })).prompt, /PASS REPORT/u);
});

// A protection that already held is proved by breaking the product on purpose, and every break is reverted first.
const BREAK_AND_REVERT = /A new test is seen to fail once before it proves anything\. A test that locks\s+in a protection which already held, the usual result of a security or data\s+pass, is no exception: the expected method is to break the product on purpose\s+\(switch off a resource's ownership check, remove the guard, drop the unique\s+key\), run the test and see it fail, then revert the break and see the test pass\s+again\. Revert every such break, with its test seen passing, before the pass\s+ends; a break is never committed or left in the tree\./gu;

const BREAK_IN_ONE_RUN = /See such tests fail in\s+one run where they can: several breaks at once, or one revert of a fix for all\s+its new tests, as the engineering approach's "Your own test loop" says\./gu;

test('every pass proves a protection that already held by breaking the product on purpose and reverting it, a rule written once in PASS REPORT', async (t) => {
  const root = await testProject(t, { stack: [] });
  const { passes, master } = await inspectPasses({ projectRoot: root });
  for (const pass of passes) {
    // The pass's own run, the task's default request and a narrowed one alike.
    for (const request of [pass.request, undefined, `${pass.title} the Orders section`]) {
      const { prompt } = await generatePrompt({ projectRoot: root, task: pass.id, request });
      // Once, in the section every pass prompt carries, never copied into a pass's own text.
      assert.equal(prompt.match(BREAK_AND_REVERT)?.length, 1, `${pass.id}: ${request}`);
      assert.ok(prompt.search(BREAK_AND_REVERT) > prompt.indexOf('\nPASS REPORT\n'), `${pass.id}: ${request}`);
      // Those proofs are batched: one run sees several breaks, or one revert of a fix, fail.
      assert.equal(prompt.match(BREAK_IN_ONE_RUN)?.length, 1, `${pass.id}: ${request}`);
    }
    const skill = await readFile(path.join(root, `.agents/skills/genesis-${pass.id}/SKILL.md`), 'utf8');
    assert.doesNotMatch(skill, /break the product on purpose/u, pass.id);
  }
  const masterRun = await generatePrompt({ projectRoot: root, task: 'master-pass', request: master.request });
  assert.equal(masterRun.prompt.match(BREAK_AND_REVERT)?.length, 1);
  assert.doesNotMatch((await generatePrompt({ projectRoot: root, task: 'work' })).prompt, /break the product on purpose/u);
});

// Each pass's run over the whole app, with the pass and its installed skill. How a pass's run reads every file is
// written once, in the shared PASS LEDGER section, so every pass, including any added later, gets the same text.
// The tests that use them only read them, and prompt generation writes nothing, so they are built once for the file,
// in a project removed once its last test ends.
let wholeRunsBuilt = null;
let wholeRunsCleanup = null;
after(() => wholeRunsCleanup?.());
function wholeRuns() {
  wholeRunsBuilt ??= (async () => {
    const root = await testProject({ after: (cleanup) => { wholeRunsCleanup = cleanup; } }, { stack: [] });
    const runs = [];
    for (const pass of (await inspectPasses({ projectRoot: root })).passes) {
      const whole = pass.runs.find(({ id }) => id === 'whole');
      const { prompt } = await generatePrompt({ projectRoot: root, task: pass.id, request: whole.request });
      const skill = await readFile(path.join(root, `.agents/skills/genesis-${pass.id}/SKILL.md`), 'utf8');
      runs.push({ root, pass, whole, prompt, skill });
    }
    return runs;
  })();
  return wholeRunsBuilt;
}

test('every pass run keeps a checklist and ticks it only with evidence a reader can check', async () => {
  for (const { root, pass, whole, prompt, skill } of await wholeRuns()) {
    // The pass request is its run over the whole app (21 Dec 2026: "deeply" left every request).
    assert.equal(whole.request, pass.request);
    assert.equal(requestOf(prompt), whole.request);
    assert.match(prompt, new RegExp(`PASS RUN\n\nThis request is a ${pass.title} run over the whole app: the project's own source in every subsystem, whoever changed it and whenever, worked through item by item as PASS LEDGER says\\.`, 'u'));
    // The ledger comes first, kept in the pass's own state, so an interrupted run finds it again.
    assert.match(prompt, /which keeps the\s+ledger, the findings and the steps in the pass's own state, outside the\s+project's tracked files, so an interrupted run finds them again\. Before\s+changing anything, start the pass with/u);
    // Ticks point to evidence someone else can verify; prose alone never ticks what the pass asks to prove.
    assert.match(prompt, /Tick an item only when it says what was read and checked and points to\s+evidence someone else can verify: a test, by its file and name, that exists,\s+is part of the whole suite and passed; a measurement or output file the run\s+kept; a commit; or the command run and the refusal it saw\./u);
    assert.match(prompt, /Prose alone, such as "checked, looks fine", never ticks an item the pass asks\s+to prove\./u);
    assert.match(prompt, /An item not done stays unticked, with its reason: work the run carries on\s+with in its next turn, or a question for the person\. Never tick an item to\s+finish the run\./u);
    assert.match(prompt, /then the files read in full out of the ledger, for example "196 of 196\s+files read in full", and the checklist count, for example "24 of 24 items\s+ticked with evidence", then how many ticks rest on each kind of evidence/u);
    assert.match(prompt, /List every unticked item with its reason/u);
    // The refactor rule is referred to, not restated, and the pass keeps its own limits.
    assert.match(prompt, /The engineering approach's refactor rule, and the "Refactors keep behavior"\s+section of the sanity checks guide, apply to every change\. The pass keeps its\s+own limits on what it may change\./u);
    assert.match(prompt, /End with lint and the tests covering the pass's changes passing, in one run,\s+on the final committed tree, then ask the person about one whole-suite run,\s+as PASS REPORT says\./u);
    assert.doesNotMatch(prompt, /End with one whole-suite run/u);
    // The pass's own skill adds only its lens: its items and its cross-subsystem item.
    const lens = skill.slice(skill.indexOf('\n## Pass ledger\n'));
    assert.match(lens, /^\n## Pass ledger\n\nWhen the prompt has a `PASS LEDGER` section, follow it/u, pass.id);
    assert.match(lens, /- the cross-subsystem item: /u, pass.id);
    assert.doesNotMatch(lens, /Tick an item only|Commit your own work/u, `${pass.id} does not copy the shared guidance`);
    // 24 Dec 2026 (review): Deslop's and the Test pass's lens put a checklist item per file, which PASS LEDGER forbids.
    assert.doesNotMatch(lens, /^- (?:each|every) (?:test )?file\b/mu, `${pass.id}: the checklist never lists the files`);
    assert.match(skill, new RegExp(`\`${whole.request.replace(/[.]/gu, '\\.')}\`, exactly;`, 'u'), pass.id);
    // 24 Dec 2026 (review): the skills named only two of the runs that get PASS RUN and PASS LEDGER.
    assert.ok(skill.replace(/\s+/gu, ' ').includes('the changes since a commit, judged against the whole app: since its last completed run, since the last completed Master pass, or since a commit the request names'), pass.id);
  }
});

// 2026-12-06: a deep run's helper agents only searched one part and said so, and the coordinating agent ticked it
// anyway; another read one file "through four passes' lenses at once". 24 Dec 2026: hosts keep a ledger of every file
// a pass reads, ticked from their own read records and never unticked, so the checklist no longer names files in parts
// or opens with a `Deep run:` line, which sent a pass down the old path. Genesis says what a pass reads, what counts as
// read, and that a tick is never undone; the host provides the ledger commands.
test('a pass keeps a ledger of every file it reads, counts a file read only when read in full, and never undoes a tick', async () => {
  const flat = (text) => text.replace(/\s+/gu, ' ');
  const runs = await wholeRuns();
  const old = /Deep run|deep run|DEEP RUN|`Files:`|Files: `/u;
  for (const { pass, whole, prompt } of runs) {
    const section = prompt.split('\nPASS LEDGER\n\n')[1];
    assert.ok(section, pass.id);
    // Until prompt.js substitutes the host's pass command and the pass's id, the prompt names them by placeholder.
    const text = flat(section.split('\nPASS REPORT\n')[0].split('\nSCREENSHOTS\n')[0])
      .replaceAll('{passCommand}', 'genesis pass').replaceAll('{pass}', pass.id);
    const order = ['The ledger', 'What counts as read', 'The checklist and its evidence', 'Several agents', 'Changes and commits', 'The steps', 'Report']
      .map((heading) => text.indexOf(` ${heading} - `));
    assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), `${pass.id}: ${order}`);
    for (const sentence of [
      'The ledger lists what this run reads. For a run over the whole app, that is every file of the project\'s own source in the scope that PASS RUN states, each named by its path from the project\'s root: never Genesis\'s own files, lockfiles, links or binary files.',
      // 26 Dec 2026: passes come out of host plans; the pass runs as its own procedure, which keeps its ledger.
      'The pass runs as its own procedure, with `genesis pass`, which keeps the ledger, the findings and the steps in the pass\'s own state, outside the project\'s tracked files, so an interrupted run finds them again.',
      `Before changing anything, start the pass with \`genesis pass start ${pass.id} --whole\` for a run over the whole app, or \`genesis pass start ${pass.id} --since <commit>\` for a run since the commit PASS RUN names, adding \`--request "${whole.request}"\`, the run's request word for word.`,
      'Genesis writes the ledger then, leaving out by rule what no one asked to read: Genesis\'s own files, lockfiles, links, binary or empty files, files Git marks generated or vendored, the Stack\'s package folders and, for the review, the declared test files. That ledger is the only one; never keep a second, never write the files into the checklist, and never edit the pass\'s state by hand.',
      'Tick each file with `genesis pass tick <file>...` only once it, or for a run since a commit every range of it, was read in full.',
      'Genesis marks the reading done once every file of the ledger is ticked or left out and none waits.',
      'A tick is never undone. A file read in full stays read, also after the run\'s own commits change it: the review of the run\'s changes, below, checks those, and reading the file again only starts more reading.',
      'Only a change from outside the run (another session\'s or a person\'s edit, commits an update brings in), one after that review, or one not committed means the file is read again.',
      'Every file is read in full, every line, under this pass\'s own lens, once per pass. One reading never serves several passes\' lenses at once: each pass reads the file again under its own.',
      'reads whose line ranges join up to its last line, or a command whose output is exactly the file, such as `cat`, `cat -n`, `nl -ba` or `sed -n \'A,Bp\'` covering every line, alone, over a glob or in a loop.',
      'Search never counts as reading: grep, rg, head, tail, a partial line range, a symbol outline, an index lookup or output cut short reads only part of a file.',
      'Output saved elsewhere because it was too long counts once that saved output is read to its end.',
      'A file too big to read at once is read in ranges that join up to its last line, never searched instead.',
      'The checklist holds the pass\'s own items: its lens items, its cross-subsystem item, and each finding as an ordinary fix item, with the test that proves it. It never lists the files; the ledger does.',
      'The run\'s own changes are checked by one review: every change since the commit the run started from, diff by diff. That review is the pass\'s own reviewed step, a Review and Deslop of those changes, made before its final lint and tests.',
      'Add each finding to the pass\'s state too, as you find it, with `genesis pass fix add "<summary>" --test <file>... [--file <file>...]`',
      'prove it with `genesis pass fix check <n> --commit <sha>`: Genesis runs the test',
      'The pass\'s run has six steps, in this order, and Genesis records each only once the one before it holds: started, read, fixed, reviewed, verified and finished.',
      'record it with `genesis pass step reviewed --through <HEAD>`, the commit it reviewed through.',
      '`genesis pass verify` runs the Stack\'s Verification on the committed tree and records it.',
      'A commit after the reviewed or verified step makes that step missing again',
      `It refuses until every step before it holds, nothing waits, no finding is open, no break is applied, the tree is clean and it is the tree verified, whatever the run's size: a run of one file or with no findings is no exception. Never record the pass any other way.`,
      // 24 Dec 2026: a Master pass has no catch-ups (the owner's decision); a later run starts after the run's own commits.
      'No later run reads them again: the pass\'s next run over the changes starts from the commit this run is recorded at, after its own commits.',
      'Every helper writes its final report to `<pass folder>/<helper id>-report.md`, in the pass\'s folder, listing each file it read in full and what it found; the coordinator reads those files, never waiting for a message a tool may not deliver.',
      'Where the host offers a read-coverage check, its report outranks any agent\'s account of what it read: a file it reports missing is read in full.',
      `Open with the steps that hold, as \`genesis pass status ${pass.id}\` shows them, then the files read in full out of the ledger, for example "196 of 196 files read in full", and the checklist count`,
      // 24 Dec 2026 (review): a run since a commit's report had lost its count of ranges.
      'A run since a commit counts its ranges instead, for example "41 of 41 changed ranges read with their context", and names any it only searched against the whole app.',
    ]) assert.ok(text.includes(sentence), `${pass.id} lacks: ${sentence}`);
    assert.doesNotMatch(text, /Deep run|deep run|DEEP RUN|`Files:`|Files: `|inventory/u, pass.id);
    assert.doesNotMatch(text, /ledger commands|host's plan|a plan's Review/u, pass.id);
    // Kept from before the ledger: no chunks, and no file read again only because the run's own commits changed it.
    assert.doesNotMatch(text, /chunk/iu, pass.id);
    assert.doesNotMatch(text, /changed after it was read is read again/u, pass.id);
    assert.doesNotMatch(prompt, old, pass.id);
  }
  // No skill or prompt Genesis ships tells an agent to write the old checklist.
  const { root } = runs[0];
  for (const { pass } of runs) {
    const skill = flat(await readFile(path.join(root, `.agents/skills/genesis-${pass.id}/SKILL.md`), 'utf8'));
    assert.ok(skill.includes('When the prompt has a `PASS LEDGER` section, follow it: it says what the pass reads, what counts as read, the ledger, evidence, commits and report for every pass.'), pass.id);
    assert.doesNotMatch(skill, /Deep run|deep run|DEEP RUN|`Files:`/u, pass.id);
  }
  const master = flat(await readFile(path.join(root, '.agents/skills/genesis-master-pass/SKILL.md'), 'utf8'));
  assert.ok(master.includes('Each pass reads every file of its ledger in full, under its own lens, as its `PASS LEDGER` says; a file read for one pass is read again in full for the next, never read once for several passes\' lenses at once. Each pass keeps its own ledger and checklist.'));
  assert.doesNotMatch(master, /Deep run|deep run|DEEP RUN|`Files:`|chunk/iu);
  const masterRun = flat(await masterPrompt(root, (await masterOf(root)).runs[0].request));
  assert.ok(masterRun.includes('Each pass reads every file of its ledger in full, every line, under its own lens, as its own prompt says: one reading never serves several passes\' lenses at once, and search never counts as reading.'));
  for (const name of ['review', 'deslop', 'master-pass', 'test-pass', 'ui-masterclass-pass']) {
    assert.doesNotMatch(await readFile(new URL(`../prompts/${name}.txt`, import.meta.url), 'utf8'), /Deep run|deep run|DEEP RUN|`Files:`/u, name);
  }
});

// 2026-11-30: a UI masterclass pass's skill kept its plan in a file in Git's own directory while its host said every
// plan is the one the person sees; the agent split the two itself and wrote the split into the project's AGENTS.md.
// Every place that says where a pass's plan lives gives one rule: the host's own plan first, with no second copy,
// otherwise the file in Git's own directory; the working files always in the folder beside it, the Master ledger too.
test('a pass\'s checklist is its own file, and its working files stay in Git\'s own directory', async () => {
  const flat = (text) => text.replace(/\s+/gu, ' ');
  const runs = await wholeRuns();
  for (const { pass, prompt } of runs) {
    const ledger = flat(prompt.split('\nPASS LEDGER\n\n')[1]);
    assert.ok(ledger.startsWith('This run\'s checklist is the file `'), pass.id);
    assert.ok(!ledger.includes('{passCommand}') && !ledger.includes('{pass}'), pass.id);
    assert.match(ledger, new RegExp(`^This run's checklist is the file \`[^\`]+/\\.git/genesis/passes/${pass.id}\\.md\`, and no other\\. Its working files, such as the measurements and output it keeps, always stay in the folder \`[^\`]+/\\.git/genesis/passes/${pass.id}\`\\.`, 'u'), pass.id);
    assert.doesNotMatch(ledger, /Keep this run's checklist at|to the file named above|already in that file/u, pass.id);
  }
  const skill = async (name) => flat(await readFile(path.join(runs[0].root, `.agents/skills/genesis-${name}/SKILL.md`), 'utf8'));
  const masterclass = await skill('ui-masterclass-pass');
  assert.ok(masterclass.includes('This pass\'s checklist is the file `git rev-parse --git-path genesis/passes/ui-masterclass-pass.md` names, outside the project\'s tracked files, with no second copy in a host\'s plan.'));
  assert.ok(masterclass.includes('Its working files always stay in the folder `git rev-parse --git-path genesis/passes/ui-masterclass-pass` names, never in the repository\'s tracked files: the rubric, the briefs, every expert\'s output and the screenshots.'));
  assert.doesNotMatch(masterclass, /Keep the plan in the file|in the plan file|the plan's path/u);
  const master = await skill('master-pass');
  assert.ok(master.includes('It is the Master pass\'s own resume state, beside the queue Genesis keeps, whatever plan a host keeps.'));
  assert.ok(master.includes('where its checklist and ledger are (as its `PASS LEDGER` says)'));
  assert.doesNotMatch(master, /the path of its checklist/u);
});

test('a pass run commits its own work as it goes and says what now behaves differently', async () => {
  for (const { pass, prompt } of await wholeRuns()) {
    assert.match(prompt, /Commit your own work as you go, in small commits of one checklist item or\s+concern each, every message saying what changed and why/u, pass.id);
    assert.match(prompt, /Stage only this run's changes, never other\s+people's edits\./u, pass.id);
    // 24 Dec 2026 (review): the override named only the skill, while the prompt's own head says the same thing.
    assert.match(prompt, /Nothing of this run stays uncommitted at the end; this replaces the\s+instruction, in this prompt and in the skill, to leave the pass as uncommitted\s+work\./u, pass.id);
    assert.match(prompt, /List every unticked item with its reason, and every commit of the run\./u, pass.id);
    assert.match(prompt, /A pass whose contract keeps behaviour, such as Deslop, states that behaviour\s+is unchanged and how that was proven; any other pass states plainly what now\s+behaves differently\./u, pass.id);
    // It never records the pass: the person, or the host on their behalf, declares it finished.
    assert.doesNotMatch(prompt, /PASS RECORD|passes done/u, pass.id);
    assert.doesNotMatch(prompt, /leave that change uncommitted/u, pass.id);
  }
});

test('a pass run shares its ledger among several agents where the host can, and completes as one agent where it cannot', async () => {
  for (const { pass, prompt } of await wholeRuns()) {
    const text = prompt.replace(/\s+/gu, ' ');
    for (const sentence of [
      'Split the ledger\'s files among helpers along the subsystem map (`genesis/subsystems.md` where the project has one, otherwise its top-level source folders), the biggest files first',
      'Where your host can run several agents (subagents or parallel workers), give each share to its own agent, as many at once as the host\'s test budget and limits allow',
      'Coordinate them yourself, and do the cross-subsystem item and the end of the run (the whole-suite question, and the run if the person allows it) yourself',
      'The agents run focused checks only, never the whole suite.',
      'A host that runs one agent works through the ledger itself and still reads every file of it.',
      'Say how the run was done: with several agents (how many, over which files), or as one agent working through the ledger.',
    ]) assert.ok(text.includes(sentence), `${pass.id} lacks: ${sentence}`);
  }
});

// 24 Dec 2026 (review): the Speed pass asked about a whole run of the suite once per wait, and inside a Master pass
// too, where only the Master pass asks, once, at its end.
test('the Speed pass asks about one whole run once, after every wait, never once per wait', async () => {
  const skill = (await readFile(new URL('../skills/genesis-speed-pass/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  const perWait = skill.slice(skill.indexOf('For each wait:'), skill.indexOf('## Boundaries'));
  assert.doesNotMatch(perWait.slice(0, perWait.indexOf('Once every wait is done')), /whole run of the suite/u);
  assert.ok(perWait.includes('5. Run the checks the Stack guidance names.'));
  assert.ok(perWait.includes('Once every wait is done, ask once about one timed whole run of the suite, as `PASS REPORT` says; inside a Master pass, the Master pass asks, at its end.'));
});

test('a finished pass records when it ran in genesis/passes.json, which the listing reads', async (t) => {
  const root = await testProject(t, { stack: [] });
  const recordPath = path.join(root, 'genesis/passes.json');
  const lastRuns = async () => Object.fromEntries((await inspectPasses({ projectRoot: root })).passes.map(({ id, lastRun }) => [id, lastRun]));

  // Recorded without --at, an entry holds its time alone.
  const first = await recordPassDone({ projectRoot: root, passes: ['data-pass'], now: new Date('2026-03-01T10:20:30.456Z') });
  assert.deepEqual(first, {
    status: 'recorded', recorded: ['data-pass'], lastRun: '2026-03-01T10:20:30Z', commit: null, committed: null,
    changedFiles: ['genesis/passes.json'],
  });
  assert.equal(await readFile(recordPath, 'utf8'), '{\n  "data-pass": {\n    "lastRun": "2026-03-01T10:20:30Z"\n  }\n}\n');
  await recordPassDone({ projectRoot: root, passes: ['deslop'], now: new Date('2026-03-02T08:00:00Z') });
  await recordPassDone({ projectRoot: root, passes: ['data-pass'], now: new Date('2026-04-05T06:07:08Z') });
  assert.deepEqual(JSON.parse(await readFile(recordPath, 'utf8')), {
    'data-pass': { lastRun: '2026-04-05T06:07:08Z' },
    deslop: { lastRun: '2026-03-02T08:00:00Z' },
  });
  assert.deepEqual(await lastRuns(), {
    deslop: '2026-03-02T08:00:00Z',
    'ui-pass': null,
    'identity-pass': null,
    'quality-pass': null,
    'data-pass': '2026-04-05T06:07:08Z',
    'security-pass': null,
    'ux-pass': null,
    'speed-pass': null,
    review: null,
    'test-pass': null,
    'ui-masterclass-pass': null,
  });

  await assert.rejects(recordPassDone({ projectRoot: root, passes: ['work'] }), { code: 'PASS_UNKNOWN' });
  for (const source of ['not json', '[]', '{"review": "2026-03-01T10:20:30Z"}', '{"deslop": "yesterday"}', '{"deslop": "2026-03-01T10:20:30+01:00"}',
    '{"deslop": {"commit": null}}', '{"deslop": {"lastRun": "2026-03-01T10:20:30Z", "commit": "a1b2c3d"}}',
    '{"deslop": {"lastRun": "2026-03-01T10:20:30Z", "passes": ["deslop"]}}']) {
    await writeFile(recordPath, source);
    await assert.rejects(inspectPasses({ projectRoot: root }), { code: 'PASS_RECORD_INVALID' });
    await assert.rejects(recordPassDone({ projectRoot: root, passes: ['deslop'] }), { code: 'PASS_RECORD_INVALID' });
    assert.equal(await readFile(recordPath, 'utf8'), source);
  }
});

// The passes genesis-compiler 1.10.21 knew, which stay in genesis/passes.json, the only record file it reads.
const OLDER_GENESIS_PASSES = ['deslop', 'ui-pass', 'identity-pass', 'quality-pass', 'data-pass', 'security-pass', 'ux-pass', 'speed-pass'];

test('passes added since an older Genesis are recorded where it never reads them, and entries a newer Genesis wrote are kept unused', async (t) => {
  const root = await testProject(t, { stack: [] });
  const passesPath = path.join(root, 'genesis/passes.json');
  const addedPath = path.join(root, 'genesis/passes-added.json');
  await recordPassDone({ projectRoot: root, passes: ['deslop'], now: new Date('2026-03-01T10:00:00Z') });
  const review = await recordPassDone({ projectRoot: root, passes: ['review'], now: new Date('2026-03-01T11:00:00Z') });
  assert.deepEqual(review.changedFiles, ['genesis/passes-added.json']);
  await recordPassDone({ projectRoot: root, passes: ['data-pass'], now: new Date('2026-03-01T11:30:00Z') });
  // The Master pass is recorded with the passes it ran, and each of them too.
  await recordPassDone({ projectRoot: root, passes: ['review', 'deslop'], master: true, now: new Date('2026-03-01T12:00:00Z') });
  // genesis/passes.json keeps the passes an older Genesis knew; the new passes are beside it.
  assert.ok(Object.keys(JSON.parse(await readFile(passesPath, 'utf8'))).every((id) => OLDER_GENESIS_PASSES.includes(id)));
  assert.deepEqual(Object.keys(JSON.parse(await readFile(addedPath, 'utf8'))), ['master-pass', 'review']);
  const listed = await inspectPasses({ projectRoot: root });
  assert.equal(listed.passes.find(({ id }) => id === 'review').lastRun, '2026-03-01T12:00:00Z');
  assert.equal(listed.passes.find(({ id }) => id === 'deslop').lastRun, '2026-03-01T12:00:00Z');
  assert.equal(listed.passes.find(({ id }) => id === 'data-pass').lastRun, '2026-03-01T11:30:00Z');
  assert.deepEqual(listed.master.lastPasses, ['review', 'deslop']);

  // Entries a newer Genesis wrote, in either file, are kept and unused, and a prompt names the update that uses them.
  const added = JSON.parse(await readFile(addedPath, 'utf8'));
  await writeFile(addedPath, JSON.stringify({ ...added, 'spelling-pass': '2026-03-02T09:00:00Z' }));
  await writeFile(passesPath, JSON.stringify({ ...JSON.parse(await readFile(passesPath, 'utf8')), 'lint-pass': { lastRun: '2026-03-02T09:00:00Z' } }));
  const kept = await inspectPasses({ projectRoot: root });
  assert.deepEqual(kept.passes.map(({ id }) => id), listed.passes.map(({ id }) => id));
  const { warnings } = await generatePrompt({ projectRoot: root, task: 'deslop', request: 'Deslop the whole app.' });
  const unknown = warnings.find(({ code }) => code === 'PASS_RECORD_UNKNOWN');
  assert.ok(unknown, 'a prompt warns about entries it does not know');
  assert.match(unknown.message, /names passes this Genesis does not know: lint-pass \(genesis\/passes\.json\), spelling-pass \(genesis\/passes-added\.json\)\. A newer Genesis recorded them; they are kept as they are, and a Genesis release that has them uses those records\./u);
  assert.doesNotMatch(unknown.message, /genesis-compiler/u);
  await recordPassDone({ projectRoot: root, passes: ['review'], now: new Date('2026-03-03T09:00:00Z') });
  assert.equal(JSON.parse(await readFile(addedPath, 'utf8'))['spelling-pass'], '2026-03-02T09:00:00Z');
  await assert.rejects(recordPassDone({ projectRoot: root, passes: ['spelling-pass'] }), (error) => {
    assert.equal(error.code, 'PASS_UNKNOWN');
    assert.match(error.message, /^"spelling-pass" is not a pass this Genesis knows; use one of deslop, .*; a Genesis release that added it records it\.$/u);
    return true;
  });
  // A pass this Genesis knows, in the file where it does not belong, is refused with where it belongs.
  await writeFile(passesPath, JSON.stringify({ review: '2026-03-01T11:00:00Z' }));
  await assert.rejects(inspectPasses({ projectRoot: root }), (error) => {
    assert.equal(error.code, 'PASS_RECORD_INVALID');
    assert.match(error.message, /^genesis\/passes\.json records review, which belongs in genesis\/passes-added\.json; move the entry there\./u);
    return true;
  });
});

const PASS_RECORD = /PASS RECORD|passes done/u;
// A run over changes fixes what they need wherever the fix lands, and leaves what they neither touch nor cause.
const SINCE_SCOPE = /fix what they need wherever the fix lands: the diff is where the run starts, and what those changes neither touch nor cause is outside this scope\./u;
const git = (root, args) => execFileAsync('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
const commitAll = async (root, message) => {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '--allow-empty', '-m', message]);
  return (await git(root, ['rev-parse', 'HEAD'])).stdout.trim();
};

test('only the runs Genesis writes for a pass are the pass: each states its scope, and no prompt asks the agent to record it', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  await commitAll(root, 'A project');
  const deslop = async () => (await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === 'deslop');
  const promptFor = async (request) => (await generatePrompt({ projectRoot: root, task: 'deslop', request })).prompt;

  // Never completed: the whole run only. A host's framing before the request keeps it the pass.
  assert.deepEqual((await deslop()).runs.map(({ id }) => id), ['whole']);
  // The pass request is its run over the whole app; the form Genesis wrote before 1.10.63, with "deeply", still is.
  for (const request of ['Deslop the whole app.', '[Host role: Senior.]\nPerform Deslop directly.\n\nDeslop the whole app.',
    'Deslop the whole app deeply.']) {
    const prompt = await promptFor(request);
    assert.match(prompt, /PASS RUN\n\nThis request is a Deslop run over the whole app/u);
    assert.doesNotMatch(prompt, PASS_RECORD, request);
  }
  // A bare Deslop, one commit, the agent's own changes, other wording, or the pass request inside a longer paragraph:
  // the task, never the pass.
  for (const request of [undefined, 'Deslop the last commit', 'Deslop your own changes for the current task.',
    'Deslop the whole app', 'Deslop the whole app deeply. Then rename the helpers.',
    'Please do not Deslop the whole app deeply.']) {
    const prompt = await promptFor(request);
    assert.doesNotMatch(prompt, /PASS RUN/u, String(request));
    assert.doesNotMatch(prompt, PASS_RECORD, String(request));
  }

  // Recorded at a commit, the run since it is offered at once, counting from that commit.
  const started = (await git(root, ['rev-parse', 'HEAD'])).stdout.trim();
  await recordPassDone({ projectRoot: root, passes: ['deslop'], at: started, now: new Date('2026-03-01T10:20:30Z') });
  assert.deepEqual((await deslop()).runs.map(({ id }) => id), ['whole', 'since-last']);
  await commitAll(root, 'Deslop the whole app');
  await commitAll(root, 'A change');
  await commitAll(root, 'Another change');
  // A later pass's record in the same file leaves Deslop's run where it was.
  await recordPassDone({ projectRoot: root, passes: ['ui-pass'], at: 'HEAD', now: new Date('2026-03-02T10:20:30Z') });
  await commitAll(root, 'UI pass the whole app');
  const since = (await deslop()).runs[1];
  const commit = since.commit;
  assert.ok(commit.length >= 7 && started.startsWith(commit), `${commit} is the short id of ${started}`);
  // It reads every file those changes touch, as the Master pass's run of it since the Master pass's commit does, with
  // the same request form.
  assert.deepEqual(since, {
    id: 'since-last',
    label: `Since last completed (${commit}, 4 commits)`,
    request: `Deslop: the changes since commit ${commit}, judged against the whole app.`,
    commit,
    commitsSince: 4,
  });
  const sincePrompt = await promptFor(since.request);
  assert.match(sincePrompt, new RegExp(`PASS RUN\n\nThis request is a Deslop run over the changes since commit ${commit}, the commit of its last completed run, judged against the whole app and worked through item by item as PASS LEDGER says\\. Start from those changes: the ranges the Genesis \`inspect changes --since ${commit}\` operation lists, each read with its context, or the whole app where it reports the fallback\\.`, 'u'));
  assert.ok(sincePrompt.replace(/\s+/gu, " ").includes(`--request "${since.request}"\``), 'its run starts with its request word for word');
  assert.doesNotMatch(sincePrompt, /not its limit|wherever that leads/u);
  assert.doesNotMatch(sincePrompt, PASS_RECORD);
  // The form Genesis wrote before 1.10.63 is the same run.
  assert.match(await promptFor(`Deslop deeply: the changes since commit ${commit}, judged against the whole app.`),
    /This request is a Deslop run over the changes since commit [0-9a-f]+, the commit of its last completed run,/u);
  // 21 Dec 2026: a Master pass's catch-up asked for its run since its own seen-through commit and got the task without
  // a PASS LEDGER, since only the recorded commit was a run. Any commit in the history is now the pass's run since it,
  // reading every changed range, but only the run since its recorded commit is recorded (pass-record.test.js).
  const other = (await git(root, ['rev-parse', 'HEAD~1'])).stdout.trim();
  for (const request of [`Deslop: the changes since commit ${other}, judged against the whole app.`,
    `Deslop deeply: the changes since commit ${other}, judged against the whole app.`]) {
    const prompt = await promptFor(request);
    assert.match(prompt, new RegExp(`PASS RUN\n\nThis request is a Deslop run over the changes since commit ${other}, the commit its request names, judged against the whole app and worked through item by item as PASS LEDGER says\\.`, 'u'), request);
    assert.ok(prompt.replace(/\s+/gu, ' ').includes(`--request "${request}"\``), request);
    assert.doesNotMatch(prompt, PASS_RECORD, request);
  }
  await assert.rejects(promptFor('Deslop: the changes since commit 0000000, judged against the whole app.'), { code: 'PASS_REQUEST_INVALID' });
});

// 2026-12-12: a deep Review started from the saved commit, and a test pass after it in the same session; the session's
// Save folded both, records included, into one commit after five other sessions' saves. A record marks the commit that
// carries it, so the five other saves count as checked: a host keeps the commit carrying a record apart from later
// work, and `--at` repairs a record that landed with it.
test('a record that landed with later work marks the commit carrying it, and --at moves it to the commit the person chooses', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  const saved = await commitAll(root, 'Main, where the session started');
  const listed = async (id) => (await inspectPasses({ projectRoot: root })).passes.find((pass) => pass.id === id);
  // The review commits its fixes in the session, unsaved, and is recorded; then the test pass.
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/review-fix.js'), 'export const fixed = true;\n');
  await commitAll(root, 'The review fixes');
  await recordPassDone({ projectRoot: root, passes: ['review'], now: new Date('2026-12-12T02:55:20Z') });
  await writeFile(path.join(root, 'src/test-fix.js'), 'export const tested = true;\n');
  await recordPassDone({ projectRoot: root, passes: ['test-pass'], now: new Date('2026-12-12T09:00:00Z') });
  const session = await commitAll(root, 'The test pass');

  // Five other sessions save first; then this session's Save folds its commits, both records among them, into one.
  await git(root, ['checkout', '-q', '--detach', saved]);
  await mkdir(path.join(root, 'src'), { recursive: true });
  for (let index = 1; index <= 5; index += 1) {
    await writeFile(path.join(root, `src/other-${index}.js`), `export const other = ${index};\n`);
    await commitAll(root, `Another session's save ${index}`);
  }
  await git(root, ['checkout', session, '--', '.']);
  const save = await commitAll(root, 'Save: the review and the test pass');
  await writeFile(path.join(root, 'src/later.js'), 'export const later = true;\n');
  await commitAll(root, 'Later work in a new session');

  // Each counts from the save that carries its record, after the other saves.
  const shortOf = async (commit) => (await git(root, ['rev-parse', '--short', commit])).stdout.trim();
  for (const id of ['review', 'test-pass']) {
    const since = (await listed(id)).runs.find((run) => run.id === 'since-last');
    assert.deepEqual({ commit: since.commit, commitsSince: since.commitsSince }, { commit: await shortOf(save), commitsSince: 1 }, id);
  }
  // Recorded again at the commit the person chooses, each counts from there, whichever commit carries the record.
  await recordPassDone({ projectRoot: root, passes: ['review'], at: saved, now: new Date('2026-12-13T08:00:00Z') });
  await recordPassDone({ projectRoot: root, passes: ['test-pass'], at: saved, now: new Date('2026-12-13T08:00:00Z') });
  await commitAll(root, 'The repaired records');
  for (const id of ['review', 'test-pass']) {
    const since = (await listed(id)).runs.find((run) => run.id === 'since-last');
    assert.deepEqual({ commit: since.commit, commitsSince: since.commitsSince }, { commit: await shortOf(saved), commitsSince: 8 }, id);
  }
  const sincePrompt = (await generatePrompt({ projectRoot: root, task: 'review', request: (await listed('review')).runs[1].request })).prompt;
  // The review's ranges leave out the declared test files (24 Dec 2026, review).
  assert.match(sincePrompt, new RegExp(`Start from those changes: the ranges the Genesis \`inspect changes --since ${await shortOf(saved)} --pass review\` operation lists`, 'u'));
});

// Records Genesis wrote before 1.10.50, as each pass's own last step: a bare time.
const OLD_RECORDS = {
  'genesis/passes.json': { deslop: '2026-12-10T08:00:00Z' },
  'genesis/passes-added.json': { review: '2026-12-12T02:55:20Z' },
};

test('a record that is a bare time is the old shape: Genesis names the fix, and the pass offers its whole run only until it is recorded again', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  const started = await commitAll(root, 'A project');
  for (const [file, record] of Object.entries(OLD_RECORDS)) await writeFile(path.join(root, file), JSON.stringify(record));
  // A Master pass entry with its time and passes, as Genesis wrote it then, is the shape Genesis writes now.
  const added = JSON.parse(await readFile(path.join(root, 'genesis/passes-added.json'), 'utf8'));
  await writeFile(path.join(root, 'genesis/passes-added.json'), stableJson({ ...added, 'master-pass': { lastRun: '2026-12-11T08:00:00Z', passes: ['deslop'] } }));
  const records = await commitAll(root, 'The records');
  await commitAll(root, 'Later work');
  const message = (ids) => `The pass record holds a bare time for ${ids.join(', ')}, as Genesis wrote it before 1.10.50, `
    + 'at the end of the pass\'s own run: the commit that carries such an entry may hold later work the pass never saw, '
    + 'so these passes offer their whole-app run only. To keep the run since the last completed one, record each again '
    + `at the commit you choose as the one it was finished at: ${ids.map((id) => `genesis passes done ${id} --at <commit>`).join('; ')}.`;
  const old = (warnings) => warnings.filter(({ code }) => code === 'PASS_RECORD_OLD').map(({ message: text }) => text);

  // Each still says when its pass last finished; neither offers a run since it.
  let listing = await inspectPasses({ projectRoot: root });
  const byId = Object.fromEntries(listing.passes.map((pass) => [pass.id, pass]));
  assert.deepEqual([byId.deslop.lastRun, byId.review.lastRun, listing.master.lastRun], ['2026-12-10T08:00:00Z', '2026-12-12T02:55:20Z', '2026-12-11T08:00:00Z']);
  assert.deepEqual(listing.master.lastPasses, ['deslop']);
  for (const runs of [byId.deslop.runs, byId.review.runs]) assert.deepEqual(runs.map(({ id }) => id), ['whole']);
  // The Master pass counts from the commit that carries its entry.
  const short = (await git(root, ['rev-parse', '--short', records])).stdout.trim();
  assert.deepEqual(listing.master.runs.map(({ id, commit, commitsSince }) => [id, commit, commitsSince]), [['whole', undefined, undefined], ['since-last', short, 1]]);
  // The listing and every pass prompt say so, naming each entry's fix.
  assert.deepEqual(old(listing.warnings), [message(['deslop', 'review'])]);
  for (const [task, request] of [['review', 'Review the whole app deeply.'], ['security-pass', undefined], ['master-pass', undefined]]) {
    assert.deepEqual(old((await generatePrompt({ projectRoot: root, task, request })).warnings), [message(['deslop', 'review'])], task);
  }
  // Recorded again at the commit the person chooses, it counts from there.
  await recordPassDone({ projectRoot: root, passes: ['review'], at: started, now: new Date('2026-12-13T08:00:00Z') });
  listing = await inspectPasses({ projectRoot: root });
  const review = listing.passes.find(({ id }) => id === 'review');
  assert.deepEqual(review.runs.map(({ id }) => id), ['whole', 'since-last']);
  assert.ok(started.startsWith(review.runs[1].commit));
  assert.equal(review.runs[1].commitsSince, 2);
  assert.deepEqual(old(listing.warnings), [message(['deslop'])]);
});

test('a run since a base commit the host chose is scoped to that base, reads every changed range when asked, and never records the pass', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  const base = await commitAll(root, 'Where a piece of work started');
  await writeFile(path.join(root, 'notes.js'), 'export const notes = [];\n');
  await commitAll(root, 'The work');
  const listed = (await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === 'security-pass');
  const promptFor = async (request) => (await generatePrompt({ projectRoot: root, task: 'security-pass', request })).prompt;
  const ordinary = listed.sinceBase.request.replace('{base}', base);
  const deep = listed.sinceBase.deep.replace('{base}', base);
  assert.equal(ordinary, `Security pass: the changes since base commit ${base}, judged against the whole app.`);

  // The ordinary run, alone or after a host's framing, starts from the base's diff, and is never the pass's own run.
  for (const request of [ordinary, `[Host role: Senior.]\nAfter the plan.\n\n${ordinary}`]) {
    const prompt = await promptFor(request);
    assert.match(prompt, new RegExp(`PASS RUN\n\nThis request is a Security pass run over the changes since commit ${base}, the base its request names, judged against the whole app\\. Start from those changes: \`git diff ${base}\``, 'u'));
    assert.match(prompt, SINCE_SCOPE);
    assert.doesNotMatch(prompt, /not its limit|wherever that leads/u);
    assert.match(prompt, /PASS REPORT/u);
    assert.doesNotMatch(prompt, /PASS LEDGER/u);
    assert.doesNotMatch(prompt, PASS_RECORD, request);
  }
  // Its run that reads every changed range is the pass's run since that commit, and is not recorded either; so is the
  // form Genesis wrote before 1.10.63.
  assert.equal(deep, `Security pass: the changes since commit ${base}, judged against the whole app.`);
  for (const request of [deep, `Security pass deeply: the changes since base commit ${base}, judged against the whole app.`]) {
    assert.match(await promptFor(request), new RegExp(`PASS RUN\n\nThis request is a Security pass run over the changes since commit ${base}, the commit its request names, judged against the whole app and worked through item by item as PASS LEDGER says\\.`, 'u'), request);
  }
  const deepPrompt = await promptFor(deep);
  // A project with no subsystem map has nothing to narrow: a run over changes carries its Program as the whole app's.
  const wholeProgram = promptContext(await promptFor(listed.request)).program;
  for (const [request, prompt] of [[ordinary, await promptFor(ordinary)], [deep, deepPrompt]]) {
    assert.deepEqual(promptContext(prompt).program, wholeProgram, request);
  }
  assert.match(deepPrompt, /\nPASS LEDGER\n\nThis run's checklist is the file `[^`]+\/genesis\/passes\/security-pass\.md`, and no other\./u);
  assert.doesNotMatch(deepPrompt, PASS_RECORD);
  // Nothing about it moves the pass's last completed run.
  assert.equal((await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === 'security-pass').lastRun, null);

  // A base that is not a commit here is refused, naming the fix; other wording is the task, never a run.
  for (const commit of ['0000000', 'HEAD~1', '']) {
    await assert.rejects(promptFor(ordinary.replace(base, commit)), (error) => {
      assert.equal(error.code, 'PASS_REQUEST_INVALID');
      assert.equal(error.message, `The Security pass cannot start from "${commit}": name a commit of this repository by its hash.`);
      return true;
    }, commit);
  }
  assert.doesNotMatch(await promptFor(`Security pass the changes since base commit ${base}.`), /PASS RUN/u);

  // 24 Dec 2026 (review): a commit outside HEAD's history was taken for the run since it, whose PASS RUN then pointed
  // at `inspect changes --since`, which refuses that commit. The run that reads every changed range refuses it first.
  const side = (await git(root, ['commit-tree', `${base}^{tree}`, '-p', base, '-m', 'Another branch'])).stdout.trim();
  for (const request of [deep.replace(base, side), `Security pass deeply: the changes since base commit ${side}, judged against the whole app.`]) {
    await assert.rejects(promptFor(request), (error) => {
      assert.equal(error.code, 'PASS_REQUEST_INVALID');
      assert.equal(error.message, `The Security pass cannot start from "${side}": name a commit in HEAD's history by its hash.`);
      return true;
    }, request);
  }

  // 24 Dec 2026 (review): the review's PASS RUN named `inspect changes --since <commit>`, whose inventory holds the
  // declared test files the review leaves out; its PASS LEDGER named `--pass review`. Both name the review's command.
  const review = (await generatePrompt({ projectRoot: root, task: 'review', request: `Review: the changes since commit ${base}, judged against the whole app.` })).prompt;
  assert.ok(review.includes(`the ranges the Genesis \`inspect changes --since ${base} --pass review\` operation lists`), 'the review names its inventory');
  assert.doesNotMatch(deepPrompt, /--pass review`? operation lists/u);
});

test('a run over changes gives in full only the subsystems and Program modules they touch and names every other one by path', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  // Three subsystems with one Program module each, and the project root's own; Orders also cites a source that lives in
  // Billing's directory.
  const modules = {
    orders: ['place-order', ['src/orders/place.js', 'src/billing/rates.js']],
    billing: ['charge', ['src/billing/charge.js']],
    accounts: ['sign-in', ['src/accounts/sign-in.js']],
  };
  for (const [id, [name, sources]] of Object.entries(modules)) {
    for (const source of sources) {
      await mkdir(path.dirname(path.join(root, source)), { recursive: true });
      await writeFile(path.join(root, source), 'export const value = 1;\n');
    }
    await mkdir(path.join(root, `genesis/program/${id}`), { recursive: true });
    await writeFile(path.join(root, `genesis/program/${id}/${name}.md`), [
      `# ${name}`, '', `Runs ${name}.`, '', '## Sources', '', `- Main: \`${sources[0]}\``,
      ...sources.slice(1).map((source) => `- \`${source}\``), '', '## Public contract', '', `\`value\` is ${name}'s value.`,
      '', '## Implementation map', '', '- `value` — the value.', '',
    ].join('\n'));
  }
  await writeSubsystemMap(root, [
    ['app', [], '.'],
    ...Object.entries(modules).map(([id, [name]]) => [id, [`genesis/program/${id}/${name}.md`], `src/${id}`]),
  ]);
  const base = await commitAll(root, 'Where the work started');
  await writeFile(path.join(root, 'src/orders/place.js'), 'export const value = 2;\n');
  await commitAll(root, 'The work');
  const security = (await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === 'security-pass');
  const promptFor = async (task, request) => {
    const { prompt } = await generatePrompt({ projectRoot: root, task, request });
    return { prompt, program: promptContext(prompt).program };
  };
  const modulesOf = ({ modules: listed }) => Object.fromEntries(listed.map((module) => [module.path, module]));
  const subsystemsOf = ({ subsystemMap }) => Object.fromEntries(subsystemMap.subsystems.map((entry) => [entry.id, entry]));
  const everyModule = ['genesis/program/accounts/sign-in.md', 'genesis/program/billing/charge.md', 'genesis/program/orders/place-order.md'];
  const pointer = { 'genesis/program/accounts/sign-in.md': 'accounts', 'genesis/program/billing/charge.md': 'billing', 'genesis/program/orders/place-order.md': 'orders' };

  // One file of Orders changed: Orders and its module in full, the others named only by directory or path.
  const small = await promptFor('security-pass', security.sinceBase.request.replace('{base}', base));
  assert.match(small.program.scope, new RegExp(`^The changes since commit ${base} touch 1 of 4 subsystems and 1 of 3 Program modules, given here in full; every other subsystem is named only by its id and directory, and every other module only by its path and subsystem\\. Read one in \`genesis/subsystems\\.md\` or at its path when the work reaches it\\.$`, 'u'));
  assert.deepEqual(modulesOf(small.program)['genesis/program/orders/place-order.md'], {
    path: 'genesis/program/orders/place-order.md', name: 'place-order', sources: ['src/orders/place.js', 'src/billing/rates.js'], subsystem: 'orders',
  });
  for (const other of ['genesis/program/billing/charge.md', 'genesis/program/accounts/sign-in.md']) {
    assert.deepEqual(modulesOf(small.program)[other], { path: other, subsystem: pointer[other] });
  }
  assert.equal(subsystemsOf(small.program).orders.description, 'Owns orders.');
  assert.deepEqual(subsystemsOf(small.program).billing, { id: 'billing', sourceRoot: 'src/billing' });
  assert.deepEqual(subsystemsOf(small.program).accounts, { id: 'accounts', sourceRoot: 'src/accounts' });
  assert.deepEqual(subsystemsOf(small.program).app, { id: 'app', sourceRoot: '.' });
  // Nothing is lost: every module and subsystem is still named.
  assert.deepEqual([...small.program.files].sort(), everyModule);
  assert.deepEqual([...small.program.subsystems].sort(), ['accounts', 'app', 'billing', 'orders']);
  assert.doesNotMatch(small.prompt, /src\/billing\/charge\.js|src\/accounts\/sign-in\.js|Owns billing\.|Owns accounts\./u);

  // A source of Billing's directory that Orders cites: Billing is touched by directory, its own module is not.
  await writeFile(path.join(root, 'src/billing/rates.js'), 'export const value = 3;\n');
  await commitAll(root, 'More work');
  const wider = await promptFor('security-pass', security.sinceBase.request.replace('{base}', base));
  assert.match(wider.program.scope, /touch 2 of 4 subsystems and 1 of 3 Program modules/u);
  assert.equal(subsystemsOf(wider.program).billing.description, 'Owns billing.');
  assert.deepEqual(modulesOf(wider.program)['genesis/program/billing/charge.md'], { path: 'genesis/program/billing/charge.md', subsystem: 'billing' });
  // A changed Program file touches its module, and the deep form of the run is scoped the same way.
  await writeFile(path.join(root, 'genesis/program/accounts/sign-in.md'), (await readFile(path.join(root, 'genesis/program/accounts/sign-in.md'), 'utf8')).replace('Runs sign-in.', 'Signs a person in.'));
  await commitAll(root, 'Explain sign-in');
  const deep = await promptFor('security-pass', security.sinceBase.deep.replace('{base}', base));
  assert.match(deep.program.scope, /touch 3 of 4 subsystems and 2 of 3 Program modules/u);
  assert.deepEqual(modulesOf(deep.program)['genesis/program/accounts/sign-in.md'].sources, ['src/accounts/sign-in.js']);

  // The whole app, as the pass's run or as the task's own request (bare, or whole-app wording that is not the pass's
  // run), keeps every subsystem and module in full.
  for (const request of [security.request, undefined, 'Security pass the whole app']) {
    const whole = await promptFor('security-pass', request);
    assert.equal(whole.program.scope, undefined, request);
    assert.deepEqual(Object.values(modulesOf(whole.program)).map(({ sources }) => Boolean(sources)), [true, true, true], request);
    assert.deepEqual(Object.values(subsystemsOf(whole.program)).map(({ description }) => description).sort(), ['Owns accounts.', 'Owns app.', 'Owns billing.', 'Owns orders.'], request);
  }

  // A Master pass over the changes since its last completed run carries the same scoped Program.
  await recordPassDone({ projectRoot: root, passes: ['security-pass'], master: true, at: 'HEAD', now: new Date('2026-03-01T12:00:00Z') });
  await commitAll(root, 'Master pass the whole app');
  await writeFile(path.join(root, 'src/accounts/sign-in.js'), 'export const value = 4;\n');
  await commitAll(root, 'Later work');
  const sinceMaster = (await inspectPasses({ projectRoot: root })).master.runs.find(({ id }) => id === 'since-last');
  const master = await promptFor('master-pass', sinceMaster.request);
  assert.match(master.program.scope, /touch 1 of 4 subsystems and 1 of 3 Program modules/u);
  assert.equal(subsystemsOf(master.program).accounts.description, 'Owns accounts.');
  assert.deepEqual(subsystemsOf(master.program).orders, { id: 'orders', sourceRoot: 'src/orders' });
  // A file outside every subsystem's own directory is the project root's.
  await writeFile(path.join(root, 'README.md'), '# Shop\n');
  await commitAll(root, 'A README');
  const rooted = await promptFor('master-pass', sinceMaster.request);
  assert.match(rooted.program.scope, /touch 2 of 4 subsystems and 1 of 3 Program modules/u);
  assert.equal(subsystemsOf(rooted.program).app.description, 'Owns app.');
});

// The Master pass runs every pass deeply, in one fixed order whatever order a request names them in.
// 21 Dec 2026: the speed pass runs before the quality pass, so the passes that take screenshots sit together.
const MASTER_ORDER = ['review', 'test-pass', 'security-pass', 'data-pass', 'speed-pass', 'quality-pass', 'ux-pass', 'identity-pass', 'ui-masterclass-pass', 'ui-pass', 'deslop'];
// The passes a Master pass that names none runs: every pass but those that run only when named.
const MASTER_UNNAMED = MASTER_ORDER.filter((id) => !ONLY_WHEN_NAMED.includes(id));
const masterOf = async (root) => (await inspectPasses({ projectRoot: root })).master;
const masterPrompt = async (root, request) => (await generatePrompt({ projectRoot: root, task: 'master-pass', request })).prompt;
// The `MASTER PASS` section's numbered passes: each pass's title and the request of its own run.
// 24 Dec 2026 (review, question 6): a line may end with the `--connected-root` options the Master prompt was given.
const masterList = (prompt) => [...prompt.matchAll(/^\d+\. (.+): `prompt --task (\S+) "([^"]+)"((?: --connected-root \S+)*)`$/gmu)]
  .map(([, title, task, request, options]) => ({ title, task, request, ...(options ? { options: options.trim() } : {}) }));

test('a Master pass request names each pass by its id or its title, with or without "pass", in any case', () => {
  const runs = [{ request: 'Master pass the whole app.' }];
  const offered = MASTER_PASS.order.map((id) => PASSES.find(({ task }) => task === id));
  const named = (name) => masterSelection(`Master pass (${name}) the whole app.`, runs, offered).passes.map(({ task }) => task);
  for (const pass of PASSES) {
    const id = pass.task.replace(/-pass$/u, '');
    const title = pass.title.replace(/ pass$/iu, '');
    for (const name of [
      pass.task, id, `${id}-pass`, `${id} pass`, pass.title, title, `${title} pass`,
      pass.task.toUpperCase(), `${title} pass`.toUpperCase(), ` ${title.toLowerCase()} `,
    ]) {
      assert.deepEqual(named(name), [pass.task], `${pass.task}: "${name}"`);
    }
  }
  // For instance, the Visual identity, whose title has no "pass".
  for (const name of ['identity pass', 'Visual identity pass', 'visual-identity']) assert.deepEqual(named(name), ['identity-pass'], name);
  // "pass" alone, or a word no pass has, is refused.
  for (const name of ['pass', 'masterclass', 'identity passes']) {
    assert.throws(() => named(name), { code: 'PASS_UNKNOWN' }, name);
  }
});

test('the Master pass has a place for every pass, the review first, then the tests, then security, and Deslop last', () => {
  assert.deepEqual(MASTER_PASS.order, MASTER_ORDER);
  assert.deepEqual([...MASTER_PASS.order].sort(), PASSES.map(({ task }) => task).sort(), 'a pass added later takes a place in the order');
});

// The identity pass decides the app's look once: run again on every whole-app Master pass, it would rethink the seed
// colour, logo and artwork, and a look that keeps shifting is worse than one that is merely good.
test('the identity pass runs only when a person names it: never scheduled, never over a base a host chose, and in a Master pass only when named, in its place', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  const base = await commitAll(root, 'Where a piece of work started');
  const listing = await inspectPasses({ projectRoot: root });
  const identity = listing.passes.find(({ id }) => id === 'identity-pass');
  // A host offers it for a person to ask for: once a first working version exists, then for a rebrand or a big new area.
  assert.deepEqual(identity.recommend, { when: 'on-request', hint: IDENTITY_HINT });
  // It keeps its own runs, and offers no run over a base, so no host runs it after a plan.
  assert.deepEqual(identity.runs.map(({ id }) => id), ['whole']);
  assert.equal(identity.sinceBase, null);
  for (const request of [
    `Visual identity: the changes since base commit ${base}, judged against the whole app.`,
    `Visual identity deeply: the changes since base commit ${base}, judged against the whole app.`,
  ]) {
    await assert.rejects(generatePrompt({ projectRoot: root, task: 'identity-pass', request }), { code: 'PASS_REQUEST_INVALID' }, request);
  }
  // It keeps its place in the Master order, after the user experience pass; a Master pass that names no passes leaves
  // it out and says so, and the listing names it apart.
  assert.equal(MASTER_PASS.order.indexOf('identity-pass'), MASTER_PASS.order.indexOf('ux-pass') + 1);
  assert.equal(listing.master.passes.includes('identity-pass'), false);
  assert.deepEqual(listing.master.onlyWhenNamed, ['identity-pass', 'ui-masterclass-pass']);
  for (const request of [undefined, 'Master pass the whole app.']) {
    const prompt = await masterPrompt(root, request);
    assert.deepEqual(masterList(prompt).map(({ task }) => task), listing.master.passes, String(request));
    assert.match(prompt, /It leaves out the Visual identity and the UI masterclass pass, which run only when a request names them\./u, String(request));
  }
  // Named, by title, id or without "pass", it runs as its own run in its place in the order.
  const selected = listing.master.runs[0].selectedRequest;
  for (const name of ['Visual identity', 'identity-pass', 'identity']) {
    const prompt = await masterPrompt(root, selected.replace('{passes}', `deslop, ${name}, security`));
    assert.deepEqual(masterList(prompt), [
      { title: 'Security pass', task: 'security-pass', request: 'Security pass the whole app.' },
      { title: 'Visual identity', task: 'identity-pass', request: 'Give the whole app its visual identity.' },
      { title: 'Deslop', task: 'deslop', request: 'Deslop the whole app.' },
    ], name);
    assert.doesNotMatch(prompt, /It leaves out/u, name);
  }
});

test('the repositories the app is built from are in the whole app: the scope names them', async (t) => {
  const root = await testProject(t, { stack: [] });
  const copies = path.join(path.dirname(root), `${path.basename(root)}-connected`);
  t.after(() => rm(copies, { recursive: true, force: true }));
  const kit = path.join(copies, 'kit');
  await mkdir(path.join(kit, 'src'), { recursive: true });
  await initGitRepository(kit);
  await writeFile(path.join(kit, 'src/screen.js'), 'export const screen = 1;\nexport const more = 2;\n');
  const name = `../${path.basename(copies)}/kit`;
  const own = (await inspectPasses({ projectRoot: root })).passes[0];
  const whole = own.runs.find(({ id }) => id === 'whole').request;
  const { prompt } = await generatePrompt({ projectRoot: root, task: own.id, request: whole, connectedRoots: [kit] });
  assert.match(prompt, new RegExp(`the project's own source in every subsystem, and the source of the repository it is built from, \`${name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\`, every file of it the app takes, whoever changed it`, 'u'));
  assert.doesNotMatch((await generatePrompt({ projectRoot: root, task: own.id, request: whole })).prompt, /the source of the repository it is built from/u);
  // A host whose folders sit behind a link names both roots through it: Genesis resolves the project root, so it
  // resolves the repositories the app is built from too, and still names this one `../<copies>/kit`.
  // The link lives in a temporary folder of the test's own: beside the project's parent it would be `/tmp-link-…` where
  // the parent is /tmp, which the account can't write.
  const linkHome = await mkdtemp(path.join(os.tmpdir(), 'genesis-link-'));
  t.after(() => rm(linkHome, { recursive: true, force: true }));
  const linked = path.join(linkHome, 'parent');
  await symlink(path.dirname(root), linked);
  const { prompt: linkedPrompt } = await generatePrompt({ projectRoot: path.join(linked, path.basename(root)), task: own.id, request: whole, connectedRoots: [path.join(linked, path.basename(copies), 'kit')] });
  assert.ok(linkedPrompt.includes(`the source of the repository it is built from, \`${name}\`, every file`), 'named from the resolved root');
  await assert.rejects(inspectPasses({ projectRoot: root, connectedRoots: ['connected/kit'] }), TypeError);
});

// 24 Dec 2026 (review, the owner's answer to question 5): a Master pass has the agent generate each pass's prompt with
// the `prompt` operation, which had no way to take the repositories the app is built from, so each pass's whole run
// covered the project's own source only, even when the host gave the Master prompt `connectedRoots`. `genesis prompt`
// takes `--connected-root <absolute path>`, repeatable, and the MASTER PASS section adds them to each pass's line.
test('genesis prompt takes connected roots, and a Master pass gives them to each pass it runs', async (t) => {
  const root = await testProject(t, { stack: [] });
  const copies = path.join(path.dirname(root), `${path.basename(root)}-connected`);
  t.after(() => rm(copies, { recursive: true, force: true }));
  const [kit, theme] = ['kit', 'theme'].map((name) => path.join(copies, name));
  for (const repository of [kit, theme]) {
    await mkdir(path.join(repository, 'src'), { recursive: true });
    await initGitRepository(repository);
  }
  const names = ['kit', 'theme'].map((name) => `\`../${path.basename(copies)}/${name}\``);
  const own = PASSES.find(({ task }) => task === MASTER_UNNAMED[0]);
  const cli = (...args) => runCliInProcess(['prompt', ...args, '--project-root', root]);

  const pass = await cli('--task', own.task, own.request, '--connected-root', kit, '--connected-root', theme);
  assert.equal(pass.code, 0, pass.stderr);
  assert.ok(pass.stdout.includes(`and the source of the repositories it is built from, ${names[0]} and ${names[1]}, every file of it the app takes`), pass.stdout);
  // A relative root is refused, and so is the option on any other command.
  const relative = await cli('--task', own.task, own.request, '--connected-root', 'connected/kit');
  assert.notEqual(relative.code, 0);
  assert.match(relative.stderr, /CLI_ARGUMENT_INVALID/u);
  const elsewhere = await runCliInProcess(['inspect', 'passes', '--project-root', root, '--connected-root', kit]);
  assert.notEqual(elsewhere.code, 0);
  assert.match(elsewhere.stderr, /CLI_OPTION_NOT_APPLICABLE/u);

  // The Master pass's line for each pass carries them, so each pass's own run covers them too; without them, none.
  const request = (await masterOf(root)).runs[0].request;
  const listed = masterList((await generatePrompt({ projectRoot: root, task: 'master-pass', request, connectedRoots: [kit, theme] })).prompt);
  assert.deepEqual(listed.map(({ task }) => task), MASTER_UNNAMED);
  for (const { task, options } of listed) assert.equal(options, `--connected-root ${kit} --connected-root ${theme}`, task);
  assert.ok(masterList(await masterPrompt(root, request)).every(({ options }) => options === undefined));
  const master = await cli('--task', 'master-pass', request, '--connected-root', kit);
  assert.equal(master.code, 0, master.stderr);
  assert.ok(masterList(master.stdout).every(({ options }) => options === `--connected-root ${kit}`));
});

test('the passes listing offers the Master pass with the passes it runs in its order, and its runs', async (t) => {
  const root = await testProject(t, { stack: [] });
  const master = await masterOf(root);
  assert.deepEqual(Object.keys(master), ['id', 'title', 'description', 'request', 'skill', 'lastRun', 'lastPasses', 'unavailable', 'passes', 'onlyWhenNamed', 'runs']);
  assert.equal(master.id, 'master-pass');
  assert.equal(master.title, 'Master pass');
  // 24 Dec 2026 (review): it said it runs every pass, though without names it leaves out those that run only when named.
  assert.equal(master.description, 'Runs every pass, one after another, but those that run only when named, or the passes you choose, committing each, and asks you before one whole test suite run at the end.');
  assert.equal(master.request, 'Master pass the whole app.');
  assert.equal(master.skill, 'genesis-master-pass');
  assert.equal(master.lastRun, null);
  assert.equal(master.lastPasses, null);
  assert.equal(master.unavailable, null);
  assert.deepEqual(master.passes, MASTER_UNNAMED);
  assert.deepEqual(master.onlyWhenNamed, ONLY_WHEN_NAMED);
  // Unsized, like each pass's whole run.
  assert.deepEqual(master.runs, [{
    id: 'whole',
    label: 'Whole app',
    request: 'Master pass the whole app.',
    selectedRequest: 'Master pass ({passes}) the whole app.',
  }]);
});

test('a Master pass runs each selected pass as that pass\'s own run, in the Master order, and never copies the PASS LEDGER guidance', async (t) => {
  const root = await testProject(t, { stack: [] });
  const listing = await inspectPasses({ projectRoot: root });
  const byId = Object.fromEntries(listing.passes.map((pass) => [pass.id, pass]));
  // No request, or the whole run's request, runs every pass the project offers but those that run only when named.
  for (const request of [undefined, 'Master pass the whole app.', '[Host role: Senior.]\n\nMaster pass the whole app.']) {
    const prompt = await masterPrompt(root, request);
    assert.match(prompt, /MASTER PASS\n\nThis request is a Master pass over the whole app\. It runs these passes one after another, in this\norder, each as that pass's own run:/u);
    assert.deepEqual(masterList(prompt), MASTER_UNNAMED.map((id) => ({
      title: byId[id].title,
      task: id,
      request: byId[id].runs.find(({ id: run }) => run === 'whole').request,
    })));
    assert.match(prompt, /Keep the Master ledger at `[^`]+\/\.git\/genesis\/passes\/master-pass\.md`: it is the person's overview of the run\./u);
    assert.match(prompt, /PASS REPORT\n\nA pass report is how the person learns what was checked/u);
    // Each pass inside it ends as its own report says: questions stop the Master pass, unless told to pick.
    for (const requirement of PASS_REPORT) assert.match(prompt, requirement, String(request));
    assert.match(prompt, /Each pass\s+ends as its own PASS REPORT says: a pass with\s+questions for the person stops the Master pass there, unless the person said\s+to pick the recommendation\./u);
    // Its passes end with lint and their tests in one run; the one whole-suite question waits for its end, and none of
    // them, nor the Master pass, records itself.
    // Until prompt.js substitutes the host's pass command, the prompt names it by its placeholder.
    assert.match(prompt, /Its passes end with lint and the tests\s+covering their changes in one run, and never start or ask about a whole run of\s+the suite, the Test pass's measurement before and after its work included: the\s+person decides when a whole run happens, and the Master pass asks once, at its\s+end, as PASS REPORT says: the queue's `--verify end` keeps the Stack's\s+Verification for that one run\. Each pass runs its own steps, as its own prompt\s+says, and records itself only with its last one, `(?:genesis pass|\{passCommand\}) finish`, which\s+starts the next pass the queue holds\. The Master pass itself is recorded when\s+the person, or the host on their behalf, declares it finished\./u);
    // 24 Dec 2026 (review): the prompt restated the report in another order than the skill's, without its coverage or
    // its closing line of test runs; the skill's "Report" section is the one shape.
    assert.match(prompt, /End with one combined report, in the order and with the contents\s+the skill's "Report" section gives, its closing line of test runs included\./u);
    assert.doesNotMatch(prompt, /Open the report with the ending reached|then the passes\s+skipped and why/u);
    assert.doesNotMatch(prompt, /findings left\s+unchanged/u);
    assert.doesNotMatch(prompt, /PASS RECORD|passes done/u, 'the Master pass never records itself');
    // It adds the sequence only: each pass's PASS LEDGER guidance comes from that pass's own prompt.
    assert.doesNotMatch(prompt, /PASS LEDGER|Tick an item only when|Commit your own work as you go/u);
  }
  // Each listed request is that pass's own run.
  for (const { task, request } of masterList(await masterPrompt(root))) {
    assert.match((await generatePrompt({ projectRoot: root, task, request })).prompt, /\nPASS LEDGER\n/u, task);
  }
  // Named passes run in the Master order, whatever order and form they were named in.
  const named = await masterPrompt(root, 'Master pass (deslop, Security, data pass and UX) the whole app.');
  assert.deepEqual(masterList(named).map(({ task }) => task), ['security-pass', 'data-pass', 'ux-pass', 'deslop']);
  const chosen = listing.master.runs[0].selectedRequest.replace('{passes}', 'Visual identity, ui-pass');
  assert.deepEqual(masterList(await masterPrompt(root, chosen)).map(({ task }) => task), ['identity-pass', 'ui-pass']);
  // An unknown name is refused, naming the passes it can run; so is any other request.
  await assert.rejects(masterPrompt(root, 'Master pass (security, spelling) the whole app.'), (error) => {
    assert.equal(error.code, 'PASS_UNKNOWN');
    assert.match(error.message, /^The Master pass cannot run "spelling"\. Name any of: Review \(review\), Test pass \(test-pass\), Security pass \(security-pass\), Data pass \(data-pass\), /u);
    assert.match(error.message, /Deslop \(deslop\)\.$/u);
    return true;
  });
  // Each refusal says what a request is: the runs a Master pass offers, or why its brackets name nothing.
  const offeredRuns = 'A Master pass request is "Master pass the whole app.", naming the passes to run, if not all, in brackets after "Master pass", such as "Master pass (security, data, deslop) the whole app."';
  for (const [request, message] of [
    ['Master pass everything.', offeredRuns],
    ['Master pass () the whole app.', 'The Master pass request names no pass in its brackets; leave them out to run every pass but those that run only when named.'],
    ['Master pass: the changes since commit 0000000, judged against the whole app.', offeredRuns],
  ]) {
    await assert.rejects(masterPrompt(root, request), { code: 'PASS_REQUEST_INVALID', message }, request);
  }
});

test('a recorded Master pass offers a run since it that runs each pass over those changes', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  const started = await commitAll(root, 'A project');
  // Its prompt never asks the agent to record it.
  assert.doesNotMatch(await masterPrompt(root), /PASS RECORD|passes done/u);
  // Declared finished, it is recorded with the passes it ran, in its order, and each of them, at the commit named.
  const recorded = await recordPassDone({ projectRoot: root, passes: ['deslop', 'security-pass'], master: true, at: started, now: new Date('2026-03-01T12:00:00Z') });
  assert.deepEqual(recorded, {
    status: 'recorded', recorded: ['master-pass', 'security-pass', 'deslop'], lastRun: '2026-03-01T12:00:00Z', commit: started,
    committed: null, changedFiles: ['genesis/passes.json', 'genesis/passes-added.json'],
  });
  // The Master pass is recorded beside the passes an older Genesis reads, never among them.
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'genesis/passes-added.json'), 'utf8')), {
    'master-pass': { lastRun: '2026-03-01T12:00:00Z', commit: started, passes: ['security-pass', 'deslop'] },
  });
  assert.deepEqual(JSON.parse(await readFile(path.join(root, 'genesis/passes.json'), 'utf8')), {
    deslop: { lastRun: '2026-03-01T12:00:00Z', commit: started },
    'security-pass': { lastRun: '2026-03-01T12:00:00Z', commit: started },
  });
  let master = await masterOf(root);
  assert.equal(master.lastRun, '2026-03-01T12:00:00Z');
  assert.deepEqual(master.lastPasses, ['security-pass', 'deslop']);
  // Its run since it counts from the commit named, whichever commit carries the record.
  assert.deepEqual(master.runs.map(({ id }) => id), ['whole', 'since-last']);
  await commitAll(root, 'Master pass the whole app');
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/change.js'), 'one\ntwo\n');
  // Neither a lockfile, a binary file, a link nor Genesis's own record is the project's own source.
  await writeFile(path.join(root, 'package-lock.json'), '{\n}\n');
  await writeFile(path.join(root, 'src/logo.png'), Buffer.from([0x89, 0x50, 0x00, 0x0a]));
  await symlink('change.js', path.join(root, 'src/alias.js'));
  await commitAll(root, 'A change');
  master = await masterOf(root);
  const since = master.runs[1];
  const commit = since.commit;
  assert.ok(started.startsWith(commit));
  // Sized by the files its changes touch that are the project's own source.
  assert.deepEqual(since, {
    id: 'since-last',
    label: `Since last completed (${commit}, 2 commits; 1 files, 2 lines)`,
    request: `Master pass: the changes since commit ${commit}, judged against the whole app.`,
    commit,
    commitsSince: 2,
    selectedRequest: `Master pass ({passes}): the changes since commit ${commit}, judged against the whole app.`,
    files: 1,
    lines: 2,
  });
  // Its passes run, each its own run, which each pass recognises. Deslop and the Security pass count from where the
  // Master pass does, so for them that request is their own run since their last completed one, and reads as that.
  // 24 Dec 2026 (review, the owner's answer to question 6): every other pass has no completed run of its own to count
  // from, so it runs over the whole app, its whole run, and the MASTER PASS section says so. Until then it ran over the
  // Master pass's changes only and was then recorded as if it had covered the whole app; this test pinned that.
  const prompt = await masterPrompt(root, since.request);
  assert.match(prompt, new RegExp(`This request is a Master pass over the changes since commit ${commit}, the commit of its last completed run, judged against the whole app\\.`, 'u'));
  const listed = masterList(prompt);
  assert.deepEqual(listed.map(({ task }) => task), MASTER_UNNAMED);
  const whole = listed.filter(({ task }) => !['deslop', 'security-pass'].includes(task));
  const titles = whole.map(({ title }) => title);
  assert.ok(prompt.replace(/\s+/gu, ' ').includes(`${titles.slice(0, -1).join(', ')} and ${titles.at(-1)} have no completed run of their own in this history to count from, so each runs over the whole app, its whole run as listed, never only the ${MASTER_PASS.title}'s changes.`));
  for (const { title, task, request } of listed) {
    const own = ['deslop', 'security-pass'].includes(task);
    assert.equal(request, own ? `${title}: the changes since commit ${commit}, judged against the whole app.` : PASSES.find((pass) => pass.task === task).request, task);
    const pass = (await generatePrompt({ projectRoot: root, task, request })).prompt;
    assert.doesNotMatch(pass, PASS_RECORD, task);
    assert.match(pass, /\nPASS LEDGER\n/u, task);
    if (!own) {
      assert.match(pass, new RegExp(`PASS RUN\n\nThis request is a ${title} run over the whole app`, 'u'), task);
      continue;
    }
    assert.match(pass, new RegExp(`PASS RUN\n\nThis request is a ${title} run over the changes since commit ${commit}, the commit of its last completed run, judged against the whole app`, 'u'), task);
    assert.ok(pass.includes(`Start from those changes: the ranges the Genesis \`inspect changes --since ${commit}\` operation lists`), task);
  }
  // A pass's run since the Master pass's commit, asked for on its own, still reads as that run: the review's ranges
  // leave out the declared test files, as its PASS LEDGER says, so its PASS RUN names that listing, with `--pass review`.
  const review = (await generatePrompt({ projectRoot: root, task: 'review', request: `Review: the changes since commit ${commit}, judged against the whole app.` })).prompt;
  assert.match(review, new RegExp(`This request is a Review run over the changes since commit ${commit}, the commit of the last completed Master pass,`, 'u'));
  assert.ok(review.includes(`Start from those changes: the ranges the Genesis \`inspect changes --since ${commit} --pass review\` operation lists`));
  // Their own runs since their last completed ones are the very requests the Master pass gives them: one request form,
  // recognised either way.
  const passes = (await inspectPasses({ projectRoot: root })).passes;
  for (const task of ['deslop', 'security-pass']) {
    const own = passes.find(({ id }) => id === task).runs.find(({ id }) => id === 'since-last');
    assert.equal(own.request, listed.find((entry) => entry.task === task).request, task);
  }
  const chosen = since.selectedRequest.replace('{passes}', 'data');
  assert.deepEqual(masterList(await masterPrompt(root, chosen)).map(({ task }) => task), ['data-pass']);
  // A run since something that is not a commit here is refused.
  await assert.rejects(generatePrompt({ projectRoot: root, task: 'deslop', request: 'Deslop: the changes since commit 0000000, judged against the whole app.' }), { code: 'PASS_REQUEST_INVALID' });
  // A Master pass records at least one pass, each once, and only passes this Genesis knows.
  await assert.rejects(recordPassDone({ projectRoot: root, passes: [], master: true }), { code: 'PASS_RECORD_PASSES_INVALID' });
  await assert.rejects(recordPassDone({ projectRoot: root, passes: ['security-pass', 'security-pass'], master: true }), { code: 'PASS_RECORD_PASSES_INVALID' });
  await assert.rejects(recordPassDone({ projectRoot: root, passes: ['security-pass', 'work'], master: true }), { code: 'PASS_UNKNOWN' });
  await assert.rejects(recordPassDone({ projectRoot: root, passes: ['deslop', 'master-pass'] }), { code: 'PASS_RECORD_PASSES_INVALID' });
  await writeFile(path.join(root, 'genesis/passes-added.json'), '{ "master-pass": "2026-03-01T12:00:00Z" }\n');
  await assert.rejects(inspectPasses({ projectRoot: root }), { code: 'PASS_RECORD_INVALID' });
});

test('a run since the last Master pass checks every change, its neighbours and the whole app, each with evidence', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  await commitAll(root, 'A project');
  await recordPassDone({ projectRoot: root, passes: ['deslop'], master: true, at: 'HEAD', now: new Date('2026-03-01T12:00:00Z') });
  await commitAll(root, 'Master pass the whole app');
  const since = (await masterOf(root)).runs[1];
  for (const { task, request } of masterList(await masterPrompt(root, since.request))) {
    const prompt = (await generatePrompt({ projectRoot: root, task, request })).prompt;
    // 18 Dec 2026: a run since a commit reads the changed ranges Genesis lists, each with its context, not every file
    // the changes touched, and covers the whole app only when they reach half the source.
    const flatPrompt = prompt.replace(/\s+/gu, ' ');
    for (const sentence of [
      'For a run since a commit, it is the changed ranges the Genesis `inspect changes --since <commit>` operation lists (with `--pass review` for the review), named `path:start-end`.',
      'A range of a run since a commit is read in full, with the function, component or block around it.',
      'right before reading a file\'s ranges, it lists them again with the same `inspect changes --since <commit>`, which works them out in the code as it is now, and reads them there.',
      'When `inspect changes` reports `fallback` (the changes reach half the project\'s source lines or more), the run covers the whole app instead, decided once when the ledger is written, and the report says so with the share.',
    ]) assert.ok(flatPrompt.includes(sentence), `${task} lacks: ${sentence}`);
    assert.ok(prompt.replace(/\s+/gu, ' ').includes(`--request "${request}"\``), `${task}: the run starts with its request word for word`);
    assert.ok(flatPrompt.includes('a change can duplicate, contradict or bypass code it never touches, so it needs evidence like any other item.'), task);
  }
});

// 18 Dec 2026: passes run one after another left earlier passes' results stale as later passes changed the code, so
// finished passes caught up on what changed since they saw it, at most 3 rounds. 24 Dec 2026: the owner removed
// catch-ups: once a pass is done and recorded, the Master pass goes straight to the next one. Running the Master pass
// again later is how earlier passes see newer code, each over its diff since its own done commit, when the person says.
test('the Master pass goes straight to the next pass, with no catch-ups, and logs each step', async (t) => {
  const root = await testProject(t, { stack: [] });
  const flatText = (text) => text.replace(/\s+/gu, ' ');
  const prompt = flatText(await masterPrompt(root, (await masterOf(root)).runs[0].request));
  for (const sentence of [
    // 24 Dec 2026 (review): "done and recorded" used one word for the ledger and for the pass record, which only the
    // person's declaration writes.
    'Once a pass is done (committed, its checks passing, marked done in the Master ledger), the next pass starts: there are no catch-ups, and no earlier pass runs again within this Master pass.',
    // 24 Dec 2026 (review, question 6): a pass with no recorded commit runs over the whole app.
    'Earlier passes see newer code when the person runs the Master pass again later: each pass then reads only its diff since the commit it was recorded at (a pass with none runs over the whole app), and whether to run it again is the person\'s call.',
    'Log every step with the Genesis `passes log master-pass` operation',
  ]) assert.ok(prompt.includes(sentence), sentence);
  assert.match(prompt, /keeps the run's status beside it, at `[^`]+\/genesis\/passes\/master-pass\.json`\./u);
  assert.match(prompt, /The Master pass adds only the order, the\scheckpoint between/u);
  const skill = flatText(await readFile(path.join(root, '.agents/skills/genesis-master-pass/SKILL.md'), 'utf8'));
  assert.ok(skill.includes('5. Go straight to the next pass. There are no catch-ups: no earlier pass runs again within this Master pass.'), 'skill step');
  assert.ok(skill.includes('Running the Master pass again later is how earlier passes see newer code: each pass then reads only its diff since the commit it was recorded at (a pass with none runs over the whole app), and whether to run it again is the person\'s call.'), 'skill later run');
  assert.ok(skill.includes('When the Master pass is recorded, each pass counts from its own seen-through commit, and a pass that never settled keeps its old entry.'));
  for (const text of [prompt, skill]) assert.doesNotMatch(text, /catch up|catch-up (round|run)|catch-up-(start|end)|- \[[ ~x]\] Catch-ups|at most 3 rounds/iu);
  for (const kind of ['start', 'pass-start', 'pass-end', 'item-done', 'finding', 'fix', 'settled', 'bounce', 'question', 'answer', 'skipped', 'whole-suite', 'end']) {
    assert.ok(skill.includes(`\`${kind}\``), kind);
  }
  // 24 Dec 2026 (review): with the catch-ups gone, nothing said when to log `bounce`, which the run log still takes.
  assert.ok(skill.includes('When a pass would undo, in the same lines, what an earlier pass of this Master pass changed, the two passes pull against each other: log `bounce` naming both passes, the files and the lines, stop and ask the person, and go on once they answer.'), 'bounce');
});

// 24 Dec 2026: with no catch-ups, earlier passes see later passes' changes only when the Master pass runs again, so
// that run gives each pass its own diff: the changes since the commit that pass was recorded at, never one shared commit.
test('a Master pass over the changes runs each pass since the commit that pass was recorded at', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  await commitAll(root, 'Start');
  const reviewed = await commitAll(root, 'Review fix');
  const tidied = await commitAll(root, 'Deslop tidy');
  await recordPassDone({ projectRoot: root, passes: ['review', 'deslop'], master: true, seen: { review: reviewed, deslop: tidied }, now: new Date('2026-12-24T09:00:00Z') });
  await commitAll(root, 'Record the Master pass');
  await writeFile(path.join(root, 'later.js'), 'export const later = 1;\n');
  await commitAll(root, 'Later work');
  const short = async (commit) => (await git(root, ['rev-parse', '--short', commit])).stdout.trim();
  const since = (await masterOf(root)).runs.find(({ id }) => id === 'since-last');
  const prompt = await masterPrompt(root, since.selectedRequest.replace('{passes}', 'review, deslop'));
  assert.deepEqual(masterList(prompt).map(({ request }) => request), [
    `Review: the changes since commit ${await short(reviewed)}, judged against the whole app.`,
    `Deslop: the changes since commit ${await short(tidied)}, judged against the whole app.`,
  ]);
});

// 24 Dec 2026 (review): the Master skill never said how to run named passes over the changes since the last Master
// pass, so one half of such a request was dropped; the listing's `selectedRequest` is that request.
test('the Master pass skill runs named passes over the changes since the last Master pass with selectedRequest', async () => {
  const skill = (await readFile(new URL('../skills/genesis-master-pass/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  assert.ok(skill.includes('For named passes over those changes, pass that run\'s `selectedRequest` with `{passes}` replaced by their names, separated by commas.'));
});

// 23 Dec 2026: a Master pass over the changes moves quickly, and whole runs of the suite inside it, the Test pass's
// measurement before and after among them, took longer than the passes and told nothing new. The owner: leave it to
// the person. No pass inside a Master pass starts a whole run of its own; the person decides when one happens.
test('inside a Master pass no pass starts a whole run of the suite; the person decides when one happens', async (t) => {
  const root = await testProject(t, { stack: [] });
  const flatText = (text) => text.replace(/\s+/gu, ' ');
  const read = async (name) => flatText(await readFile(path.join(root, `.agents/skills/genesis-${name}/SKILL.md`), 'utf8'));
  const master = await read('master-pass');
  for (const sentence of [
    'follow that prompt in full as this pass\'s instructions, except where it would run the whole suite: inside a Master pass no pass starts a whole run of the suite, or of one of its parts, of its own accord, not even the Test pass\'s measurement before and after its work or its run with outbound network refused.',
    'It runs focused checks and leaves its whole-suite question to the end of the Master pass.',
    'The person decides when a whole run happens: when they ask for one, or when the host runs one itself, such as a setting that runs the full suite after a plan.',
    'A Test pass item whose evidence is such a run is marked `[~]`, naming the run it waits for, and listed in the combined report beside the whole-suite question; it never stops the Master pass.',
  ]) assert.ok(master.includes(sentence), sentence);
  assert.ok((await read('test-pass')).includes('Inside a Master pass the pass makes none of these runs of its own accord: no measurement before or after, no whole run of a part. It works from the suite\'s last whole run where one is kept (its per-file times), runs focused checks, and marks an item whose evidence is a whole run `[~]`, naming that run: the person decides when a whole run happens, as the Master pass\'s skill says.'), 'test pass');
  const prompt = flatText(await masterPrompt(root, (await masterOf(root)).runs[0].request));
  assert.ok(prompt.includes('never start or ask about a whole run of the suite, the Test pass\'s measurement before and after its work included: the person decides when a whole run happens'), 'MASTER PASS');
  const testPass = flatText((await generatePrompt({ projectRoot: root, task: 'test-pass', request: 'Test pass the whole app.' })).prompt);
  assert.ok(testPass.includes('Inside a Master pass no pass starts a whole run of its own, the Test pass\'s measurement included: the person decides when one happens, and the Master pass asks once, at its end.'), 'PASS REPORT');
  // 24 Dec 2026 (review): a Test pass on its own was told both to run only focused checks until the end and to start
  // with a whole run that needs no OK; its measurement is the exception, said where the rule is.
  assert.ok(testPass.includes('Outside a Master pass, the Test pass\'s own measurement before and after its work is part of the pass the person asked for.'), 'PASS REPORT exception');
  assert.ok((await read('test-pass')).includes('and leave the full run to the pass\'s end. The pass\'s own measurement ("Measure the run") is the one exception: it is part of the pass the person asked for.'), 'test pass closing');
});

// 21 Dec 2026: BeePollen's Master pass kept its own steps.json so its page could say "Step 2 of 6 · 64% of this pass";
// Vibe64's pass page reads one `## Steps` section of the ledger instead, which the Master pass skill defines exactly.
test('the Master ledger keeps a Steps section for the running pass, in one exact shape a host reads', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = (await readFile(path.join(root, '.agents/skills/genesis-master-pass/SKILL.md'), 'utf8')).replace(/\s+/gu, ' ');
  for (const sentence of [
    // 24 Dec 2026: no catch-ups, so no Catch-ups step.
    'Keep a `## Steps` section in the ledger for the pass that runs now, exactly in this shape:',
    '## Steps Pass: <pass id> - [x] Read every part: <done> of <total> parts - [~] Fix and prove: <done> of <total> findings - [ ] Checkpoint: <done> of 1 run - [ ] Record: <done> of 1 step',
    'Every pass has these four steps, in this order.',
    '`<done>` and `<total>` are whole numbers;',
    'a total grows as work is found and never drops below its done.',
    'The current step is the first whose done is below its total; when none is, every step is done.',
    'Mark a step `[x]` when its done equals its total, the current step `[~]`, and later steps `[ ]`; the numbers decide, the marks only show them.',
    // 24 Dec 2026 (review): the checklist lost its parts to the ledger; the first step counts what the ledger lists.
    'Rewrite the section when the pass starts (its first step\'s total from the files or ranges its ledger lists), as each step starts and ends, and whenever a done or total changes; it ends at the next heading.',
    // 26 Dec 2026: the Record step is the pass's own last step, which records it and starts the queue's next.
    'The Record step is the pass\'s own last step, the Genesis `pass finish` operation, which records the pass once every step its `PASS LEDGER` names holds and starts the next pass the queue holds, then the Master ledger updated with the pass\'s commits and checklist count and the pass marked done there.',
  ]) assert.ok(skill.includes(sentence), sentence);
});

// 20 Dec 2026: deliberate breaks in a Master pass went wrong three times (a whole-file revert over newer edits, a
// revert aborted on a duplicate match, a break left applied after a stop). Every pass's report rules name the safe
// protocol around Genesis's break operation, and the four passes that break the product point at it.
test('every pass makes deliberate breaks through the break operation, and the Master pass resumes safely', async () => {
  const flatText = (text) => text.replace(/\s+/gu, ' ');
  const runs = await wholeRuns();
  for (const { pass, prompt: text } of runs) {
    const prompt = flatText(text);
    for (const sentence of [
      // 23 Dec 2026: helpers read and tested the shared working tree while other helpers' breaks were applied in it.
      'Make every deliberate break with the Genesis `break run` operation: one command that copies the working tree as it is, uncommitted and untracked work included, to a temporary copy of its own, applies the break there, runs the test there and deletes the copy whatever happens, so the working tree other agents read and test in never holds a break.',
      'Give the test command paths relative to the project, since it runs in the copy, and several breaks at once as one JSON array.',
      'Never break the working tree itself: `break apply` changes it, so never use it while other agents read or test in it.',
      'A break swaps exact text that occurs once; never restore a whole file, since other work may have changed it.',
      'Before any commit, at the start of a run and when resuming, run `break status` and revert with `break revert` every break still applied in the working tree.',
    ]) assert.ok(prompt.includes(sentence), `${pass.id} lacks: ${sentence}`);
    assert.doesNotMatch(prompt, /with the revert in a `trap` or `finally`/u, pass.id);
  }
  const { root } = runs[0];
  const read = async (name) => flatText(await readFile(path.join(root, `.agents/skills/genesis-${name}/SKILL.md`), 'utf8'));
  for (const name of ['test-pass', 'security-pass', 'data-pass', 'review']) {
    assert.ok((await read(name)).includes('Break the product on purpose only through the Genesis `break` operation, as `PASS REPORT` says.'), name);
  }
  // 24 Dec 2026 (review): the Security pass's one concrete recipe undid the fix in the shared working tree and
  // restored it, which PASS REPORT forbids.
  const security = await read('security-pass');
  assert.doesNotMatch(security, /undo the fix, run the test, restore it|undo several findings' fixes/u);
  assert.ok(security.includes('Watch it fail once without the fix: revert the fix in a copy with the Genesis `break run` operation, several findings\' reverts as one JSON array in one run, as `PASS REPORT` says, so the test is known to guard it.'));
  const master = await read('master-pass');
  for (const sentence of [
    '## Resume',
    '1. Run the Genesis `break status` operation and revert every break still applied.',
    '2. List the uncommitted changes (`git status --short`) and attribute each to its pass from the pass folders\' notes: commit or revert what clearly belongs to a pass, and ask the person about the rest.',
    '3. Rebuild the ledger\'s overview: what runs now and what needs the person.',
    '4. Log `item-done` for every checklist item ticked but never logged.',
    'Log a pass\'s item total (`itemsTotal` on `pass-start`, or `items-total`) as soon as its checklist exists.',
  ]) assert.ok(master.includes(sentence), sentence);
});

// 21 Dec 2026: a catch-up round between two screenshot passes committed code, so the second could reuse none of the
// first's screenshots, and they ran as one group with one round after it. 24 Dec 2026: with no catch-ups every pass
// starts from the commit the one before it handed over at, so neighbouring screenshot passes need no group of their own.
test('a Master pass with screenshot passes keeps the current commit\'s screenshots until its end', async (t) => {
  const root = await testProject(t, { stack: [] });
  const flatText = (text) => text.replace(/\s+/gu, ' ');
  const every = flatText(await masterPrompt(root, 'Master pass the whole app.'));
  assert.ok(every.includes('No run of this Master pass deletes screenshots of the current commit; the Master pass deletes every screenshot at its end with `shots prune --all`.'));
  assert.doesNotMatch(every, /run as one group|catch-up (round|run)/u);
  assert.doesNotMatch(await masterPrompt(root, 'Master pass (quality, data) the whole app.'), /run as one group/u);
  const skill = flatText(await readFile(path.join(root, '.agents/skills/genesis-master-pass/SKILL.md'), 'utf8'));
  for (const sentence of [
    'No run of the Master pass deletes screenshots of the current commit, so the next pass starts from them; each pass hands over only once `shots handover` passes.',
    'Before the report, delete every screenshot with the Genesis `shots prune --all` operation.',
  ]) assert.ok(skill.includes(sentence), sentence);
  assert.doesNotMatch(skill, /run as one group|keeps its "after" screenshots/u);
});

// 22 Dec 2026: each screenshot skill named its own widths; they point at the one shared set instead.
test('the screenshot skills name no widths of their own and point at the shared set', async (t) => {
  const root = await testProject(t, { stack: [] });
  for (const name of ['quality-pass', 'ux-pass', 'ui-pass', 'identity-pass']) {
    const skill = (await readFile(path.join(root, `.agents/skills/genesis-${name}/SKILL.md`), 'utf8')).replace(/\s+/gu, ' ');
    assert.doesNotMatch(skill, /\b(390|768|1280)\b|phone and desktop widths/u, name);
    assert.ok(skill.includes('at the shared screenshot widths and themes the SCREENSHOTS section names'), name);
    // 22 Dec 2026 (review): the skills still said to look at every screenshot taken, against the SCREENSHOTS flow,
    // which opens only those that changed.
    assert.doesNotMatch(skill, /look at every (one|screenshot)/iu, name);
    assert.ok(skill.includes('each in the app\'s screen list, and open every one `shots changed` lists'), name);
  }
});

// 24 Dec 2026 (review): the Quality pass's ledger items dropped the full and slow states its method lists, so a run
// could tick every item without them.
test('the Quality pass\'s ledger items list every state its method does', async () => {
  const skill = (await readFile(new URL('../skills/genesis-quality-pass/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  const states = 'loading, empty, partial, full, failed, refused, slow or offline, and first use';
  assert.ok(skill.includes(`each state it can be in: ${states}.`), 'method');
  assert.ok(skill.includes(`with each of its states (${states}) as an item of its own`), 'ledger items');
});

// 21 Dec 2026: quality, user experience and UI passes each took the same screenshots again, and kept every one. The
// passes that take screenshots share one set of rules, written once; the others carry none.
test('every pass that takes screenshots carries the shared screenshot rules, and no other pass does', async () => {
  const flatText = (text) => text.replace(/\s+/gu, ' ');
  for (const { pass, prompt: text } of await wholeRuns()) {
    const prompt = flatText(text);
    // 22 Dec 2026: two simulated Master passes showed "retake only what a fix touched" cannot hand on valid
    // screenshots, since any commit makes every one stale. Retaking is mechanical and every screen is retaken; only
    // the screenshots that changed are opened, each opening recorded, and the handover is refused until it is.
    const sentences = [
      'Every screenshot pass shoots the same set: 390, 768 and 1280 pixels wide, each in light and dark.',
      // 22 Dec 2026 (second simulation): pruning first deleted the previous commit's screenshots, so nothing could
      // ever be unchanged. A run prunes the stale ones only after comparing.
      'After comparing (step 2) at the start, `shots prune --stale`, which deletes only screenshots of other commits, now compared and worthless to everyone.',
      '`shots take --pass <id> -- <camera command>` takes every screen of the list at every width and theme at the current commit, with nothing uncommitted.',
      'Then `shots changed --pass <id>`: open every screenshot it lists and record each with `shots viewed <name>`;',
      'At handover, after your last commit, run step 2 again, then `shots handover --pass <id>`.',
      'At the start, also open every other screenshot your lens needs, recording each the same way: an earlier pass looked at it with another lens.',
      'Clean-up: in a Master pass no run deletes screenshots of the current commit, since the next pass may reuse them; the Master pass deletes every screenshot at its end with `shots prune --all`. A pass run on its own ends with `shots prune --pass <id>`.',
      'Screenshots your skill keeps in your own folder for its own method, such as expert review rounds, stay there as it says; these rules cover the ones another pass could reuse.',
    ];
    if (pass.screenshots) {
      assert.match(text, /\nSCREENSHOTS\n\nThis pass proves its work with screenshots/u, pass.id);
      for (const sentence of sentences) assert.ok(prompt.includes(sentence), `${pass.id} lacks: ${sentence}`);
      assert.doesNotMatch(prompt, /retake only the screens that fix touched|keep your "after" screenshots only when/u, pass.id);
    } else assert.doesNotMatch(text, /\nSCREENSHOTS\n|shots prune/u, pass.id);
  }
});

// 20 Dec 2026: a host refused its own plan for a run since a commit, so the agent had no stated place for that
// checklist; and a coding tool delivered a helper's completion to the top session, so its coordinator waited for a
// report it never got. Every pass's run names both: the checklist file, and each helper's report file.
test('every pass\'s run names its checklist file and the pass\'s own state, and each helper\'s report file', async () => {
  const flatText = (text) => text.replace(/\s+/gu, ' ');
  for (const { pass, prompt: text } of await wholeRuns()) {
    const prompt = flatText(text).replaceAll('{passCommand}', 'genesis pass');
    for (const sentence of [
      'It is the checklist file named above, opening with `Request: ` and the run\'s request.',
      'which keeps the ledger, the findings and the steps in the pass\'s own state, outside the project\'s tracked files, so an interrupted run finds them again.',
      'Every helper writes its final report to `<pass folder>/<helper id>-report.md`, in the pass\'s folder, listing each file it read in full and what it found; the coordinator reads those files, never waiting for a message a tool may not deliver.',
      // 21 Dec 2026: a run since a commit committed fixes in a file, so the line ranges it had not yet read pointed a
      // few lines off. Ranges are now worked out again right before each part is read, never trusted from the
      // checklist, which stays as written, so a running pass goes on with the checklist it has.
      'Those line numbers only name the range, and the run never trusts them later: right before reading a file\'s ranges, it lists them again with the same `inspect changes --since <commit>`, which works them out in the code as it is now, and reads them there. Ranges the listing gains only from the run\'s own commits are its own work, proven by its tests, not ranges to read.',
    ]) assert.ok(prompt.includes(sentence), `${pass.id} lacks: ${sentence}`);
  }
});

// 24 Dec 2026 (review): the Test pass broke behaviour and the whole-run script in the working tree and restored them,
// against PASS REPORT's break rules, and its failing-part check needed a whole run a Master pass never starts.
test('the Test pass makes its deliberate breaks with break run, and its failing-part check waits inside a Master pass', async () => {
  const skill = (await readFile(new URL('../skills/genesis-test-pass/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  assert.doesNotMatch(skill, /then restore it/u);
  assert.ok(skill.includes('Where you doubt one, break the behavior in a copy with the Genesis `break run` operation (revert the line, return the wrong value, drop the check), several breaks as one JSON array in one run, and see which tests fail.'));
  assert.ok(skill.includes('Prove it: make one part fail through `break run`, with the whole-run script as its command, and see the run exit non-zero naming that part; inside a Master pass this item waits, marked `[~]`, for the person\'s whole run.'));
});

// 19 Dec 2026: a Master pass on Claude Code kept its helpers' briefs and findings, the locks between agents, its own
// scripts, drafts and edited copies of source in a shared /tmp for hours, on a RAM disk any restart wipes; the person
// had to ask for an overview of the run, and the passes ran in Genesis's order, not the one they typed, without a word.
// With no host and whatever coding tool runs it, every run's own files stay in its pass folder, the Master ledger is
// the person's overview, and a changed order is told before the first pass.
test('a Master pass and every pass keep their files in their own folder, the ledger is the overview, and a changed order is told', async (t) => {
  const root = await testProject(t, { stack: [] });
  const flatText = (text) => text.replace(/\s+/gu, ' ');
  for (const { pass, prompt: text } of await wholeRuns()) {
    const prompt = flatText(text);
    assert.match(prompt, new RegExp(`always stay in the folder \`([^\`]+/genesis/passes/${pass.id})\`\\. So does everything the run or its helper agents write and read again \\(briefs, findings, notes, logs, locks between agents, scripts, drafts, copies of files\\), and every helper agent's brief names that folder: never \`/tmp\`, \`\\$TMPDIR\` or another folder, which a restart wipes or other work shares\\. Only a throwaway file nothing reads again may go in \`\\$TMPDIR\`\\.`, 'u'), pass.id);
  }
  const master = flatText(await masterPrompt(root, (await masterOf(root)).runs[0].request));
  assert.match(master, /Keep the Master ledger at `([^`]+)\.md`: it is the person's overview of the run\. Tell them where it is before the first pass starts, and keep it current at every step\./u);
  assert.match(master, /Everything the Master pass and its helper agents write and read again stays in `[^`]+\/genesis\/passes\/master-pass`, and each pass's files in that pass's own folder: never `\/tmp`, `\$TMPDIR` or another folder\./u);
  assert.doesNotMatch(master, /in another order/u);
  const named = flatText(await masterPrompt(root, 'Master pass (security, review, deslop) the whole app.'));
  assert.ok(named.includes('The request named them in another order (Security pass, Review, Deslop); they run in the order above, which keeps each pass starting from work the earlier lenses already checked. Tell the person so, with that order, before the first pass starts.'), named);
  assert.doesNotMatch(flatText(await masterPrompt(root, 'Master pass (review, security, deslop) the whole app.')), /in another order/u);
  const skill = flatText(await readFile(path.join(root, '.agents/skills/genesis-master-pass/SKILL.md'), 'utf8'));
  for (const sentence of [
    'The ledger is also the person\'s overview of the run, whatever tool or host runs it. Tell them its path before the first pass starts, and keep it current at every step, written to be read in a terminal or an editor: at its top, what is running now and what needs the person; then each pass\'s state, the current pass\'s progress (items done of its checklist), every decision made, and the open questions.',
    'Everything the Master pass writes and reads again lives in the ledger\'s folder (`git rev-parse --git-path genesis/passes/master-pass`), and each pass\'s files in that pass\'s own folder: helper agents\' briefs and output, the locks between agents, scripts, drafts, logs and copies of files. Every helper agent\'s brief names its folder. Never `/tmp`, `$TMPDIR` or any other folder',
    'the Master pass never relies on a host or builds a page of its own',
    'When the request named the passes in another order, the `MASTER PASS` section says so: tell the person the order they will run in before the first starts.',
  ]) assert.ok(skill.includes(sentence), sentence);
  // Nothing rests on one coding tool: no tool's own agents, task output, skills folder or to-do list.
  assert.doesNotMatch(`${skill} ${master}`, /\.claude\/|subagent_type|TodoWrite|tool-results|\bTask tool\b/u);
});

test('the Master pass commits each pass before the next starts and gives each pass\'s parts to several agents where the host can', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = await readFile(path.join(root, '.agents/skills/genesis-master-pass/SKILL.md'), 'utf8');
  // Commits as it goes: each pass committed before the next starts, nothing left uncommitted, each pass's commits reported.
  assert.match(skill, /Checkpoint before the next pass starts: every change of this pass is\s+committed, in small commits of one checklist item or concern each with\s+messages that say what changed and why; nothing is left uncommitted; and\s+lint and the tests covering this pass's changes pass on the committed tree,\s+in one run, as the engineering approach's "Your own test loop" says after\s+each pass \(after a Data pass, the database tests too\)\./u);
  assert.doesNotMatch(skill, /PASS RECORD|passes done/u);
  // No pass runs the whole suite on its own: the Master pass asks once, at its end, and records nothing itself.
  assert.match(skill, /A pass is done in the ledger once its work is committed\s+and its run of lint and its tests passes; no pass needs a whole run of its own\./u);
  // Each pass works in the engineering approach's own test loop, and none is lightened because it is slow.
  assert.match(skill, /It works as the engineering approach's "Your own test\s+loop" says: it fixes in groups, runs the narrow files that cover each group\s+once, and leaves the full run to the Master pass's end\./u);
  assert.match(skill, /Never skip, shorten or lighten a pass because it is long, hard or\s+slow: a slow check is a defect to fix first, as the engineering approach says\./u);
  assert.match(skill, /End it with one line: how\s+many test runs the Master pass made across every pass, their total time and its\s+longest single run\.\n/u);
  assert.match(skill, /once every pass\s+is done or skipped it continues at the whole-suite question\./u);
  assert.match(skill, /Once every listed pass is done or skipped, ask the person about one whole-suite\s+run on the committed tree, as `PASS REPORT` says, and note the question and the\s+answer in the ledger\. Each pass records itself with its own `pass finish`, and\s+the queue's last `pass finish` also records the Master pass, with the passes it\s+ran, once every one of them finished \(none abandoned\)\./u);
  // 26 Dec 2026: the passes run from Genesis's queue, each starting the next with its own `pass finish`.
  assert.match(skill, /the Genesis `pass queue\s+add <passes\.\.\.> \(--whole \| --since-last\) --verify end` operation, then `pass\s+queue next`, which starts the first\./u);
  assert.doesNotMatch(skill, /final whole-suite run passed|committed and tested/u);
  assert.match(skill, /its checklist count and how many ticks rest on each kind of evidence,\s+what changed, its commits,/u);
  assert.match(skill, /A pass that changes behaviour on purpose, such as the security, data or\s+quality pass, states plainly what now behaves differently; a pass that keeps\s+behaviour, such as Deslop, states that behaviour is unchanged and how that was\s+proven\./u);
  // Several agents: each pass's parts go to them, the passes run one after another, and the report says how.
  assert.match(skill, /Where the host can run several agents, the pass shares its ledger's files among\s+them as its `PASS LEDGER` says, as many as the host's test budget and limits\s+allow, and you coordinate them\./u);
  assert.match(skill, /The passes themselves run one after another, never at\s+the same time, because each one starts from the tree the last one committed\./u);
  assert.match(skill, /how the\s+work was split across agents \(or that it ran as one agent\)/u);
  // It is resumable from its ledger.
  assert.match(skill, /When a ledger for the same request is already there and not finished, continue\s+from it/u);
  // Each pass ends finished or with questions: questions stop the Master pass there, unless the person said to pick.
  assert.match(skill, /Each pass ends as its `PASS REPORT` says: finished, or with questions for the\s+person\. A pass with questions, including a blocker such as failing checks it\s+cannot fix, stops the Master pass there: mark it questions in the ledger,\s+report its questions, and do not start the next pass\./u);
  assert.match(skill, /When\s+the person said to pick the recommendation, each pass picks it, records the\s+choice and finishes, and the Master pass goes on\./u);
  assert.match(skill, /\(to do, running,\s+questions, done or skipped\)/u);
  assert.match(skill, /a pass marked running or questions\s+continues its own checklist from its first unticked item/u);
  assert.match(skill, /Open with the ending reached \(finished, or the\s+questions of the pass where it stopped\)/u);
  assert.match(skill, /its unticked items and the choices it made for the\s+person\./u);
  assert.match(skill, /then one "Outside this scope" list for\s+every pass\./u);
  assert.doesNotMatch(skill, /findings left unchanged|A pass that cannot finish/u);
});

// A listing's work: the files under `directory` it reads, and the subprocesses it starts, with their arguments.
async function listingWork(root, directory) {
  const reads = [];
  const commands = [];
  let spawns = 0;
  const { readFile: read } = fsPromises;
  const { spawn } = ChildProcess.prototype;
  fsPromises.readFile = function countedRead(file, ...rest) {
    if (String(file).startsWith(directory)) reads.push(String(file));
    return read.call(this, file, ...rest);
  };
  ChildProcess.prototype.spawn = function countedSpawn(...args) {
    spawns += 1;
    commands.push(args[0]?.args ?? []);
    return spawn.apply(this, args);
  };
  syncBuiltinESMExports();
  try {
    return { listing: await inspectPasses({ projectRoot: root }), reads, spawns, commands };
  } finally {
    fsPromises.readFile = read;
    ChildProcess.prototype.spawn = spawn;
    syncBuiltinESMExports();
  }
}

// 24 Dec 2026: a pass listing sized every file of the project to label its whole runs, so on a 6,000-file repository
// it cost what the codebase cost, every time a host showed its passes. A whole run is offered unsized: the listing
// reads no source file and starts the same processes whatever the number of files.
test('a pass listing costs the same whatever the number of files: it sizes no whole run', async (t) => {
  const work = {};
  for (const count of [3, 300]) {
    const root = await realpath(await testProject(t, { stack: [] }));
    const source = path.join(root, 'src');
    await mkdir(source);
    for (let index = 0; index < count; index += 1) await writeFile(path.join(source, `part${index}.js`), 'one\ntwo\nthree');
    const { listing, reads, spawns } = await listingWork(root, root + path.sep);
    for (const run of [...listing.passes.map((pass) => pass.runs.find(({ id }) => id === 'whole')), listing.master.runs[0]]) {
      assert.deepEqual([run.label, run.files, run.lines], ['Whole app', undefined, undefined], `${count} files`);
    }
    work[count] = { reads: reads.filter((file) => file.startsWith(source + path.sep)).length, spawns };
  }
  assert.deepEqual([work[3].reads, work[300].reads], [0, 0]);
  assert.equal(work[300].spawns, work[3].spawns);
});

test('a pass listing reads no file Git knows unchanged once its content is counted, and walks no history for a record that names its commit', async (t) => {
  const work = {};
  for (const count of [3, 300]) {
    const root = await realpath(await testProject(t, { stack: [] }));
    const source = path.join(root, 'src');
    await mkdir(source);
    for (let index = 0; index < count; index += 1) await writeFile(path.join(source, `part${index}.js`), 'one\ntwo\nthree');
    await writeFile(path.join(source, 'logo.png'), Buffer.from([0x89, 0x50, 0x00, 0x0a]));
    await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
    await commitAll(root, 'A project');
    // The Master pass and then every pass recorded in its own commit, each at the commit before it, then more work.
    const recorded = {};
    const ids = [MASTER_PASS.task, ...PASSES.map(({ task }) => task)];
    for (const [index, pass] of ids.entries()) {
      recorded[pass] = (await git(root, ['rev-parse', '--short', 'HEAD'])).stdout.trim();
      const master = pass === MASTER_PASS.task;
      await recordPassDone({
        projectRoot: root, passes: master ? PASSES.map(({ task }) => task) : [pass], master, at: 'HEAD',
        now: new Date(Date.UTC(2026, 2, 1, 10, index)),
      });
      await commitAll(root, `${pass} done`);
    }
    await commitAll(root, 'Later work');
    const first = await listingWork(root, root + path.sep);
    const warm = await listingWork(root, root + path.sep);
    // A changed, an untracked and a deleted file: only the first two are read.
    await writeFile(path.join(source, 'part0.js'), 'one\ntwo\nthree\nfour');
    await writeFile(path.join(source, 'new.js'), 'one');
    await rm(path.join(source, 'part1.js'));
    const changed = await listingWork(root, root + path.sep);
    const sourceReads = ({ reads }) => reads.filter((file) => file.startsWith(source + path.sep)).map((file) => path.relative(root, file)).sort();
    const sinceSize = ({ listing }) => (({ files, lines }) => ({ files, lines }))(listing.master.runs[1]);
    work[count] = {
      first: sourceReads(first).length,
      warm: sourceReads(warm),
      changed: sourceReads(changed),
      sizes: [sinceSize(first), sinceSize(warm), sinceSize(changed)],
      historyWalks: warm.commands.filter((argv) => argv.includes('log')).length,
    };
    // Each pass's run since its last completed one starts from the commit its record names.
    for (const pass of [...warm.listing.passes, warm.listing.master]) {
      const since = pass.runs.find(({ id }) => id === 'since-last');
      const expected = ids.length - ids.indexOf(pass.id) + 1;
      assert.deepEqual({ commit: since?.commit, commitsSince: since?.commitsSince }, { commit: recorded[pass.id], commitsSince: expected }, pass.id);
    }
  }
  for (const count of [3, 300]) {
    const { first, warm, changed, sizes, historyWalks } = work[count];
    // A listing reads only the files changed since the Master pass's commit, which size its run since then, however
    // many files are unchanged: none at first, then the changed and the untracked one.
    assert.equal(first, 0, `${count} files`);
    assert.deepEqual(warm, [], `${count} files`);
    assert.deepEqual(changed, ['src/new.js', 'src/part0.js'], `${count} files`);
    // That size follows the changes: nothing changed in source, then four lines and one line in two files.
    assert.deepEqual(sizes[0], { files: 0, lines: 0 }, `${count} files`);
    assert.deepEqual(sizes[1], sizes[0], `${count} files`);
    assert.deepEqual(sizes[2], { files: 2, lines: 5 }, `${count} files`);
    // No walk of history: the record names each start.
    assert.equal(historyWalks, 0, `${count} files`);
  }
});

// Copies of this release's skills under a package.json saying which release they stand for.
async function genesisRelease(directory, { version, skills, passRuns, deepRuns }) {
  await rm(path.join(directory, 'skills'), { recursive: true, force: true });
  await mkdir(path.join(directory, 'skills'), { recursive: true });
  for (const name of skills) {
    await cp(new URL(`../skills/${name}/`, import.meta.url), path.join(directory, 'skills', name), { recursive: true });
  }
  await writeFile(path.join(directory, 'package.json'), JSON.stringify({
    name: 'genesis-compiler', version, ...(passRuns ? { genesisContracts: { passRuns, ...(deepRuns ? { deepRuns } : {}) } } : {}),
  }));
}

test('a project that declares an older genesis-compiler runs every pass of the running Genesis', async (t) => {
  // genesis-compiler 1.10.15 predates passes: two pass skills, no `passes done`, no pass-run declaration.
  const root = await testProject(t, { stack: [] });
  await genesisRelease(path.join(root, 'node_modules/genesis-compiler'), {
    version: '1.10.15', skills: ['genesis-deslop', 'genesis-program', 'genesis-project', 'genesis-ui-pass'],
  });
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'app', devDependencies: { 'genesis-compiler': '1.10.15' } }));

  const listing = await inspectPasses({ projectRoot: root });
  assert.equal(listing.unavailable, null);
  for (const pass of listing.passes) {
    assert.equal(pass.unavailable, null, pass.id);
    assert.deepEqual(pass.runs.map(({ id }) => id), ['whole'], pass.id);
  }
  assert.equal(listing.master.unavailable, null);
  assert.deepEqual(listing.master.passes, MASTER_PASS.order.filter((id) => !ONLY_WHEN_NAMED.includes(id)));
  assert.doesNotMatch(JSON.stringify(listing), /npm install|genesis-compiler@|commit the change/u);
  const identity = listing.passes.find(({ id }) => id === 'identity-pass');
  assert.match((await generatePrompt({ projectRoot: root, task: 'identity-pass', request: identity.runs[0].request })).prompt, /\nPASS RUN\n/u);
  assert.match((await generatePrompt({ projectRoot: root, task: 'deslop', request: 'Deslop the whole app deeply.' })).prompt, /\nPASS RUN\n/u);

  // Nor does it matter whether the declared release is installed.
  await rm(path.join(root, 'node_modules/genesis-compiler'), { recursive: true });
  assert.equal((await inspectPasses({ projectRoot: root })).unavailable, null);
});

test("Genesis's own source runs exactly the passes its source has, and is never told to install Genesis", async (t) => {
  const host = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version;
  const skills = ['genesis-deslop', 'genesis-identity-pass', 'genesis-program', 'genesis-project', 'genesis-quality-pass', 'genesis-ui-pass'];
  // A Genesis source as 1.10.21 was: it runs passes, but not the way every pass runs now, reading every file of its
  // scope, which only the deep-run contract promises. It runs no pass rather than a lighter one, and says why.
  const lacking = await testProject(t, { stack: [] });
  await genesisRelease(lacking, { version: '1.10.21', passRuns: GENESIS_CONTRACTS.passRuns, skills });
  const light = await inspectPasses({ projectRoot: lacking });
  const lightReason = 'This Genesis source (genesis-compiler 1.10.21) cannot run passes: it predates passes that read every file of their scope.';
  assert.equal(light.unavailable, lightReason);
  for (const pass of light.passes) {
    assert.equal(pass.unavailable, lightReason, pass.id);
    assert.deepEqual(pass.runs, [], pass.id);
  }
  assert.deepEqual([light.master.unavailable, light.master.passes, light.master.runs], [lightReason, [], []]);
  // As text the reason comes first, once, and only the Master pass repeats it.
  const lightText = (await runCliInProcess(['inspect', 'passes', '--project-root', lacking])).stdout;
  assert.ok(lightText.startsWith(`${lightReason}\n`), lightText);
  assert.deepEqual(lightText.split('\n').filter((line) => line.startsWith('  unavailable: ')), [`  unavailable: ${lightReason}`]);
  assert.match(lightText, new RegExp(`\\nmaster-pass: .+\\n {2}unavailable: ${lightReason.replace(/[().]/gu, '\\$&')}\\n$`, 'u'));
  for (const request of ['Deslop the whole app deeply.', 'Deslop the whole app.']) {
    const prompt = (await generatePrompt({ projectRoot: lacking, task: 'deslop', request })).prompt;
    assert.doesNotMatch(prompt, /PASS RUN|PASS LEDGER/u, request);
    assert.doesNotMatch(prompt, PASS_RECORD, request);
  }
  await assert.rejects(generatePrompt({ projectRoot: lacking, task: 'master-pass' }), { code: 'PASS_UNAVAILABLE', message: lightReason });

  // The same source declaring the deep-run contract runs the passes it has, and no other.
  await genesisRelease(lacking, { version: '1.10.21', passRuns: GENESIS_CONTRACTS.passRuns, deepRuns: GENESIS_CONTRACTS.deepRuns, skills });
  const listing = await inspectPasses({ projectRoot: lacking });
  assert.equal(listing.unavailable, null);
  const byId = Object.fromEntries(listing.passes.map((pass) => [pass.id, pass]));
  assert.equal(byId['data-pass'].unavailable, 'This Genesis source (genesis-compiler 1.10.21) has no Data pass.');
  assert.deepEqual(byId['data-pass'].runs, []);
  for (const id of ['deslop', 'ui-pass', 'identity-pass', 'quality-pass']) {
    assert.equal(byId[id].unavailable, null, id);
    assert.deepEqual(byId[id].runs.map(({ id: run }) => run), ['whole'], id);
  }
  assert.match((await generatePrompt({ projectRoot: lacking, task: 'deslop', request: 'Deslop the whole app deeply.' })).prompt, /\nPASS RUN\n/u);
  await assert.rejects(generatePrompt({ projectRoot: lacking, task: 'data-pass' }), {
    code: 'PASS_UNAVAILABLE', message: 'This Genesis source (genesis-compiler 1.10.21) has no Data pass.',
  });
  assert.equal(byId['data-pass'].sinceBase, null);
  // Nor does it have the Review pass; but the review, self-contained, still runs as a task and over a base, with no
  // run of its own, no deep base form and no record.
  assert.equal(byId.review.unavailable, 'This Genesis source (genesis-compiler 1.10.21) has no Review.');
  assert.deepEqual(byId.review.runs, []);
  assert.deepEqual(byId.review.sinceBase, {
    request: 'Review: the changes since base commit {base}, judged against the whole app.',
    deep: null,
  });
  await writeFile(path.join(lacking, '.gitignore'), 'node_modules/\n.genesis/\n');
  const base = await commitAll(lacking, 'A Genesis source');
  const reviewFor = async (request) => (await generatePrompt({ projectRoot: lacking, task: 'review', request })).prompt;
  const reviewSince = await reviewFor(byId.review.sinceBase.request.replace('{base}', base));
  assert.match(reviewSince, new RegExp(`PASS RUN\n\nThis request is a Review run over the changes since commit ${base}, the base its request names`, 'u'));
  assert.doesNotMatch(reviewSince, PASS_RECORD);
  for (const request of [undefined, 'Review the whole app.', `Review deeply: the changes since base commit ${base}, judged against the whole app.`]) {
    const prompt = await reviewFor(request);
    assert.doesNotMatch(prompt, /PASS RUN|PASS LEDGER/u, String(request));
    assert.doesNotMatch(prompt, PASS_RECORD, String(request));
  }
  const masterReason = 'This Genesis source (genesis-compiler 1.10.21) has no Master pass.';
  assert.deepEqual([listing.master.unavailable, listing.master.passes, listing.master.runs], [masterReason, [], []]);
  // As text each pass it lacks says so under its own line, and so does the Master pass.
  const listingText = (await runCliInProcess(['inspect', 'passes', '--project-root', lacking])).stdout;
  assert.match(listingText, /^data-pass: .+\n {2}recommended .+\n {2}unavailable: This Genesis source \(genesis-compiler 1\.10\.21\) has no Data pass\.$/mu);
  assert.match(listingText, /^master-pass: .+\n {2}unavailable: This Genesis source \(genesis-compiler 1\.10\.21\) has no Master pass\.\n$/mu);
  assert.doesNotMatch(listingText, /^deslop: .+\n {2}recommended .+\n {2}unavailable: /mu);
  await assert.rejects(generatePrompt({ projectRoot: lacking, task: 'master-pass' }), { code: 'PASS_UNAVAILABLE', message: masterReason });

  // A source that predates passes runs none: its own tasks still render, but never ask for a `passes done` it lacks.
  await genesisRelease(lacking, { version: '1.10.15', skills: ['genesis-deslop', 'genesis-program', 'genesis-project', 'genesis-ui-pass'] });
  const old = await inspectPasses({ projectRoot: lacking });
  const reason = 'This Genesis source (genesis-compiler 1.10.15) cannot run passes.';
  assert.equal(old.unavailable, reason);
  for (const pass of old.passes) {
    assert.equal(pass.unavailable, reason, pass.id);
    assert.deepEqual(pass.runs, [], pass.id);
  }
  assert.doesNotMatch((await generatePrompt({ projectRoot: lacking, task: 'deslop', request: 'Deslop the whole app.' })).prompt, PASS_RECORD);
  await assert.rejects(generatePrompt({ projectRoot: lacking, task: 'identity-pass' }), { code: 'PASS_UNAVAILABLE', message: reason });

  // A source that runs passes another way: no pass, and no `passes done` asked of it.
  await genesisRelease(lacking, { version: '2.0.0', passRuns: 'genesis.pass-runs.v2', skills: ['genesis-deslop', 'genesis-program', 'genesis-project'] });
  const other = await inspectPasses({ projectRoot: lacking });
  assert.equal(other.unavailable, `This Genesis source (genesis-compiler 2.0.0) runs passes differently from genesis-compiler ${host}. Update the older of the two.`);
  assert.doesNotMatch((await generatePrompt({ projectRoot: lacking, task: 'deslop', request: 'Deslop the whole app.' })).prompt, PASS_RECORD);
  for (const listed of [listing, old, other]) assert.doesNotMatch(JSON.stringify(listed), /npm install|commit the change/u);
});

test('this release declares the pass-run contract it runs, and lists every prompt task', async () => {
  const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.genesisContracts, { passRuns: GENESIS_CONTRACTS.passRuns, deepRuns: GENESIS_CONTRACTS.deepRuns });
  assert.equal(GENESIS_CONTRACTS.passRuns, 'genesis.pass-runs.v1');
  assert.deepEqual(genesis.PROMPT_TASKS, ['start', 'adopt', 'work', 'deslop', 'ui-pass', 'identity-pass', 'quality-pass', 'data-pass', 'security-pass', 'ux-pass', 'speed-pass', 'review', 'test-pass', 'ui-masterclass-pass', 'master-pass', 'program', 'blueprint', 'describe']);
});

test('prompt tasks report which tasks the selected Stack adds its own guidance to', async (t) => {
  const withUi = await inspectPromptTasks({ projectRoot: await testProject(t, { stack: ['vue'] }) });
  assert.equal(withUi.contract, 'genesis.prompt-tasks.v1');
  assert.deepEqual(withUi.tasks.map(({ task }) => task), [
    'start', 'adopt', 'work', 'deslop', 'ui-pass', 'identity-pass', 'quality-pass', 'data-pass', 'security-pass', 'ux-pass', 'speed-pass', 'review', 'test-pass',
    'ui-masterclass-pass', 'master-pass', 'program', 'blueprint', 'describe',
  ]);
  assert.equal(withUi.tasks.find(({ task }) => task === 'ui-pass').stackGuidance, true);
  assert.equal(withUi.tasks.find(({ task }) => task === 'start').stackGuidance, false);
  const withoutUi = await inspectPromptTasks({ projectRoot: await testProject(t, { stack: ['nodejs'] }) });
  assert.equal(withoutUi.tasks.find(({ task }) => task === 'ui-pass').stackGuidance, false);
  assert.equal(withoutUi.tasks.find(({ task }) => task === 'deslop').stackGuidance, true);
  const empty = await inspectPromptTasks({ projectRoot: await testProject(t, { stack: [] }) });
  assert.equal(empty.tasks.some(({ stackGuidance }) => stackGuidance), false);
});

test('deslop keeps explicit commit scopes and leaves mixed working changes and staging untouched', async (t) => {
  const root = await testProject(t, {
    stack: [],
    files: { 'shared.js': 'export const value = 1;\n' },
  });
  await execFileAsync('git', ['add', '--', 'shared.js'], { cwd: root });
  await writeFile(path.join(root, 'shared.js'), 'export const value = 2;\n');
  await writeFile(path.join(root, 'other-agent.js'), 'export const other = true;\n');
  const before = await execFileAsync('git', ['status', '--porcelain=v1'], { cwd: root });
  const indexBefore = await readFile(path.join(root, '.git/index'));
  for (const request of [
    'Deslop',
    'Deslop the last commit',
    'Deslop the last 5 commits',
    'Deslop commit a1b2c3d',
    'Deslop a1b2c3d..d4e5f6a',
  ]) {
    const result = await generatePrompt({ projectRoot: root, task: 'deslop', request });
    assert.equal(result.status, 'ready');
    assert.equal(result.prompt.split('USER REQUEST\n\n')[1].split('\n\nGENESIS CONTEXT')[0], request);
    assert.match(result.prompt, /explicit commit.*takes precedence/su);
    assert.doesNotMatch(result.prompt, /Require a clean worktree/u);
  }
  const after = await execFileAsync('git', ['status', '--porcelain=v1'], { cwd: root });
  assert.equal(after.stdout, before.stdout);
  assert.deepEqual(await readFile(path.join(root, '.git/index')), indexBefore);
  assert.equal(await readFile(path.join(root, 'shared.js'), 'utf8'), 'export const value = 2;\n');
  assert.equal(await readFile(path.join(root, 'other-agent.js'), 'utf8'), 'export const other = true;\n');
});

// 24 Dec 2026 (review): Deslop's whole app left out retained migration history, which its PASS RUN scope, and so its
// ledger, includes; the files are read like any other and left unchanged, as Deslop's edit limits already say.
test('Deslop reads retained migration history in its whole app and never changes it', async () => {
  const skill = (await readFile(new URL('../skills/genesis-deslop/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  assert.doesNotMatch(skill, /never includes[^.]*retained migration history/u);
  assert.ok(skill.includes('Retained migration history is part of it: read like any other file, never changed.'));
});

test('Program prompt repairs invalid explanation and includes Stack guidance', async (t) => {
  const root = await testProject(t, {
    stack: ['vue'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await mkdir(path.join(root, 'genesis/program/example'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/example/value.md'), '# Broken\n');
  await writeSubsystemMap(root, [['example', ['genesis/program/example/value.md'], '.']]);
  const result = await generatePrompt({ projectRoot: root, task: 'program' });
  assert.equal(result.status, 'ready');
  assert.equal(result.warnings[0].code, 'PROGRAM_INVALID');
  assert.match(result.prompt, /Edit only `genesis\/subsystems\.md` and explanatory Markdown below\s+`genesis\/program\/`/u);
  assert.match(result.prompt, /do not edit code, tests/u);
  assert.match(result.prompt, /Every module must designate exactly one main source/u);
  assert.match(result.prompt, /warm query cache/u);
});

// 24 Dec 2026 (review): the Program skill said a review never changes the subsystem map, while the review prompt, read
// in the same turn, says to fix its missing, stale or conflicting associations.
test('the Program skill lets a review fix the subsystem map, as the review prompt says', async () => {
  const skill = (await readFile(new URL('../skills/genesis-program/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  assert.doesNotMatch(skill, /review do not change the map/u);
  assert.ok(skill.includes('Blueprint-only work does not change the map. A review fixes the missing, stale or conflicting associations it finds, as its prompt says.'));
});

test('describe prompt can create the complete Blueprint and Program from an undescribed codebase', async (t) => {
  const root = await testProject(t, {
    blueprint: '',
    stack: ['vue'],
    files: { 'src/notes.js': 'export function listNotes() { return []; }\n' },
  });
  const result = await generatePrompt({
    projectRoot: root,
    task: 'describe',
    request: 'This is a personal notes application.',
  });

  assert.equal(result.status, 'ready');
  assert.equal(result.task, 'describe');
  assert.match(result.prompt, /complete explanatory Blueprint and useful Program/u);
  assert.match(result.prompt, /This is a personal notes application\./u);
  assert.match(result.prompt, /use subagents as you judge\s+appropriate/u);
  assert.match(result.prompt, /responsible for one coherent\s+result/u);
  assert.match(result.prompt, /\.agents\/skills\/genesis-program\/SKILL\.md/u);
  assert.match(result.prompt, /"source": "# Blueprint\\n/u);
  assert.match(result.prompt, /warm query cache/u);
  assert.equal(result.verificationCommands.length, 0);
});

// 24 Dec 2026 (review): the review skill offered a run over the changes since its last run but never said how to ask
// for it, so a direct ask became a narrowed request: never the pass's run, with no PASS RUN or PASS LEDGER.
test('the review skill says how to ask for its run since the last completed review', async () => {
  const skill = (await readFile(new URL('../skills/genesis-review/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  assert.match(skill, /the whole app, the changes since its last run, a section/u);
  assert.ok(skill.includes('When the user asks for the changes since the last completed review, pass that run\'s request from `genesis inspect passes --json` exactly.'));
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

test('review prompt compares intent, implementation, explanation, and tests, and fixes each defect after its failing test', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People can list notes.',
    stack: ['vue'],
    files: { 'src/notes.js': 'export function listNotes() { return []; }\n' },
  });
  const result = await generatePrompt({ projectRoot: root, task: 'review' });
  assert.equal(result.task, 'review');
  // 24 Dec 2026 (review): the review prompt never named its own skill, which holds its pass ledger lens; where the
  // serving Genesis ships the skill, the prompt sends the agent to it.
  assert.ok(result.prompt.split('USER REQUEST')[0].includes('Read and follow `.agents/skills/genesis-review/SKILL.md` completely.'));
  assert.match(result.prompt, /recorded verification in both\s+directions/u);
  // It fixes what it finds within the scope: each defect's failing test first, seen to fail, then the fix.
  assert.match(result.prompt, /Fix what you find within the scope: for each defect, first write or update the\s+test that fails because of it and see it fail, then fix the code until it\s+passes, and correct explanation that misleads\./u);
  assert.match(result.prompt, /the tests run and\s+written, and the fix for each finding\./u);
  assert.match(result.prompt, /Fix missing, stale, or conflicting associations\./u);
  assert.doesNotMatch(result.prompt, /Edit only tests|smallest sensible correction|without editing them|when that is not possible, report/u);
  const skill = await readFile(path.join(root, '.agents/skills/genesis-review/SKILL.md'), 'utf8');
  const flat = (text) => text.replace(/\s+/gu, ' ');
  assert.match(skill, /It fixes what it finds within the\s+scope: for each defect it writes the test that fails because of it, sees it\s+fail, then fixes the code\./u);
  assert.match(skill, /In a pass run too, each defect gets its failing test first, then its fix\./u);
  const reviewSkill = flat(skill);
  assert.ok(reviewSkill.includes('Judge the work against what the software should do, and the tests of the behavior it changes against the work; the Test pass judges the suite itself.'));
  assert.ok(reviewSkill.includes('The ledger leaves out the project\'s test files, as the project declares them: the files the Genesis `inspect tests` operation lists from the Stack\'s `## Test locations`, never a guess from names. A test file is opened only to write or check a finding\'s or a changed behavior\'s test. When the project declares no test locations, the ledger keeps them and the report says so.'));
  assert.doesNotMatch(reviewSkill, /every test file: whether it runs in the whole suite/u);
  const master = flat(await readFile(path.join(root, '.agents/skills/genesis-master-pass/SKILL.md'), 'utf8'));
  assert.ok(master.includes('The review judges the code and the tests of what it changes, the Test pass the suite itself, so the two no longer overlap.'));
  assert.match(skill, /fixing each defect after its failing test\. Use when/u);
  assert.doesNotMatch(skill, /edits only tests|writes only tests|writing only tests|left unchanged|or the missing test written or\s+reported/u);
  assert.match(result.prompt, /Run the focused tests relevant to the change; a failure is a finding\. The\s+whole suite waits for the person's OK at the end, as PASS REPORT says\. Report\s+what actually ran and anything not verified/u);
  assert.match(result.prompt, /Write\s+the missing ones as part of this review/u);
  // 17 Dec 2026: Review judges the code and the changed behavior's tests; the Test pass alone judges the suite, so a
  // project no longer pays for its tests twice. Review keeps one narrow guard, read from the change's own diff, since
  // it runs after every plan and the Test pass only when asked; it knows the tests from what the project declares.
  const prompt = flat(result.prompt);
  for (const sentence of [
    'the suite itself (its speed, cost, isolation and every test file) belongs to the Test pass:',
    'A change that deletes, skips or loosens a test, or raises a time limit, is a finding, reported like a product defect: read it from the change\'s own diff, never by judging the rest of the suite.',
    'Know which files are tests from what the project declares: the files the Genesis `inspect tests` operation lists from the Stack\'s `## Test locations`, never a guess from names.',
    'Open a test file only to write or check a finding\'s or a changed behavior\'s test.',
    // 24 Dec 2026 (review): "as before" pointed at an earlier Genesis no agent saw; the prompt says what to judge.
    'When the project declares no test locations, judge every test file too (whether it runs in the suite, its speed and its isolation), and say so in the report.',
  ]) assert.ok(prompt.includes(sentence), sentence);
  assert.doesNotMatch(prompt, /, as before,/u);
  assert.doesNotMatch(prompt.split('USER REQUEST')[0], /Tests stay fast|where their time goes|never per-test budgets|replays the migration history|share drifting data|cannot run in parallel|time limit raised to absorb/u);
  assert.match(prompt, /Report what makes requests slower than their work/u);
  const testPass = flat(await readFile(path.join(root, '.agents/skills/genesis-test-pass/SKILL.md'), 'utf8'));
  for (const owned of ['Nothing weakened.', 'every test file, read in full', 'The full migration history is one separate check.', 'Time limits from measured need.', 'Run files in parallel within the machine\'s test budget.']) {
    assert.ok(testPass.includes(owned), `the Test pass owns: ${owned}`);
  }
  assert.doesNotMatch(result.prompt, /Do not edit any file/u);
  assert.match(result.prompt, /"verificationEvidence": \{/u);
  assert.match(result.prompt, /"status": "unconfigured"/u);
  assert.match(result.prompt, /People can list notes\./u);
  assert.match(result.prompt, /warm query cache/u);
  assert.match(result.prompt, /an access check whose cost grows with stored\s+history/u);
  assert.match(result.prompt, /query count grows with its rows/u);
  assert.match(result.prompt, /Search\s+for reads whose rows are then filtered, found, sliced or tested in code,\s+pickers and lookups included, and for capped reads/u);
  assert.match(result.prompt, /a capped one also loses every match past the cap/u);
  assert.match(result.prompt, /Report\s+behavior a refactor dropped/u);
  assert.match(result.prompt, /declared constraints and protections that nothing enforces/u);
  assert.match(result.prompt, /Judge the structure, not only the change/u);
  // 24 Dec 2026 (review): read alone, this sentence started the declared checks without the person's OK.
  assert.match(result.prompt, /run the project's lint and focused checks and\s+read what they report \(the whole suite and the declared final checks only on\s+the person's OK\)/u);
  assert.match(result.prompt, /every table has one owner, whether every\s+query of a table goes through that owner/u);
  assert.match(result.prompt, /work over a whole population/u);
  assert.match(result.prompt, /matching section and outer limit of\s+`\.agents\/skills\/genesis-project\/references\/sanity-checks\.md`/u);
  assert.equal(await readFile(path.join(root, 'src/notes.js'), 'utf8'), 'export function listNotes() { return []; }\n');
});

test('start opens a new-project conversation in an empty repository that was never initialized', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-uninitialized-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);

  const result = await generatePrompt({ projectRoot: root, task: 'start', request: 'A notes page' });

  assert.equal(result.task, 'start');
  assert.match(result.prompt, /"projectKind": "new"/u);
  assert.match(result.prompt, /"initialized": false/u);
  assert.match(result.prompt, /run the Genesis `init` operation/u);
  assert.match(result.prompt, /"availableStackPieces"/u);
  await assert.rejects(access(path.join(root, 'genesis')), { code: 'ENOENT' });
});

// 24 Dec 2026 (review): the refusal named a "declaration" scope, itself refused; the scopes are file and selection.
test('source explanation guidance explains a file or a selection, and its refusal names the values it takes', () => {
  assert.match(genesis.sourceExplanationGuidance({ scope: 'selection' }), /^Explain this declaration:/mu);
  assert.match(genesis.sourceExplanationGuidance(), /^Explain the file as a unit:/mu);
  assert.match(genesis.sourceExplanationGuidance({ presentation: 'steps' }), /numbered steps/u);
  for (const options of [{ scope: 'declaration' }, { presentation: 'outline' }]) {
    assert.throws(() => genesis.sourceExplanationGuidance(options), {
      name: 'TypeError', message: 'Choose presentation description or steps, and scope file or selection.',
    }, JSON.stringify(options));
  }
});

// 24 Dec 2026 (review): the refusals of a prompt request had no test.
test('a prompt is refused for a task Genesis has no prompt for, naming the tasks', async (t) => {
  const root = await testProject(t, { stack: [] });
  await assert.rejects(generatePrompt({ projectRoot: root, task: 'polish' }), (error) => {
    assert.equal(error.code, 'PROMPT_TASK_INVALID');
    assert.match(error.message, /^Prompt task must be one of: .*\bwork\b.*\bsecurity-pass\b.*\bmaster-pass\b/u);
    return true;
  });
});

test('a prompt request of 64 KiB is taken, and one byte more is refused', async (t) => {
  const root = await testProject(t, { stack: [] });
  const limit = 64 * 1024;
  // Measured in UTF-8 bytes: a request of 64 KiB of text, its last character two bytes long.
  const atLimit = `${'a'.repeat(limit - 2)}é`;
  assert.equal(Buffer.byteLength(atLimit), limit);
  assert.equal((await generatePrompt({ projectRoot: root, task: 'work', request: atLimit })).status, 'ready');
  for (const request of [`${atLimit}b`, `${'a'.repeat(limit - 1)}é`]) {
    await assert.rejects(generatePrompt({ projectRoot: root, task: 'work', request }), { code: 'PROMPT_REQUEST_INVALID', message: 'Prompt request exceeds 64 KiB.' });
  }
});

test('a prompt\'s connected repositories are absolute roots, and anything else is refused', async (t) => {
  const root = await testProject(t, { stack: [] });
  const own = (await inspectPasses({ projectRoot: root })).passes[0];
  const request = own.runs.find(({ id }) => id === 'whole').request;
  for (const connectedRoots of [['connected/kit'], 'connected/kit', [42]]) {
    await assert.rejects(generatePrompt({ projectRoot: root, task: own.id, request, connectedRoots }), {
      name: 'TypeError', message: 'connectedRoots lists the absolute roots of the repositories the app is built from.',
    }, JSON.stringify(connectedRoots));
  }
});

test('an unknown prompt asset is refused by name, and every task\'s asset reads', async () => {
  await assert.rejects(readInstalledAsset('polish'), { name: 'TypeError', message: 'Unknown Genesis asset: polish.' });
  await assert.rejects(readInstalledAsset('toString'), { name: 'TypeError', message: 'Unknown Genesis asset: toString.' });
  for (const task of [...PASSES.map((pass) => pass.task), MASTER_PASS.task, 'work', 'start', 'pass-report']) {
    assert.ok((await readInstalledAsset(task)).trim().length > 0, task);
  }
});

test('source explanation review guidance checks an explanation against the current source and never edits', () => {
  const guidance = genesis.sourceExplanationReviewGuidance();
  assert.match(guidance, /^Review an optional informational source explanation against supplied current source evidence\.$/mu);
  assert.match(guidance, /claims no longer supported, missing effects or failure conditions, and inferred intent presented as fact/u);
  assert.match(guidance, /do not certify reuse from prose similarity/u);
  assert.match(guidance, /Recommend regeneration when evidence changed/u);
  assert.match(guidance, /^Do not edit source, create mandatory documentation, promote interpretations into Program or supply them as coding-agent context\.$/mu);
});

// 24 Dec 2026 (review): the subsystem map rules four prompts carry, and the Program skill modes three of them name,
// had no test; a mode a prompt names that the skill's Task boundaries do not list leaves the agent guessing.
test('the prompts that edit the explanation carry the subsystem map rules, and each names a mode the Program skill lists', async (t) => {
  const root = await testProject(t, {
    blueprint: 'People can list notes.',
    stack: ['vue'],
    files: { 'src/notes.js': 'export function listNotes() { return []; }\n' },
  });
  const flat = (text) => text.replace(/\s+/gu, ' ');
  const promptOf = async (task, request) => flat((await generatePrompt({ environment: {}, projectRoot: root, task, request })).prompt);
  for (const task of ['adopt', 'describe', 'program', 'work']) {
    const prompt = await promptOf(task, 'Keep the notes list.');
    for (const rule of [
      'Maintain `genesis/subsystems.md` in the same implementation turn when a change adds, removes, or changes a subsystem responsibility, Program membership, or data ownership/use.',
      'Declare each Program module exactly once; folders do not determine membership.',
      'If `genesis/subsystems.md` is missing, or is empty in an existing explained application, create it from the actual source, schema, and existing Program before implementation.',
      'Initialization can create the empty file, but only the agent authors its meaning.',
    ]) assert.ok(prompt.includes(rule), `${task}: ${rule}`);
  }
  const skill = flat(await readFile(path.join(root, '.agents/skills/genesis-program/SKILL.md'), 'utf8'));
  const boundaries = skill.slice(skill.indexOf('## Task boundaries'), skill.indexOf('## Subsystems'));
  for (const [task, mode, listed] of [
    ['describe', 'initial-description', 'initial description'],
    ['program', 'complete Program-refresh', 'complete Program refresh'],
    ['blueprint', 'Blueprint-only', 'Blueprint-only work'],
  ]) {
    assert.ok((await promptOf(task, 'Keep the notes list.')).includes(`Read and follow \`.agents/skills/genesis-program/SKILL.md\` completely, operating in ${mode} mode.`), task);
    assert.ok(boundaries.includes(listed), `the Program skill lists ${listed}`);
  }
});

// 24 Dec 2026 (review): the start prompt of a project that needs repair had no test.
test('start over a project that needs attention explains the issue, offers no seed and runs no verification', async (t) => {
  const root = await testProject(t, { files: { 'src/notes.js': 'export function listNotes() { return []; }\n' } });
  await rm(path.join(root, 'genesis/stack.md'));
  const result = await generatePrompt({ projectRoot: root, task: 'start', request: 'Carry on.' });
  assert.equal(result.status, 'ready');
  assert.equal(result.task, 'start');
  assert.deepEqual(result.verificationCommands, []);
  const opening = 'This existing Genesis project needs attention. Preserve source and history; never offer a seed. Explain the reported issue and the exact next action. Do not run application verification on startup.\n\n';
  assert.ok(result.prompt.startsWith(opening), result.prompt.slice(0, 300));
  assert.ok(result.prompt.endsWith('\n\nUSER REQUEST\nCarry on.\n'));
  const inspection = JSON.parse(result.prompt.slice(opening.length, result.prompt.indexOf('\n\nUSER REQUEST')));
  assert.equal(inspection.state, 'attention');
  assert.equal(inspection.templateEligible, false);
  assert.deepEqual(result.warnings, inspection.diagnostics);
});

// 24 Dec 2026 (review): the Test pass's rule that keeps the declared test locations, which the review and the host
// read, had no test.
test('the Test pass keeps the Stack\'s test locations matching its map of the tests', async () => {
  const skill = (await readFile(new URL('../skills/genesis-test-pass/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  assert.ok(skill.includes('Keep the Stack\'s `## Test locations` (in `genesis/stack.md`) matching this map: one entry per folder or file that holds tests, each `` - `test/` `` or `` - `path/to/file.test.js` ``, or `- Nothing.`. It is how the review and the host know which files are tests; the Genesis `inspect tests` operation lists them.'));
});

// 24 Dec 2026 (review): the Codex metadata of the review, Master pass, Program and project skills had no test; a pass's
// default prompt is its whole-app request, which the passes listing offers too.
test('the review, Master pass, Program and project skills install the Codex metadata that names and asks for them', async (t) => {
  const root = await testProject(t);
  const review = PASSES.find(({ task }) => task === 'review');
  for (const [name, displayName, description, defaultPrompt] of [
    ['genesis-review', 'Genesis review', 'Review the work and its tests against what the app should do', `Use $genesis-review to ${review.request}`],
    ['genesis-master-pass', 'Genesis Master pass', 'Run the passes one after another, testing and committing after each', `Use $genesis-master-pass to ${MASTER_PASS.request}`],
    ['genesis-program', 'Genesis Program', 'Explain product intent and public operations', 'Use $genesis-program to reconcile the Blueprint and subsystem Program with this codebase.'],
    ['genesis-project', 'Genesis Project', 'Work safely in a Genesis project', 'Use $genesis-project to make this change with the project Blueprint, Program, Stack, and verification context.'],
  ]) {
    assert.equal(
      await readFile(path.join(root, `.agents/skills/${name}/agents/openai.yaml`), 'utf8'),
      `interface:\n  display_name: "${displayName}"\n  short_description: "${description}"\n  default_prompt: "${defaultPrompt}"\n`,
      name,
    );
  }
});

// 24 Dec 2026 (review): README and the prompt integration doc called `deslop` and `review` non-pass tasks, though
// both are passes (PASSES). Each doc's task list names its pass tasks as passes, and the integration doc's tasks that
// are not passes are exactly PROMPT_TASKS without the passes' and the Master pass's.
test('the docs\' task lists name deslop and review as passes, and list exactly the tasks that are not', async () => {
  const passTasks = new Set([...PASSES.map(({ task }) => task), MASTER_PASS.task]);
  const integration = (await readFile(new URL('../docs/prompt-integration.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  const tasks = integration.slice(integration.indexOf('Tasks are '), integration.indexOf(', one per pass'));
  assert.ok(integration.includes('Tasks are ') && tasks.length > 0, 'the integration doc lists its tasks');
  assert.deepEqual([...tasks.matchAll(/`([a-z-]+)`/gu)].map(([, task]) => task).sort(),
    genesis.PROMPT_TASKS.filter((task) => !passTasks.has(task)).sort());
  const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
  const first = readme.indexOf('\n\n- `start` opens');
  const list = readme.slice(readme.lastIndexOf('\n\n', first - 1), readme.indexOf('\n\nPrompt generation is read-only.'));
  const intro = list.slice(0, list.indexOf('\n- `start` opens')).replace(/\s+/gu, ' ');
  assert.match(intro, /task types/u, 'README introduces its task list');
  const listed = [...list.matchAll(/^- `([a-z-]+)`/gmu)].map(([, task]) => task);
  assert.deepEqual(listed, ['start', 'adopt', 'work', 'deslop', 'program', 'blueprint', 'describe', 'review']);
  assert.doesNotMatch(intro, /non-pass/u);
  for (const task of listed.filter((name) => passTasks.has(name))) assert.ok(intro.includes(`\`${task}\``), `README names ${task} as a pass`);
});
