import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import fsPromises, { mkdir, mkdtemp, open, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  inspectChanges, inspectClaudeHooks, inspectOpenCodePlugin, inspectPassRun, inspectProject, inspectProjectFormat, inspectSkills, inspectSubsystems,
  listTemplates, syncOpenCodePlugin,
} from '../src/index.js';
import { ignoreManagedCopies, projectPackageName } from '../src/index/agent-skills.js';
import { readBlueprint } from '../src/index/blueprint.js';
import { breakStatus } from '../src/index/breaks.js';
import { readClaudeSessionRender } from '../src/index/claude-session.js';
import { inspectNpmPackages } from '../src/index/code-indexers/npm-packages.js';
import { inspectCodexHooks } from '../src/index/codex-hooks.js';
import { readCollaboration } from '../src/index/collaboration.js';
import { readEngineering, selectEngineeringProfile } from '../src/index/engineering.js';
import { extractionCachePath, loadExtractions } from '../src/index/extraction-cache.js';
import { inspectPassRecord } from '../src/index/pass-record.js';
import { startPass } from '../src/index/pass-start.js';
import { appendFinding, appendLedger, appendTicks, passStatus, runFolder, writeQueue } from '../src/index/pass-state.js';
import { inspectVerification, writeVerification } from '../src/index/project-state.js';
import { OPENCODE_PLUGIN_PATH } from '../src/index/paths.js';
import { changedScreenshots, handoverScreenshots, listScreens } from '../src/index/screenshots.js';
import { readStack } from '../src/index/stack.js';
import { pathState, readRegularFile, sha256 } from '../src/index/utils.js';
import { testProject } from './helpers.js';
import { passProject } from './pass-helpers.js';

// Files Genesis reads from a working tree an agent can write, refused unless each is a regular file: a FIFO would hang
// the read until something writes to it, and a link would read whatever it points at.

// Each time a reader has `fifo` open, opens it for writing, writes `content` and closes it, so a read that waits on it
// ends, having read what the writer chose, however many reads there are; the returned stop ends the trying, as a reader
// that refused the FIFO leaves no one to open it for.
function feedWhenRead(fifo, content) {
  let stopped = false;
  const fed = (async () => {
    while (!stopped) {
      let handle;
      try {
        handle = await open(fifo, constants.O_WRONLY | constants.O_NONBLOCK);
      } catch (error) {
        if (error.code !== 'ENXIO') throw error;
        await new Promise((resolve) => { setTimeout(resolve, 20); });
        continue;
      }
      try { await handle.write(content); } catch (error) {
        if (!['EPIPE', 'EAGAIN'].includes(error.code)) throw error;
      } finally { await handle.close(); }
      // The reader reads to the end before a next one comes, so the next is not fed while this one still reads.
      await new Promise((resolve) => { setTimeout(resolve, 200); });
    }
  })();
  return () => { stopped = true; return fed; };
}

// The read refused with `code`, its message saying the file is no regular file.
const refusedAs = (code) => (read, how) => assert.rejects(read(), (error) => {
  assert.equal(error.code, code, `as ${how}: ${error.message}`);
  assert.match(error.message, /not a regular file/u);
  return true;
});

// The read refused as no regular file, the message naming `relative`.
const notRegular = (relative) => (read, how) => assert.rejects(read(), (error) => {
  assert.equal(error.code, 'FILE_NOT_REGULAR', `${relative} as ${how}: ${error.message}`);
  assert.match(error.message, new RegExp(relative.replaceAll('.', '\\.'), 'u'));
  return true;
});

