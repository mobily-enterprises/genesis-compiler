import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsPromises, { access, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

import { GENESIS_CONTRACTS, check, inspectEnvironment, inspectVerification, verify } from '../src/index.js';
import { GenesisError, cliDiagnosticText } from '../src/index/errors.js';
import { runCliInProcess, testProject, writeSubsystemMap } from './helpers.js';

test('verification records only exact successful code, Stack, and commands', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `test.js`'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const observed = [];
  const result = await verify({
    projectRoot: root,
    processRunner: async (command, args, options) => {
      observed.push({ command, args, cwd: options.cwd });
    },
  });
  assert.equal(result.status, 'passed');
  assert.deepEqual(observed, [{ command: 'node', args: ['test.js'], cwd: root }]);

  const evidence = JSON.parse(await readFile(path.join(root, '.genesis/verification.json'), 'utf8'));
  assert.deepEqual(evidence.commands, [{ label: 'focused', argv: ['node', 'test.js'] }]);
  assert.equal((await check({ projectRoot: root })).verification, 'current');

  const skill = path.join(root, '.agents/skills/genesis-deslop/SKILL.md');
  await writeFile(skill, `${await readFile(skill, 'utf8')}\nProject cleanup advice.\n`);
  assert.equal((await check({ projectRoot: root })).verification, 'current');

  await mkdir(path.join(root, 'genesis/stack'), { recursive: true });
  await writeFile(path.join(root, 'genesis/stack/nodejs.md'), `# Stack customization: nodejs

## Add

### Guidance

Project implementation advice.
`);
  assert.equal(
    (await check({ projectRoot: root })).verification,
    'current',
    'Stack Guidance is prose, not verification evidence',
  );

  await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n');
  assert.equal((await check({ projectRoot: root })).verification, 'stale');
});

// A host reads the declared checks to recognise one (a placement, a label), not to run them: one Stack read, the same
// commands and Stack identity verify records, and nothing run or written.
test('inspectVerification returns the declared Verification commands and the Stack identity, running nothing', async (t) => {
  const root = await testProject(t, {
    stack: [],
    commands: ['- Verify `tests`: `npm` `test`', '- Verify `browser`: `npx` `playwright` `test` `--project=chromium`'],
  });
  const inspection = await inspectVerification({ projectRoot: root });
  assert.deepEqual(inspection, {
    contract: GENESIS_CONTRACTS.verificationInspection,
    stackHash: (await inspectEnvironment({ projectRoot: root })).stackHash,
    commands: [
      { label: 'tests', argv: ['npm', 'test'] },
      { label: 'browser', argv: ['npx', 'playwright', 'test', '--project=chromium'] },
    ],
  });
  assert.equal(GENESIS_CONTRACTS.verificationInspection, 'genesis.verification-inspection.v1');
  assert.match(inspection.stackHash, /^sha256:[0-9a-f]{64}$/u);
  await assert.rejects(access(path.join(root, '.genesis/verification.json')), { code: 'ENOENT' });

  // The Stack's identity follows its Verification section, as verify's evidence does.
  const stackPath = path.join(root, 'genesis/stack.md');
  await writeFile(stackPath, (await readFile(stackPath, 'utf8')).replace(/\n- Verify `browser`:[^\n]*/u, ''));
  const changed = await inspectVerification({ projectRoot: root });
  assert.deepEqual(changed.commands, [{ label: 'tests', argv: ['npm', 'test'] }]);
  assert.notEqual(changed.stackHash, inspection.stackHash);
  assert.equal(changed.stackHash, (await inspectEnvironment({ projectRoot: root })).stackHash);

  const none = await testProject(t, { stack: [] });
  assert.deepEqual(await inspectVerification({ projectRoot: none }), {
    contract: GENESIS_CONTRACTS.verificationInspection,
    stackHash: (await inspectEnvironment({ projectRoot: none })).stackHash,
    commands: [],
  });
});

// A fake section that lasts at least `ms` by performance.now(), the clock verify times sections with. A timer of `ms`
// alone may not: Node counts timers on libuv's whole-millisecond loop clock, so delay(60) can resolve 59.1 ms after a
// performance.now() read just before it, which verify rightly reports as 59.
async function lastAtLeast(ms) {
  const until = performance.now() + ms;
  while (performance.now() < until) await delay(until - performance.now());
}

