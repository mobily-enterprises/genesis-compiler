import assert from 'node:assert/strict';
import { ChildProcess, execFile } from 'node:child_process';
import fsPromises, { access, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { promisify } from 'node:util';

import * as genesis from '../src/index.js';
import { generatePrompt, inspectPasses, inspectPromptTasks, recordPassDone } from '../src/index.js';
import { readInstalledAsset } from '../src/index/assets.js';
import { masterSelection } from '../src/index/master-pass.js';
import { baseRequest, MASTER_PASS, PASSES } from '../src/index/passes.js';
import { stableJson } from '../src/index/utils.js';
import { initGitRepository, runCliInProcess, testProject, writeSubsystemMap } from './helpers.js';

const execFileAsync = promisify(execFile);
// Pass prompts name the agent's own pass command and every step, as they do with no host.
delete process.env.GENESIS_PASS_HOST;
delete process.env.GENESIS_PASS_COMMAND;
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
  assert.match(skill, /If ownership cannot\s+be established, clean only what is clearly yours/u);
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
  assert.doesNotMatch(skill, /follow-up finding|left unchanged|leave it\s+unchanged/u);
  assert.match(result.prompt, /each defect fixed apart from\s+the cleanups with its test, and what lies outside this scope\./u);
  assert.doesNotMatch(result.prompt, /left for follow-up/u);
  assert.match(skill, /With a `PASS RUN` section, commit as you go and record each fix as a\s+finding; without one, leave the changes uncommitted for review\./u);
  assert.match(skill, /Never amend or rewrite the selected commits/u);
  assert.match(skill, /Stack guidance enriches this contract/u);
  assert.match(skill, /prompt --task deslop/u);
  assert.match(skill, /holds `GENESIS CONTEXT` whose task is `deslop`/u);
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
  assert.match(skill, /holds `GENESIS CONTEXT` whose task is\s+`ui-pass`/u);
  assert.match(skill, /prompt --task ui-pass/u);
  assert.match(skill, /Behavior stays as it is/u);
  assert.match(skill, /A defect, missing behavior,\s+contract mismatch or test gap you notice within the scope is fixed as a\s+separate fix with its own test, reported as a fix\./u);
  assert.match(skill, /\*\*Fix at the owner\.\*\*[^*]*?under\s+"Outside\s+this\s+scope"/u);
  assert.doesNotMatch(skill, /follow-up finding|left\s+unchanged/u);
  assert.doesNotMatch(result.prompt, /left for\s+follow-up/u);
  assert.match(skill, /must-fix \(such as navigation\s+rules\) are fixed at every scope/u);
  assert.match(skill, /at the shared screenshot widths and themes the SCREENSHOTS section names/u);
  assert.match(skill, /\*\*Count what renders\.\*\* When you count or report what is left/u);
  assert.match(skill, /count what the screen draws, not the props or attributes/u);
  assert.match(skill, /\*\*Quote the rule\.\*\* Before saying a choice was kept or made because the\s+project's rules require it, quote the rule/u);
  assert.match(skill, /quote both, follow the one you recommend, and list the\s+choice under "Decisions taken"\./u);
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
    assert.match(skill, new RegExp(`holds \`GENESIS CONTEXT\` whose task is\\s+\`${task}\``, 'u'));
    assert.match(skill, new RegExp(`prompt --task ${task}`, 'u'));
    assert.match(skill, /`\.agents\/skills\/genesis-project\/references\/sanity-checks\.md`/u);
    // It fixes what it finds within its scope: nothing found is left for later, and what lies outside goes in one list.
    assert.doesNotMatch(skill, /follow-up finding|findings left unchanged|left unfixed|finding with a recommendation/u, task);
    assert.match(skill, /what lies\s+outside\s+this\s+scope/u, task);
    assert.doesNotMatch(composed.prompt, /left for\s+follow-up|left unfixed|findings left unchanged|hand those paths/u, task);
    // 28 Dec 2026 (review): the prompt's own Report paragraph repeated the skill's; PASS REPORT says what closes it.
    assert.match(composed.prompt, /End with two short lists: "Decisions taken", and "Later"/u, task);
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
  assert.match(quality, /a fix that needs one goes under "Outside this scope" with the\s+recommended answer\. A larger gap within the scope is fixed like any other\./u);
  assert.match(quality, /a slow or dropped connection\. Fix what breaks\.\n/u);
  const dataSkill = await readFile(path.join(bare, '.agents/skills/genesis-data-pass/SKILL.md'), 'utf8');
  assert.match(dataSkill, /\*\*Every constraint enforced, and each one tried\.\*\*/u);
  assert.match(dataSkill, /one that has run\s+anywhere is never edited/u);
  assert.match(dataSkill, /Add no speculative index/u);
  assert.match(dataSkill, /A fix that needs a missing feature goes under "Outside this\s+scope"\./u);
  const security = await readFile(path.join(bare, '.agents/skills/genesis-security-pass/SKILL.md'), 'utf8');
  for (const area of ['Authorization', 'Authentication and sessions', 'Input', 'Secrets', 'Production', 'Dependencies and outbound calls', 'Try each finding']) {
    assert.match(security, new RegExp(`^## ${area}$`, 'mu'));
  }
  assert.match(security, /\*\*Decide access first\.\*\*/u);
  assert.match(security, /never from an id, role or tenant the client sends/u);
  assert.match(security, /\*\*The first visitor cannot take it over\.\*\*/u);
  assert.match(security, /server-side request forgery/u);
  // 28 Dec 2026 (review): the test that sends the breaking input is written and seen failing before the fix.
  assert.match(security, /2\. Lock it in with a test that sends that input and expects the refusal, and\s+see it fail\.\s+3\. Fix it where the protection belongs/u);
  assert.match(security, /\*\*Never weaken a protection to make something pass\.\*\*/u);
  assert.match(security, /\*\*Report what it can't fix\.\*\*/u);
  // 28 Dec 2026 (review): what only the person can do goes in `later.md`; a product decision stays outside the scope.
  assert.match(security, /A secret to replace at its issuer and a hosting\s+setting go in `later\.md`, each with what it needs\. A product decision and a\s+vulnerable dependency with no fix go under "Outside this scope", each with\s+the recommended answer\./u);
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
  assert.match(ux, /A missing feature or a rule that makes a\s+task long goes under "Outside this scope" with the recommended answer\./u);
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
  assert.match(speed, /A slow outside service or a hosting limit goes\s+in `later\.md` with its numbers; a product decision goes under "Outside this\s+scope" with the recommended answer\./u);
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
    // Correctness: each behavior's test fails without it, seen by breaking the behavior by hand.
    'break the behavior by hand (revert the line, return the wrong value, drop the check), see which tests fail, and revert',
    '**No tests of mocks.**',
    '**Not mostly setup.**',
    // Isolation is shown by running, not by reading code.
    'one run of each part with outbound network refused',
    "never the shell's whole environment",
    // Speed, moved from the speed pass.
    '**Prepare once per run.**',
    '**Parallel within the test budget.**',
    '**Wait for events, not time.**',
    "Run each part once, whole, its files in parallel at the machine's real budget, on the host's test machine (and its browser runner for browser tests) where it has them, bounded by a time limit, its full output in a file.",
    'Never take a baseline from single-file runs or from a loaded machine.',
    '**Time limits from measured need,**',
    'A test that needs longer has a written exception with its measured time and reason.',
    '**Split the file or part that bounds the run**',
    // A part's script names no test folder, so a failed check reruns only what failed.
    '**A part runs only the files it is given.**',
    'one named file runs alone through the same script',
    'partial runs called partial',
    'Never raise a limit, add retries, or shrink data or coverage to get faster.',
    // The run fails on any failed part and names it, seen by failing one by hand.
    'exits non-zero when any fails, and names it',
    'make one part fail by hand, run the whole-run script with each part given one file, see it exit non-zero naming that part, and revert.',
    // The whole-suite rule: the pass's own measurement before and after is the pass, made only outside a Master pass.
    'This measurement before and after is part of the pass; during the work, run only focused checks.',
    'The whole runs before and after the fixes are this pass\'s own work, made only outside a Master pass: the one exception to a pass never running the whole suite.',
    'Inside a Master pass, make no whole run:',
    // Guidance and tooling.
    "Genesis's skill copies are ignored and regenerated with `genesis skills sync`",
    // The run is read for repeated work.
    'rank time by file and by parametrized test',
    "note each test's time before its first check",
    '**Variants repeat only what varies.**',
    '**Pay the cost before the first check once**',
    '**No installs, clones or builds per test.**',
    '**One pool across packages,**',
    '**Nothing runs twice**',
  ]) {
    assert.ok(flatTests.includes(phrase), phrase);
  }
  assert.doesNotMatch(tests, /vibe64-helper|jskit/iu, 'the Test pass skill is portable');
  const testPrompt = await generatePrompt({ projectRoot: jskit, task: 'test-pass' });
  assert.match(passSection(testPrompt.prompt, 'SELECTED STACK TEST PASS GUIDANCE'), /`V64_TEST_CONCURRENCY`/u);
  assert.match(testPrompt.prompt, /Never weaken a test to make it pass or to make it faster/u);
  assert.match(tests, /the\s+slowest\s+files\s+and\s+parametrized\s+tests,\s+the\s+minutes\s+repeated\s+across\s+variants\s+and\s+spent\s+before\s+tests'\s+first\s+checks,\s+the\s+test\s+counts/u);
  assert.match(speedPrompt.prompt, /Query counts, narrowing and indexes\s+follow the data pass's method; apply it to those paths\./u);
  assert.match(testPrompt.prompt, /Query counts follow the data pass's method/u);
});

// The passes that run only when a person names them: recommended on request alone, and left out of a Master pass that
// names no passes, in their Master order.
const ONLY_WHEN_NAMED = ['identity-pass', 'ui-masterclass-pass'];
// When a host suggests a person ask for the identity pass: it decides the app's look once.
const IDENTITY_HINT = 'only when a person asks for it by name: once a first working version exists, and again only for a rebrand or a big new area, named as its scope';
const flat = (text) => text.replace(/\s+/gu, ' ');
const PASS_RECORD = /PASS RECORD|passes done/u;
const git = (root, args) => execFileAsync('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
const commitAll = async (root, message) => {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '--allow-empty', '-m', message]);
  return (await git(root, ['rev-parse', 'HEAD'])).stdout.trim();
};

test('passes list each pass with its metadata and whether the selected Stack guides it', async (t) => {
  // The project's own source, which every pass run covers.
  const root = await testProject(t, { stack: ['jskit'], files: { 'src/main.js': 'export const answer = 42;\n' } });
  const listed = await inspectPasses({ projectRoot: root });
  assert.deepEqual(Object.keys(listed), ['contract', 'passes', 'master']);
  assert.equal(listed.contract, 'genesis.passes.v1');
  assert.deepEqual(listed.passes.map(({ id }) => id), ['deslop', 'ui-pass', 'identity-pass', 'quality-pass', 'data-pass', 'security-pass', 'ux-pass', 'speed-pass', 'review', 'test-pass', 'ui-masterclass-pass']);
  for (const pass of listed.passes) {
    assert.deepEqual(Object.keys(pass), ['id', 'title', 'description', 'recommend', 'request', 'skill', 'stackGuidance', 'screenshots', 'lastRun', 'notApplicable', 'runs']);
    // 21 Dec 2026: the passes that take screenshots say so, for the shared screenshot rules and a Master pass's group.
    assert.equal(pass.screenshots, ['quality-pass', 'ux-pass', 'identity-pass', 'ui-masterclass-pass', 'ui-pass'].includes(pass.id), pass.id);
    assert.equal(pass.skill, `genesis-${pass.id}`);
    // jskit guides every pass but the review, which needs no technology of its own.
    assert.equal(pass.stackGuidance, pass.id !== 'review');
    assert.equal(pass.lastRun, null);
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
    assert.match(prompt, /\nPASS REPORT\n/u, pass.id);
    assert.doesNotMatch(prompt, PASS_RECORD, pass.id);
    // 1.12.0: the request Genesis wrote before 1.10.63, with "deeply", is the task, not the pass.
    assert.doesNotMatch((await generatePrompt({ projectRoot: root, task: pass.id, request: pass.request.replace(/\.$/u, ' deeply.') })).prompt, /\nPASS RUN\n/u, pass.id);
    const skill = flat(await readFile(path.join(root, `.agents/skills/genesis-${pass.id}/SKILL.md`), 'utf8'));
    // Its skill offers no lighter run beside the pass.
    assert.doesNotMatch(skill, /deep run of this pass|Deep request|or a deep run\)|an uncommitted change that lands/u, pass.id);
    // Its skill names the whole-app request and leaves the procedure to PASS LEDGER, saying nothing of it itself.
    const flatSkill = skill.replace(/\s+/gu, ' ');
    assert.ok(flatSkill.includes(`\`${whole}\` for the whole app`), pass.id);
    assert.doesNotMatch(skill, /PASS RECORD|passes done|pass fix|break run|`break`|passes log|inspect run|step fixed|master-pass\.md|## Steps|base commit/u, pass.id);
    if (pass.id !== 'deslop') assert.ok(flatSkill.includes('Work through the scope as `PASS LEDGER` says; it holds the whole procedure.'), pass.id);
  }
  assert.doesNotMatch((await generatePrompt({ projectRoot: root, task: 'work' })).prompt, PASS_RECORD);
  // A bare Deslop or UI pass keeps the task's own default, the agent's own changes, and is not the pass.
  for (const [task, request] of [['deslop', 'Deslop your own changes for the current task.'], ['ui-pass', 'UI pass your own changes for the current task.']]) {
    const bare = await generatePrompt({ projectRoot: root, task });
    assert.equal(requestOf(bare.prompt), request);
    assert.doesNotMatch(bare.prompt, /\nPASS RUN\n|PASS RECORD|passes done/u, task);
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
  'PASS REPORT A pass report tells the person what was checked, so it never claims more than the run covered.',
  // 28 Dec 2026: a Test pass stalled on its questions. The owner: "go with the recommended answer, always."
  'A pass never stops to ask. When it has a choice, it takes its recommended option, lists it under "Decisions taken" in the report, and carries on; the person can overrule it afterwards.',
  // 28 Dec 2026 (owner): "Define 'later'. The user must be told as soon as the pass is over and be given the chance to
  // make a plan for it."
  'Anything deferred, a leftover or what you cannot do yourself (a secret, a payment, an action on the person\'s own computer), goes in `later.md` in Git\'s own directory (`git rev-parse --git-path genesis/later.md`), one line each, exactly: `- <what> — deferred because <why> — <file:line> (<pass> pass, <date>)`, the date as YYYY-MM-DD. It holds nothing up. Never defer silently.',
  // 29 Dec 2026 (owner): a pass fixes what is serious and lists the rest as leftovers.
  'A pass ends finished, with every fix-now finding within the scope fixed, and every leftover listed in the report and in `later.md`.',
  'A pass that runs out of room says what it has not covered yet and carries on in its next turn.',
  'explain every failure, and never call one pre-existing or environmental.',
  'Fix every fix-now finding within the scope. Only what lies outside it stays as it is: in a run over changes, what those changes neither touch nor cause; another repository; a setting only the person can change.',
  // 1.12.1 (owner): a pass finishes on its focused tests; the whole suite runs only when the person asks.
  'After the review, run lint and the tests covering what the pass changed in one run; once they pass, the pass finishes.',
  'Never run, offer or ask about the whole suite during a pass: it runs only when the person asks for it. The Test pass\'s own before and after whole runs are the one exception, and never inside a Master pass.',
  'The pass is recorded only by `genesis pass finish`; when the person asks for the whole suite, `genesis pass verify` runs it.',
  'State whether the whole Verification ran ("verified at <commit>") or the pass ran "focused tests only".',
  // 28 Dec 2026 (review): the report's opening was said twice, differently, in PASS LEDGER and PASS REPORT; it is one list.
  'Take the pass\'s state only from `genesis pass status`, never from the ledger files; its last line says what waits for the person.',
  'Open with the ending reached and the steps `genesis pass status` shows, the files read in full out of the ledger, every finding (fixed with its commit, a leftover, or not fixed with its reason), how the run was split across agents, and "Outside this scope".',
  'End with two short lists: "Decisions taken", and "Later", the lines this pass added to `later.md`, word for word, its leftovers among them (or "Later: none").',
  'Call a run "whole app" or "complete" only when every item of its scope was covered.',
];

test('every pass ends finished or with questions, fixes what it finds within its scope, lists what is outside it, and reports its method and coverage', async (t) => {
  const root = await testProject(t, { stack: [] });
  for (const pass of (await inspectPasses({ projectRoot: root })).passes) {
    // The pass's own run, the task's default request and a narrowed one alike.
    for (const request of [pass.request, undefined, `${pass.title} the Orders section`]) {
      const prompt = flat((await generatePrompt({ projectRoot: root, task: pass.id, request })).prompt);
      for (const sentence of PASS_REPORT) assert.ok(prompt.includes(sentence), `${pass.id}: ${request} lacks: ${sentence}`);
      assert.doesNotMatch(prompt, /Questions for the person|whether to run the whole suite|on their explicit OK/u, `${pass.id}: ${request}`);
    }
  }
  assert.doesNotMatch((await generatePrompt({ projectRoot: root, task: 'work' })).prompt, /PASS REPORT/u);
});

// 1.12.0: a pass reads, fixes, is reviewed and is saved; nothing proves, breaks or logs on the side. 1.12.1: no
// checkpoint, no queue verification and no final check: the whole Verification runs only when the person asks.
const REMOVED = /fix (?:add|check|dismiss)|--kind|--break|break (?:run|apply|status|revert)|deliberate break|break the product|step fixed|passes log|inspect run|Master ledger|## Steps|passes-added|deeply|--checkpoint|--verify|final check/iu;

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

test('every pass run reads its ledger, fixes with a test that fails first, records each finding, and is reviewed, tested and finished', async () => {
  for (const { pass, whole, prompt } of await wholeRuns()) {
    assert.match(prompt, new RegExp(`PASS RUN\n\nThis request is a ${pass.title} run over the whole app: the project's own source in every subsystem, whoever changed it and whenever, read file by file as PASS LEDGER says\\.`, 'u'));
    const ledger = flat(prompt.split('\nPASS LEDGER\n\n')[1].split('\nSCREENSHOTS\n')[0].split('\nPASS REPORT\n')[0]);
    const order = ['The run', 'Reading', 'Several agents', 'Fixing', 'Ending'].map((heading) => ledger.indexOf(` ${heading} - `));
    assert.ok(order.every((at, index) => at > 0 && (index === 0 || at > order[index - 1])), `${pass.id}: ${order}`);
    for (const sentence of [
      `start the run: \`genesis pass start ${pass.id} --whole\` for a run over the whole app, or \`genesis pass start ${pass.id} --since <commit>\` for a run since the commit PASS RUN names, with \`--request "${whole.request}"\`.`,
      `abandon any other with \`genesis pass abandon ${pass.id} --reason "<why>"\` and start again.`,
      'It is the only ledger: never keep another or edit the pass\'s state by hand.',
      'Read each ledger file in full, every line, as it is now, then tick it with `genesis pass tick <file>...`.',
      'Search never counts: grep, head, tail, a partial range, an outline, an index lookup or output cut short reads only part of a file.',
      'List the ranges again with `inspect changes --since <commit>` (with `--pass review` for the review) right before reading a file, and read them in the code as it is now.',
      // 28 Dec 2026 (review): a leave-out waits for the person and holds the read step, so the AI cannot skip reading.
      'Read every file on the ledger; `genesis pass add <file>...` puts one on it. A file you leave out with `genesis pass leave-out <file>... --reason "<why>"` waits for the person and holds the pass, so leave out only what truly is not the app\'s source.',
      'A tick is never undone: the run\'s own later commits are checked by its review. One reading never serves two passes: each reads under its own lens.',
      'Each helper writes its report, the files it read in full and what it found, to `<pass folder>/<helper>-report.md`, which you read.',
      'Fix each fix-now finding, committing as you go, in small commits whose messages say what changed and why. Stage only this run\'s changes.',
      'For each behaviour fix, write a test that fails first, see it fail, then fix.',
      'Record each finding when it is done, with exactly one of: `genesis pass finding "<what and why>" --commit <sha>`, fixed in that commit, or `genesis pass finding "<what>" --reason "<why not fixed>"`.',
      'each ticked only with evidence someone else can check (a test by file and name, a kept measurement, a commit, or a command and what it showed).',
      'Once every ledger file is ticked or left out, run `genesis pass review`. It prints the Review and Deslop prompts over the run\'s whole diff: do both as part of this run, never as runs of their own, commit and record their fixes as findings, then run `genesis pass step reviewed --through <HEAD>`.',
      'Then run lint and the tests covering the pass\'s changes, in one run, and once they pass, `genesis pass finish`. Never run, offer or ask about the whole suite during a pass: the person asks for it, and then it is `genesis pass verify`.',
      '`genesis pass finish` records the pass in a commit of its own and starts the queue\'s next pass.',
      'Report as PASS REPORT says.',
    ]) assert.ok(ledger.includes(sentence), `${pass.id} lacks: ${sentence}`);
    assert.doesNotMatch(prompt, REMOVED, pass.id);
  }
});

// 29 Dec 2026 (owner), replacing 12 Dec's "every finding fixed": a pass fixes what is serious and lists the rest as
// leftovers in its report and in `later.md`, which its next run reads first. The line is stated once, in PASS LEDGER,
// and each pass skill gives examples of both sides so the passes judge alike.
test('a pass fixes its fix-now findings, lists each leftover in later.md, and its next run reads its own lines first', async () => {
  const runs = await wholeRuns();
  for (const { pass, prompt, skill } of runs) {
    const ledger = flat(prompt.split('\nPASS LEDGER\n\n')[1].split('\nSCREENSHOTS\n')[0].split('\nPASS REPORT\n')[0]);
    for (const sentence of [
      'Each finding is fix-now or a leftover. Fix-now: correctness, security, data loss or integrity, access, a crash or hang, or anything a person using the software would hit or notice. Leftover: minor wording, naming, style or small polish.',
      'Record a leftover, never drop it: in the report, and as a line of `later.md` in the form PASS REPORT gives, its `<why>` beginning "leftover:", and with `genesis pass finding "<what>" --reason "leftover: <why>"`.',
      'Before reading the ledger, read this pass\'s own lines of `later.md`, those tagged `(<pass> pass, <date>)` with its name: fix those within the scope, and keep the rest. A later run or the person may fix a leftover.',
    ]) assert.ok(ledger.includes(sentence), `${pass.id} lacks: ${sentence}`);
    assert.ok(ledger.indexOf('read this pass\'s own lines of `later.md`') < ledger.indexOf('Read each ledger file in full'), pass.id);
    assert.doesNotMatch(flat(prompt), /everything found within the scope fixed|every finding (?:must be )?fixed/u, pass.id);
    // Each skill shows both sides of the line, under one heading.
    const section = skill.split(/\n## Fix now or leftover\n/u)[1]?.split(/\n## /u)[0] ?? '';
    assert.ok((section.match(/^- Fix now: /gmu) ?? []).length >= 1, `${pass.id}: a fix-now example`);
    assert.ok((section.match(/^- Leftover: /gmu) ?? []).length >= 1, `${pass.id}: a leftover example`);
  }
  const master = flat(await readFile(path.join(runs[0].root, '.agents/skills/genesis-master-pass/SKILL.md'), 'utf8'));
  assert.ok(master.includes('Each pass fixes its fix-now findings and lists its leftovers, as `PASS LEDGER` says.'));
  // The review refuses a serious finding put off as a leftover.
  const review = flat(await readFile(new URL('../prompts/pass-review.txt', import.meta.url), 'utf8'));
  assert.ok(review.includes('a fix-now finding recorded as a leftover;'), 'PASS REVIEW');
});

// 2026-11-30: a UI masterclass pass's skill kept its plan in a file in Git's own directory while its host said every
// plan is the one the person sees. 19 Dec 2026: a Master pass kept its helpers' files in a shared /tmp a restart wiped.
// A pass's checklist is its file in Git's own directory, and everything it keeps stays in the folder beside it.
test('a pass\'s checklist is its own file, and its working files stay in Git\'s own directory', async () => {
  const runs = await wholeRuns();
  for (const { pass, prompt } of runs) {
    const ledger = flat(prompt.split('\nPASS LEDGER\n\n')[1]);
    assert.match(ledger, new RegExp(`^This run's checklist is the file \`[^\`]+/\\.git/genesis/passes/${pass.id}\\.md\`\\. Everything the run or its helper agents write and read again stays in the folder \`[^\`]+/\\.git/genesis/passes/${pass.id}\`, which every helper's brief names: never \`/tmp\`, \`\\$TMPDIR\` or another folder\\.`, 'u'), pass.id);
    assert.ok(!ledger.includes('{passCommand}') && !ledger.includes('{pass}'), pass.id);
  }
  const skill = async (name) => flat(await readFile(path.join(runs[0].root, `.agents/skills/genesis-${name}/SKILL.md`), 'utf8'));
  const masterclass = await skill('ui-masterclass-pass');
  assert.ok(masterclass.includes('This pass\'s checklist is the file `git rev-parse --git-path genesis/passes/ui-masterclass-pass.md` names, outside the project\'s tracked files, with no second copy in a host\'s plan.'));
  assert.ok(masterclass.includes('Its working files always stay in the folder `git rev-parse --git-path genesis/passes/ui-masterclass-pass` names, never in the repository\'s tracked files: the rubric, the briefs, every expert\'s output and the screenshots.'));
  assert.doesNotMatch(masterclass, /Keep the plan in the file|in the plan file|the plan's path/u);
});

// 24 Dec 2026 (review): the Speed pass asked about a whole run of the suite once per wait; each wait runs only the
// checks the Stack guidance names; the whole suite runs only when the person asks.
test('the Speed pass runs no whole run of the suite per wait', async () => {
  const skill = (await readFile(new URL('../skills/genesis-speed-pass/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  const perWait = skill.slice(skill.indexOf('For each wait:'), skill.indexOf('## Boundaries'));
  assert.doesNotMatch(perWait, /whole run of the suite/u);
  assert.ok(perWait.includes('5. Run the checks the Stack guidance names.'));
});

test('a pass run is over the whole app or the changes since a commit in HEAD\'s history, and the diff since a base is read without a ledger', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  const base = await commitAll(root, 'Where the work started');
  await writeFile(path.join(root, 'notes.js'), 'export const notes = [];\n');
  await commitAll(root, 'The work');
  const promptFor = async (task, request) => (await generatePrompt({ projectRoot: root, task, request })).prompt;

  // The pass request, alone or after a host's framing, is its run over the whole app.
  for (const request of ['Deslop the whole app.', '[Host role: Senior.]\nPerform Deslop directly.\n\nDeslop the whole app.']) {
    assert.match(await promptFor('deslop', request), /PASS RUN\n\nThis request is a Deslop run over the whole app/u, request);
  }
  // Any other wording is the task, never a pass run.
  for (const request of [undefined, 'Deslop the last commit', 'Deslop your own changes for the current task.', 'Deslop the whole app',
    'Deslop the whole app deeply.', `Deslop deeply: the changes since commit ${base}, judged against the whole app.`,
    'Please do not Deslop the whole app.']) {
    assert.doesNotMatch(await promptFor('deslop', request), /\nPASS RUN\n|\nPASS LEDGER\n/u, String(request));
  }

  // The changes since any commit in HEAD's history, named in full or short, are read range by range.
  const short = (await git(root, ['rev-parse', '--short', base])).stdout.trim();
  for (const commit of [base, short]) {
    const request = `Security pass: the changes since commit ${commit}, judged against the whole app.`;
    const prompt = await promptFor('security-pass', request);
    assert.ok(prompt.includes(`PASS RUN\n\nThis request is a Security pass run over the changes since commit ${commit}, judged against the whole app and read range by range as PASS LEDGER says: the ranges the Genesis \`inspect changes --since ${commit}\` operation lists, each read with its context, or the whole app where it reports the fallback.`), commit);
    assert.ok(flat(prompt).includes(`--request "${request}"\``), `${commit}: its run starts with its request word for word`);
    assert.doesNotMatch(prompt, PASS_RECORD, commit);
  }
  // 24 Dec 2026 (review): the review's ranges leave out the declared test files, so its run names `--pass review`.
  assert.ok((await promptFor('review', `Review: the changes since commit ${base}, judged against the whole app.`))
    .includes(`the ranges the Genesis \`inspect changes --since ${base} --pass review\` operation lists`));

  // The diff since a base, which `pass review` asks the review and Deslop of a run's own changes for, has no ledger.
  // Only they take it: any other pass reads every file of its ledger.
  assert.doesNotMatch(await promptFor('identity-pass', baseRequest(PASSES.find(({ task }) => task === 'identity-pass')).replace('{base}', base)), /\nPASS RUN\n/u);
  for (const task of ['review', 'deslop']) {
    const pass = PASSES.find((entry) => entry.task === task);
    const prompt = await promptFor(task, baseRequest(pass).replace('{base}', base));
    assert.ok(prompt.includes(`PASS RUN\n\nThis request is a ${pass.title} run over the changes since commit ${base}, judged against the whole app. Start from \`git diff ${base}\` and the files it touches`), task);
    assert.ok(flat(prompt).includes('fix what they need wherever the fix lands; what those changes neither touch nor cause is outside this scope.'), task);
    assert.match(prompt, /\nPASS REPORT\n/u, task);
    assert.doesNotMatch(prompt, /\nPASS LEDGER\n/u, task);
  }
  // A project with no subsystem map has nothing to narrow: a run over changes carries its Program as the whole app's.
  const wholeProgram = promptContext(await promptFor('security-pass', 'Security pass the whole app.')).program;
  assert.deepEqual(promptContext(await promptFor('security-pass', `Security pass: the changes since commit ${base}, judged against the whole app.`)).program, wholeProgram);

  // A commit that is not one of this repository's is refused, and so is one outside HEAD's history for a run since it,
  // whose ranges `inspect changes --since` cannot list. A base off HEAD's history still has a diff.
  const side = (await git(root, ['commit-tree', `${base}^{tree}`, '-p', base, '-m', 'Another branch'])).stdout.trim();
  for (const [request, commit] of [
    ['Security pass: the changes since commit 0000000, judged against the whole app.', '0000000'],
    [`Security pass: the changes since commit ${side}, judged against the whole app.`, side],
  ]) {
    await assert.rejects(promptFor('security-pass', request), (error) => {
      assert.equal(error.code, 'PASS_REQUEST_INVALID');
      assert.equal(error.message, `The Security pass cannot start from "${commit}": name a commit in HEAD's history by its hash.`);
      return true;
    }, request);
  }
  await assert.rejects(promptFor('review', 'Review: the changes since base commit HEAD~1, judged against the whole app.'), { code: 'PASS_REQUEST_INVALID' });
  assert.match(await promptFor('review', `Review: the changes since base commit ${side}, judged against the whole app.`), /\nPASS RUN\n/u);
  // The listing offers no run over a base.
  assert.doesNotMatch(JSON.stringify(await inspectPasses({ projectRoot: root })), /base commit|\{base\}/u);
});

test('a pass recorded at a commit offers its run since then, which its prompt reads range by range', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  const started = await commitAll(root, 'A project');
  const deslop = async () => (await inspectPasses({ projectRoot: root })).passes.find(({ id }) => id === 'deslop');
  assert.deepEqual((await deslop()).runs.map(({ id }) => id), ['whole']);
  await recordPassDone({ projectRoot: root, passes: ['deslop'], at: started, now: new Date('2026-03-01T10:20:30Z') });
  await commitAll(root, 'Deslop the whole app');
  await commitAll(root, 'A change');
  await commitAll(root, 'Another change');
  const since = (await deslop()).runs[1];
  const { commit } = since;
  assert.ok(commit.length >= 7 && started.startsWith(commit), `${commit} is the short id of ${started}`);
  assert.deepEqual(since, {
    id: 'since-last',
    label: `Since last completed (${commit}, 3 commits)`,
    request: `Deslop: the changes since commit ${commit}, judged against the whole app.`,
    commit,
    commitsSince: 3,
  });
  assert.match((await generatePrompt({ projectRoot: root, task: 'deslop', request: since.request })).prompt,
    new RegExp(`PASS RUN\n\nThis request is a Deslop run over the changes since commit ${commit}, judged against the whole app and read range by range`, 'u'));
});

test('the listing gives each pass\'s last run from genesis/passes.json and refuses a record it cannot read', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  const head = await commitAll(root, 'A project');
  const recordPath = path.join(root, 'genesis/passes.json');
  await writeFile(recordPath, stableJson({
    'data-pass': { commit: head, lastRun: '2026-04-05T06:07:08Z' },
    deslop: { commit: head, lastRun: '2026-03-02T08:00:00Z' },
  }));
  const lastRuns = Object.fromEntries((await inspectPasses({ projectRoot: root })).passes.map(({ id, lastRun }) => [id, lastRun]));
  assert.deepEqual(lastRuns, {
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
  for (const source of ['not json', '[]', '{"deslop": {"commit": "yesterday", "lastRun": "2026-12-01T08:00:00Z"}}']) {
    await writeFile(recordPath, source);
    await assert.rejects(inspectPasses({ projectRoot: root }), { code: 'PASS_RECORD_INVALID' }, source);
  }
  // An entry without a commit is a record of another shape: every entry names its commit.
  await writeFile(recordPath, '{"deslop": "2026-12-01T08:00:00Z"}');
  await assert.rejects(inspectPasses({ projectRoot: root }), { code: 'PASS_RECORD_INVALID' });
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
  assert.ok(sincePrompt.includes(`the ranges the Genesis \`inspect changes --since ${await shortOf(saved)} --pass review\` operation lists`));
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
  const small = await promptFor('review', `Review: the changes since base commit ${base}, judged against the whole app.`);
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
  const wider = await promptFor('review', `Review: the changes since base commit ${base}, judged against the whole app.`);
  assert.match(wider.program.scope, /touch 2 of 4 subsystems and 1 of 3 Program modules/u);
  assert.equal(subsystemsOf(wider.program).billing.description, 'Owns billing.');
  assert.deepEqual(modulesOf(wider.program)['genesis/program/billing/charge.md'], { path: 'genesis/program/billing/charge.md', subsystem: 'billing' });
  // A changed Program file touches its module, and the run since the commit is scoped the same way.
  await writeFile(path.join(root, 'genesis/program/accounts/sign-in.md'), (await readFile(path.join(root, 'genesis/program/accounts/sign-in.md'), 'utf8')).replace('Runs sign-in.', 'Signs a person in.'));
  await commitAll(root, 'Explain sign-in');
  const deep = await promptFor('security-pass', `Security pass: the changes since commit ${base}, judged against the whole app.`);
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

// The Master pass runs the passes in one fixed order whatever order a request names them in.
// 21 Dec 2026: the speed pass runs before the quality pass, so the passes that take screenshots sit together.
const MASTER_ORDER = ['review', 'test-pass', 'security-pass', 'data-pass', 'speed-pass', 'quality-pass', 'ux-pass', 'identity-pass', 'ui-masterclass-pass', 'ui-pass', 'deslop'];
// The passes a Master pass that names none runs: every pass but those that run only when named.
const MASTER_UNNAMED = MASTER_ORDER.filter((id) => !ONLY_WHEN_NAMED.includes(id));
const masterOf = async (root) => (await inspectPasses({ projectRoot: root })).master;
const masterPrompt = async (root, request) => (await generatePrompt({ projectRoot: root, task: 'master-pass', request })).prompt;
// The `MASTER PASS` section's numbered passes: each pass's title and id.
const masterList = (prompt) => [...prompt.matchAll(/^\d+\. ([^()\n]+) \(([a-z-]+)\)$/gmu)].map(([, title, task]) => ({ title, task }));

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
test('the identity pass runs only when a person names it: never scheduled, and in a Master pass only when named, in its place', async (t) => {
  const root = await testProject(t, { stack: [] });
  const listing = await inspectPasses({ projectRoot: root });
  const identity = listing.passes.find(({ id }) => id === 'identity-pass');
  // A host offers it for a person to ask for: once a first working version exists, then for a rebrand or a big new area.
  assert.deepEqual(identity.recommend, { when: 'on-request', hint: IDENTITY_HINT });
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
  // Named, by title, id or without "pass", it runs in its place in the order.
  const selected = listing.master.runs[0].selectedRequest;
  for (const name of ['Visual identity', 'identity-pass', 'identity']) {
    const prompt = await masterPrompt(root, selected.replace('{passes}', `deslop, ${name}, security`));
    assert.deepEqual(masterList(prompt), [
      { title: 'Security pass', task: 'security-pass' },
      { title: 'Visual identity', task: 'identity-pass' },
      { title: 'Deslop', task: 'deslop' },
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

// 24 Dec 2026 (review, the owner's answer to question 5): `genesis prompt` takes `--connected-root <absolute path>`,
// repeatable, and the MASTER PASS section gives them to each pass's prompt command.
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

  // The Master pass gives them to each pass's prompt command, so each pass's own run covers them too; without them, none.
  const request = (await masterOf(root)).runs[0].request;
  const both = (await generatePrompt({ projectRoot: root, task: 'master-pass', request, connectedRoots: [kit, theme] })).prompt;
  assert.ok(both.includes(`Add \`--connected-root ${kit} --connected-root ${theme}\` to each pass's prompt command.`), both);
  assert.doesNotMatch(await masterPrompt(root, request), /--connected-root/u);
  const master = await cli('--task', 'master-pass', request, '--connected-root', kit);
  assert.equal(master.code, 0, master.stderr);
  assert.ok(master.stdout.includes(`Add \`--connected-root ${kit}\` to each pass's prompt command.`), master.stdout);
});

test('the passes listing offers the Master pass with the passes it runs in its order, and its runs', async (t) => {
  const root = await testProject(t, { stack: [] });
  const master = await masterOf(root);
  assert.deepEqual(Object.keys(master), ['id', 'title', 'description', 'request', 'skill', 'lastRun', 'lastPasses', 'passes', 'notApplicable', 'onlyWhenNamed', 'runs']);
  assert.equal(master.id, 'master-pass');
  assert.equal(master.title, 'Master pass');
  // 24 Dec 2026 (review): it said it runs every pass, though without names it leaves out those that run only when named.
  assert.equal(master.description, 'Runs every pass, one after another, but those that run only when named, or the passes you choose, committing each; each finishes once lint and the tests covering its changes pass.');
  assert.equal(master.request, 'Master pass the whole app.');
  assert.equal(master.skill, 'genesis-master-pass');
  assert.equal(master.lastRun, null);
  assert.equal(master.lastPasses, null);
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

// 1.12.0: a Master pass is the queue. Its prompt lists the passes in the Master order and the two commands that run
// them; each pass's own prompt, which `queue next` and each `finish` give, says how that pass works.
test('a Master pass queues the selected passes in the Master order, each its own run, and never copies the PASS LEDGER guidance', async (t) => {
  const root = await testProject(t, { stack: [] });
  const listing = await inspectPasses({ projectRoot: root });
  const byId = Object.fromEntries(listing.passes.map((pass) => [pass.id, pass]));
  // No request, or the whole run's request, runs every pass but those that run only when named.
  for (const request of [undefined, 'Master pass the whole app.', '[Host role: Senior.]\n\nMaster pass the whole app.']) {
    const prompt = await masterPrompt(root, request);
    const text = flat(prompt);
    assert.match(prompt, /MASTER PASS\n\nThis request is a Master pass over the whole app\. It runs these passes one after another, in this order:\n\n1\. Review \(review\)\n/u);
    assert.deepEqual(masterList(prompt), MASTER_UNNAMED.map((id) => ({ title: byId[id].title, task: id })));
    assert.ok(prompt.includes(`Queue them and start the first:\n\n\`genesis pass queue add ${MASTER_UNNAMED.join(' ')} --whole\`\n\`genesis pass queue next\``), String(request));
    for (const sentence of [
      ...PASS_REPORT,
      'No pass stops to ask, as PASS REPORT says.',
      '`genesis pass queue next` and each `genesis pass finish` start the next pass and give the command for its prompt: run it and follow that prompt in full.',
      'Each pass finishes once its review is done and lint and the tests covering its changes pass. No pass runs, offers or asks about the whole suite; it runs only when the person asks, through `genesis pass verify`.',
      'The last pass\'s finish records the Master pass.',
      'No pass deletes screenshots of the current commit; the Master pass deletes every screenshot at its end with `shots prune --all`.',
      'End with one combined report, as the skill\'s "Report" section says.',
    ]) assert.ok(text.includes(sentence), `${request} lacks: ${sentence}`);
    assert.doesNotMatch(prompt, PASS_RECORD);
    assert.doesNotMatch(prompt, REMOVED);
    // It adds the sequence only: each pass's PASS RUN and PASS LEDGER come from that pass's own prompt.
    assert.doesNotMatch(prompt, /PASS LEDGER|PASS RUN|Commit your own work as you go/u);
  }
  // Named passes run in the Master order, whatever order and form they were named in, and a changed order is told.
  const named = await masterPrompt(root, 'Master pass (deslop, Security, data pass and UX) the whole app.');
  assert.deepEqual(masterList(named).map(({ task }) => task), ['security-pass', 'data-pass', 'ux-pass', 'deslop']);
  assert.ok(named.includes('`genesis pass queue add security-pass data-pass ux-pass deslop --whole`'));
  assert.ok(flat(named).includes('The request named them in another order (Deslop, Security pass, Data pass, User experience pass); list the order above under "Decisions taken".'));
  assert.doesNotMatch(await masterPrompt(root, 'Master pass (review, security, deslop) the whole app.'), /in another order/u);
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

test('a recorded Master pass offers a run since it, which queues each pass since its own last run', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n.genesis/\n');
  const started = await commitAll(root, 'A project');
  await recordPassDone({ projectRoot: root, passes: ['deslop', 'security-pass'], master: true, at: started, now: new Date('2026-03-01T12:00:00Z') });
  let master = await masterOf(root);
  assert.equal(master.lastRun, '2026-03-01T12:00:00Z');
  assert.deepEqual(master.lastPasses, ['security-pass', 'deslop']);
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
  const { commit } = since;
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
  // Each pass runs over the changes since its own last completed run, or over the whole app when it has none.
  const prompt = await masterPrompt(root, since.request);
  assert.ok(flat(prompt).includes(`This request is a Master pass over the changes since commit ${commit}, its last completed run, judged against the whole app: each pass runs over the changes since its own last completed run, or over the whole app when it has none.`));
  assert.ok(prompt.includes(`\`genesis pass queue add ${MASTER_UNNAMED.join(' ')} --since-last\``));
  const chosen = await masterPrompt(root, since.selectedRequest.replace('{passes}', 'data'));
  assert.deepEqual(masterList(chosen).map(({ task }) => task), ['data-pass']);
  assert.ok(chosen.includes('`genesis pass queue add data-pass --since-last`'));
});

// 24 Dec 2026 (review): the Master skill never said how to run named passes over the changes since the last Master
// pass, so one half of such a request was dropped; the listing's `selectedRequest` is that request.
test('the Master pass skill runs named passes over the changes since the last Master pass with selectedRequest', async () => {
  const skill = (await readFile(new URL('../skills/genesis-master-pass/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  assert.ok(skill.includes('For named passes over those changes, pass that run\'s `selectedRequest` with `{passes}` replaced by their names, separated by commas.'));
});

// 23 Dec 2026: whole runs of the suite inside a Master pass, the Test pass's measurement among them, took longer than
// the passes and told nothing new. 1.12.1 (owner): no pass runs it; it runs only when the person asks.
test('inside a Master pass no pass starts a whole run of the suite', async (t) => {
  const root = await testProject(t, { stack: [] });
  const read = async (name) => flat(await readFile(path.join(root, `.agents/skills/genesis-${name}/SKILL.md`), 'utf8'));
  const master = await read('master-pass');
  for (const sentence of [
    'After its review, each pass runs lint and the tests covering its changes, then finishes. No pass runs, offers or asks about the whole suite, not even the Test pass\'s measurement: the whole Verification runs only when the person asks, through the Genesis `pass verify` operation.',
  ]) assert.ok(master.includes(sentence), sentence);
  const rule = 'The Test pass\'s own before and after whole runs are the one exception, and never inside a Master pass.';
  assert.ok(flat(await masterPrompt(root, (await masterOf(root)).runs[0].request)).includes(rule), 'MASTER PASS');
  assert.ok(flat((await generatePrompt({ projectRoot: root, task: 'test-pass', request: 'Test pass the whole app.' })).prompt).includes(rule), 'PASS REPORT');
  // 28 Dec 2026 (review): the final run is `pass verify`, which refuses on any failure, so no item waits for it.
  assert.ok((await read('test-pass')).includes('Inside a Master pass, make no whole run: work from the suite\'s last whole run where one is kept, and measure each change with focused runs of the files it touches, before and after.'), 'test pass');
});

// 24 Dec 2026: with no catch-ups every pass starts from the commit the one before it handed over at, so the current
// commit's screenshots stay until the Master pass ends.
test('a Master pass with screenshot passes keeps the current commit\'s screenshots until its end', async (t) => {
  const root = await testProject(t, { stack: [] });
  const every = flat(await masterPrompt(root, 'Master pass the whole app.'));
  assert.ok(every.includes('No pass deletes screenshots of the current commit; the Master pass deletes every screenshot at its end with `shots prune --all`.'));
  assert.doesNotMatch(every, /run as one group|catch-up (round|run)/u);
  assert.doesNotMatch(await masterPrompt(root, 'Master pass (quality, data) the whole app.'), /run as one group/u);
  const skill = flat(await readFile(path.join(root, '.agents/skills/genesis-master-pass/SKILL.md'), 'utf8'));
  assert.ok(skill.includes('No pass deletes screenshots of the current commit; at the end, delete them all with the Genesis `shots prune --all` operation.'));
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
      '`shots take --pass <id> -- <camera command>` takes every screen of the list at every width and theme at the current commit, with nothing uncommitted, three at once (`--parallel <n>`).',
    'The camera must refuse to take a picture of a sign-in page, failing instead',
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

test('the Master pass commits each pass before the next starts and gives each pass\'s parts to several agents where the host can', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = await readFile(path.join(root, '.agents/skills/genesis-master-pass/SKILL.md'), 'utf8');
  // 26 Dec 2026: the passes run from Genesis's queue, each starting the next with its own `pass finish`.
  assert.match(skill, /the Genesis `pass queue add <passes> \(--whole \| --since-last\)`\s+operation, then start the first with `pass queue next`\./u);
  assert.doesNotMatch(skill, /PASS RECORD|passes done|Master ledger|## Steps|passes log|break/u);
  // No pass runs the whole suite: the whole Verification runs only when the person asks.
  assert.match(skill, /each pass runs lint and the tests covering its changes, then\s+finishes\. No pass runs, offers or asks about the whole suite, not even the\s+Test pass's measurement: the whole Verification runs only when the person\s+asks, through the Genesis `pass verify` operation\./u);
  assert.doesNotMatch(skill, /checkpoint|--verify|final check/u);
  // During a pass the AI never stops to ask: it takes its recommended option and lists it under "Decisions taken".
  assert.match(skill, /Never stop to ask\./u);
  assert.match(skill, /goes in `later\.md`, in the one line form `PASS REPORT` gives, and holds\s+nothing up/u);
  assert.doesNotMatch(skill, /person's OK|stop and ask|questions for the person/u);
  assert.match(skill, /The passes run one at a time, each from\s+the tree the last one committed\./u);
  assert.match(skill, /Never leave out\s+or shorten a pass because it is long or slow\./u);
  // One combined report.
  assert.match(skill, /One\s+combined\s+report:\s+the\s+passes\s+run\s+and\s+left\s+out,\s+and\s+how\s+the\s+work\s+was\s+split\s+across\s+agents\./u);
  assert.match(skill, /A\s+pass\s+that\s+changes\s+behaviour\s+on\s+purpose\s+says\s+plainly\s+what\s+now\s+behaves\s+differently;\s+one\s+that\s+keeps\s+behaviour,\s+such\s+as\s+Deslop,\s+says\s+so\./u);
  assert.match(skill, /one "Outside this scope" list; it ends with "Decisions taken" and\s+"Later", each pass's `later\.md` lines\./u);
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

test('this release lists every prompt task', () => {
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
  // 24 Dec 2026 (review): the review prompt never named its own skill, which holds its pass ledger lens.
  assert.ok(result.prompt.startsWith('Read and follow `.agents/skills/genesis-review/SKILL.md` completely.'));
  // 28 Dec 2026: the owner's standing order, "go with the recommended answer, always".
  assert.match(result.prompt, /Where intent is unclear, take the recommended reading\s+and list it under "Decisions taken"\./u);
  assert.match(result.prompt, /recorded verification in both\s+directions/u);
  // It fixes each fix-now finding within the scope: each defect's failing test first, seen to fail, then the fix.
  // 29 Dec 2026 (owner): the rest are leftovers, listed in the report and in `later.md`.
  assert.match(result.prompt, /Fix each fix-now finding within the scope, as the skill's "Fix now or\s+leftover" shows the line: for each defect, first write or update the\s+test that fails because of it and see it fail, then fix the code until it\s+passes, and correct explanation that misleads\./u);
  assert.match(result.prompt, /List each leftover in the report\s+and in `later\.md`\./u);
  assert.match(result.prompt, /the tests run and\s+written, and the fix for each fix-now finding\./u);
  assert.match(result.prompt, /Fix missing, stale, or conflicting associations\./u);
  assert.doesNotMatch(result.prompt, /Edit only tests|smallest sensible correction|without editing them|when that is not possible, report/u);
  const skill = await readFile(path.join(root, '.agents/skills/genesis-review/SKILL.md'), 'utf8');
  const flat = (text) => text.replace(/\s+/gu, ' ');
  // 28 Dec 2026 (review): the prompt says once that each defect's test fails first; the skill adds only the protection
  // that already held, and records findings as PASS LEDGER says rather than naming a command.
  assert.match(skill, /A missing test for a protection that already holds is seen failing by\s+breaking the code by hand, then reverting it\. Record each finding as\s+`PASS LEDGER` says\./u);
  assert.doesNotMatch(skill, /genesis pass finding/u);
  const reviewSkill = flat(skill);
  assert.ok(reviewSkill.includes('Judge the work against what the software should do, and the tests of the behavior it changes against the work; the Test pass judges the suite itself.'));
  assert.ok(reviewSkill.includes('The ledger leaves out the project\'s test files, as the project declares them: the files the Genesis `inspect tests` operation lists from the Stack\'s `## Test locations`, never a guess from names. A test file is opened only to write or check a finding\'s or a changed behavior\'s test, or a test the diff changes. When the project declares no test locations, the ledger keeps them and the report says so.'));
  assert.doesNotMatch(reviewSkill, /every test file: whether it runs in the whole suite/u);
  assert.match(skill, /fixing each defect after its failing test\. Use when/u);
  assert.doesNotMatch(skill, /edits only tests|writes only tests|writing only tests|left unchanged|or the missing test written or\s+reported/u);
  assert.match(result.prompt, /Run the focused tests relevant to the change; a failure is a finding\. The\s+whole suite runs only when the person asks, as PASS REPORT says\. Report\s+what actually ran and anything not verified/u);
  assert.match(result.prompt, /Write\s+the missing ones as part of this review/u);
  // 17 Dec 2026: Review judges the code and the changed behavior's tests; the Test pass alone judges the suite, so a
  // project no longer pays for its tests twice. Review keeps one narrow guard, read from the change's own diff, since
  // it runs after every plan and the Test pass only when asked; it knows the tests from what the project declares.
  const prompt = flat(result.prompt);
  for (const sentence of [
    'the suite itself (its speed, cost, isolation and every test file) belongs to the Test pass:',
    'A change that deletes, skips or loosens a test, or raises a time limit, is a finding, reported like a product defect: read it from the change\'s own diff, never by judging the rest of the suite.',
    'Know which files are tests from what the project declares: the files the Genesis `inspect tests` operation lists from the Stack\'s `## Test locations`, never a guess from names.',
    'Open a test file only to write or check a finding\'s or a changed behavior\'s test, or a test the diff changes.',
    // 24 Dec 2026 (review): "as before" pointed at an earlier Genesis no agent saw; the prompt says what to judge.
    'When the project declares no test locations, judge every test file too (whether it runs in the suite, its speed and its isolation), and say so in the report.',
  ]) assert.ok(prompt.includes(sentence), sentence);
  assert.doesNotMatch(prompt, /, as before,/u);
  assert.doesNotMatch(prompt.split('USER REQUEST')[0], /Tests stay fast|where their time goes|never per-test budgets|replays the migration history|share drifting data|cannot run in parallel|time limit raised to absorb/u);
  assert.match(prompt, /Report what makes requests slower than their work/u);
  const testPass = flat(await readFile(path.join(root, '.agents/skills/genesis-test-pass/SKILL.md'), 'utf8'));
  for (const owned of ['Nothing weakened.', 'what every test file shows', 'Migration history is one separate check.', 'Time limits from measured need,', 'Parallel within the test budget.']) {
    assert.ok(testPass.includes(owned), `the Test pass owns: ${owned}`);
  }
  assert.doesNotMatch(result.prompt, /Do not edit any file/u);
  assert.match(result.prompt, /"verificationEvidence": \{/u);
  assert.match(result.prompt, /"status": "unconfigured"/u);
  assert.match(result.prompt, /People can list notes\./u);
  assert.match(result.prompt, /warm query cache/u);
  assert.match(prompt, /an access check whose cost grows with stored\s+history/u);
  assert.match(prompt, /query count grows with its rows/u);
  assert.match(prompt, /Search for reads whose rows are then filtered, found, sliced or tested in code, pickers and lookups included, and for capped reads/u);
  assert.match(prompt, /a capped one also loses every match past the cap/u);
  assert.match(prompt, /Report behavior a refactor dropped/u);
  assert.match(prompt, /declared constraints and protections that nothing enforces/u);
  assert.match(prompt, /Judge the structure, not only the change/u);
  // 24 Dec 2026 (review): read alone, this sentence started the whole suite mid-review. 28 Dec 2026: the focused tests
  // bullet above says once when the whole suite runs, so this one names only lint and focused checks.
  assert.ok(prompt.includes('run the project\'s lint and focused checks and read what they report; ask whether'));
  assert.match(prompt, /every table has one owner, whether every query of a table goes through that owner/u);
  assert.match(prompt, /work over a whole population/u);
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
