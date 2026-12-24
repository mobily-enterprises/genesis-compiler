import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { asDiagnostic, cliDiagnosticText, diagnosticText } from '../src/index/errors.js';
import { initGitRepository, runCliInProcess, testProject, writeSubsystemMap } from './helpers.js';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));

// Each command keeps one real binary run in this file; repeated runs use the CLI's own runCli in process.
async function succeeds(args, options) {
  const result = await runCliInProcess(args, options);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

test('CLI exposes prompt generation and deterministic project operations', async () => {
  const { stdout } = await exec(process.execPath, [cli, '--help']);
  // Each command's own usage line: a word such as "check" or "context" also appears all through the help's prose.
  for (const command of ['init', 'adopt', 'codex install', 'collaboration set', 'engineering set', 'stack add', 'passes done', 'context', 'index', 'migrate', 'inspect', 'prompt', 'verify', 'check']) {
    assert.match(stdout, new RegExp(`^ +genesis ${command.replace(' ', ' +')}\\b`, 'mu'), command);
  }
  assert.match(stdout, /never starts or manages an AI agent/u);
  assert.match(stdout, /start\|adopt\|work\|deslop/u);
  assert.match(stdout, /blueprint\|describe\|review/u);
});

test('CLI help shows how to customize a selected Stack component, naming every field the parser takes', async () => {
  const {
    STACK_CUSTOMIZATION_FIELD_NAMES,
    parseStackPieceCustomizationSource,
  } = await import('../src/index/stack-piece.js');
  const { stdout } = await succeeds(['stack', '--help']);
  const section = stdout.split('\nProject customization:\n')[1]?.split('\n\n')[0];
  assert.ok(section, stdout);
  assert.ok(section.split('\n').every((line) => line.length <= 80), section);
  const text = section.replace(/\s+/gu, ' ');
  for (const expected of [
    'genesis/stack/<id>.md',
    '# Stack customization: <id>',
    '## Override replaces the installed text of each field below it',
    '## Add appends to the installed or overridden text',
    '### <field>',
    'genesis prompt --task ui-pass for UI pass',
    'genesis context <path...>',
    'genesis check',
  ]) assert.ok(text.includes(expected), `${expected}\n${section}`);
  const fields = text.match(/ Fields: (.+?)\. /u)?.[1].split(', ');
  assert.deepEqual(fields, STACK_CUSTOMIZATION_FIELD_NAMES);
  for (const field of ['Description', 'Guidance', 'Post-change', 'UI pass', 'Review']) assert.ok(fields.includes(field), field);
  for (const field of fields) {
    const customization = parseStackPieceCustomizationSource(
      `# Stack customization: jskit\n\n## Override\n\n### ${field}\n\nProject text.\n`,
      { expectedId: 'jskit' },
    );
    assert.deepEqual(Object.values(customization.override), ['Project text.'], field);
  }
});

test('CLI help states the Program module form that every Program refusal points to', async () => {
  const { stdout } = await succeeds(['--help']);
  const section = stdout.split('\nProgram modules:\n')[1]?.split('\n\n')[0];
  assert.ok(section, stdout);
  assert.ok(section.split('\n').every((line) => line.length <= 80), section);
  const text = section.replace(/\s+/gu, ' ');
  for (const expected of [
    'genesis/program/',
    '## Sources',
    '- Main: `path/to/source`',
    '- `path/to/source`',
    '## Public contract',
    '## Implementation map',
    'a project file path alone in backticks, with nothing after it',
    'genesis check',
  ]) assert.ok(text.includes(expected), `${expected}\n${section}`);
});

test('CLI Deslop defaults to the agent task and preserves explicit commit requests', async (t) => {
  const root = await testProject(t, { stack: [] });
  for (const [operands, expected] of [
    [[], 'Deslop your own changes for the current task.'],
    [['Deslop', 'the', 'last', 'commit'], 'Deslop the last commit'],
    [['Deslop a1b2c3d..d4e5f6a'], 'Deslop a1b2c3d..d4e5f6a'],
  ]) {
    const { stdout } = await succeeds([
      'prompt', '--task', 'deslop', '--project-root', root, '--json', ...operands,
    ]);
    const result = JSON.parse(stdout);
    assert.equal(result.status, 'ready');
    assert.equal(result.prompt.split('USER REQUEST\n\n')[1].split('\n\nGENESIS CONTEXT')[0], expected);
  }
});

test('CLI inspects and updates the collaboration approach', async (t) => {
  const root = await testProject(t);
  const shown = await succeeds(['collaboration', 'show', '--project-root', root, '--json']);
  const unset = await succeeds(['collaboration', 'show', '--project-root', root]);
  const selected = await exec(process.execPath, [
    cli,
    'collaboration',
    'set',
    'direct',
    'balanced',
    'expert',
    'conclusions',
    'normal',
    'Be candid.',
    '--project-root',
    root,
    '--json',
  ]);

  const chosen = await succeeds(['collaboration', 'show', '--project-root', root]);
  const incomplete = await runCliInProcess(['collaboration', 'set', 'direct', 'balanced', 'expert', 'conclusions', '--project-root', root]);
  assert.equal(incomplete.code, 1);
  assert.match(incomplete.stderr, /CLI_COLLABORATION_VALUES_REQUIRED/u);

  assert.equal(JSON.parse(shown.stdout).tone, 'encouraging');
  assert.equal(JSON.parse(shown.stdout).longChecks, null);
  assert.match(unset.stdout, /^Long checks: unset \(conservative until chosen\)$/mu);
  assert.match(chosen.stdout, /^Long checks: normal$/mu);
  assert.equal(JSON.parse(selected.stdout).tone, 'direct');
  assert.equal(JSON.parse(selected.stdout).longChecks, 'normal');
  assert.match(
    await readFile(path.join(root, 'genesis/collaboration.md'), 'utf8'),
    /## Project requirements\n\nBe candid\./u,
  );
  // As text: every choice, then the project requirements; a set adds the changed files and its status.
  assert.equal(chosen.stdout, 'Tone: direct\nResponse length: balanced\nAssumed experience: expert\nExplanation style: conclusions\n'
    + 'Long checks: normal\nProject requirements:\nBe candid.\n');
  const changed = await succeeds(['collaboration', 'set', 'direct', 'balanced', 'expert', 'conclusions', 'normal', 'Be brief.', '--project-root', root]);
  assert.match(changed.stdout, /^Tone: direct\n[^]*\nProject requirements:\nBe brief\.\nChanged files:\n {2}- genesis\/collaboration\.md\ncollaboration: updated\n$/u);
});

test('CLI lists, explains, and selects engineering profiles', async (t) => {
  const root = await testProject(t);
  const listed = await succeeds(['engineering', 'list', '--json']);
  const shown = await succeeds(['engineering', 'show', 'high-assurance.v1']);
  const selected = await exec(process.execPath, [
    cli, 'engineering', 'set', 'durable.v1', '--project-root', root, '--json',
  ]);

  assert.deepEqual(JSON.parse(listed.stdout).profiles.map(({ id }) => id), [
    'focused.v1',
    'durable.v1',
    'high-assurance.v1',
  ]);
  assert.match(shown.stdout, /Universal complexity gate/u);
  assert.match(shown.stdout, /threat model/u);
  assert.equal(JSON.parse(selected.stdout).profile.id, 'durable.v1');
  assert.match(await readFile(path.join(root, 'genesis/engineering.md'), 'utf8'), /durable\.v1/u);
  // As text: list gives each profile on its line; show a profile's name, id and description; set adds the changed
  // files and its status; show of the project's own ends with its status.
  const profiles = JSON.parse(listed.stdout).profiles;
  assert.equal((await succeeds(['engineering', 'list'])).stdout,
    profiles.map(({ id, name, description }) => `${id}: ${name} — ${description}\n`).join(''));
  const assurance = profiles.find(({ id }) => id === 'high-assurance.v1');
  assert.ok(shown.stdout.startsWith(`${assurance.name} (high-assurance.v1)\n${assurance.description}\n\n`), shown.stdout);
  const focused = profiles.find(({ id }) => id === 'focused.v1');
  const set = await succeeds(['engineering', 'set', 'focused.v1', '--project-root', root]);
  assert.ok(set.stdout.startsWith(`${focused.name} (focused.v1)\n${focused.description}\n`), set.stdout);
  assert.ok(set.stdout.endsWith('\nChanged files:\n  - genesis/engineering.md\nengineering: updated\n'), set.stdout);
  const own = await succeeds(['engineering', 'show', '--project-root', root]);
  const ownStatus = JSON.parse((await succeeds(['engineering', 'show', '--project-root', root, '--json'])).stdout).status;
  assert.ok(own.stdout.endsWith(`\nEngineering approach: ${ownStatus}\n`), own.stdout);
});

test('CLI lists the passes as text and as one JSON result', async (t) => {
  const root = await testProject(t, { stack: ['jskit'] });
  const listed = JSON.parse((await succeeds(['inspect', 'passes', '--project-root', root, '--json'])).stdout);
  assert.equal(listed.inspection, 'passes');
  assert.equal(listed.contract, 'genesis.passes.v1');
  assert.deepEqual(listed.passes.map(({ id }) => id), ['deslop', 'ui-pass', 'identity-pass', 'quality-pass', 'data-pass', 'security-pass', 'ux-pass', 'speed-pass', 'review', 'test-pass', 'ui-masterclass-pass']);
  assert.deepEqual(listed.passes.map(({ lastRun }) => lastRun), [null, null, null, null, null, null, null, null, null, null, null]);
  const text = (await succeeds(['inspect', 'passes', '--project-root', root])).stdout;
  assert.match(text, /^identity-pass: Visual identity — Gives the app a look of its own/mu);
  assert.match(text, /^ {2}recommended only when a person asks for it by name: once a first working version exists, and again only for a rebrand or a big new area, named as its scope; Stack guidance: yes; last run: never$/mu);
  assert.match(text, /^security-pass: Security pass — Makes the app refuse what it should/mu);
  assert.match(text, /^ux-pass: User experience pass — Makes the main things people do short and clear/mu);
  assert.match(text, /^speed-pass: Speed pass — Makes the app fast/mu);
  assert.match(text, /^test-pass: Test pass — Makes the test suite prove what the app does, quickly/mu);
  // The identity and UI masterclass passes say they run only when asked for by name, and the Master pass names them apart.
  assert.match(text, /^ui-masterclass-pass: UI masterclass pass — Rebuilds the whole app's UI and UX/mu);
  assert.match(text, /^ {2}recommended only when a person asks for it by name: it is rare, long and costly; Stack guidance: yes; last run: never$/mu);
  assert.equal(listed.master.id, 'master-pass');
  assert.match(text, /^master-pass: Master pass — Runs every pass, one after another/mu);
  assert.doesNotMatch(text, /deep/iu);
  assert.match(text, /^ {2}runs, in order: review, test-pass, security-pass, data-pass, speed-pass, quality-pass, ux-pass, ui-pass, deslop; only when named: identity-pass, ui-masterclass-pass; last run: never$/mu);

  const recorded = JSON.parse((await succeeds(['passes', 'done', 'quality-pass', '--project-root', root, '--json'])).stdout);
  assert.deepEqual(recorded.recorded, ['quality-pass']);
  assert.match(recorded.lastRun, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/u);
  // Without --at the entry holds its time, and counts from the commit that will carry it.
  assert.equal(recorded.commit, null);
  assert.deepEqual(recorded.changedFiles, ['genesis/passes.json']);
  const after = JSON.parse((await succeeds(['inspect', 'passes', '--project-root', root, '--json'])).stdout);
  assert.equal(after.passes.find(({ id }) => id === 'quality-pass').lastRun, recorded.lastRun);
  assert.match((await succeeds(['passes', 'done', 'data-pass', '--project-root', root])).stdout, /^data-pass: recorded \S+Z in genesis\/passes\.json; it counts from the commit that carries it$/mu);
  // The Master pass records the passes it ran with it, in its order, and each of them.
  assert.match(
    (await succeeds(['passes', 'done', 'master-pass', 'deslop', 'security-pass', '--project-root', root])).stdout,
    /^master-pass, security-pass, deslop: recorded \S+Z in genesis\/passes\.json, genesis\/passes-added\.json; it counts from the commit that carries it$/mu,
  );
  // With --at, a pass counts from that commit of HEAD's history.
  await exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', 'commit', '-q', '--allow-empty', '-m', 'A project'], { cwd: root });
  assert.match(
    (await succeeds(['passes', 'done', 'data-pass', '--at', 'HEAD', '--project-root', root])).stdout,
    /^data-pass: recorded \S+Z at [0-9a-f]{40} in genesis\/passes\.json$/mu,
  );
  const notCommit = await runCliInProcess(['passes', 'done', 'data-pass', '--at', '0000000', '--project-root', root]);
  assert.equal(notCommit.code, 1);
  assert.match(notCommit.stderr, /^PASS_RECORD_COMMIT_INVALID: "0000000" is not a commit in HEAD's history/mu);
  for (const option of [['--at', 'HEAD'], ['--commit'], ['--request', 'Deslop the whole app deeply.']]) {
    const elsewhere = await runCliInProcess(['inspect', 'passes', ...option, '--project-root', root]);
    assert.equal(elsewhere.code, 1, option[0]);
    assert.match(elsewhere.stderr, /CLI_OPTION_NOT_APPLICABLE: Options --at, --commit and --request apply only to passes done\./u, option[0]);
  }
  // A record that is a bare time is named in the listing, with its fix.
  await writeFile(path.join(root, 'genesis/passes-added.json'), '{ "review": "2026-12-12T02:55:20Z" }\n');
  assert.match(
    (await succeeds(['inspect', 'passes', '--project-root', root])).stdout,
    /^PASS_RECORD_OLD: The pass record holds a bare time for review, .* genesis passes done review --at <commit>\./mu,
  );
  const master = await runCliInProcess(['passes', 'done', 'master-pass', 'deslop', 'deslop', '--project-root', root]);
  assert.equal(master.code, 1);
  assert.match(master.stderr, /^PASS_RECORD_PASSES_INVALID: /mu);
  for (const args of [['passes'], ['passes', 'done'], ['passes', 'list'], ['passes', 'list', 'deslop']]) {
    const refused = await runCliInProcess([...args, '--project-root', root]);
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /CLI_PASSES_ACTION_REQUIRED/u);
  }
  const unknown = await runCliInProcess(['passes', 'done', 'work', '--project-root', root]);
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /^PASS_UNKNOWN: "work" is not a pass/mu);
});

test('CLI exposes opaque Stack sections without executing consumer-owned behavior', async (t) => {
  // One section's command would leave a trace if anything ran it.
  const traces = await mkdtemp(path.join(os.tmpdir(), 'genesis-section-trace-'));
  t.after(() => rm(traces, { recursive: true, force: true }));
  const trace = path.join(traces, 'ran.txt');
  const root = await testProject(t, {
    environmentDefaults: ['- Default `CATALOG_DRIVER`: `native`'],
    sections: [
      { name: 'Compiler contract', lines: ['- Invoke: `cmake` `--build` `build`'] },
      { name: 'Runner contract', lines: ['- Invoke: `build/catalog-server`'] },
      { name: 'Publisher contract', lines: [`- Invoke: \`node\` \`-e\` \`require('fs').writeFileSync(${JSON.stringify(trace)}, '')\``] },
    ],
  });

  const environment = await exec(process.execPath, [
    cli, 'inspect', 'environment', '--project-root', root, '--json',
  ]);
  assert.equal(JSON.parse(environment.stdout).status, 'ready');
  assert.match(environment.stdout, /CATALOG_DRIVER/u);
  for (const [name, evidence] of [
    ['Compiler contract', 'cmake'],
    ['Runner contract', 'catalog-server'],
    ['Publisher contract', 'writeFileSync'],
  ]) {
    const section = await succeeds(['inspect', 'section', name, '--project-root', root, '--json']);
    const parsedSection = JSON.parse(section.stdout);
    assert.equal(parsedSection.inspection, 'section');
    assert.equal(parsedSection.status, 'ready');
    assert.match(parsedSection.content, new RegExp(evidence, 'u'));
    // As text: its status, the components, where it is, and its content.
    assert.equal(typeof parsedSection.source, 'string', name);
    assert.equal((await succeeds(['inspect', 'section', name, '--project-root', root])).stdout,
      ['Section: ready', 'Components:', ...parsedSection.components.map((component) => `  - ${component}`),
        `Source: ${parsedSection.source}`, parsedSection.content, ''].join('\n'), name);
  }
  await assert.rejects(readFile(trace, 'utf8'), { code: 'ENOENT' });
});

test('CLI lists a project-recorded Stack catalog without host flags', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'] });
  const { stdout } = await exec(process.execPath, [
    cli, 'stack', 'list', '--project-root', root, '--json',
  ]);
  const result = JSON.parse(stdout);

  assert.equal(result.status, 'ok');
  assert.equal(result.pieces.length, 39);
  assert.equal(result.pieces.some(({ id }) => id === 'cpp'), true);
  assert.equal(result.pieces.some(({ id }) => id === 'jskit'), true);
  assert.equal(result.pieces.some(({ id }) => id === 'java'), true);
});

