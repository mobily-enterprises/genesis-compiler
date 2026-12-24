import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { access, chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { generatePrompt, getContext, inspectSkills, projectSessionContext, syncSkills } from '../src/index.js';

import {
  CORE_SKILL_NAMES,
  inspectProjectSkills,
  newerGenesisCopiesWriter,
  projectSkillPlan,
  syncProjectSkills,
} from '../src/index/agent-skills.js';
import { initializeProject } from '../src/index/init.js';
import { checkProject } from '../src/index/check.js';
import { addStackPieces, readStack } from '../src/index/stack.js';
import { runCliInProcess, testProject } from './helpers.js';

const CORE_SKILLS = [
  'genesis-data-pass',
  'genesis-deslop',
  'genesis-identity-pass',
  'genesis-master-pass',
  'genesis-program',
  'genesis-project',
  'genesis-quality-pass',
  'genesis-review',
  'genesis-security-pass',
  'genesis-speed-pass',
  'genesis-test-pass',
  'genesis-ui-masterclass-pass',
  'genesis-ui-pass',
  'genesis-ux-pass',
];
const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));

async function skillTreeModes(directory) {
  const entries = [];
  async function visit(location) {
    const info = await lstat(location);
    entries.push({ location, mode: info.mode & 0o777, directory: info.isDirectory() });
    if (!info.isDirectory()) return;
    for (const entry of await readdir(location)) await visit(path.join(location, entry));
  }
  await visit(directory);
  return entries;
}

test('an initialized project contains standard Genesis Agent Skills and managed metadata', async (t) => {
  const root = await testProject(t, { stack: [] });
  const manifest = JSON.parse(await readFile(
    path.join(root, '.agents/skills/.genesis-managed.json'),
    'utf8',
  ));

  assert.deepEqual(Object.keys(manifest.skills).sort(), CORE_SKILLS);
  for (const name of CORE_SKILLS) {
    const source = await readFile(path.join(root, `.agents/skills/${name}/SKILL.md`), 'utf8');
    assert.match(source, new RegExp(`^---\\nname: ${name}\\n`, 'u'));
    if (name !== 'genesis-program' && name !== 'genesis-project') {
      // One invocation rule, in genesis-project: every other skill points at it instead of keeping a copy that drifts.
      assert.match(source, /Run Genesis operations as the "Run Genesis commands" section of\s+`\.agents\/skills\/genesis-project\/SKILL\.md` says/u);
      assert.doesNotMatch(source, /command -v genesis|npm exec/u);
      assert.match(source, /Follow the configured Collaboration approach for user-facing updates/u);
    }
    if (name === 'genesis-project') {
      assert.match(source, /Every Genesis skill runs Genesis operations as this section says/u);
      // The copies are generated, like node_modules: ignored and regenerated, never committed.
      assert.match(source, /are generated, like `node_modules`: the project ignores them/u);
      assert.match(source, /Never commit or hand-edit them/u);
      assert.doesNotMatch(source, /except as step 4 says/u);
      assert.match(source, /Read the repository-root `package\.json`/u);
      assert.match(source, /manifest's `name` is `genesis-compiler`/u);
      assert.match(source, /npm exec --no -- genesis\s+<arguments>/u);
      assert.match(source, /Otherwise, do not try `npm exec`/u);
      assert.match(source, /`genesis-compiler` that the project's `package\.json` declares does not\s+serve the project/u);
      assert.match(source, /inside Vibe64 that is the platform's Genesis/u);
      assert.match(source, /Never install or update Genesis, or add it to the project's\s+dependencies/u);
      assert.doesNotMatch(source, /project-pinned|devDependencies/u);
      assert.match(source, /command -v genesis/u);
      assert.match(source, /Do not use a[\s\S]+`genesis --version` as an availability probe/u);
      assert.match(source, /Follow the configured Collaboration approach for user-facing updates/u);
      assert.doesNotMatch(source, /otherwise-required work update about\s+using Genesis/u);
      assert.match(source, /Successful invocation resolution is routine/u);
      assert.match(source, /never describe direct `PATH` use as a fallback/u);
      assert.match(source, /only when resolution fails or the user\s+explicitly asks/u);
    }
    await access(path.join(root, `.agents/skills/${name}/agents/openai.yaml`));
  }
  await assert.rejects(access(path.join(root, '.agents/skills/nodejs/SKILL.md')));
});

test('Genesis-managed project files honor a shared-workspace umask', async (t) => {
  const previousUmask = process.umask(0o007);
  let root;
  try {
    root = await testProject(t, { stack: [], syncSkills: false });
    await rm(path.join(root, 'genesis'), { force: true, recursive: true });
    await initializeProject({ projectRoot: root });
  } finally {
    process.umask(previousUmask);
  }
  const entries = (await Promise.all([
    '.agents/skills',
    '.codex',
    'genesis',
  ].map((relative) => skillTreeModes(path.join(root, relative))))).flat();

  assert.equal(entries.length > 1, true);
  for (const entry of entries) {
    assert.equal(entry.mode & 0o007, 0, entry.location);
    assert.equal(entry.mode & 0o060, 0o060, entry.location);
    if (entry.directory) assert.equal(entry.mode & 0o010, 0o010, entry.location);
  }
});

test('a Stack package may install an externally owned complete skill directory', async (t) => {
  const stackPackages = ['external-skill-stack'];
  const root = await testProject(t, { stack: [], stackPackages });
  const result = await addStackPieces({ pieces: ['example-framework'], projectRoot: root, stackPackages });

  assert.equal(result.changedFiles.includes('.agents/skills/example-framework/SKILL.md'), true);
  for (const file of [
    'SKILL.md',
    'agents/openai.yaml',
    'references/operations.md',
  ]) await access(path.join(root, '.agents/skills/example-framework', file));
  assert.match(
    await readFile(path.join(root, '.agents/skills/example-framework/references/operations.md'), 'utf8'),
    /complete\s+directory/u,
  );
  const inspected = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });
  assert.equal(inspected.status, 'current');
  assert.equal(inspected.skills.some(({ name }) => name === 'example-framework'), true);
});

test('check reports a missing local Markdown reference in a managed skill', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = path.join(root, '.agents/skills/genesis-program/SKILL.md');
  await writeFile(skill, `${await readFile(skill, 'utf8')}\n[Missing](references/missing.md)\n`);

  const result = await checkProject({ projectRoot: root });
  const diagnostic = result.diagnostics.find(({ code }) => code === 'AGENT_SKILL_INVALID');
  const [reference] = diagnostic.details.references;

  assert.equal(result.status, 'invalid');
  assert.equal(result.skills, 'invalid');
  assert.equal(Number.isInteger(reference.line), true);
  assert.equal(reference.path, 'SKILL.md');
  assert.equal(reference.reason, 'missing');
  assert.equal(reference.target, 'references/missing.md');
});

test('check reports a local Markdown reference whose target disappeared after an earlier check of the same text', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skillRoot = path.join(root, '.agents/skills/genesis-program');
  const notes = path.join(skillRoot, 'references/notes.md');
  await mkdir(path.dirname(notes), { recursive: true });
  await writeFile(notes, '# Notes\n');
  const skill = path.join(skillRoot, 'SKILL.md');
  await writeFile(skill, `${await readFile(skill, 'utf8')}\n[Notes](references/notes.md)\n`);

  const before = await checkProject({ projectRoot: root });
  await rm(notes);
  const after = await checkProject({ projectRoot: root });
  const diagnostic = after.diagnostics.find(({ code }) => code === 'AGENT_SKILL_INVALID');

  assert.equal(before.diagnostics.some(({ code }) => code === 'AGENT_SKILL_INVALID'), false);
  assert.equal(after.skills, 'invalid');
  assert.deepEqual(
    diagnostic.details.references.map(({ path: file, reason, target }) => ({ file, reason, target })),
    [{ file: 'SKILL.md', reason: 'missing', target: 'references/notes.md' }],
  );
});