// Each declared section's wall time, as it passes and in the summary, so a slow section shows without a timer of its
// own; when one fails, the summary names it, its time and the times of those that passed.
test('verify reports each section\'s wall time as it passes and in its summary, and when one fails, which and after how long', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `lint`: `node` `lint.js`', '- Verify `node tests`: `node` `test.js`'],
  });
  const waits = { 'lint.js': 20, 'test.js': 60 };
  const messages = [];
  const passed = await verify({
    projectRoot: root,
    onEvent: (event) => { messages.push(event.message); },
    processRunner: (command, args) => lastAtLeast(waits[args[0]]),
  });
  assert.equal(passed.status, 'passed');
  assert.deepEqual(passed.commands.map(({ label, argv }) => ({ label, argv })), [
    { label: 'lint', argv: ['node', 'lint.js'] },
    { label: 'node tests', argv: ['node', 'test.js'] },
  ]);
  assert.ok(passed.commands[0].durationMs >= 20 && passed.commands[1].durationMs >= 60, JSON.stringify(passed.commands));
  assert.match(messages.join('\n'),
    /^Verifying: lint\.\nVerification passed: lint in \d+\.\d s\.\nVerifying: node tests\.\nVerification passed: node tests in \d+\.\d s\.$/u);
  assert.match(passed.summary, /^Passed 2 declared verification commands in \d+\.\d s: lint \d+\.\d s, node tests \d+\.\d s\.$/u);

  const failed = await verify({
    projectRoot: root,
    processRunner: async (command, args) => {
      await lastAtLeast(waits[args[0]]);
      if (args[0] === 'test.js') throw new GenesisError('VERIFICATION_FAILED', 'node test.js exited 1');
    },
  });
  assert.equal(failed.status, 'failed');
  assert.match(failed.summary, /^`node tests` failed after \d+\.\d s \(lint passed in \d+\.\d s\): node test\.js exited 1$/u);
  const first = await verify({
    projectRoot: root,
    processRunner: async () => { throw new GenesisError('VERIFICATION_FAILED', 'node lint.js exited 1'); },
  });
  assert.match(first.summary, /^`lint` failed after \d+\.\d s: node lint\.js exited 1$/u);
});

test('a section\'s wall time reads in seconds under a minute and in minutes and seconds past it', async () => {
  const { wallTime } = await import('../src/index/verification.js');
  assert.deepEqual([0, 49, 59_940, 60_000, 432_400, 3_600_000].map(wallTime),
    ['0.0 s', '0.0 s', '59.9 s', '1 min 0 s', '7 min 12 s', '60 min 0 s']);
});

// 24 Dec 2026 (test pass): nothing proved that each command runs bounded, by the 30-minute default or the caller's
// limit, nor that a progress observer that throws leaves the verification it watches to pass and record its evidence.
test('verify bounds each command by its time limit and ignores a progress observer that throws', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `test.js`'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const limits = [];
  const runner = async (_command, _args, options) => { limits.push([options.timeoutMs, options.code]); };
  const result = await verify({
    projectRoot: root,
    onEvent: () => { throw new Error('observer failed'); },
    processRunner: runner,
  });
  assert.deepEqual([result.status, result.diagnostics], ['passed', []]);
  assert.equal((await check({ projectRoot: root })).verification, 'current');
  await verify({ projectRoot: root, timeoutMs: 5_000, processRunner: runner });
  assert.deepEqual(limits, [[30 * 60 * 1_000, 'VERIFICATION_FAILED'], [5_000, 'VERIFICATION_FAILED']]);
});

// 24 Dec 2026 (test pass): a Stack that declares no Verification commands had no test of what verify answers.
test('verify with no declared commands is unconfigured, runs nothing and records nothing', async (t) => {
  const root = await testProject(t, { stack: [], files: { 'src/value.js': 'export const value = 1;\n' } });
  const ran = [];
  const result = await verify({ projectRoot: root, processRunner: async (command) => { ran.push(command); } });
  assert.deepEqual(
    [result.status, result.summary, result.commands, result.diagnostics, ran],
    ['unconfigured', 'The selected Stack declares no verification commands.', [], [], []],
  );
  await assert.rejects(access(path.join(root, '.genesis/verification.json')), { code: 'ENOENT' });
});