test('naked CLI bootstraps an installed first-party catalog without exposing package flags', async (t) => {
  const root = await testProject(t, { stack: [], stackPackages: [] });
  const listed = await succeeds(['stack', 'list', '--project-root', root, '--json']);
  const pieces = JSON.parse(listed.stdout).pieces;

  assert.equal(pieces.length, 39);
  assert.equal(pieces.some(({ id }) => id === 'laravel'), true);
  assert.equal(pieces.some(({ id }) => id === 'jskit'), true);
  assert.equal(pieces.some(({ id }) => id === 'python'), true);
  assert.equal(pieces.some(({ id }) => id === 'vue'), true);
  // As text: each piece and its description, then what it requires, indexes and declares, each only when it has some.
  const listedText = await succeeds(['stack', 'list', '--project-root', root]);
  assert.equal(listedText.stdout, pieces.map((piece) => [
    `${piece.id}: ${piece.description}`,
    ...(piece.requires.length ? [`  requires: ${piece.requires.join(', ')}`] : []),
    ...(piece.indexers.length ? [`  indexers: ${piece.indexers.join(', ')}`] : []),
    ...(piece.resourceDeclarations.length ? [`  resources: ${piece.resourceDeclarations.map(({ id, kind }) => `${id} (${kind})`).join(', ')}`] : []),
  ].map((line) => `${line}\n`).join('')).join(''));
  for (const part of ['requires', 'indexers', 'resources']) assert.match(listedText.stdout, new RegExp(`^ {2}${part}: `, 'mu'), part);

  const session = await succeeds(['hook', 'session', '--project-root', root]);
  assert.match(session.stdout, /Available Stack components:.*`jskit`.*`nodejs`.*`python`.*`vue`/u);
  assert.doesNotMatch(session.stdout, /Available Stack components:.*genesis-stack/u);

  const added = await exec(process.execPath, [
    cli, 'stack', 'add', 'python', '--project-root', root,
  ]);
  assert.match(added.stdout, /# Prepare the selected Stack/u);
  assert.match(added.stdout, /Continue this same task now:/u);
  assert.match(added.stdout, /^Changed files:\n( {2}- .+\n)* {2}- genesis\/stack\.md$/mu);
  assert.match(added.stdout, /\nstack: updated\n$/u);
  const stack = await readFile(path.join(root, 'genesis/stack.md'), 'utf8');
  assert.match(stack, /## Stack packages\n- `genesis-stack`/u);
  assert.match(stack, /## Components\n- `python`/u);
});

test('CLI writes both City projections and queries existing functions', async (t) => {
  const root = await testProject(t, {
    files: { 'src/notes.js': 'export function listNotes() {}\nfunction normalizeNote() {}\n' },
  });

  const { stdout } = await exec(process.execPath, [
    cli, 'index', '--project-root', root, 'normalize',
  ]);

  assert.match(stdout, /Indexed 2 functions in 1 file/u);
  assert.match(stdout, /Machine City: \.genesis\/machine-city\.json/u);
  assert.match(stdout, /Program City: \.genesis\/program-city\.json/u);
  assert.match(stdout, /^Matching functions:\n {2}- internal normalizeNote\(\) — src\/notes\.js:2$/mu);
  assert.match(stdout, /\nindex: ready\n$/u);
  assert.equal(JSON.parse(await readFile(path.join(root, '.genesis/machine-city.json'), 'utf8')).architecture.symbols.filter(({ kind }) => kind === 'function').length, 2);
  // Past the 200 listed, the count of the matches left out.
  await writeFile(path.join(root, 'src/many.js'), Array.from({ length: 201 }, (_, index) => `export function normalize${index}() {}\n`).join(''));
  const many = await succeeds(['index', '--project-root', root, 'normalize']);
  assert.equal(many.stdout.split('\n').filter((line) => line.startsWith('  - ') && line.includes(' — src/')).length, 200);
  assert.match(many.stdout, /\n {2}- \.\.\. and 2 more\n/u);
});

test('CLI index --call-web also writes the ignored call web', async (t) => {
  const root = await testProject(t, {
    files: { '.gitignore': '/.genesis/call-web.json\n', 'src/notes.js': 'export function listNotes() { return normalizeNote(); }\nfunction normalizeNote() {}\n' },
  });

  const { stdout } = await succeeds(['index', '--call-web', '--project-root', root]);

  assert.match(stdout, /Call web: \.genesis\/call-web\.json/u);
  const web = JSON.parse(await readFile(path.join(root, '.genesis/call-web.json'), 'utf8'));
  assert.deepEqual(web.calls.map(call => [call.callee, call.method]), [['normalizeNote', 'same-file-name']]);
  await assert.rejects(exec(process.execPath, [cli, 'context', '--call-web', '--project-root', root, 'src']), { stderr: /--call-web is not applicable to context/u });
});

test('CLI adopt initializes an existing project and returns its operational adoption prompt', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-adopt-cli-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);
  await mkdir(path.join(root, 'src'), { recursive: true });
  await writeFile(path.join(root, 'src/notes.js'), 'export function listNotes() { return []; }\n');

  const { stdout } = await exec(process.execPath, [
    cli, 'adopt', '--project-root', root, 'This is a personal notes application.',
  ]);

  assert.match(stdout, /^Adopted Genesis in this existing project\./u);
  assert.match(stdout, /^Changed files:\n( {2}- .+\n)* {2}- genesis\/blueprint\.md$/mu);
  assert.match(stdout, /Follow the generated adoption prompt now/u);
  assert.match(stdout, /This is a personal notes application\./u);
  assert.match(stdout, /Import the codebase's factual\s+product and operational contracts/u);
  assert.match(stdout, /Genesis\s+`prompt --task adopt/u);
  assert.match(stdout, /every consumer-owned Stack section supported by direct source evidence/u);
  assert.match(stdout, /Do not install dependencies, prepare a database/u);
  assert.equal(await readFile(path.join(root, 'src/notes.js'), 'utf8'), 'export function listNotes() { return []; }\n');
  assert.equal(await readFile(path.join(root, 'genesis/blueprint.md'), 'utf8'), '# Blueprint\n\n');
  assert.equal(await readFile(path.join(root, 'genesis/version'), 'utf8'), '3\n');
});

test('CLI prints a directly usable prompt and accepts an improvement request', async (t) => {
  const root = await testProject(t, { blueprint: 'People can keep notes.' });
  const { stdout } = await exec(process.execPath, [
    cli, 'prompt', '--project-root', root, 'Add title filtering.',
  ]);
  assert.match(stdout, /^Read and follow `\.agents\/skills\/genesis-project\/SKILL\.md`/u);
  assert.match(stdout, /Add title filtering\./u);
  assert.match(stdout, /People can keep notes\./u);
});

test('missing Stack resources remain visible in prompts and block only verification', async (t) => {
  const root = await testProject(t, {
    stack: ['nodejs', 'jskit', 'mysql', 'jskit-mysql'],
    files: { 'package.json': '{}\n' },
  });
  const environment = Object.fromEntries(['DATABASE_URL', 'DB_CLIENT', 'DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD']
    .map((name) => [name, undefined]));

  const prompt = await succeeds(['prompt', '--project-root', root, '--json'], { environment });
  const promptResult = JSON.parse(prompt.stdout);
  assert.equal(promptResult.status, 'ready');
  assert.equal(promptResult.warnings[0].code, 'STACK_RESOURCE_MISSING');
  // As text a warning goes to standard error, with its code and message.
  const promptText = await succeeds(['prompt', '--project-root', root], { environment });
  assert.ok(promptText.stderr.split('\n').includes(`WARNING: STACK_RESOURCE_MISSING: ${promptResult.warnings[0].message}`), promptText.stderr);

  const verification = await runCliInProcess(['verify', '--project-root', root, '--json'], { environment });
  assert.equal(verification.code, 2);
  assert.equal(JSON.parse(verification.stdout).status, 'blocked');
  await assert.rejects(readFile(path.join(root, '.genesis/verification.json'), 'utf8'), { code: 'ENOENT' });
});

test('CLI verify runs declared commands and records passing evidence', async (t) => {
  const root = await testProject(t, {
    commands: ['- Verify `focused`: `node` `-e` `process.exit(0)`',
      '- Verify `loud`: `node` `-e` `console.log("loud out"); process.exit(Number(process.env.LOUD_FAIL || 0))`'],
    files: { 'src/value.js': 'export const value = 1;\n' },
  });
  const { stdout, stderr } = await exec(process.execPath, [
    cli, 'verify', '--project-root', path.join(root, 'src'),
  ]);
  assert.match(stderr, /Verifying: focused/u);
  assert.match(stdout, /verify: passed/u);
  assert.match(stdout, /^Verification commands:\n {2}- focused: node -e process\.exit\(0\)\n {2}- loud: node -e console\.log/mu);
  const evidence = JSON.parse(await readFile(path.join(root, '.genesis/verification.json'), 'utf8'));
  assert.equal(evidence.commands[0].label, 'focused');
  // A failed command's diagnostic is followed by the output that explains it, before the status.
  const failed = await runCliInProcess(['verify', '--project-root', root], { environment: { LOUD_FAIL: '3' } });
  assert.equal(failed.code, 2, failed.stderr);
  assert.match(failed.stdout, /^[A-Z_]+: .+\nloud out\nverify: failed\n$/mu);
});

test('CLI exposes the subsystem declaration and an explicit missing state', async (t) => {
  const root = await testProject(t, { stack: [] });
  const missing = await succeeds(['inspect', 'subsystems', '--project-root', root, '--json']);
  assert.equal(JSON.parse(missing.stdout).status, 'missing');
  assert.equal((await succeeds(['inspect', 'subsystems', '--project-root', root])).stdout, 'Subsystems: missing\n');
  await writeFile(path.join(root, 'genesis/subsystems.md'), '# Subsystems\n\n- Nothing.\n');
  const empty = await succeeds(['inspect', 'subsystems', '--project-root', root, '--json']);
  assert.equal(JSON.parse(empty.stdout).contract, 'genesis.subsystems.v0');
  assert.equal(JSON.parse(empty.stdout).status, 'empty');
  assert.equal((await succeeds(['inspect', 'subsystems', '--project-root', root])).stdout, 'Subsystems: empty\n');
  await writeSubsystemMap(root, [['notes', [], '.']]);
  const declared = await succeeds(['inspect', 'subsystems', '--project-root', root]);
  assert.equal(declared.stdout, 'Subsystems: valid\nSubsystems:\n  - notes: notes\n');
});

test('CLI failures show the bounded command output that explains them', async (t) => {
  const root = await testProject(t, { stack: [] });
  const missing = path.join(root, 'missing-catalogue');
  await assert.rejects(
    exec(process.execPath, [cli, 'templates', 'list', '--project-root', root, '--template-source', `test=${missing}`]),
    (error) => {
      assert.match(error.stderr, /^GIT_EXEC_FAILED: git failed: git exited with status 128\.$/mu);
      assert.match(error.stderr, /does not appear to be a git repository/u);
      return true;
    },
  );
});

// 21 Dec 2026: `genesis inspect run --project-root group` from the parent folder failed with ERR_INVALID_ARG_VALUE.
test('CLI resolves a relative --project-root against the current directory', async (t) => {
  // A folder Genesis has not initialized: an initialized test project never reaches the code that needs it absolute.
  const parent = await mkdtemp(path.join(os.tmpdir(), 'genesis-test-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  await mkdir(path.join(parent, 'group'));
  await initGitRepository(path.join(parent, 'group'));
  const outputs = [];
  for (const args of [['inspect', 'run'], ['inspect', 'project']]) {
    const result = await exec(process.execPath, [cli, ...args, '--project-root', 'group'], { cwd: parent })
      .then(({ stdout, stderr }) => ({ code: 0, stdout, stderr }), (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }));
    assert.doesNotMatch(result.stderr, /ERR_INVALID_ARG_VALUE/u, args.join(' '));
    assert.equal(result.code, 0, `${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
    outputs.push(result.stdout);
  }
  // Their text: no run logged, and the project's state, source and Genesis, with what to do next.
  assert.equal(outputs[0], 'master-pass: no run logged\n');
  assert.match(outputs[1], /^Project: [a-z-]+; source: [a-z-]+; Genesis: [a-z-]+\nNext action: [^\n]+\. Templates: (available|not applicable)\.\n$/u);
});

// A refusal of the project's Stack names where it is and what is there, in the CLI's own words as in session context.
test('the CLI names the line and text of a Stack section entry it refuses', async (t) => {
  const entry = '- Verify `tests`: npm test';
  const root = await testProject(t, { commands: [entry], materializeContracts: false, syncSkills: false });
  const where = `genesis/stack.md (line 1 of its section): Every verification command and argument must be one separate `
    + `non-empty backticked value. Found: ${JSON.stringify(entry)}.`;
  const failed = await runCliInProcess(['inspect', 'section', 'Outputs', '--project-root', root]);
  assert.equal(failed.code, 1);
  assert.ok(failed.stderr.includes(`STACK_VERIFICATION_INVALID: ${where}`), failed.stderr);
  const checked = await runCliInProcess(['check', '--project-root', root]);
  assert.ok(checked.stdout.includes(`STACK_VERIFICATION_INVALID: ${where}`), checked.stdout);
});

// What the CLI prints for a failure: an error without a Genesis code is GENESIS_FAILED with its own words, and only a
// Stack section entry is located, as session context locates every file it names.
test('a failure becomes a diagnostic that keeps its words, and only a Stack entry gets its line', () => {
  assert.deepEqual(asDiagnostic(new TypeError('Cannot read properties of undefined')),
    { code: 'GENESIS_FAILED', message: 'Cannot read properties of undefined' });
  assert.deepEqual(asDiagnostic('plain text'), { code: 'GENESIS_FAILED', message: 'plain text' });
  assert.deepEqual(asDiagnostic({ code: 'SOME_CODE', message: '', details: { path: 'a.md' } }),
    { code: 'SOME_CODE', message: 'SOME_CODE', details: { path: 'a.md' } });
  const elsewhere = { message: 'Bad entry.', details: { path: 'genesis/blueprint.md', line: 3, observed: 'x' } };
  assert.equal(diagnosticText(elsewhere), 'genesis/blueprint.md (line 3): Bad entry. Found: "x".');
  assert.equal(cliDiagnosticText(elsewhere), 'Bad entry.');
  assert.equal(diagnosticText({ message: 'genesis/blueprint.md is unreadable.', details: { path: 'genesis/blueprint.md' } }),
    'genesis/blueprint.md is unreadable.', 'a message that names its file is not prefixed with it again');
});

// A check that stops at a malformed file names that area invalid, leaves the areas it never read unknown, says what is
// wrong, and exits 2.
const checkAreasUnread = (from) => ['Collaboration approach', 'Engineering approach', 'Stack', 'Agent Skills', 'Program', 'Environment',
  'Stack extensions', 'Resource inputs', 'Verification'].slice(from).map((area) => `${area}: unknown`);

test('CLI check names a Blueprint without a description invalid, and every area after it unknown', async (t) => {
  const root = await testProject(t, { stack: [], syncSkills: false });
  await writeFile(path.join(root, 'genesis/blueprint.md'), '# Blueprint\n\n');
  const checked = await runCliInProcess(['check', '--project-root', root]);
  assert.equal(checked.code, 2, checked.stderr);
  assert.deepEqual(checked.stdout.split('\n'), [
    'Project format: 3 (current; CLI supports 3)', 'Blueprint: invalid', ...checkAreasUnread(0),
    'BLUEPRINT_INVALID: Blueprint needs a product description.', 'Blueprint needs a product description.', 'Check: invalid', '',
  ]);
});

test('CLI check names a malformed engineering approach invalid, after a valid Blueprint', async (t) => {
  const root = await testProject(t, { stack: [], syncSkills: false });
  await writeFile(path.join(root, 'genesis/engineering.md'), '# Engineering approach\n\nStray words.\n');
  const checked = await runCliInProcess(['check', '--project-root', root]);
  assert.equal(checked.code, 2, checked.stderr);
  const outside = 'genesis/engineering.md contains content outside an engineering section.';
  assert.deepEqual(checked.stdout.split('\n'), [
    'Project format: 3 (current; CLI supports 3)', 'Blueprint: valid', 'Collaboration approach: unknown', 'Engineering approach: invalid',
    ...checkAreasUnread(2), `ENGINEERING_INVALID: ${outside}`, outside, 'Check: invalid', '',
  ]);
});

// 24 Dec 2026: the CLI took -h or --help anywhere for the help, even among the words after --.
test('CLI help is an option before --, never a word after it', async (t) => {
  const root = await testProject(t);
  const result = await succeeds(['prompt', '--project-root', root, '--json', '--', 'what', 'does', '-h', 'do']);
  assert.doesNotMatch(result.stdout, /^Usage:/u);
  assert.match(JSON.parse(result.stdout).prompt, /what does -h do/u);
  assert.match((await succeeds(['check', '-h'])).stdout, /^Usage:/u);
});

// 24 Dec 2026: --at, --commit and --request were taken and ignored by passes log, a pass named twice in --seen kept
// its last commit, and the help's Options left out --since, --seen and --run.
test('CLI refuses options a command would ignore, and its help names every option', async (t) => {
  const root = await testProject(t);
  for (const option of [['--at', 'HEAD'], ['--commit'], ['--request', 'Deslop the whole app deeply.']]) {
    const log = await runCliInProcess(['passes', 'log', 'review', '{"kind":"settled"}', ...option, '--project-root', root]);
    assert.equal(log.code, 1, option[0]);
    assert.match(log.stderr, /^CLI_OPTION_NOT_APPLICABLE: Options --at, --commit and --request apply only to passes done\./u, option[0]);
  }
  const twice = await runCliInProcess(['passes', 'done', 'review', '--seen', 'review=abc1234', '--seen', 'review=def5678', '--project-root', root]);
  assert.equal(twice.code, 1);
  assert.match(twice.stderr, /^CLI_ARGUMENT_INVALID: --seen names review twice/u);

  const { stdout } = await succeeds(['--help']);
  const options = stdout.split('\nOptions:\n')[1].split('\n\n')[0];
  for (const name of ['project-root', 'root-mode', 'stack-package', 'template-source', 'task', 'directory', 'all', 'stale', 'pass',
    'screen', 'state', 'width', 'theme', 'role', 'at', 'commit', 'request', 'since', 'seen', 'run', 'call-web', 'json', 'claude-part', 'help']) {
    assert.match(options, new RegExp(`--${name}\\b`, 'u'), name);
  }
  assert.match(stdout, /genesis passes done <pass\.\.\.> \[--at <commit> \| --seen <pass>=<commit>\.\.\.\]/u);
});

// 24 Dec 2026 (review question 4): parsers and codex install work on no project, yet took --stack-package and
// --root-mode and ignored them. Both are refused; --project-root, which a host may pass to every command, is still taken.
test('parsers and codex install refuse --stack-package and --root-mode, and take --project-root', async (t) => {
  const empty = await mkdtemp(path.join(os.tmpdir(), 'genesis-test-'));
  t.after(() => rm(empty, { recursive: true, force: true }));
  for (const command of [['parsers', 'list'], ['codex', 'install']]) {
    for (const option of [['--stack-package', 'genesis-stack'], ['--root-mode', 'directory']]) {
      const result = await runCliInProcess([...command, ...option, '--project-root', empty, '--json']);
      assert.equal(result.code, 1, `${command.join(' ')} ${option[0]}`);
      const { code, message } = JSON.parse(result.stderr);
      assert.deepEqual({ code, message }, {
        code: 'CLI_OPTION_NOT_APPLICABLE',
        message: `Option ${option[0]} is not applicable to ${command[0]}; --project-root is taken there and ignored.`,
      });
    }
  }
  const listed = await runCliInProcess(['parsers', 'list', '--project-root', empty]);
  assert.equal(listed.code, 0, listed.stderr);
  const { stdout } = await succeeds(['--help']);
  assert.match(stdout, /--project-root <path> {2}Set the project root \(default: current directory;\n {25}parsers and codex install take it and ignore it\)/u);
});

// 24 Dec 2026: a refusal of the command line itself was written as text even with --json.
test('CLI writes a refusal of its own arguments as one JSON result with --json', async () => {
  for (const [args, code] of [
    [['check', '--since', 'abc', '--json'], 'CLI_OPTION_NOT_APPLICABLE'],
    [['nothing', '--json'], 'CLI_UNKNOWN_COMMAND'],
    [['check', '--no-such-option', '--json'], 'CLI_ARGUMENT_INVALID'],
  ]) {
    const result = await runCliInProcess(args);
    assert.equal(result.code, 1, args.join(' '));
    assert.equal(JSON.parse(result.stderr).code, code, result.stderr);
  }
});

// The help's task list is the prompt's own: a task added to the prompt and missing from the help is never found.
test('CLI help names exactly the prompt tasks', async () => {
  const { PROMPT_TASKS } = await import('../src/index.js');
  const { stdout } = await succeeds(['--help']);
  const tasks = stdout.match(/genesis prompt --task <([^>]+)>/u)?.[1].split('|');
  assert.deepEqual(tasks?.toSorted(), [...PROMPT_TASKS].sort());
});

// Each refusal of the command line itself names its own code, before anything runs. A code several refusals share
// (an option outside its commands, a malformed argument) is told apart by its message, which names what to change.
test('CLI refuses each malformed command line with its own code, and an option outside its commands by name', async (t) => {
  // A folder of no project: a command line wrongly accepted fails there too, and changes nothing anywhere.
  const empty = await mkdtemp(path.join(os.tmpdir(), 'genesis-test-'));
  t.after(() => rm(empty, { recursive: true, force: true }));
  const cases = [
    [['init', 'extra'], 'CLI_EXTRA_ARGUMENT'],
    [['verify', 'extra'], 'CLI_EXTRA_ARGUMENT'],
    [['migrate', 'extra'], 'CLI_EXTRA_ARGUMENT'],
    [['stack', 'list', 'extra'], 'CLI_EXTRA_ARGUMENT'],
    [['engineering', 'list', 'extra'], 'CLI_EXTRA_ARGUMENT'],
    [['engineering', 'show', 'focused.v1', 'durable.v1'], 'CLI_EXTRA_ARGUMENT'],
    [['collaboration', 'show', 'extra'], 'CLI_EXTRA_ARGUMENT'],
    [['parsers', 'list', 'go'], 'CLI_EXTRA_ARGUMENT'],
    [['templates', 'list', '--template-source', 'repository-only'], 'CLI_TEMPLATE_SOURCE_INVALID'],
    [['templates', 'list', '--template-source', '=repository'], 'CLI_TEMPLATE_SOURCE_INVALID'],
    [['check', '--root-mode', 'nested'], 'CLI_ARGUMENT_INVALID', 'Use --root-mode repository or --root-mode directory.'],
    [['parsers', 'list', '--root-mode', 'directory'], 'CLI_OPTION_NOT_APPLICABLE'],
    [['parsers', 'remove'], 'CLI_PARSER_ACTION_REQUIRED'],
    [['templates', 'apply'], 'CLI_TEMPLATE_ACTION_REQUIRED'],
    [['collaboration', 'reset'], 'CLI_COLLABORATION_ACTION_REQUIRED'],
    [['stack', 'remove', 'nodejs'], 'CLI_STACK_ACTION_REQUIRED'],
    [['stack', 'add'], 'CLI_STACK_PIECE_REQUIRED'],
    [['engineering', 'drop'], 'CLI_ENGINEERING_ACTION_REQUIRED'],
    [['engineering', 'set'], 'CLI_ENGINEERING_PROFILE_REQUIRED'],
    [['skills'], 'CLI_SKILLS_ACTION_REQUIRED'],
    [['skills', 'list'], 'CLI_SKILLS_ACTION_REQUIRED'],
    [['codex'], 'CLI_CODEX_ACTION_REQUIRED'],
    [['context'], 'CONTEXT_PATH_REQUIRED'],
    [['inspect', 'everything'], 'CLI_INSPECT_TARGET_REQUIRED'],
    [['inspect', 'section'], 'CLI_INSPECT_TARGET_REQUIRED'],
    [['hook', 'start'], 'CLI_HOOK_ACTION_REQUIRED'],
    [['shots', 'prune'], 'CLI_SHOTS_PRUNE_OWNER_REQUIRED'],
    [['shots', 'prune', '--stale', '--all'], 'CLI_SHOTS_PRUNE_OWNER_REQUIRED'],
    [['shots', 'list', '--stale'], 'CLI_OPTION_NOT_APPLICABLE', 'Option --stale applies only to shots prune.'],
    [['check', '--pass', 'review'], 'CLI_OPTION_NOT_APPLICABLE',
      'Option --pass applies only to inspect changes and shots take, changed, handover and prune.'],
    [['check', '--seen', 'review=abc1234'], 'CLI_OPTION_NOT_APPLICABLE', 'Option --seen applies only to passes done.'],
    [['passes', 'done', 'review', '--seen', 'review'], 'CLI_ARGUMENT_INVALID', 'Use --seen <pass>=<commit>, such as --seen review=abc1234.'],
    [['check', '--run', 'review'], 'CLI_OPTION_NOT_APPLICABLE', 'Option --run applies only to inspect run.'],
    ...[['--all'], ['--directory', 'parsers']].map((option) => [['check', ...option], 'CLI_OPTION_NOT_APPLICABLE',
      'Options --all and --directory apply only to parsers commands; --all also to shots prune.']),
    [['shots', 'list', '--width', '390'], 'CLI_OPTION_NOT_APPLICABLE',
      'Options --width apply only to shots path; --state and --role also to shots screens add.'],
    // A screen list entry takes a state and a role, never a screen, a width or a theme.
    [['shots', 'screens', 'add', 'home', '/', '--screen', 'home'], 'CLI_OPTION_NOT_APPLICABLE',
      'Options --screen apply only to shots path; --state and --role also to shots screens add.'],
    [['check', '--template-source', 'test=repository'], 'CLI_OPTION_NOT_APPLICABLE', 'Option --template-source is not applicable to check.'],
    [['check', '--task', 'work'], 'CLI_OPTION_NOT_APPLICABLE', 'Option --task is not applicable to check.'],
    [['check', '--connected-root', empty], 'CLI_OPTION_NOT_APPLICABLE', 'Option --connected-root is not applicable to check.'],
  ];
  const refused = [];
  for (const [args, , message] of cases) {
    const result = await runCliInProcess([...args, '--project-root', empty, '--json']);
    let diagnostic;
    try { diagnostic = JSON.parse(result.stderr); } catch { diagnostic = { code: `exit ${result.code}: ${result.stderr.slice(0, 200)}` }; }
    const code = result.code === 1 ? diagnostic.code : `exit ${result.code}`;
    refused.push([args.join(' '), code, ...(message === undefined ? [] : [diagnostic.message])]);
  }
  assert.deepEqual(refused, cases.map(([args, code, message]) => [args.join(' '), code, ...(message === undefined ? [] : [message])]));
});

// `genesis ... | head` closes the reading end early: the CLI ends quietly with 0, never with a write error.
test('the genesis binary exits 0 when its standard output is closed before it writes', async () => {
  const child = spawn(process.execPath, [cli, '--help'], { stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.destroy();
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const code = await new Promise((resolve) => child.on('close', resolve));
  assert.equal(code, 0, stderr);
  assert.equal(stderr, '');
});