// `relative` swapped for a FIFO a writer feeds its own content, then for a link to a file outside the project holding
// it (`{}` for a file that is not there); `refused(read, how)` checks each read was refused (by default as no regular
// file), and the file is put back as it was.
async function refusesEach(root, relative, read, refused = notRegular(relative)) {
  const file = path.join(root, relative);
  const outside = path.join(root, '.git/outside', relative.replaceAll('/', '_'));
  await mkdir(path.dirname(file), { recursive: true });
  await mkdir(path.dirname(outside), { recursive: true });
  const existing = await readFile(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  const content = existing ?? '{}\n';
  await writeFile(outside, content);
  try {
    await rm(file, { force: true });
    execFileSync('mkfifo', [file]);
    const stop = feedWhenRead(file, content);
    try { await refused(read, 'a FIFO'); } finally { await stop(); }
    await rm(file);
    await symlink(outside, file);
    await refused(read, 'a link');
  } finally {
    await rm(file, { force: true });
    if (existing !== null) await writeFile(file, existing);
  }
}

test('the pass record files must be regular files', async (t) => {
  const root = await testProject(t, { stack: [] });
  await refusesEach(root, 'genesis/passes.json', () => inspectPassRecord(root));
  await refusesEach(root, 'genesis/passes-added.json', () => inspectPassRecord(root));
});

test('genesis/stack.md must be a regular file', async (t) => {
  const root = await testProject(t, { stack: [] });
  await refusesEach(root, 'genesis/stack.md', () => readStack(root));
  await readStack(root);
});

test('a pass run\'s events file must be a regular file', async (t) => {
  const root = await testProject(t, { stack: [] });
  await refusesEach(root, '.git/genesis/passes/master-pass.events.jsonl', () => inspectPassRun({ projectRoot: root }));
});

test('the verification evidence must be a regular file, or it reads as invalid', async (t) => {
  const root = await testProject(t, { stack: [], commands: ['- Verify `focused`: `node` `test.js`'] });
  const stack = await readStack(root);
  const evidence = await writeVerification({ projectRoot: root, stack });
  assert.deepEqual(await inspectVerification({ projectRoot: root, stack }), { status: 'current', evidence });
  await refusesEach(root, '.genesis/verification.json', () => inspectVerification({ projectRoot: root, stack }), async (read, how) => {
    assert.deepEqual(await read(), { status: 'invalid', evidence: null }, `the evidence as ${how}`);
  });
  assert.equal((await inspectVerification({ projectRoot: root, stack })).status, 'current');
});

test('the project version must be a regular file, or the project needs repair', async (t) => {
  const root = await testProject(t, { stack: [] });
  await refusesEach(root, 'genesis/version', () => inspectProjectFormat({ projectRoot: root }), async (read, how) => {
    const format = await read();
    assert.equal(format.status, 'invalid', `genesis/version as ${how}`);
    assert.equal(format.action, 'repair');
    assert.equal(format.diagnostic.details.cause, 'FILE_NOT_REGULAR');
  });
  assert.equal((await inspectProjectFormat({ projectRoot: root })).status, 'current');
});

test('the Blueprint, subsystem map, collaboration, engineering and Stack customization files must be regular files', async (t) => {
  const root = await testProject(t);
  for (const [relative, read] of [
    ['genesis/blueprint.md', () => readBlueprint(root)],
    ['genesis/subsystems.md', () => inspectSubsystems({ projectRoot: root })],
    ['genesis/collaboration.md', () => readCollaboration(root)],
    ['genesis/engineering.md', () => readEngineering(root)],
    ['genesis/engineering.md', () => selectEngineeringProfile({ profile: 'focused.v1', projectRoot: root })],
    ['genesis/stack/nodejs.md', () => readStack(root)],
  ]) await t.test(relative, () => refusesEach(root, relative, read));
  assert.deepEqual((await inspectProject({ projectRoot: root })).diagnostics, []);
});

test('the opening inspection reports a Stack that is no regular file', async (t) => {
  const root = await testProject(t, { stack: [] });
  await refusesEach(root, 'genesis/stack.md', () => inspectProject({ projectRoot: root }), async (read, how) => {
    const { diagnostics } = await read();
    assert.ok(diagnostics.some(({ code }) => code === 'FILE_NOT_REGULAR'), `genesis/stack.md as ${how}`);
  });
});

test('a pass\'s state files must be regular files', async (t) => {
  const { stateDir, at } = await passProject(t);
  await startPass({ ...at, pass: 'deslop', scope: 'whole' });
  await writeQueue(stateDir, { schema: 'genesis.pass-queue.v1', id: 'q1', request: 'Deslop.', scope: 'whole', verify: 'each', items: [] });
  await appendTicks(runFolder(stateDir, 'deslop'), [{ path: 'src/a.js', at: '2026-12-26T05:00:00Z', by: 'agent', blob: 'b' }]);
  await appendFinding(runFolder(stateDir, 'deslop'), { n: 1, state: 'open' });
  for (const relative of ['queue.json', ...['run.json', 'ledger.tsv', 'ticks.tsv', 'findings.jsonl', 'steps.jsonl'].map((file) => `deslop/run/${file}`)]) {
    await t.test(relative, () => refusesEach(stateDir, relative, () => passStatus({ ...at, pass: 'deslop' })));
  }
  assert.equal((await passStatus({ ...at, pass: 'deslop' })).run.pass, 'deslop');
});

test('a pass\'s state lines are never appended through a link or to a FIFO', async (t) => {
  const { stateDir, at } = await passProject(t);
  await startPass({ ...at, pass: 'deslop', scope: 'whole' });
  const folder = runFolder(stateDir, 'deslop');
  const ledger = path.join(folder, 'ledger.tsv');
  const outside = path.join(stateDir, 'bashrc');
  await writeFile(outside, 'export PATH=/usr/bin\n');
  await rm(ledger);
  await symlink(outside, ledger);
  await assert.rejects(appendLedger(folder, [{ path: 'src/a.js', state: 'unread', info: '' }]), { code: 'FILE_NOT_REGULAR' });
  assert.equal(await readFile(outside, 'utf8'), 'export PATH=/usr/bin\n');
  await rm(ledger);
  // A reader holding the FIFO open lets a write to it go ahead at once, so a write that should have been refused
  // shows rather than waits.
  execFileSync('mkfifo', [ledger]);
  const reader = await open(ledger, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    await assert.rejects(appendLedger(folder, [{ path: 'src/a.js', state: 'unread', info: '' }]), { code: 'FILE_NOT_REGULAR' });
  } finally { await reader.close(); }
});

test('Genesis\'s other state in Git\'s directory and the agents\' hook files must be regular files', async (t) => {
  const root = await testProject(t, { stack: [] });
  await syncOpenCodePlugin({ projectRoot: root });
  await mkdir(path.join(root, '.git/genesis/passes/screens'), { recursive: true });
  await writeFile(path.join(root, '.git/genesis/passes/breaks.json'), '{ "applied": [] }\n');
  await writeFile(path.join(root, '.git/genesis/passes/screens/screens.json'), '{ "screens": [] }\n');
  await writeFile(path.join(root, '.git/genesis/passes/screens/index.json'), '{ "shots": {} }\n');
  await writeFile(path.join(root, '.git/genesis/passes/master-pass.md'), '# Master pass\n\n## Steps\n\nPass: deslop\n');
  await mkdir(path.join(root, '.claude'), { recursive: true });
  await writeFile(path.join(root, '.claude/settings.json'), '{}\n');
  await mkdir(path.join(root, '.codex'), { recursive: true });
  await writeFile(path.join(root, '.codex/hooks.json'), '{}\n');
  await writeFile(path.join(root, '.git/genesis/claude-render.json'), JSON.stringify({ renderedAt: Date.now(), text: 'x', hash: sha256('x'), hostCharacters: 0 }));
  const render = path.join(root, '.git/genesis/claude-render.json');
  for (const [relative, read, refused] of [
    ['.git/genesis/passes/breaks.json', () => breakStatus({ projectRoot: root })],
    ['.git/genesis/passes/screens/screens.json', () => listScreens({ projectRoot: root })],
    ['.git/genesis/passes/screens/index.json', () => changedScreenshots({ projectRoot: root, pass: 'deslop' })],
    ['.git/genesis/passes/master-pass.md', () => handoverScreenshots({ projectRoot: root, pass: 'deslop' })],
    ['.git/genesis/claude-render.json', () => readClaudeSessionRender(render, { since: 0, waitMs: 0 }), async (read, how) => {
      assert.deepEqual(await read(), { status: 'mismatch' }, `the render as ${how}`);
    }],
    ['.agents/skills/.genesis-managed.json', () => inspectSkills({ projectRoot: root }), refusedAs('AGENT_SKILLS_MANIFEST_INVALID')],
    ['.claude/settings.json', () => inspectClaudeHooks({ projectRoot: root }), refusedAs('CLAUDE_SETTINGS_INVALID')],
    ['.codex/hooks.json', () => inspectCodexHooks({ projectRoot: root }), refusedAs('CODEX_HOOKS_INVALID')],
    [OPENCODE_PLUGIN_PATH, () => inspectOpenCodePlugin({ projectRoot: root }), async (read, how) => {
      assert.deepEqual(await read(), { status: 'outdated' }, `the plugin as ${how}`);
    }],
    ['.gitignore', () => ignoreManagedCopies(root)],
  ]) await t.test(relative, () => refusesEach(root, relative, read, refused));
  assert.deepEqual(await inspectOpenCodePlugin({ projectRoot: root }), { status: 'current' });
});

test('package files read from node_modules and the project must be regular files', async (t) => {
  const root = await testProject(t, { stack: [], stackPackages: ['editable-stack'] });
  await writeFile(path.join(root, 'package.json'), '{ "name": "some-app" }\n');
  for (const [relative, read, refused] of [
    ['node_modules/editable-stack/package.json', () => readStack(root, { stackPackages: ['editable-stack'] }), refusedAs('STACK_PACKAGE_INVALID')],
    ['node_modules/editable-stack/genesis.templates.json', () => listTemplates({ projectRoot: root, stackPackages: ['editable-stack'] })],
    ['package.json', () => projectPackageName(root), async (read, how) => {
      assert.equal(await read(), null, `package.json as ${how}`);
    }],
  ]) await t.test(relative, () => refusesEach(root, relative, read, refused));
  assert.equal(await projectPackageName(root), 'some-app');
});

test('an npm declaration is read only as a regular file, and only up to its cap', async (t) => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'genesis-npm-reads-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = '{ "dependencies": {} }\n';
  await writeFile(path.join(root, 'package.json'), manifest);
  const discovery = { adapter: 'npm', packageRoot: 'node_modules', manifests: ['package.json', 'huge/package.json'] };
  const files = [{ path: 'package.json', hash: sha256(manifest), mode: 0o100644 }];
  const unavailable = async () => (await inspectNpmPackages({ projectRoot: root, discovery, files })).diagnostics
    .filter(({ code }) => code === 'NPM_MANIFEST_UNAVAILABLE').map(({ path: file }) => file);
  await refusesEach(root, 'package.json', unavailable, async (read, how) => {
    assert.deepEqual(await read(), ['package.json'], `package.json as ${how}`);
  });
  assert.deepEqual(await unavailable(), []);
  // A declaration far past the cap, sparse so it takes no disk, is never read whole.
  await mkdir(path.join(root, 'huge'));
  const huge = await open(path.join(root, 'huge/package.json'), 'w');
  await huge.truncate(3 * 1024 ** 3);
  await huge.close();
  files.push({ path: 'huge/package.json', hash: sha256(''), mode: 0o100644 });
  assert.deepEqual(await unavailable(), ['huge/package.json']);
  await writeFile(path.join(root, 'small'), '0123456789');
  assert.equal(await readRegularFile(path.join(root, 'small'), { maxBytes: 10 }), '0123456789');
  await assert.rejects(readRegularFile(path.join(root, 'small'), { maxBytes: 9 }), { code: 'FILE_TOO_LARGE' });
});