test('check rejects a local Markdown reference that escapes the managed skill root', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = path.join(root, '.agents/skills/genesis-program/SKILL.md');
  const outside = path.join(root, '.agents/reference/autogen/PATTERN_INDEX.md');
  await mkdir(path.dirname(outside), { recursive: true });
  await writeFile(outside, '# Outside the skill\n');
  await writeFile(
    skill,
    `${await readFile(skill, 'utf8')}\n[Pattern index](../../reference/autogen/PATTERN_INDEX.md)\n`,
  );

  const result = await checkProject({ projectRoot: root });
  const diagnostic = result.diagnostics.find(({ code }) => code === 'AGENT_SKILL_INVALID');
  const [reference] = diagnostic.details.references;

  assert.equal(result.status, 'invalid');
  assert.equal(result.skills, 'invalid');
  assert.equal(reference.reason, 'outside-skill');
  assert.equal(reference.target, '../../reference/autogen/PATTERN_INDEX.md');
});

test('skill synchronization replaces a hand-edited or unreadable managed skill: a managed copy is always Genesis\'s', async (t) => {
  const root = await testProject(t, { stack: [] });
  const location = path.join(root, '.agents/skills/genesis-deslop/SKILL.md');
  const original = await readFile(location, 'utf8');
  await writeFile(location, `${original}\nProject cleanup rule.\n`);
  await writeFile(path.join(root, '.agents/skills/genesis-review/SKILL.md'), '');

  assert.equal((await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) })).status, 'invalid');
  const result = await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });
  const inspected = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });

  assert.equal(await readFile(location, 'utf8'), original);
  assert.equal(result.changedFiles.includes('.agents/skills/genesis-deslop/SKILL.md'), true);
  assert.equal(result.changedFiles.includes('.agents/skills/genesis-review/SKILL.md'), true);
  assert.deepEqual(result.diagnostics, []);
  assert.equal(inspected.status, 'current');
});

test('skill synchronization repairs stale ownership metadata for an authoritative current copy', async (t) => {
  const root = await testProject(t, { stack: [] });
  const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.skills['genesis-project'].hash = `sha256:${'0'.repeat(64)}`;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  assert.equal((await inspectSkills({ projectRoot: root })).status, 'outdated');

  const result = await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });
  const inspected = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });
  const repaired = JSON.parse(await readFile(manifestPath, 'utf8'));

  assert.equal(result.diagnostics.some(({ code }) => code === 'AGENT_SKILL_CUSTOMIZED'), false);
  assert.notEqual(repaired.skills['genesis-project'].hash, `sha256:${'0'.repeat(64)}`);
  assert.equal(inspected.status, 'current');
  assert.deepEqual(result.changedFiles, ['.agents/skills/.genesis-managed.json']);
});

