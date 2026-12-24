import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsPromises, { access, readdir, readFile, readlink, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  initialize, inspectAgentIntegrations, inspectSkills, projectSessionContext, syncAgentIntegrations, syncSkills,
} from '../src/index.js';
import { MANAGED_COPIES_GITIGNORE_LINES } from '../src/index/agent-skills.js';
import { checkProject } from '../src/index/check.js';
import { CLAUDE_SESSION_PARTS } from '../src/index/claude-session.js';
import { testProject } from './helpers.js';

// The copies Genesis writes into a project come from the Genesis that runs it, like node_modules: projects ignore
// them, and genesis skills sync, or the next session start, regenerates them.

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../bin/genesis.js', import.meta.url));
const git = (root, args) => exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
const commitAll = async (root) => {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Snapshot']);
};
const status = async (root) => (await git(root, ['status', '--porcelain', '--untracked-files=all'])).stdout;
const own = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
// The block projects already carry, word for word.
const BLOCK = [
  '# Genesis writes its own Agent Skill copies here, from the Genesis that runs it; genesis skills sync regenerates them',
  '/.agents/skills/genesis-*/',
  '/.agents/skills/.genesis-managed.json',
  '/.claude/skills/genesis-*',
  '/.opencode/plugins/genesis-project-guidance.js',
];
const UNTRACK = "git rm -r --cached --ignore-unmatch -- '.agents/skills/genesis-*' .agents/skills/.genesis-managed.json "
  + "'.claude/skills/genesis-*' .opencode/plugins/genesis-project-guidance.js";

async function removeCopies(root) {
  for (const directory of ['.agents', '.claude/skills', '.opencode']) {
    await rm(path.join(root, directory), { recursive: true, force: true });
  }
}

// A fresh clone of a project that ignores its copies: its source, and none of the copies.
async function freshClone(t) {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n');
  await syncSkills({ projectRoot: root });
  await commitAll(root);
  assert.equal(await status(root), '');
  await removeCopies(root);
  return root;
}

async function assertCopiesPresent(root) {
  assert.equal(await readFile(path.join(root, '.agents/skills/genesis-project/SKILL.md'), 'utf8'), await own('skills/genesis-project/SKILL.md'));
  assert.equal(await readlink(path.join(root, '.claude/skills/genesis-project')), '../../.agents/skills/genesis-project');
  assert.equal(
    await readFile(path.join(root, '.opencode/plugins/genesis-project-guidance.js'), 'utf8'),
    await own('plugins/opencode/project-guidance.js'),
  );
  await access(path.join(root, '.agents/skills/.genesis-managed.json'));
}

test('skills sync and init write the ignore block once, and keep the one a project carries', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\ndist');
  const first = await syncSkills({ projectRoot: root });
  assert.equal(first.changedFiles.includes('.gitignore'), true);
  const expected = ['node_modules/', 'dist', ...BLOCK, ''].join('\n');
  assert.equal(await readFile(path.join(root, '.gitignore'), 'utf8'), expected);
  const second = await syncSkills({ projectRoot: root });
  assert.deepEqual(second.changedFiles, []);
  assert.equal(await readFile(path.join(root, '.gitignore'), 'utf8'), expected);

  const carried = ['node_modules/', ...BLOCK, 'dist/', ''].join('\n');
  await writeFile(path.join(root, '.gitignore'), carried);
  assert.equal((await syncSkills({ projectRoot: root })).changedFiles.includes('.gitignore'), false);
  assert.equal(await readFile(path.join(root, '.gitignore'), 'utf8'), carried);

  const initialized = await testProject(t, { stack: [], syncSkills: false });
  await initialize({ projectRoot: initialized });
  await initialize({ projectRoot: initialized });
  const ignore = await readFile(path.join(initialized, '.gitignore'), 'utf8');
  assert.equal(ignore.endsWith(`\n${BLOCK.join('\n')}\n`), true, ignore);
  assert.equal(ignore.split(BLOCK[0]).length, 2, ignore);
});