// 26 Dec 2026 (review): the managed skill copies are working-tree files an agent can replace, and SKILL.md was read
// before the copy's tree refused anything but files: a FIFO there hung skills sync, session start and check.
test('a managed skill copy\'s files must be regular files, or the copy is invalid', async (t) => {
  const root = await testProject(t, { stack: [] });
  // Copies Git does not ignore are checked as source, so an invalid one is reported rather than counted stale.
  await writeFile(path.join(root, '.gitignore'), '');
  const invalid = (diagnostics) => diagnostics.filter(({ code }) => code === 'AGENT_SKILL_INVALID');
  assert.deepEqual(invalid((await inspectSkills({ projectRoot: root })).diagnostics), []);
  await refusesEach(root, '.agents/skills/genesis-project/SKILL.md', () => inspectSkills({ projectRoot: root }), async (read, how) => {
    const found = invalid((await read()).diagnostics);
    assert.equal(found.length, 1, `SKILL.md as ${how}: ${JSON.stringify(found)}`);
    assert.equal(found[0].details.cause, 'FILE_NOT_REGULAR', `SKILL.md as ${how}: ${found[0].message}`);
  });
  assert.deepEqual(invalid((await inspectSkills({ projectRoot: root })).diagnostics), []);
});

// 26 Dec 2026 (review): the extraction cache is in the Git directory, the agent's to write: a FIFO among its entries
// hung genesis index, and a link was read wherever it pointed.
test('an extraction cache entry that is no regular file is extracted again', async (t) => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'genesis-cache-reads-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = path.join(root, 'genesis-cache/extractions');
  const location = extractionCachePath(cache, { version: 1, language: 'shell', variant: 'shell', hash: 'sha256:x' });
  const entry = { path: 'src/a.sh', location };
  await mkdir(path.dirname(location), { recursive: true });
  await writeFile(location, '{ "planted": true }\n');
  assert.deepEqual([...(await loadExtractions(cache, [entry])).values], [['src/a.sh', { planted: true }]]);
  await refusesEach(root, path.relative(root, location), () => loadExtractions(cache, [entry]), async (read, how) => {
    const { values, misses } = await read();
    assert.deepEqual([[...values], misses], [[], [entry]], `the entry as ${how}`);
  });
});