test('CLI and API detect an installed package upgrade and explicitly synchronize only managed skills', async (t) => {
  const root = await testProject(t, {
    stack: ['example-framework'],
    stackPackages: ['external-skill-stack'],
    commands: ['- Verify `sentinel`: `node` `-e` `require("fs").writeFileSync("verification-ran", "yes")`'],
  });
  const relativeSkill = '.agents/skills/example-framework/SKILL.md';
  const skillPath = path.join(root, relativeSkill);
  const original = await readFile(skillPath, 'utf8');
  const expected = `${original}\nUse the updated package guidance.\n`;
  await writeFile(path.join(root, 'node_modules/external-skill-stack/skills/example-framework/SKILL.md'), expected);
  const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
  const originalManifest = await readFile(manifestPath, 'utf8');
  const projectFiles = ['blueprint.md', 'collaboration.md', 'engineering.md', 'stack.md', 'version'];
  const projectBefore = await Promise.all(projectFiles.map((name) => readFile(path.join(root, 'genesis', name), 'utf8')));

  const inspection = await inspectSkills({ projectRoot: root });
  assert.equal(inspection.status, 'outdated');
  assert.equal(inspection.skills.find(({ name }) => name === 'example-framework').status, 'outdated');
  assert.equal(inspection.diagnostics[0].code, 'AGENT_SKILL_OUTDATED');
  // Committed copies that are not this Genesis's fail the check: they went stale silently while it only asked for
  // attention (nine projects held copies from genesis-compiler 1.10.12 to 1.10.31 beside newer pins).
  const checked = await checkProject({ projectRoot: root });
  assert.equal(checked.skills, 'outdated');
  assert.equal(checked.status, 'failed');
  assert.match(checked.guidance, /genesis skills sync/u);
  assert.match(checked.guidance, /commit the refreshed `\.agents\/skills` copies/u);
  const context = await getContext({ paths: ['.'], projectRoot: root });
  const session = await projectSessionContext({ projectRoot: root });
  for (const result of [context, session]) {
    assert.equal(result.warnings.some(({ code }) => code === 'AGENT_SKILL_OUTDATED'), true);
  }
  assert.match(session.output, /genesis skills sync/u);
  for (const command of [['check'], ['inspect', 'skills'], ['context', '.']]) {
    const plain = await runCliInProcess([...command, '--project-root', root]);
    assert.equal(plain.code, command[0] === 'check' ? 2 : 0, plain.stderr);
    assert.match(plain.stdout + plain.stderr, /AGENT_SKILL_OUTDATED/u);
    assert.match(plain.stdout + plain.stderr, /genesis skills sync/u);
  }
  // As text: the status, each skill with its own, then each diagnostic.
  const skillsText = await runCliInProcess(['inspect', 'skills', '--project-root', root]);
  assert.equal(skillsText.stdout, [`Agent Skills: ${inspection.status}`, ...inspection.skills.map(({ name, status }) => `  - ${name}: ${status}`),
    ...inspection.diagnostics.map(({ code, message }) => `${code}: ${message}`), ''].join('\n'));
  const json = await runCliInProcess(['inspect', 'skills', '--project-root', root, '--json']);
  assert.equal(json.code, 0, json.stderr);
  const { inspection: target, ...cliInspection } = JSON.parse(json.stdout);
  assert.equal(target, 'skills');
  assert.deepEqual(cliInspection, inspection);
  assert.equal(json.stderr, '');
  assert.equal(await readFile(skillPath, 'utf8'), original);
  assert.equal(await readFile(manifestPath, 'utf8'), originalManifest);

  // The real binary, once, proves the skills command end to end.
  const synced = await exec(process.execPath, [cli, 'skills', 'sync', '--project-root', root, '--json']);
  const result = JSON.parse(synced.stdout);
  assert.equal(result.status, 'updated');
  assert.equal(result.inspection.status, 'current');
  assert.equal(result.changedFiles.includes(relativeSkill), true);
  assert.deepEqual(result.changedFiles.filter((file) => !file.startsWith('.agents/skills/')), [
    '.gitignore',
    '.opencode/plugins/genesis-project-guidance.js',
  ]);
  assert.equal(await readFile(skillPath, 'utf8'), expected);
  const repeated = await syncSkills({ projectRoot: root });
  assert.equal(repeated.status, 'unchanged');
  assert.deepEqual(repeated.changedFiles, []);
  assert.equal(repeated.inspection.status, 'current');
  const plainSync = await runCliInProcess(['skills', 'sync', '--project-root', root]);
  assert.equal(plainSync.code, 0, plainSync.stderr);
  assert.match(plainSync.stdout, /skills: unchanged/u);
  assert.deepEqual(await Promise.all(projectFiles.map((name) => readFile(path.join(root, 'genesis', name), 'utf8'))), projectBefore);
  for (const absent of ['.genesis', '.codex', 'verification-ran']) {
    await assert.rejects(access(path.join(root, absent)), { code: 'ENOENT' });
  }
});

test('check fails when a selected managed skill this Genesis ships is missing or was edited', async (t) => {
  const root = await testProject(t, { stack: [] });
  await rm(path.join(root, '.agents/skills/genesis-review'), { recursive: true, force: true });
  const missing = await checkProject({ projectRoot: root });
  assert.equal(missing.skills, 'missing');
  assert.equal(missing.status, 'failed');
  assert.match(missing.guidance, /genesis skills sync/u);
  assert.equal((await runCliInProcess(['check', '--project-root', root])).code, 2);
  await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });
  // A managed copy is always Genesis's: one changed by hand is outdated, as a stale one is.
  const location = path.join(root, '.agents/skills/genesis-deslop/SKILL.md');
  await writeFile(location, `${await readFile(location, 'utf8')}\nProject cleanup rule.\n`);
  const edited = await checkProject({ projectRoot: root });
  assert.equal(edited.skills, 'outdated');
  assert.equal(edited.status, 'failed');
});