// 24 Dec 2026 (review): this repository ignores its own managed copies like every project, and nothing checked that
// its .gitignore still carries the block Genesis writes.
test('this repository\'s own .gitignore carries the managed-copy block Genesis writes', async () => {
  assert.deepEqual(MANAGED_COPIES_GITIGNORE_LINES, BLOCK);
  const ignore = await own('.gitignore');
  assert.ok(ignore.includes(`\n${BLOCK.join('\n')}\n`), ignore);
});

test('check reads ignored copies as a local cache: their state never fails it, and it writes nothing', async (t) => {
  const root = await freshClone(t);
  const missing = await checkProject({ projectRoot: root });
  assert.equal(['failed', 'invalid'].includes(missing.status), false, missing.status);
  assert.equal(missing.skills, 'current');
  assert.deepEqual(missing.diagnostics.filter(({ code }) => code.startsWith('AGENT_SKILL')), []);
  await assert.rejects(access(path.join(root, '.agents')), { code: 'ENOENT' });

  await syncSkills({ projectRoot: root });
  const edited = path.join(root, '.agents/skills/genesis-deslop/SKILL.md');
  await writeFile(edited, `${await own('skills/genesis-deslop/SKILL.md')}\nA hand edit.\n`);
  await writeFile(path.join(root, '.agents/skills/genesis-review/SKILL.md'), '');
  const stale = await checkProject({ projectRoot: root });
  assert.equal(['failed', 'invalid'].includes(stale.status), false, stale.status);
  assert.equal(stale.skills, 'current');
  assert.match(await readFile(edited, 'utf8'), /A hand edit/u);
  assert.equal(await status(root), '');
});