// 26 Dec 2026 (review): the listings' line counts are in the same cache: a FIFO for them hung every listing, and a
// linked folder was read through before the write refused it, or not refused at all when nothing new was counted.
test('the listings\' line counts are read only from a regular file, never through a linked folder', async (t) => {
  const root = await testProject(t, { files: { 'src/a.js': 'a\nb\nc\n' } });
  const git = (args) => execFileSync('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root, encoding: 'utf8' }).trim();
  const commitAll = () => { git(['add', '-A']); git(['commit', '-q', '-m', 'Snapshot']); return git(['rev-parse', 'HEAD']); };
  const since = commitAll();
  await writeFile(path.join(root, 'src/a.js'), 'a\nchanged\nc\n');
  commitAll();
  const relative = path.relative(root, path.join(git(['rev-parse', '--path-format=absolute', '--git-common-dir']), 'genesis-cache/source-lines/lines.json'));
  const listing = () => inspectChanges({ projectRoot: root, since });
  const { sourceLines } = await listing();
  // Counts no listing wrote: read, they would make every file a thousand lines long.
  const counted = JSON.parse(await readFile(path.join(root, relative), 'utf8'));
  const planted = JSON.stringify(Object.fromEntries(Object.keys(counted).map((oid) => [oid, 1000])));
  await writeFile(path.join(root, relative), planted);
  await refusesEach(root, relative, listing, async (read, how) => {
    assert.equal((await read()).sourceLines, sourceLines, `lines.json as ${how}`);
  });
  // Every file counted, the listing writes nothing, and still never reads through the link.
  const outside = path.join(root, '.git/outside-lines');
  await mkdir(outside);
  await writeFile(path.join(outside, 'lines.json'), planted);
  await rm(path.dirname(path.join(root, relative)), { recursive: true });
  await symlink(outside, path.dirname(path.join(root, relative)));
  await assert.rejects(listing(), { code: 'EXTRACTION_CACHE_LINKED' });
  assert.equal(await readFile(path.join(outside, 'lines.json'), 'utf8'), planted);
});

// 26 Dec 2026 (review): a file's state was opened after checking it was a file, waiting on a FIFO swapped in between.
test('a file swapped for a FIFO while its state is read is answered as special, never waited on', async (t) => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'genesis-state-reads-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'swapped');
  await writeFile(file, 'content\n');
  const { lstat } = fsPromises;
  let swapped = false;
  let stop = null;
  fsPromises.lstat = async function swapAfterLstat(target, ...rest) {
    const info = await lstat.call(this, target, ...rest);
    if (String(target) === file && !swapped) {
      swapped = true;
      await rm(file);
      execFileSync('mkfifo', [file]);
      stop = feedWhenRead(file, 'planted\n');
    }
    return info;
  };
  syncBuiltinESMExports();
  try {
    assert.deepEqual(await pathState(file), { exists: true, special: true, mode: null, hash: null });
  } finally {
    fsPromises.lstat = lstat;
    syncBuiltinESMExports();
    await stop?.();
  }
  assert.ok(swapped);
});