test('upgrading a skill package replaces an edited managed copy and preserves an unmanaged one', async (t) => {
  for (const ownership of ['managed', 'unmanaged']) {
    const root = await testProject(t, {
      stack: ['example-framework'],
      stackPackages: ['external-skill-stack'],
    });
    const location = path.join(root, '.agents/skills/example-framework/SKILL.md');
    const original = await readFile(location, 'utf8');
    const custom = `${original}\nKeep this project-specific instruction.\n`;
    await writeFile(location, custom);
    await writeFile(path.join(root, 'node_modules/external-skill-stack/skills/example-framework/SKILL.md'), `${original}\nNew upstream instruction.\n`);
    if (ownership === 'unmanaged') {
      const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
      delete manifest.skills['example-framework'];
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    }
    const before = await inspectSkills({ projectRoot: root });
    assert.equal(before.skills.find(({ name }) => name === 'example-framework').status, ownership === 'managed' ? 'outdated' : 'unmanaged');
    const result = await syncSkills({ projectRoot: root });
    assert.equal(result.inspection.status, ownership === 'managed' ? 'current' : 'unmanaged');
    assert.equal(result.changedFiles.includes('.agents/skills/example-framework/SKILL.md'), ownership === 'managed');
    assert.equal(await readFile(location, 'utf8'), ownership === 'managed' ? `${original}\nNew upstream instruction.\n` : custom);
  }
});

test('a project that declares an older genesis-compiler is served this Genesis, never the release it declares', async (t) => {
  const root = await testProject(t, { stack: [] });
  const pinned = path.join(root, 'node_modules/genesis-compiler');
  // genesis-compiler 1.10.19 predates the identity, quality and data passes: its skills folder holds these four.
  const release = ['genesis-deslop', 'genesis-program', 'genesis-project', 'genesis-ui-pass'];
  await mkdir(path.join(pinned, 'skills'), { recursive: true });
  for (const name of release) {
    await cp(new URL(`../skills/${name}/`, import.meta.url), path.join(pinned, 'skills', name), { recursive: true });
  }
  const own = await readFile(new URL('../skills/genesis-project/SKILL.md', import.meta.url), 'utf8');
  await writeFile(path.join(pinned, 'skills/genesis-project/SKILL.md'), `${own}\nGuidance from the declared release.\n`);
  await writeFile(path.join(pinned, 'package.json'), JSON.stringify({ name: 'genesis-compiler', version: '1.10.19' }));
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'app', devDependencies: { 'genesis-compiler': '1.10.19' } }));

  const result = await syncSkills({ projectRoot: root });
  assert.deepEqual(result.skills, CORE_SKILLS);
  assert.equal(result.inspection.status, 'current');
  assert.deepEqual(result.inspection.diagnostics, []);
  assert.equal(await readFile(path.join(root, '.agents/skills/genesis-project/SKILL.md'), 'utf8'), own);
  const session = await projectSessionContext({ projectRoot: root });
  assert.deepEqual(session.warnings.filter(({ code }) => String(code).startsWith('AGENT_SKILL')), []);
  const prompt = await generatePrompt({ projectRoot: root, task: 'identity-pass' });
  assert.match(prompt.prompt, /`genesis-identity-pass` —/u);

  // The declared release never served the project, so removing it, or its skills, changes nothing.
  await rm(path.join(pinned, 'skills'), { recursive: true });
  assert.equal((await syncSkills({ projectRoot: root })).inspection.status, 'current');
  await rm(pinned, { recursive: true });
  assert.equal((await inspectSkills({ projectRoot: root })).status, 'current');
});

test("Genesis's own source repository is served its own skills", async (t) => {
  const root = await testProject(t, { stack: [] });
  await cp(new URL('../skills/', import.meta.url), path.join(root, 'skills'), { recursive: true });
  const location = path.join(root, 'skills/genesis-project/SKILL.md');
  const expected = `${await readFile(location, 'utf8')}\nGuidance from this Genesis source.\n`;
  await writeFile(location, expected);
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'genesis-compiler', version: '9.9.9' }));

  assert.equal((await inspectSkills({ projectRoot: root })).status, 'outdated');
  const result = await syncSkills({ projectRoot: root });
  assert.equal(result.inspection.status, 'current');
  assert.equal(await readFile(path.join(root, '.agents/skills/genesis-project/SKILL.md'), 'utf8'), expected);
});

// Every file under the project's .agents/skills, by path, with its text.
async function skillFiles(root) {
  const files = {};
  async function visit(relative) {
    const location = path.join(root, relative);
    if ((await lstat(location)).isDirectory()) {
      for (const entry of (await readdir(location)).sort()) await visit(path.join(relative, entry));
    } else {
      files[relative] = await readFile(location, 'utf8');
    }
  }
  await visit('.agents/skills');
  return files;
}