test('copies Git tracks behave as before, plus one message naming the fix', async (t) => {
  const root = await testProject(t, { stack: [] });
  await commitAll(root); // the copies committed, as projects did before
  const message = "Git tracks Genesis's Agent Skill copies, which Genesis regenerates in every working copy, like "
    + `node_modules. Run \`genesis skills sync\`, then \`${UNTRACK}\`, and commit.`;

  const checked = await checkProject({ projectRoot: root });
  const tracked = checked.diagnostics.filter(({ code }) => code === 'AGENT_SKILL_COPIES_TRACKED');
  assert.deepEqual(tracked.map(({ message: text }) => text), [message]);
  assert.equal(checked.skills, 'current');

  // A tracked copy is source: check fails on it and neither check nor session start rewrites it.
  const edited = path.join(root, '.agents/skills/genesis-deslop/SKILL.md');
  const handEdit = `${await own('skills/genesis-deslop/SKILL.md')}\nA hand edit.\n`;
  await writeFile(edited, handEdit);
  const stale = await checkProject({ projectRoot: root });
  assert.equal(stale.skills, 'outdated');
  assert.equal(stale.status, 'failed');
  // Genesis's own copies are never committed: the guidance sends the person to untrack them, as the message does.
  assert.doesNotMatch(stale.guidance, /commit the refreshed/u);
  assert.match(stale.guidance, /untrack Genesis's own copies as AGENT_SKILL_COPIES_TRACKED says/u);
  const session = await projectSessionContext({ projectRoot: root });
  assert.match(session.output, /Agent Skill maintenance: .*genesis-deslop is outdated/u);
  assert.equal(session.output.includes(message), true);
  assert.equal(await readFile(edited, 'utf8'), handEdit);
  assert.equal(await status(root), ' M .agents/skills/genesis-deslop/SKILL.md\n');

  // The fix as the message gives it: the copies leave Git and stay on disk, and the next check is clean.
  await syncSkills({ projectRoot: root });
  await exec('sh', ['-c', UNTRACK], { cwd: root });
  await commitAll(root);
  assert.equal(await status(root), '');
  assert.equal((await git(root, ['ls-files', '--', '.agents', '.claude', '.opencode'])).stdout, '');
  await assertCopiesPresent(root);
  assert.equal(await readFile(edited, 'utf8'), await own('skills/genesis-deslop/SKILL.md'));
  const fixed = await checkProject({ projectRoot: root });
  assert.equal(fixed.skills, 'current');
  assert.deepEqual(fixed.diagnostics.filter(({ code }) => code.startsWith('AGENT_SKILL')), []);
});

// Claude starts four session hooks at once, so one sync can meet another's copy just as it lands in the skills folder.
test('a sync that meets another sync\'s copy as it lands finds it whole, and together they record every copy', async (t) => {
  const root = await freshClone(t);
  const skills = path.join(root, '.agents/skills');
  const { rename } = fsPromises;
  let other = null;
  fsPromises.rename = async function landing(from, to, ...rest) {
    const result = await rename.call(this, from, to, ...rest);
    if (!other && String(to).startsWith(`${skills}${path.sep}genesis-`)) {
      // The first write into a copy has landed: a second session hook's sync runs now, before the first goes on.
      other = syncSkills({ projectRoot: root }).then(() => null, (error) => error);
      assert.equal(await other, null, 'the second sync never meets a copy half written');
    }
    return result;
  };
  syncBuiltinESMExports();
  try {
    await syncSkills({ projectRoot: root });
  } finally {
    fsPromises.rename = rename;
    syncBuiltinESMExports();
  }
  assert.ok(other, 'a second sync ran while the first was writing');
  await assertCopiesPresent(root);
  // Every copy is whole, recorded in the manifest as Genesis's, and nothing either sync built is left beside them.
  const names = (await readdir(skills, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort();
  const manifest = JSON.parse(await readFile(path.join(skills, '.genesis-managed.json'), 'utf8'));
  assert.deepEqual(Object.keys(manifest.skills).sort(), names);
  const session = await projectSessionContext({ projectRoot: root });
  assert.doesNotMatch(session.output, /Agent Skill maintenance/u);
  assert.equal(await status(root), '');
});

test('session start regenerates ignored copies that are missing or outdated, with Claude\'s four parts at once', async (t) => {
  const root = await freshClone(t);

  const session = await projectSessionContext({ projectRoot: root });
  assert.doesNotMatch(session.output, /Agent Skill maintenance|Synchronization is an explicit source change/u);
  assert.match(session.output, /Path: `\.agents\/skills\/genesis-project\/SKILL\.md`/u);
  assert.deepEqual(session.warnings, []);
  await assertCopiesPresent(root);
  assert.equal(await status(root), '');

  const edited = path.join(root, '.agents/skills/genesis-review/SKILL.md');
  await writeFile(edited, `${await readFile(edited, 'utf8')}\nA hand edit.\n`);
  await rm(path.join(root, '.opencode'), { recursive: true });
  assert.doesNotMatch((await projectSessionContext({ projectRoot: root })).output, /Agent Skill maintenance/u);
  assert.equal(await readFile(edited, 'utf8'), await own('skills/genesis-review/SKILL.md'));
  await assertCopiesPresent(root);

  // Claude starts its session hooks at once; on a fresh clone each writes whole files, and they deliver one guide.
  await removeCopies(root);
  // No session id, as no input arrives: each part renders the guide itself.
  const environment = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GENESIS_'))),
    GENESIS_HOST_CONTEXT_INPUT: '',
  };
  const parts = await Promise.all(Array.from({ length: CLAUDE_SESSION_PARTS }, (_, index) => index + 1).map((part) => exec(
    process.execPath,
    [cli, 'hook', 'session', '--claude-part', String(part), '--project-root', root],
    { env: environment },
  )));
  const whole = await exec(process.execPath, [cli, 'hook', 'session', '--project-root', root], { env: environment });
  assert.equal(
    parts.map(({ stdout }) => stdout.replace(/^Genesis session guidance, part \d+ of \d+ \(read in numeric order\):\n/u, '')).join(''),
    whole.stdout.trimEnd(),
  );
  assert.doesNotMatch(whole.stdout, /Agent Skill maintenance/u);
  await assertCopiesPresent(root);
  assert.equal(await status(root), '');
});

// A newer Genesis's OpenCode plugin is one of its copies: an older Genesis neither counts it stale nor rewrites it, so
// two machines on different releases do not undo each other's plugin at every session start.
test('an older Genesis leaves the OpenCode plugin a newer Genesis wrote, at session start and at sync', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n');
  await syncSkills({ projectRoot: root });
  const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  await writeFile(manifestPath, JSON.stringify({ ...manifest, genesisVersion: '99.0.0' }));
  const plugin = path.join(root, '.opencode/plugins/genesis-project-guidance.js');
  const newer = `${await own('plugins/opencode/project-guidance.js')}\n// Only the newer Genesis has this.\n`;
  await writeFile(plugin, newer);

  assert.equal((await inspectSkills({ projectRoot: root })).ignored, 'current');
  await projectSessionContext({ projectRoot: root });
  assert.equal(await readFile(plugin, 'utf8'), newer);
  const synced = await syncSkills({ projectRoot: root });
  assert.deepEqual(synced.changedFiles, []);
  assert.equal(await readFile(plugin, 'utf8'), newer);
});

// 24 Dec 2026 (review, owner's answer to question 13): init and the hosts' adapter refresh are explicit, but they
// still never replace a plugin a newer Genesis recorded writing; inspection does not compare it with this one's.
test('init and the agent integrations sync leave the OpenCode plugin a newer Genesis wrote', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n');
  await syncSkills({ projectRoot: root });
  const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  await writeFile(manifestPath, JSON.stringify({ ...manifest, genesisVersion: '99.0.0' }));
  const plugin = path.join(root, '.opencode/plugins/genesis-project-guidance.js');
  const newer = `${await own('plugins/opencode/project-guidance.js')}\n// Only the newer Genesis has this.\n`;
  await writeFile(plugin, newer);

  assert.equal((await inspectAgentIntegrations({ projectRoot: root })).integrations.opencode.status, 'current');
  assert.equal((await syncAgentIntegrations({ projectRoot: root })).changedFiles.includes('.opencode/plugins/genesis-project-guidance.js'), false);
  assert.equal(await readFile(plugin, 'utf8'), newer);
  assert.equal((await initialize({ projectRoot: root })).changedFiles.includes('.opencode/plugins/genesis-project-guidance.js'), false);
  assert.equal(await readFile(plugin, 'utf8'), newer);

  // A recorded release no newer than this one's is replaced as always.
  await writeFile(manifestPath, JSON.stringify({ ...manifest, genesisVersion: '1.0.0' }));
  assert.equal((await inspectAgentIntegrations({ projectRoot: root })).integrations.opencode.status, 'outdated');
  assert.deepEqual((await syncAgentIntegrations({ projectRoot: root })).changedFiles, ['.opencode/plugins/genesis-project-guidance.js']);
  assert.equal(await readFile(plugin, 'utf8'), await own('plugins/opencode/project-guidance.js'));
});

// A manifest Git still tracks is source: session start regenerates no ignored copy while it would rewrite that file.
test('session start writes nothing while Git tracks a managed copy, even when only an ignored copy is stale', async (t) => {
  const root = await testProject(t, { stack: [] });
  await writeFile(path.join(root, '.gitignore'), 'node_modules/\n');
  await syncSkills({ projectRoot: root });
  const manifestPath = path.join(root, '.agents/skills/.genesis-managed.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  await writeFile(manifestPath, JSON.stringify({ ...manifest, genesisVersion: '1.0.0' }));
  await git(root, ['add', '-f', '.agents/skills/.genesis-managed.json']);
  await commitAll(root);
  await rm(path.join(root, '.opencode'), { recursive: true });

  const session = await projectSessionContext({ projectRoot: root });
  assert.match(session.output, /Git tracks Genesis's Agent Skill copies/u);
  assert.equal(await status(root), '');
  await assert.rejects(access(path.join(root, '.opencode')), { code: 'ENOENT' });
});