// 24 Dec 2026 (test pass): a failure after every section passed (here, recording the evidence) had no test; its
// summary is the error alone, never a section that did not fail.
test('a failure after every section passed names no section as failed', async (t) => {
  const root = await testProject(t, { commands: ['- Verify `focused`: `node` `test.js`'] });
  const genesis = path.join(root, '.genesis');
  const result = await verify({
    projectRoot: root,
    processRunner: async () => { await rm(genesis, { recursive: true, force: true }); await writeFile(genesis, 'not a folder\n'); },
  });
  assert.equal(result.status, 'failed');
  assert.deepEqual(result.commands, []);
  assert.doesNotMatch(result.summary, /focused|failed after/u);
  assert.equal(result.summary, result.diagnostics[0].message);
});

test('failed verification clears prior passing evidence', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `test.js`'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  await verify({ projectRoot: root, processRunner: async () => {} });
  const result = await verify({
    projectRoot: root,
    processRunner: async () => {
      throw new GenesisError('VERIFICATION_FAILED', 'focused check failed');
    },
  });
  assert.equal(result.status, 'failed');
  await assert.rejects(access(path.join(root, '.genesis/verification.json')));
});

const git = (root, ...args) => promisify(execFile)('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: root });

// The project files `operation` opens itself, outside Genesis's own files and Git's.
async function projectFilesOpened(root, operation) {
  const opened = new Set();
  const { open, readFile: read } = fsPromises;
  const record = (file) => {
    const relative = path.relative(root, path.resolve(String(file)));
    if (!relative.startsWith('..') && !/^(?:\.git|\.genesis|genesis|\.agents)(?:\/|$)/u.test(relative)) opened.add(relative);
  };
  fsPromises.open = function countedOpen(file, ...rest) { record(file); return open.call(this, file, ...rest); };
  fsPromises.readFile = function countedRead(file, ...rest) { record(file); return read.call(this, file, ...rest); };
  syncBuiltinESMExports();
  try {
    return { result: await operation(), opened: [...opened].sort() };
  } finally {
    fsPromises.open = open;
    fsPromises.readFile = read;
    syncBuiltinESMExports();
  }
}

test('checking verification evidence reads no file Git knows unchanged, so its work follows the changes, not the codebase, and staging or committing keeps it current', async (t) => {
  for (const count of [3, 300]) {
    const files = {};
    for (let index = 0; index < count; index += 1) files[`src/part${index}.js`] = `export const part${index} = ${index};\n`;
    const root = await realpath(await testProject(t, { commands: ['- Verify `focused`: `node` `test.js`'], files }));
    await git(root, 'add', '-A');
    await git(root, 'commit', '-qm', 'Start');
    await verify({ projectRoot: root, processRunner: async () => {} });
    const verification = async () => (await check({ projectRoot: root })).verification;
    const { result, opened } = await projectFilesOpened(root, verification);
    assert.equal(result, 'current');
    assert.deepEqual(opened.filter((file) => file.startsWith('src/')), [], `${count} files`);
    // The recorder sees the reads Genesis makes: a new file whose name holds a line break is read in this process to
    // be hashed, so an empty list above is no blind recorder's.
    if (count === 3 && process.platform !== 'win32') {
      const unusual = 'src/line\nbreak.js';
      await writeFile(path.join(root, unusual), 'export const unusual = 1;\n');
      const control = await projectFilesOpened(root, verification);
      assert.deepEqual([control.result, control.opened.filter((file) => file.startsWith('src/'))], ['stale', [unusual]]);
      await rm(path.join(root, unusual));
    }

    await writeFile(path.join(root, 'src/part0.js'), 'export const part0 = -1;\n');
    assert.equal(await verification(), 'stale');
    await git(root, 'add', '-A');
    assert.equal(await verification(), 'stale', 'staging a change does not verify it');
    await verify({ projectRoot: root, processRunner: async () => {} });
    await git(root, 'commit', '-qm', 'Change');
    assert.equal(await verification(), 'current', 'committing verified code keeps it verified');
    await writeFile(path.join(root, 'src/added.js'), 'export const added = true;\n');
    assert.equal(await verification(), 'stale', 'an untracked file is code');
    await rm(path.join(root, 'src/added.js'));
    assert.equal(await verification(), 'current');
  }
});

test('verification evidence an older Genesis recorded is stale, never malformed, until verification runs again', async (t) => {
  const root = await testProject(t, { commands: ['- Verify `focused`: `node` `test.js`'] });
  await verify({ projectRoot: root, processRunner: async () => {} });
  const location = path.join(root, '.genesis/verification.json');
  const evidence = JSON.parse(await readFile(location, 'utf8'));
  await writeFile(location, JSON.stringify({ ...evidence, schemaVersion: 1 }));
  assert.equal((await check({ projectRoot: root })).verification, 'stale');
  await verify({ projectRoot: root, processRunner: async () => {} });
  assert.equal((await check({ projectRoot: root })).verification, 'current');
});

test('verification applies Stack defaults beneath explicit environment values', async (t) => {
  const root = await testProject(t, {
    stack: ['jskit-mysql'],
    files: { 'package.json': '{}\n' },
  });
  const environment = {
    DB_HOST: '127.0.0.1',
    DB_PORT: '3306',
    DB_NAME: 'catalogue',
    DB_USER: 'root',
    DB_PASSWORD: '',
  };
  const observed = [];
  const result = await verify({
    environment,
    processRunner: async (_command, _args, options) => observed.push(options.env),
    projectRoot: root,
  });

  assert.equal(result.status, 'passed');
  assert.equal(observed[0].DB_CLIENT, 'mysql2');
  assert.equal(observed[0].DB_HOST, '127.0.0.1');

  // The Stack declares several verification commands; each one gets the same environment.
  const explicit = [];
  await verify({
    environment: { ...environment, DB_CLIENT: 'explicit' },
    processRunner: async (_command, _args, options) => explicit.push(options.env),
    projectRoot: root,
  });
  assert.ok(explicit.length > 0);
  assert.ok(explicit.every((env) => env.DB_CLIENT === 'explicit'));
});

test('check validates Program structure without claiming semantic currency', async (t) => {
  const root = await testProject(t, { files: { 'src/value.js': 'export const value = 1;\n' } });
  const missing = await check({ projectRoot: root });
  assert.equal(missing.program, 'missing');
  assert.equal(missing.status, 'attention');

  await mkdir(path.join(root, 'genesis/program/example'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/example/read-value.md'), `# Read value

Provides one public value.

## Sources

- Main: \`src/value.js\`

## Public contract

\`value\` is the exported value.

## Implementation map

- \`value\` — stores the exported value.
`);
  await writeSubsystemMap(root, [['example', ['genesis/program/example/read-value.md'], '.']]);
  const result = await check({ projectRoot: root });
  assert.equal(result.program, 'valid');
  assert.equal(Object.hasOwn(result, 'programCurrent'), false);
  assert.deepEqual(result.subsystems, ['example']);
});

test('Program groups public operations by conceptual subsystem without source-file correspondence', async (t) => {
  const root = await testProject(t, {
    files: {
      'src/notes.js': 'export function listNotes() { return []; }\nexport function getNote() {}\n',
      'src/storage.js': 'export function readRows() { return []; }\n',
    },
  });
  await mkdir(path.join(root, 'genesis/program/notes'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/notes/list-notes.md'), `# List notes

Lists persistent notes.

## Sources

- Main: \`src/notes.js\`
- \`src/storage.js\`

## Public contract

\`listNotes()\` returns the available notes.

## Implementation map

- \`readRows()\` — reads persisted rows.
`);
  await writeFile(path.join(root, 'genesis/program/notes/get-note.md'), `# Get note

Finds one note.

## Sources

- Main: \`src/notes.js\`

## Public contract

\`getNote()\` returns the selected note when it exists.
`);

  await writeSubsystemMap(root, [['notes', ['genesis/program/notes/list-notes.md', 'genesis/program/notes/get-note.md'], '.']]);

  const result = await check({ projectRoot: root });
  assert.equal(result.program, 'valid');
  assert.deepEqual(result.programFiles, [
    'genesis/program/notes/get-note.md',
    'genesis/program/notes/list-notes.md',
  ]);
  assert.deepEqual(result.subsystems, ['notes']);
  // As text, check lists the Program files and subsystems after the areas, then its guidance and its status.
  const text = await runCliInProcess(['check', '--project-root', root]);
  const tail = ['Program files:', '  - genesis/program/notes/get-note.md', '  - genesis/program/notes/list-notes.md', 'Subsystems:', '  - notes',
    ...result.diagnostics.map((item) => `${item.code}: ${cliDiagnosticText(item)}`), result.guidance, `Check: ${result.status}`, ''].join('\n');
  assert.ok(text.stdout.endsWith(`\nVerification: ${result.verification}\n${tail}`), text.stdout);
});

test('Program uses authored ownership rather than explanation folders and requires real source files', async (t) => {
  const root = await testProject(t, { files: { 'src/value.js': 'export const value = 1;\n' } });
  await mkdir(path.join(root, 'genesis/program'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/read-value.md'), `# Read value

## Sources

- Main: \`src/value.js\`

## Public contract

Returns the value.
  `);
  await writeSubsystemMap(root, [['example', ['genesis/program/read-value.md'], '.']]);
  const rootLevel = await check({ projectRoot: root });
  assert.equal(rootLevel.program, 'valid');
  assert.deepEqual(rootLevel.subsystems, ['example']);

  await rm(path.join(root, 'genesis/program/read-value.md'));
  await mkdir(path.join(root, 'genesis/program/example'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/example/value.js.md'), `# Read value

## Sources

- Main: \`src/value.js\`

## Public contract

Returns the value.
`);
  await writeSubsystemMap(root, [['example', [], '.']]);
  const languageNamed = await check({ projectRoot: root });
  assert.equal(languageNamed.program, 'invalid');
  assert.equal(languageNamed.diagnostics[0].code, 'PROGRAM_INVALID');

  await rm(path.join(root, 'genesis/program/example/value.js.md'));
  await mkdir(path.join(root, 'genesis/program/example'), { recursive: true });
  await writeFile(path.join(root, 'genesis/program/example/read-value.md'), `# Read value

## Sources

- Main: \`src/missing.js\`

## Public contract

  Returns the value.
`);
  await writeSubsystemMap(root, [['example', ['genesis/program/example/read-value.md'], '.']]);
  const missingSource = await check({ projectRoot: root });
  assert.equal(missingSource.program, 'invalid');
  assert.equal(missingSource.diagnostics[0].code, 'PROGRAM_SOURCE_MISSING');
});

test('check rejects malformed verification evidence instead of calling it stale', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `test.js`'],
  });
  await mkdir(path.join(root, '.genesis'), { recursive: true });
  await writeFile(path.join(root, '.genesis/verification.json'), JSON.stringify({
    schemaVersion: 1,
    codeHash: 'not-a-hash',
    stackHash: 'not-a-hash',
    commands: [null],
  }));
  const result = await check({ projectRoot: root });
  assert.equal(result.status, 'invalid');
  assert.equal(result.verification, 'invalid');
});

test('missing generic Stack resources are reported but are not model failures', async (t) => {
  const root = await testProject(t, { stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'] });
  const result = await check({ projectRoot: root, environment: {} });
  assert.equal(result.status, 'attention');
  assert.equal(result.resources, 'missing');
  assert.equal(result.diagnostics[0].code, 'STACK_RESOURCE_MISSING');
});

test('check reports every core declaration and opaque consumer extension', async (t) => {
  // Shell proposes no consumer-owned section (ecfb52d), so it has no extensions.
  const libraryRoot = await testProject(t, { stack: ['shell'] });
  const library = await check({ projectRoot: libraryRoot, environment: {} });
  assert.equal(library.environment, 'unconfigured');
  assert.equal(library.extensions, 'unconfigured');

  // Node proposes the opaque `Connected development` default (b023add), which
  // materializes as a project-owned consumer extension.
  const nodeRoot = await testProject(t, { stack: ['nodejs'] });
  const node = await check({ projectRoot: nodeRoot, environment: {} });
  assert.equal(node.environment, 'unconfigured');
  assert.equal(node.extensions, 'ready');

  const serviceRoot = await testProject(t, {
    environmentDefaults: ['- Default `APP_MODE`: `development`'],
    sections: [
      { name: 'Native build', lines: ['- Run: `cmake` `--build` `build`'] },
      { name: 'Native package publication', lines: ['- Run: `cmake` `--install` `build`'] },
    ],
  });
  const service = await check({ projectRoot: serviceRoot, environment: {} });
  assert.equal(service.environment, 'ready');
  assert.equal(service.extensions, 'ready');
});

// A command may run for minutes while another agent edits the worktree: evidence names only code the commands ran on.
test('code edited while verification runs is never recorded as verified', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `test.js`'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const result = await verify({
    projectRoot: root,
    processRunner: async () => { await writeFile(path.join(root, 'src/value.js'), 'export const value = 2;\n'); },
  });
  assert.equal(result.status, 'passed');
  assert.equal(result.evidence, undefined);
  assert.deepEqual(result.diagnostics.map(({ code }) => code), ['VERIFICATION_CODE_CHANGED']);
  await assert.rejects(access(path.join(root, '.genesis/verification.json')));
  assert.equal((await check({ projectRoot: root })).verification, 'missing');
});