test('an older Genesis leaves the copies a newer Genesis wrote as they are, and says so', async (t) => {
  const root = await testProject(t, { stack: [] });
  // The copies stay ones Git would offer for commit (no ignore block), whose state the check reads.
  const syncSkills = async () => ({
    ...await syncProjectSkills({ projectRoot: root, stack: await readStack(root) }),
    inspection: await inspectSkills({ projectRoot: root }),
  });
  const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
  const own = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version;
  assert.equal(JSON.parse(await readFile(manifestPath, 'utf8')).genesisVersion, own, 'a sync records the release that wrote the copies');

  // A newer Genesis (a Genesis source repository at 99.0.0 serves its own skills) rewrites one skill, drops one and
  // adds one of its own.
  await cp(new URL('../skills/', import.meta.url), path.join(root, 'skills'), { recursive: true });
  const newer = `${await readFile(path.join(root, 'skills/genesis-project/SKILL.md'), 'utf8')}\nGuidance only the newer Genesis has.\n`;
  await writeFile(path.join(root, 'skills/genesis-project/SKILL.md'), newer);
  await rm(path.join(root, 'skills/genesis-ux-pass'), { recursive: true });
  await cp(path.join(root, 'skills/genesis-review'), path.join(root, 'skills/genesis-future-pass'), { recursive: true });
  const future = path.join(root, 'skills/genesis-future-pass/SKILL.md');
  await writeFile(future, (await readFile(future, 'utf8')).replace(/^name: genesis-review$/mu, 'name: genesis-future-pass'));
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'genesis-compiler', version: '99.0.0' }));
  const written = await syncSkills({ projectRoot: root });
  assert.equal(written.inspection.status, 'current');
  const newerManifest = await readFile(manifestPath, 'utf8');
  assert.equal(JSON.parse(newerManifest).genesisVersion, '99.0.0');

  // This Genesis serves the project again (it is no longer a Genesis source), older than the copies' writer: it
  // installs, replaces and removes nothing, and its inspection lists the copies as that Genesis wrote them.
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'app' }));
  const before = await skillFiles(root);
  const inspected = await inspectSkills({ projectRoot: root });
  assert.equal(inspected.status, 'current');
  assert.deepEqual(inspected.diagnostics.map(({ code }) => code), ['AGENT_SKILL_NEWER_GENESIS']);
  assert.equal(inspected.diagnostics[0].message, `Project Agent Skills were written by genesis-compiler 99.0.0, newer than this `
    + `Genesis (${own}); Genesis leaves them as they are.`);
  const listed = inspected.skills.map(({ name }) => name);
  assert.equal(listed.includes('genesis-future-pass'), true);
  assert.equal(listed.includes('genesis-ux-pass'), false);
  assert.equal(inspected.skills.every(({ status }) => status === 'current'), true);
  const synced = await syncSkills({ projectRoot: root });
  assert.equal(synced.status, 'unchanged');
  assert.deepEqual(synced.changedFiles, []);
  assert.deepEqual(synced.diagnostics.map(({ code }) => code), ['AGENT_SKILL_NEWER_GENESIS']);
  assert.equal(synced.inspection.status, 'current');
  assert.deepEqual(await skillFiles(root), before);
  assert.equal(await readFile(manifestPath, 'utf8'), newerManifest);
  assert.equal((await checkProject({ projectRoot: root })).skills, 'current');
  const session = await projectSessionContext({ projectRoot: root });
  assert.equal(session.output.includes('Path: `.agents/skills/genesis-future-pass/SKILL.md`'), true);

  // A copy changed since the newer Genesis wrote it is outdated, and only that Genesis or a newer one restores it.
  const projectSkill = path.join(root, '.agents/skills/genesis-project/SKILL.md');
  await writeFile(projectSkill, `${newer}\nA project rule.\n`);
  const edited = await inspectSkills({ projectRoot: root });
  assert.equal(edited.status, 'outdated');
  assert.match(edited.diagnostics.find(({ code }) => code === 'AGENT_SKILL_OUTDATED').message, /genesis-compiler 99\.0\.0 or newer restores it/u);
  await writeFile(projectSkill, newer);

  // A writer no newer than this Genesis, or none recorded (a manifest written before it was recorded), is inspected and
  // synced as always (this Genesis's genesis-ux-pass is missing), and the sync records this Genesis.
  for (const recorded of [own, '1.0.0', undefined]) {
    const manifest = JSON.parse(newerManifest);
    if (recorded === undefined) delete manifest.genesisVersion;
    else manifest.genesisVersion = recorded;
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    assert.equal((await inspectSkills({ projectRoot: root })).status, 'missing', `recorded ${recorded}`);
  }
  const resynced = await syncSkills({ projectRoot: root });
  assert.equal(resynced.status, 'updated');
  assert.equal(resynced.inspection.status, 'current');
  assert.equal(JSON.parse(await readFile(manifestPath, 'utf8')).genesisVersion, own);
  assert.equal(await readFile(projectSkill, 'utf8'), await readFile(new URL('../skills/genesis-project/SKILL.md', import.meta.url), 'utf8'));
  await access(path.join(root, '.agents/skills/genesis-ux-pass/SKILL.md'));
  await assert.rejects(access(path.join(root, '.agents/skills/genesis-future-pass')), { code: 'ENOENT' });

  // A recorded writer that names no release is a malformed manifest.
  await writeFile(manifestPath, `${JSON.stringify({ ...JSON.parse(newerManifest), genesisVersion: 'next' }, null, 2)}\n`);
  await assert.rejects(inspectSkills({ projectRoot: root }), { code: 'AGENT_SKILLS_MANIFEST_INVALID' });
});

// A project's core skills are its Genesis's skills folder, so this release's folder must hold exactly its own list.
test('this compiler\'s skills folder holds exactly its core skills', async () => {
  assert.deepEqual([...CORE_SKILL_NAMES].sort(), CORE_SKILLS);
  assert.deepEqual((await readdir(new URL('../skills/', import.meta.url))).sort(), CORE_SKILLS);
});

// 24 Dec 2026 (review): the project skill said the copies' state never fails `genesis check`, but a copy Git still
// tracks is source, and check fails on it (test/ignored-skill-copies.test.js).
test('the project skill says only ignored skill copies never fail check, and tracked ones do', async () => {
  const skill = (await readFile(new URL('../skills/genesis-project/SKILL.md', import.meta.url), 'utf8')).replace(/\s+/gu, ' ');
  assert.doesNotMatch(skill, /hand-edit them; their state never fails/u);
  assert.ok(skill.includes('While Git ignores them, their state never fails `genesis check`. Where Git still tracks them, a stale copy fails it, and `genesis check` names the fix:'));
});

test('shared group ACL execute bits do not turn a non-executable skill document into a customization', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = path.join(root, '.agents/skills/genesis-project/SKILL.md');
  await chmod(skill, 0o670);

  const inspected = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });

  assert.equal(inspected.status, 'current');
  assert.equal(inspected.diagnostics.length, 0);
});

test('skill synchronization preserves an unmanaged project skill with a selected name', async (t) => {
  const stackPackages = ['external-skill-stack'];
  const root = await testProject(t, { stack: [], stackPackages });
  const directory = path.join(root, '.agents/skills/example-framework');
  const source = `---
name: example-framework
description: Project-owned framework instructions.
---

# Project framework
`;
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'SKILL.md'), source);

  const result = await addStackPieces({ pieces: ['example-framework'], projectRoot: root, stackPackages });

  assert.equal(await readFile(path.join(directory, 'SKILL.md'), 'utf8'), source);
  assert.equal(result.diagnostics.some(({ code }) => code === 'AGENT_SKILL_EXTERNAL'), true);
});

test('selecting Vue does not install over an unmanaged stock Vue skill', async (t) => {
  const root = await testProject(t, { stack: [] });
  const directory = path.join(root, '.agents/skills/vue');
  const source = `---
name: vue
description: Stock Vue instructions owned outside Genesis.
---

# Stock Vue
`;
  await mkdir(directory, { recursive: true });
  await writeFile(path.join(directory, 'SKILL.md'), source);

  await addStackPieces({ pieces: ['vue'], projectRoot: root });

  assert.equal(await readFile(path.join(directory, 'SKILL.md'), 'utf8'), source);
  const manifest = JSON.parse(await readFile(
    path.join(root, '.agents/skills/.genesis-managed.json'),
    'utf8',
  ));
  assert.equal(Object.hasOwn(manifest.skills, 'vue'), false);
  assert.deepEqual((await readStack(root)).components.map(({ id }) => id), ['nodejs', 'vue']);
});

test('deselecting a Stack component removes its managed skill, edited or not', async (t) => {
  const root = await testProject(t, {
    stack: ['example-framework'],
    stackPackages: ['external-skill-stack'],
  });
  const location = path.join(root, '.agents/skills/example-framework/SKILL.md');
  await writeFile(location, `${await readFile(location, 'utf8')}\nA hand edit.\n`);
  await writeFile(path.join(root, 'genesis/stack.md'), '# Stack\n\n## Components\n');

  const result = await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });

  assert.equal(result.changedFiles.includes('.agents/skills/example-framework/SKILL.md'), true);
  assert.deepEqual(result.diagnostics, []);
  await assert.rejects(access(path.join(root, '.agents/skills/example-framework/SKILL.md')));
  await access(path.join(root, '.agents/skills/genesis-project/SKILL.md'));
});

test('deselecting a Stack component removes its managed skill even when the copy no longer reads as a skill', async (t) => {
  const root = await testProject(t, {
    stack: ['example-framework'],
    stackPackages: ['external-skill-stack'],
  });
  await rm(path.join(root, '.agents/skills/example-framework/SKILL.md'));
  await writeFile(path.join(root, 'genesis/stack.md'), '# Stack\n\n## Components\n');

  const result = await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });

  assert.equal(result.changedFiles.includes('.agents/skills/example-framework'), true);
  await assert.rejects(access(path.join(root, '.agents/skills/example-framework')), { code: 'ENOENT' });
  const manifest = JSON.parse(await readFile(path.join(root, '.agents/skills/.genesis-managed.json'), 'utf8'));
  assert.equal(Object.hasOwn(manifest.skills, 'example-framework'), false);
});

test('inspection reports a managed copy of a skill no longer selected until a sync removes it', async (t) => {
  const root = await testProject(t, {
    stack: ['example-framework'],
    stackPackages: ['external-skill-stack'],
  });
  await writeFile(path.join(root, 'genesis/stack.md'), '# Stack\n\n## Components\n');

  const stale = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });
  assert.equal(stale.status, 'outdated');
  assert.deepEqual(stale.diagnostics.map(({ code, details }) => [code, details.name]), [['AGENT_SKILL_OUTDATED', 'example-framework']]);
  assert.match(stale.diagnostics[0].message, /example-framework is no longer selected\. Run `genesis skills sync` to remove it\./u);

  await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });
  const synced = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });
  assert.equal(synced.status, 'current');
  assert.deepEqual(synced.diagnostics, []);

  // A skill a later release dropped, in a project that ignores its copies, is a stale cache session start removes.
  await writeFile(path.join(root, '.gitignore'), '/.agents/skills/genesis-*/\n');
  await cp(path.join(root, '.agents/skills/genesis-review'), path.join(root, '.agents/skills/genesis-retired-pass'), { recursive: true });
  const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.skills['genesis-retired-pass'] = manifest.skills['genesis-review'];
  await writeFile(manifestPath, JSON.stringify(manifest));
  const retired = await inspectProjectSkills({ projectRoot: root, stack: await readStack(root) });
  assert.equal(retired.status, 'current');
  assert.equal(retired.ignored, 'stale');
});

test('check reports an invalid selected Agent Skill', async (t) => {
  const root = await testProject(t, { stack: [] });
  const skill = path.join(root, '.agents/skills/genesis-program/SKILL.md');
  await writeFile(skill, '');

  const result = await checkProject({ projectRoot: root });

  assert.equal(result.status, 'invalid');
  assert.equal(result.skills, 'invalid');
  assert.equal(result.diagnostics.some(({ code }) => code === 'AGENT_SKILL_INVALID'), true);
});

// A skill directory `name` under a new temporary root, with this SKILL.md frontmatter and any other files.
async function skillSource(t, name, fields, files = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-skill-source-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, name), { recursive: true });
  await writeFile(path.join(root, name, 'SKILL.md'), `---\nname: ${name}\n${fields}\n---\n\nBody.\n`);
  for (const [file, source] of Object.entries(files)) await writeFile(path.join(root, name, file), source);
  return root;
}

const selecting = (...skills) => ({
  components: skills.map((skill, index) => ({ id: `component-${index}`, skill })),
});

test('two selected sources of one skill name must agree, or the plan names both', async (t) => {
  const first = await skillSource(t, 'demo', 'description: The demo skill.');
  const same = await skillSource(t, 'demo', 'description: The demo skill.');
  const other = await skillSource(t, 'demo', 'description: Another demo skill.');

  const agreed = await projectSkillPlan(selecting({ root: first, path: 'demo' }, { root: same, path: 'demo' }));
  assert.equal(agreed.filter(({ name }) => name === 'demo').length, 1);

  await assert.rejects(
    projectSkillPlan(selecting({ root: first, path: 'demo', source: 'first' }, { root: other, path: 'demo', source: 'other' })),
    (error) => error.code === 'AGENT_SKILL_COLLISION' && error.details.name === 'demo'
      && error.details.sources.join() === 'first,other',
  );
  // A Stack skill named like a core skill must be that skill.
  const core = await skillSource(t, 'genesis-review', 'description: Not the review skill.');
  await assert.rejects(
    projectSkillPlan(selecting({ root: core, path: 'genesis-review' })),
    (error) => error.code === 'AGENT_SKILL_COLLISION' && error.details.name === 'genesis-review',
  );
});

// What planning these selections gives: 'accepted', the error's code when its message is the expected one, or the code
// and the unexpected message, so one run shows every case.
async function planOutcome(skill, message) {
  return projectSkillPlan(selecting(skill)).then(
    () => 'accepted',
    (error) => (message.test(error.message) ? error.code : `${error.code}: ${error.message}`),
  );
}

test('a selected skill whose package or path is missing is unavailable, not invalid', async (t) => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'genesis-skill-packages-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await mkdir(path.join(project, 'node_modules/present-stack'), { recursive: true });
  await writeFile(path.join(project, 'node_modules/present-stack/package.json'), JSON.stringify({ name: 'present-stack' }));
  await mkdir(path.join(project, 'node_modules/broken-stack'), { recursive: true });
  await writeFile(path.join(project, 'node_modules/broken-stack/package.json'), '{');

  const cases = [
    ['absent package', { package: 'genesis-absent-stack', path: 'skills/demo', resolveFrom: project }, /^Selected Agent Skill package is unavailable: genesis-absent-stack\.$/u],
    ['unreadable package', { package: 'broken-stack', path: 'skills/demo', resolveFrom: project }, /^Cannot read selected Agent Skill package broken-stack: /u],
    ['package without the skill', { package: 'present-stack', path: 'skills/demo', resolveFrom: project }, /^Selected Agent Skill is unavailable: .*present-stack[/\\]skills[/\\]demo\.$/u],
    ['missing path', { root: project, path: 'demo' }, /^Selected Agent Skill is unavailable: /u],
  ];
  const outcomes = [];
  for (const [label, skill, message] of cases) outcomes.push([label, await planOutcome(skill, message)]);
  assert.deepEqual(outcomes, cases.map(([label]) => [label, 'AGENT_SKILL_UNAVAILABLE']));
});

test('a skill\'s frontmatter fields follow the Agent Skills format, and its tree holds only files and folders', async (t) => {
  const accepted = await skillSource(t, 'demo', [
    'description: The demo skill.',
    'license: MIT',
    'allowed-tools: Read',
    `compatibility: ${'c'.repeat(500)}`,
    'metadata:',
    '  owner: someone',
  ].join('\n'));
  const plan = await projectSkillPlan(selecting({ root: accepted, path: 'demo' }));
  assert.equal(plan.some(({ name }) => name === 'demo'), true);

  const cases = [
    ['unsupported field', 'description: D.\nversion: 1', /frontmatter contains unsupported fields: version\./u],
    ['compatibility number', 'description: D.\ncompatibility: 5', /compatibility must be a string of at most 500 characters/u],
    ['compatibility too long', `description: D.\ncompatibility: ${'c'.repeat(501)}`, /compatibility must be a string of at most 500 characters/u],
    ['license number', 'description: D.\nlicense: 3', /license must be a string/u],
    ['allowed-tools list', 'description: D.\nallowed-tools: [Read]', /allowed-tools must be a string/u],
    ['metadata number value', 'description: D.\nmetadata:\n  count: 1', /metadata must map strings to strings/u],
    ['metadata list', 'description: D.\nmetadata: [one]', /metadata must map strings to strings/u],
  ];
  const outcomes = [];
  for (const [label, fields, message] of cases) {
    const root = await skillSource(t, 'demo', fields);
    outcomes.push([label, await planOutcome({ root, path: 'demo' }, message)]);
  }

  // A symbolic link, and a socket: an entry that is neither a file nor a folder, which reading fails on at once.
  const linked = await skillSource(t, 'demo', 'description: D.', { 'target.md': 'Text.\n' });
  await symlink('target.md', path.join(linked, 'demo/link.md'));
  outcomes.push(['symbolic link', await planOutcome({ root: linked, path: 'demo' }, /contains a symbolic link: link\.md\./u)]);
  if (process.platform !== 'win32') {
    const socketed = await skillSource(t, 'demo', 'description: D.');
    const server = net.createServer();
    await new Promise((resolve) => server.listen(path.join(socketed, 'demo/socket'), resolve));
    try {
      outcomes.push(['socket', await planOutcome({ root: socketed, path: 'demo' }, /contains a non-file entry: socket\./u)]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }
  assert.deepEqual(outcomes, outcomes.map(([label]) => [label, 'AGENT_SKILL_INVALID']));
});

test('a skill\'s SKILL.md opens with a YAML mapping whose name is its directory\'s, in the standard format', async (t) => {
  // Each case: the directory, its SKILL.md, and the refusal's message.
  const cases = [
    ['no frontmatter', 'demo', '# Demo\n', /is missing YAML frontmatter: /u],
    ['frontmatter not closed', 'demo', '---\nname: demo\ndescription: D.\n', /frontmatter is not closed: /u],
    ['invalid YAML', 'demo', '---\nname: [demo\n---\n', /frontmatter is invalid YAML: /u],
    ['not a mapping', 'demo', '---\n- demo\n---\n', /frontmatter must be a mapping: /u],
    ['another directory\'s name', 'demo', '---\nname: other\ndescription: D.\n---\n', /name must match its directory/u],
    ['uppercase', 'Demo', '---\nname: Demo\ndescription: D.\n---\n', /name must match its directory/u],
    ['leading hyphen', '-demo', '---\nname: -demo\ndescription: D.\n---\n', /name must match its directory/u],
    ['trailing hyphen', 'demo-', '---\nname: demo-\ndescription: D.\n---\n', /name must match its directory/u],
    ['double hyphen', 'de--mo', '---\nname: de--mo\ndescription: D.\n---\n', /name must match its directory/u],
    ['underscore', 'de_mo', '---\nname: de_mo\ndescription: D.\n---\n', /name must match its directory/u],
    ['name of 65 characters', 'd'.repeat(65), `---\nname: ${'d'.repeat(65)}\ndescription: D.\n---\n`, /name must match its directory/u],
    ['no description', 'demo', '---\nname: demo\n---\n', /description must contain 1-1024 characters/u],
    ['blank description', 'demo', '---\nname: demo\ndescription: "  "\n---\n', /description must contain 1-1024 characters/u],
    ['description of 1025 characters', 'demo', `---\nname: demo\ndescription: ${'d'.repeat(1025)}\n---\n`, /description must contain 1-1024 characters/u],
  ];
  const outcomes = [];
  for (const [label, name, source, message] of cases) {
    const root = await skillSource(t, name, 'description: D.', { 'SKILL.md': source });
    outcomes.push([label, await planOutcome({ root, path: name }, message)]);
  }
  assert.deepEqual(outcomes, cases.map(([label]) => [label, 'AGENT_SKILL_INVALID']));

  // The limits themselves, and Windows line endings, are accepted.
  const longest = 'd'.repeat(64);
  const accepted = await skillSource(t, longest, '', {
    'SKILL.md': `---\r\nname: ${longest}\r\ndescription: ${'d'.repeat(1024)}\r\n---\r\n\r\nBody.\r\n`,
  });
  assert.equal((await projectSkillPlan(selecting({ root: accepted, path: longest }))).some(({ name }) => name === longest), true);
});

test('a skill\'s Markdown reference that does not decode is refused as malformed, naming it', async (t) => {
  const root = await skillSource(t, 'demo', 'description: D.', {
    'notes.md': '# Notes\n\n[Broken](references/%E0%A4%A.md)\n',
  });
  await assert.rejects(projectSkillPlan(selecting({ root, path: 'demo' })), (error) => {
    assert.equal(error.code, 'AGENT_SKILL_INVALID');
    assert.match(error.message, /contains 1 unresolved or non-portable local Markdown reference: /u);
    assert.deepEqual(error.details.references, [
      { path: 'notes.md', target: 'references/%E0%A4%A.md', line: 3, reason: 'malformed' },
    ]);
    return true;
  });
});

// Whether a project's copies were written by a newer Genesis than the one serving it, by semantic versioning's
// precedence: a Genesis source repository serves itself at the version its package.json gives.
test('the copies\' writer is newer than the serving Genesis by semantic versioning\'s precedence', async (t) => {
  const project = await mkdtemp(path.join(os.tmpdir(), 'genesis-skill-versions-'));
  t.after(() => rm(project, { recursive: true, force: true }));
  await mkdir(path.join(project, 'skills'), { recursive: true });
  await mkdir(path.join(project, '.agents/skills'), { recursive: true });
  const writer = async (running, written) => {
    await writeFile(path.join(project, 'package.json'), JSON.stringify({ name: 'genesis-compiler', version: running }));
    await writeFile(path.join(project, '.agents/skills/.genesis-managed.json'), JSON.stringify({
      schemaVersion: 1, skills: {}, genesisVersion: written,
    }));
    return newerGenesisCopiesWriter(project);
  };
  // [serving Genesis, writer recorded, newer writer or null]
  const cases = [
    ['1.9.0', '1.10.0', '1.10.0'],
    ['1.10.0', '1.9.0', null],
    ['1.0.0', '1.0.0', null],
    ['1.0.0', '2.0.0', '2.0.0'],
    ['1.0.1', '1.0.0', null],
    ['1.0.0', '1.0.0-rc.1', null],
    ['1.0.0-rc.1', '1.0.0', '1.0.0'],
    ['1.0.0-rc.2', '1.0.0-rc.10', '1.0.0-rc.10'],
    ['1.0.0-rc.1', '1.0.0-rc.1.1', '1.0.0-rc.1.1'],
    ['1.0.0-rc.1.1', '1.0.0-rc.1', null],
    ['1.0.0-1', '1.0.0-alpha', '1.0.0-alpha'],
    ['1.0.0-alpha', '1.0.0-1', null],
    ['1.0.0-alpha', '1.0.0-beta', '1.0.0-beta'],
    ['1.0.0+build.1', '1.0.0+build.2', null],
    ['next', '99.0.0', null],
  ];
  const outcomes = [];
  for (const [running, written] of cases) outcomes.push([running, written, await writer(running, written)]);
  assert.deepEqual(outcomes, cases);
});
