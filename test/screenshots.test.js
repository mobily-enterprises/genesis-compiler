import assert from 'node:assert/strict';
import { ChildProcess, execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import {
  addScreen, changedScreenshots, handoverScreenshots, listScreens, listScreenshots, markViewed, pruneScreenshots,
  screenshotPath, takeScreenshots,
} from '../src/index.js';
import { SHOT_THEMES, SHOT_WIDTHS } from '../src/index/screenshots.js';
import { countedWork, runCliInProcess, testProject } from './helpers.js';

const exec = promisify(execFile);
const git = (root, args) => exec('git', ['-c', 'user.name=Genesis Test', '-c', 'user.email=genesis@example.test', ...args], { cwd: root });
const commitAll = async (root) => {
  await git(root, ['add', '-A']);
  await git(root, ['commit', '-q', '-m', 'Snapshot']);
  return (await git(root, ['rev-parse', '--short', 'HEAD'])).stdout.trim();
};
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

// 21 Dec 2026: passes took the same screenshots again on every run, and kept pictures of work since changed as if they
// showed it. A kept screenshot is named after the commit it shows, valid only while HEAD is that commit and the tree is clean.
test('a kept screenshot names its commit, is refused for uncommitted work, and goes stale at the next commit', async (t) => {
  const root = await testProject(t, { files: { 'src/app.js': 'export const app = 1;\n' } });
  const shot = { projectRoot: root, screen: 'sign-in', width: 390, theme: 'dark' };
  // Uncommitted work has no screenshot kept: it is refused before any part is used.
  await assert.rejects(screenshotPath(shot), { code: 'SHOTS_DIRTY', message: /commit first.*pass's own folder/su });
  const first = await commitAll(root);

  const taken = await screenshotPath(shot);
  assert.equal(taken.commit, first);
  assert.equal(taken.name, `${first}__sign-in__default__390__dark__guest.png`);
  assert.equal(path.basename(taken.path), taken.name);
  for (const bad of [{ screen: 'Sign In' }, { state: 'a_b' }, { role: '' }, { width: 0 }, { width: '12px' }, { theme: 'blue' }]) {
    const part = Object.keys(bad)[0];
    await assert.rejects(screenshotPath({ ...shot, ...bad }), { code: 'SHOTS_INVALID', message: new RegExp(`'s ${part} `, 'u') }, part);
  }

  // A picture written at the returned path is valid; a file not named by the pattern is stale.
  await writeFile(taken.path, PNG);
  await writeFile(path.join(path.dirname(taken.path), 'notes.png'), PNG);
  const listed = await listScreenshots({ projectRoot: root });
  assert.deepEqual(listed, { commit: first, clean: true, stale: ['notes.png'], valid: [{ name: taken.name, path: taken.path,
    screen: 'sign-in', state: 'default', width: 390, theme: 'dark', role: 'guest' }] });

  // After a new commit it is stale: prune removes it and keeps the one taken at the new HEAD.
  await writeFile(path.join(root, 'src/app.js'), 'export const app = 2;\n');
  assert.deepEqual((await listScreenshots({ projectRoot: root })).valid, [], 'nothing is valid with a dirty tree');
  const second = await commitAll(root);
  const current = await screenshotPath({ ...shot, state: 'error', role: 'admin', width: '1280', theme: 'light' });
  assert.equal(current.name, `${second}__sign-in__error__1280__light__admin.png`);
  await writeFile(current.path, PNG);
  assert.deepEqual(await pruneScreenshots({ projectRoot: root, stale: true }), { removed: ['notes.png', taken.name].sort() });
  assert.deepEqual((await listScreenshots({ projectRoot: root })).valid.map(({ name }) => name), [current.name]);
  // A pass that starts editing before it prunes keeps the pictures of HEAD a pass before it left: they are not valid
  // while the tree is dirty, but become valid again once the work is committed or put back.
  await writeFile(path.join(root, 'src/app.js'), 'export const app = 3;\n');
  assert.deepEqual(await pruneScreenshots({ projectRoot: root, stale: true }), { removed: [] });
  await writeFile(path.join(root, 'src/app.js'), 'export const app = 2;\n');

  // The command line: path prints the path, list --json gives the result, a wrong shape is refused.
  const cliPath = await runCliInProcess(['shots', 'path', '--screen', 'home', '--width', '768', '--theme', 'light', '--project-root', root]);
  assert.equal(cliPath.stdout.trim(), path.join(path.dirname(current.path), `${second}__home__default__768__light__guest.png`), cliPath.stderr);
  const cliList = JSON.parse((await runCliInProcess(['shots', 'list', '--json', '--project-root', root])).stdout);
  assert.deepEqual(cliList.valid.map(({ name }) => name), [current.name]);
  assert.match((await runCliInProcess(['shots', 'remove', '--project-root', root])).stderr, /CLI_SHOTS_ACTION_REQUIRED/u);
  // 26 Dec 2026 (security pass): an action named like a property every object inherits passed for one and fell
  // through to prune.
  for (const action of ['constructor', 'valueOf', 'toString']) {
    assert.match((await runCliInProcess(['shots', action, '--project-root', root])).stderr, /CLI_SHOTS_ACTION_REQUIRED/u, action);
  }
  // As text: list names each valid picture and counts the stale ones, prune names what it removed or says it removed
  // nothing.
  await writeFile(path.join(path.dirname(current.path), 'notes.png'), PNG);
  const text = async (args) => (await runCliInProcess(['shots', ...args, '--project-root', root])).stdout;
  assert.equal(await text(['list']), `${current.name}\n1 stale (genesis shots prune --stale removes them)\n`);
  assert.equal(await text(['prune', '--stale']), 'notes.png\n');
  assert.equal(await text(['prune', '--stale']), 'Nothing removed.\n');

  assert.deepEqual(await pruneScreenshots({ projectRoot: root, all: true }), { removed: [current.name] });
  assert.deepEqual(await listScreenshots({ projectRoot: root }), { commit: second, clean: true, valid: [], stale: [] });
  assert.equal(await text(['list']), 'No valid screenshot.\n0 stale (genesis shots prune --stale removes them)\n');
});

// 22 Dec 2026: one width and theme set for every pass that takes screenshots, declared here once.
test('every screenshot pass shoots one shared set of widths and themes', () => {
  assert.deepEqual(SHOT_WIDTHS, [390, 768, 1280]);
  assert.deepEqual(SHOT_THEMES, ['light', 'dark']);
});

// A camera as a project declares one: it writes, at {output}, bytes made of what it was asked for and the line of the
// project's content.txt that names the screen's path, so changing that line changes only that screen's pictures.
const camera = (root) => [process.execPath, '-e', `const fs = require('node:fs');
const [url, width, theme, output] = process.argv.slice(1);
const content = fs.readFileSync(${JSON.stringify(path.join(root, 'content.txt'))}, 'utf8');
fs.writeFileSync(output, [url, width, theme, content.split('\\n').find((line) => line.startsWith(url + '='))].join(' '));`,
'{url}', '{width}', '{theme}', '{output}'];
const shotsFolder = (root) => path.join(root, '.git/genesis/passes/screens');
const readIndex = async (root) => JSON.parse(await readFile(path.join(shotsFolder(root), 'index.json'), 'utf8')).shots;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
// The pictures take shoots of one screen at a commit, in its order: every width, each in every theme.
const shotsOf = (commit, screen, role = 'guest') => SHOT_WIDTHS.flatMap((width) => SHOT_THEMES.map((theme) => (
  `${commit}__${screen}__default__${width}__${theme}__${role}.png`)));
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/u;
const CONTENT = '/home=1\n/settings=1\n';

// 21 Dec 2026: every pass took its screenshots by hand, one at a time. The app's one screen list is shared by every
// pass, and one command takes every screen at every width and theme with the project's own camera.
test('shots take photographs every listed screen at every width and theme with the project\'s camera', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  const take = (options = {}) => takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera: camera(root), ...options });
  await assert.rejects(take(), { code: 'SHOTS_DIRTY' });
  const head = await commitAll(root);
  await assert.rejects(take(), { code: 'SHOTS_NO_SCREENS', message: /shots screens add/u });
  assert.equal((await runCliInProcess(['shots', 'screens', 'list', '--project-root', root])).stdout, 'No screen listed.\n');

  // One list for the app: an entry with the same name, state and role is replaced in place.
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  await addScreen({ projectRoot: root, name: 'settings', path: '/old-settings', role: 'admin' });
  await addScreen({ projectRoot: root, name: 'settings', path: '/settings', role: 'admin' });
  await assert.rejects(addScreen({ projectRoot: root, name: 'about', path: 'about' }), { code: 'SHOTS_INVALID', message: /path/u });
  await assert.rejects(addScreen({ projectRoot: root, name: 'About', path: '/about' }), { code: 'SHOTS_INVALID', message: /name/u });
  assert.deepEqual(await listScreens({ projectRoot: root }), { screens: [
    { name: 'home', path: '/home', state: 'default', role: 'guest' },
    { name: 'settings', path: '/settings', state: 'default', role: 'admin' },
  ] });
  await assert.rejects(take({ pass: 'no-such-pass' }), { code: 'SHOTS_INVALID', message: /no-such-pass/u });

  const expected = [...shotsOf(head, 'home'), ...shotsOf(head, 'settings', 'admin')];
  assert.deepEqual(await take(), { commit: head, taken: expected, kept: [], failed: [] });
  const index = await readIndex(root);
  assert.deepEqual(Object.keys(index).sort(), [...expected].sort());
  for (const name of expected) {
    const [, screen, state, width, theme, role] = name.slice(0, -4).split('__');
    const bytes = await readFile(path.join(shotsFolder(root), name));
    const url = `/${screen}`;
    assert.equal(bytes.toString(), `${url} ${width} ${theme} ${url}=1`, name);
    const { takenAt, ...entry } = index[name];
    assert.match(takenAt, ISO);
    assert.deepEqual(entry, { pass: 'ui-pass', commit: head, screen, state, width: Number(width), theme, role,
      sha256: sha256(bytes), viewed: null, unchanged: null }, name);
  }

  // A camera that writes no picture stops the take, naming the shot and saying why.
  const silent = [process.execPath, '-e', 'process.stderr.write("no browser here")', '{output}'];
  await assert.rejects(take({ camera: silent, again: true }), { code: 'SHOTS_CAMERA_FAILED', message: new RegExp(`${expected[0]}.*no browser here`, 'su') });
  // The earlier picture at that path, and what the index knew of it, are gone: nothing passes for the camera's.
  assert.equal((await readIndex(root))[expected[0]], undefined);
  await assert.rejects(readFile(path.join(shotsFolder(root), expected[0])), { code: 'ENOENT' });
  // A camera that fails says what it printed.
  const failing = [process.execPath, '-e', 'process.stderr.write("lens cap on"); process.exit(3)', '{output}'];
  await assert.rejects(take({ camera: failing, again: true }), { code: 'SHOTS_CAMERA_FAILED', message: new RegExp(`${expected[0]}.*lens cap on`, 'su') });

  // The command line: screens add and list, and take with the camera after --.
  const added = await runCliInProcess(['shots', 'screens', 'add', 'about', '/about', '--state', 'empty', '--project-root', root]);
  assert.equal(added.code, 0, added.stderr);
  const listed = JSON.parse((await runCliInProcess(['shots', 'screens', 'list', '--json', '--project-root', root])).stdout);
  assert.deepEqual(listed.screens.at(-1), { name: 'about', path: '/about', state: 'empty', role: 'guest' });
  assert.equal((await runCliInProcess(['shots', 'screens', 'list', '--project-root', root])).stdout,
    'home /home (state default, role guest)\nsettings /settings (state default, role admin)\nabout /about (state empty, role guest)\n');
  const cliTake = await runCliInProcess(['shots', 'take', '--pass', 'ux-pass', '--project-root', root, '--', ...camera(root)]);
  assert.equal(cliTake.code, 0, cliTake.stderr);
  assert.match(cliTake.stdout, new RegExp(`${head}__about__empty__1280__dark__guest\\.png\\n18 taken at ${head}`, 'u'));
  assert.equal((await readIndex(root))[expected[0]].pass, 'ux-pass');
  assert.match((await runCliInProcess(['shots', 'take', '--pass', 'ux-pass', '--project-root', root])).stderr, /CLI_SHOTS_ACTION_REQUIRED/u);
  assert.match((await runCliInProcess(['shots', 'list', '--pass', 'ux-pass', '--project-root', root])).stderr, /CLI_OPTION_NOT_APPLICABLE/u);
});

// 30 Dec 2026 (whs2 UX pass): shots take cost about 3.5 hours: every run retook every picture, one camera timeout threw
// away the rest, and pictures were taken one at a time.
test('shots take resumes: a picture this pass already has at this commit is kept, and --again retakes it', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  const head = await commitAll(root);
  const take = (options = {}) => takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: camera(root), ...options });
  await take();
  const first = await readIndex(root);
  // One picture is lost from disk: only it is taken again.
  const lost = shotsOf(head, 'home')[2];
  await rm(path.join(shotsFolder(root), lost));
  const counting = [process.execPath, '-e', `require('node:fs').appendFileSync(${JSON.stringify(path.join(root, '.git/camera-runs'))}, 'x'); ${camera(root)[2]}`, ...camera(root).slice(3)];
  assert.deepEqual(await take({ camera: counting }), { commit: head, taken: [lost], kept: shotsOf(head, 'home').filter((name) => name !== lost), failed: [] });
  assert.equal(await readFile(path.join(root, '.git/camera-runs'), 'utf8'), 'x');
  assert.equal((await readIndex(root))[shotsOf(head, 'home')[0]].takenAt, first[shotsOf(head, 'home')[0]].takenAt);
  const again = await take({ camera: counting, again: true });
  assert.deepEqual(again.taken, shotsOf(head, 'home'));
  assert.equal((await readFile(path.join(root, '.git/camera-runs'), 'utf8')).length, 7);
});

test('a picture that fails is taken once more, then left: the others still land, and the run names it and fails', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  const head = await commitAll(root);
  const tries = path.join(root, '.git/tries');
  // The camera fails every 768-wide dark picture; it counts its tries.
  const flaky = [process.execPath, '-e', `const [url, width, theme, output] = process.argv.slice(1);
require('node:fs').appendFileSync(${JSON.stringify(tries)}, width + theme + '\\n');
if (width === '768' && theme === 'dark') { process.stderr.write('timed out'); process.exit(1); }
require('node:fs').writeFileSync(output, url + width + theme);`, '{url}', '{width}', '{theme}', '{output}'];
  const bad = `${head}__home__default__768__dark__guest.png`;
  const error = await takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: flaky }).catch((caught) => caught);
  assert.equal(error.code, 'SHOTS_CAMERA_FAILED');
  assert.match(error.message, new RegExp(`1 of 6 pictures failed.*${bad}.*timed out`, 'su'));
  assert.deepEqual(error.details.failed.map(({ name }) => name), [bad]);
  assert.deepEqual(Object.keys(await readIndex(root)).sort(), shotsOf(head, 'home').filter((name) => name !== bad).sort());
  assert.equal((await readFile(tries, 'utf8')).split('\n').filter((line) => line === '768dark').length, 2);
  const cli = await runCliInProcess(['shots', 'take', '--pass', 'ux-pass', '--project-root', root, '--', ...flaky]);
  assert.equal(cli.code, 1);
  assert.match(cli.stderr, /SHOTS_CAMERA_FAILED: 1 of 6 pictures failed/u);
});

test('shots take takes several pictures at once, three by default, and as many as --parallel says', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  await addScreen({ projectRoot: root, name: 'settings', path: '/settings' });
  await commitAll(root);
  const marks = path.join(root, '.git/marks');
  // The camera notes when it starts and ends; the most running at once is how many overlapped.
  const slow = [process.execPath, '-e', `const fs = require('node:fs'); const [output] = process.argv.slice(1);
fs.appendFileSync(${JSON.stringify(marks)}, '+\\n'); setTimeout(() => { fs.writeFileSync(output, output); fs.appendFileSync(${JSON.stringify(marks)}, '-\\n'); }, 150);`, '{output}'];
  const most = async () => {
    let running = 0; let peak = 0;
    for (const mark of (await readFile(marks, 'utf8')).split('\n').filter(Boolean)) { running += mark === '+' ? 1 : -1; peak = Math.max(peak, running); }
    await rm(marks);
    return peak;
  };
  assert.equal((await takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: slow })).taken.length, 12);
  assert.equal(await most(), 3);
  await takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: slow, again: true, parallel: 1 });
  assert.equal(await most(), 1);
  await assert.rejects(takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: slow, parallel: 0 }), { code: 'SHOTS_INVALID' });
});

// 21 Dec 2026: passes looked at every screenshot again although most showed exactly what the last commit's did. A
// picture identical to the same picture at the previous commit is recorded as unchanged, with both fingerprints.
test('shots changed lists only pictures that differ from the previous commit\'s, and viewed records each look', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  await addScreen({ projectRoot: root, name: 'settings', path: '/settings' });
  const a = await commitAll(root);
  // The first take ever has nothing to compare with: everything changed.
  await takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: camera(root) });
  const first = await changedScreenshots({ projectRoot: root, pass: 'ux-pass' });
  const atA = [...shotsOf(a, 'home'), ...shotsOf(a, 'settings')];
  assert.deepEqual(first, { commit: a, unchanged: [], seen: [],
    changed: atA.map((name) => ({ name, path: path.join(shotsFolder(root), name) })) });

  // Only settings shows content that changed; another pass's pictures of the earlier commit count as well.
  await writeFile(path.join(root, 'content.txt'), '/home=1\n/settings=2\n');
  const b = await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera: camera(root) });
  const second = await changedScreenshots({ projectRoot: root, pass: 'ui-pass' });
  assert.deepEqual(second, { commit: b, unchanged: shotsOf(b, 'home'), seen: [],
    changed: shotsOf(b, 'settings').map((name) => ({ name, path: path.join(shotsFolder(root), name) })) });
  const index = await readIndex(root);
  shotsOf(b, 'home').forEach((name, position) => {
    const previous = shotsOf(a, 'home')[position];
    assert.deepEqual(index[name].unchanged, { previous, sha256: index[previous].sha256 }, name);
    assert.equal(index[name].sha256, index[previous].sha256);
  });
  for (const name of shotsOf(b, 'settings')) assert.equal(index[name].unchanged, null, name);

  const seen = second.changed[0].name;
  await markViewed({ projectRoot: root, names: [seen] });
  assert.match((await readIndex(root))[seen].viewed, ISO);
  await assert.rejects(markViewed({ projectRoot: root, names: [seen, 'nope.png'] }), { code: 'SHOTS_UNKNOWN', message: /nope\.png/u });

  // The command line: changed prints each changed path and the counts; viewed records the names it is given.
  const cliChanged = await runCliInProcess(['shots', 'changed', '--pass', 'ui-pass', '--project-root', root]);
  // The one already viewed is no longer listed to open (22 Dec 2026, second simulation).
  const stillToOpen = second.changed.filter(({ name }) => name !== seen);
  assert.equal(cliChanged.stdout, `${stillToOpen.map(({ path: file }) => file).join('\n')}\n5 changed, 6 unchanged, 1 already viewed\n`, cliChanged.stderr);
  const cliViewed = await runCliInProcess(['shots', 'viewed', second.changed[1].name, '--project-root', root]);
  assert.equal(cliViewed.code, 0, cliViewed.stderr);
  assert.match((await readIndex(root))[second.changed[1].name].viewed, ISO);
  assert.equal(cliViewed.stdout, `1 viewed at ${(await readIndex(root))[second.changed[1].name].viewed}\n`);

  // 22 Dec 2026 (simulation): the next pass starts at the commit the last one handed over at and retakes every
  // screen; an identical picture keeps what is already known of it (its view, its unchanged record), so a pass that
  // commits nothing is not asked to open again what it opened at its start.
  const before = await readIndex(root);
  await takeScreenshots({ projectRoot: root, pass: 'quality-pass', camera: camera(root) });
  const after = await readIndex(root);
  assert.equal(after[seen].viewed, before[seen].viewed);
  assert.deepEqual(after[shotsOf(b, 'home')[0]].unchanged, before[shotsOf(b, 'home')[0]].unchanged);
  assert.equal(after[seen].pass, 'quality-pass');
  // 22 Dec 2026 (second simulation): a pass starting on the commit the last one handed over at was told to open again
  // every picture already opened there. A picture already viewed at this commit is listed as seen, not changed.
  const again = await changedScreenshots({ projectRoot: root, pass: 'quality-pass' });
  assert.ok(again.seen.includes(seen), 'a picture viewed at this commit is seen');
  assert.ok(!again.changed.some(({ name }) => name === seen), 'and not listed to open again');
  const cliAgain = await runCliInProcess(['shots', 'changed', '--pass', 'quality-pass', '--project-root', root]);
  assert.match(cliAgain.stdout, new RegExp(`${again.changed.length} changed, ${again.unchanged.length} unchanged, ${again.seen.length} already viewed\\n$`, 'u'), cliAgain.stderr);
});

// A picture is compared with the same shot at the most recent earlier commit that has one, never an older one: the
// screen changed at b, so c's picture is unchanged from b's although it differs from a's.
test('shots changed compares with the most recent earlier commit\'s picture', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: camera(root) });
  await writeFile(path.join(root, 'content.txt'), '/home=2\n');
  const b = await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: camera(root) });
  await writeFile(path.join(root, 'work.txt'), 'unrelated\n');
  const c = await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera: camera(root) });
  const compared = await changedScreenshots({ projectRoot: root, pass: 'ui-pass' });
  assert.deepEqual(compared, { commit: c, changed: [], unchanged: shotsOf(c, 'home'), seen: [] });
  const index = await readIndex(root);
  shotsOf(c, 'home').forEach((name, position) => assert.equal(index[name].unchanged.previous, shotsOf(b, 'home')[position], name));
});

// A picture taken on another branch is not an earlier picture of HEAD's: only commits HEAD descends from count.
test('shots changed ignores pictures of commits HEAD does not descend from', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: camera(root) });
  await git(root, ['checkout', '-q', '-b', 'side']);
  await writeFile(path.join(root, 'content.txt'), '/home=2\n');
  await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: camera(root) });
  await git(root, ['checkout', '-q', '-']);
  // The same content as the side branch's picture, on a commit that does not descend from it (and is not the same
  // commit: another file differs).
  await writeFile(path.join(root, 'content.txt'), '/home=2\n');
  await writeFile(path.join(root, 'work.txt'), 'main\n');
  const head = await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera: camera(root) });
  assert.deepEqual(await changedScreenshots({ projectRoot: root, pass: 'ui-pass' }), { commit: head, unchanged: [], seen: [],
    changed: shotsOf(head, 'home').map((name) => ({ name, path: path.join(shotsFolder(root), name) })) });
});

// The folder is in Git's own directory, which the agent writes: what its files hold is checked again when read, and a
// link in place of the folder is refused, so no file of it makes Genesis pass an option to Git or the camera, or write
// or delete outside the folder.
test('shots changed passes Git only the index\'s commit ids, never an option planted there', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  const head = await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera: camera(root) });
  const owned = path.join(root, '.git/owned');
  const index = await readIndex(root);
  const planted = { ...index[shotsOf(head, 'home')[0]], commit: `--output=${owned}` };
  await writeFile(path.join(shotsFolder(root), 'index.json'), JSON.stringify({ shots: { ...index, [`abcd${head}__home__default__390__dark__guest.png`]: planted } }));
  await assert.rejects(changedScreenshots({ projectRoot: root, pass: 'ui-pass' }), { code: 'SHOTS_INVALID', message: /index\.json/u });
  await assert.rejects(readFile(owned), { code: 'ENOENT' });
});

// 26 Dec 2026 (security pass review): an index.json of {"shots":null} broke changed, viewed and take with a bare
// TypeError, take writing null back, and a key with ../ made changed list a file outside the folder to open. The index
// is refused, naming it, unless it holds pictures as take names and records them.
test('shots refuse an index that holds anything but pictures as take records them, changing nothing', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  const head = await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera: camera(root) });
  const index = await readIndex(root);
  const name = shotsOf(head, 'home')[0];
  const file = path.join(shotsFolder(root), 'index.json');
  for (const held of [
    {},
    { shots: null },
    { shots: [] },
    { shots: { ...index, '../../../../outside.png': { ...index[name] } } },
    { shots: { ...index, [name]: null } },
    { shots: { ...index, [name]: { ...index[name], commit: 7 } } },
  ]) {
    const text = JSON.stringify(held);
    await writeFile(file, text);
    for (const [operation, run] of [
      ['changed', () => changedScreenshots({ projectRoot: root, pass: 'ui-pass' })],
      ['viewed', () => markViewed({ projectRoot: root, names: [name] })],
      ['take', () => takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera: camera(root) })],
      ['handover', () => handoverScreenshots({ projectRoot: root, pass: 'ui-pass' })],
    ]) {
      await assert.rejects(run(), { code: 'SHOTS_INVALID', message: /index\.json/u }, `${operation} with ${text}`);
      assert.equal(await readFile(file, 'utf8'), text, `${operation} leaves ${text} as it was`);
    }
  }
});

test('shots refuse a screen list entry addScreen would refuse, before any picture is taken or listed', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await commitAll(root);
  await mkdir(shotsFolder(root), { recursive: true });
  const list = path.join(shotsFolder(root), 'screens.json');
  for (const screen of [
    { name: 'x/../../../../owned', path: '/home', state: 'default', role: 'guest' },
    { name: 'home', path: '--flag=1', state: 'default', role: 'guest' },
    { name: 'home', path: '/home', state: '../up', role: 'guest' },
    { name: 'home', path: '/home', state: 'default', role: 7 },
  ]) {
    await writeFile(list, JSON.stringify({ screens: [screen] }));
    await assert.rejects(takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera: camera(root) }), { code: 'SHOTS_INVALID', message: /screens\.json/u }, JSON.stringify(screen));
    await assert.rejects(listScreens({ projectRoot: root }), { code: 'SHOTS_INVALID' }, JSON.stringify(screen));
  }
  await writeFile(list, JSON.stringify({ screens: 'home' }));
  await assert.rejects(listScreens({ projectRoot: root }), { code: 'SHOTS_INVALID', message: /screens\.json/u });
  assert.deepEqual((await readdir(path.join(root, '.git'))).filter((name) => name.startsWith('owned')), []);
  assert.deepEqual((await readdir(shotsFolder(root))).filter((name) => name.endsWith('.png')), []);
});

test('shots refuse a screenshots folder that is a link, deleting nothing where it points', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await commitAll(root);
  const outside = path.join(root, '.git/outside');
  await mkdir(path.join(outside, 'screens'), { recursive: true });
  await writeFile(path.join(outside, 'screens/holiday.png'), PNG);
  await writeFile(path.join(outside, 'holiday.png'), PNG);
  for (const [link, target] of [[shotsFolder(root), outside], [path.dirname(shotsFolder(root)), outside]]) {
    await rm(path.join(root, '.git/genesis'), { recursive: true, force: true });
    await mkdir(path.dirname(link), { recursive: true });
    await symlink(target, link);
    await assert.rejects(pruneScreenshots({ projectRoot: root, all: true }), { code: 'SHOTS_FOLDER_LINKED' });
    await assert.rejects(screenshotPath({ projectRoot: root, screen: 'home', width: 390, theme: 'dark' }), { code: 'SHOTS_FOLDER_LINKED' });
    await assert.rejects(addScreen({ projectRoot: root, name: 'home', path: '/home' }), { code: 'SHOTS_FOLDER_LINKED' });
  }
  assert.deepEqual([(await readdir(outside)).sort(), await readdir(path.join(outside, 'screens'))], [['holiday.png', 'screens'], ['holiday.png']]);
});

// 21 Dec 2026: prune with no option deleted pictures a pass that followed still needed. Each prune names whose
// pictures go: other commits', one pass's, or everyone's.
test('shots prune removes stale pictures, one pass\'s, or all, with their index entries', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  const a = await commitAll(root);
  const take = (pass) => takeScreenshots({ projectRoot: root, pass, camera: camera(root) });
  await take('ux-pass');
  await writeFile(path.join(root, 'content.txt'), '/home=2\n');
  const b = await commitAll(root);
  await take('ui-pass');

  await assert.rejects(pruneScreenshots({ projectRoot: root }), { code: 'SHOTS_INVALID', message: /--stale, --pass <id> or --all/u });
  // One pass's pictures go, even of HEAD; the other pass's stay, even of an earlier commit.
  assert.deepEqual(await pruneScreenshots({ projectRoot: root, pass: 'ui-pass' }), { removed: [...shotsOf(b, 'home')].sort() });
  assert.deepEqual(Object.keys(await readIndex(root)).sort(), [...shotsOf(a, 'home')].sort());
  assert.deepEqual((await listScreenshots({ projectRoot: root })).stale, [...shotsOf(a, 'home')].sort());

  await take('ui-pass');
  assert.deepEqual(await pruneScreenshots({ projectRoot: root, stale: true }), { removed: [...shotsOf(a, 'home')].sort() });
  assert.deepEqual(Object.keys(await readIndex(root)).sort(), [...shotsOf(b, 'home')].sort());

  const cliPrune = await runCliInProcess(['shots', 'prune', '--project-root', root]);
  assert.match(cliPrune.stderr, /--stale.*--pass <id>.*--all/u);
  assert.notEqual(cliPrune.code, 0);
  const cliAll = await runCliInProcess(['shots', 'prune', '--all', '--json', '--project-root', root]);
  assert.deepEqual(JSON.parse(cliAll.stdout), { removed: [...shotsOf(b, 'home')].sort() });
  assert.deepEqual(await readIndex(root), {});
  assert.deepEqual(await listScreenshots({ projectRoot: root }), { commit: b, clean: true, valid: [], stale: [] });
});

// 21 Dec 2026: passes handed over with changed screenshots nobody had opened. Handover names every reason it refuses.
test('shots handover refuses until the pass\'s pictures of HEAD are taken and the changed ones viewed', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  const handover = () => handoverScreenshots({ projectRoot: root, pass: 'ui-pass' });
  await assert.rejects(handover(), { code: 'SHOTS_HANDOVER_REFUSED', message: /not yet committed.*no screenshot/su });
  const a = await commitAll(root);
  await assert.rejects(handover(), (error) => error.code === 'SHOTS_HANDOVER_REFUSED'
    && /no screenshot/u.test(error.message) && !/not yet committed/u.test(error.message));

  await takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera: camera(root) });
  // Never compared, or changed: each needs a recorded view.
  await assert.rejects(handover(), { code: 'SHOTS_HANDOVER_REFUSED', message: new RegExp(`6 changed.*${shotsOf(a, 'home')[5]}`, 'su') });
  const { changed } = await changedScreenshots({ projectRoot: root, pass: 'ui-pass' });
  await markViewed({ projectRoot: root, names: changed.slice(1).map(({ name }) => name) });
  await assert.rejects(handover(), { code: 'SHOTS_HANDOVER_REFUSED', message: new RegExp(`1 changed.*${changed[0].name}`, 'su') });
  const refused = await runCliInProcess(['shots', 'handover', '--pass', 'ui-pass', '--project-root', root]);
  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, new RegExp(`SHOTS_HANDOVER_REFUSED.*1 changed.*${changed[0].name}`, 'su'));
  await markViewed({ projectRoot: root, names: [changed[0].name] });
  assert.deepEqual(await handover(), { ok: true, commit: a, changed: 6, unchanged: 0, viewed: 6 });
  const handed = await runCliInProcess(['shots', 'handover', '--pass', 'ui-pass', '--json', '--project-root', root]);
  assert.deepEqual(JSON.parse(handed.stdout), { ok: true, commit: a, changed: 6, unchanged: 0, viewed: 6 }, handed.stderr);
  assert.equal((await runCliInProcess(['shots', 'handover', '--pass', 'ui-pass', '--project-root', root])).stdout,
    `Ready to hand over at ${a}: 6 changed, 0 unchanged, 6 viewed\n`);
});

// What a call costs in Git: the processes it starts and the bytes they print.
async function gitWork(work) {
  const { spawn } = ChildProcess.prototype;
  const cost = { processes: 0, bytes: 0 };
  ChildProcess.prototype.spawn = function counted(...args) {
    const child = spawn.apply(this, args);
    cost.processes += 1;
    this.stdout?.on('data', (chunk) => { cost.bytes += chunk.length; });
    return child;
  };
  try { await work(); } finally { ChildProcess.prototype.spawn = spawn; }
  return cost;
}

// 24 Dec 2026 (review): shots changed listed HEAD's whole history to place the few commits its pictures were taken at,
// so it cost more the older the repository. It reads history back only as far as the oldest of those commits.
test('shots changed reads no more history than the commits its pictures were taken at', async (t) => {
  const root = await testProject(t, { files: { 'content.txt': CONTENT } });
  // 300 commits from long before any picture, made by one Git process.
  const branch = (await git(root, ['symbolic-ref', 'HEAD'])).stdout.trim();
  const old = Array.from({ length: 300 }, (_, index) => `commit ${branch}\ncommitter Genesis Test <genesis@example.test> ${1_000_000_000 + index * 60} +0000\ndata 4\nold\n\n`);
  execFileSync('git', ['fast-import', '--quiet'], { cwd: root, input: old.join('') });
  await addScreen({ projectRoot: root, name: 'home', path: '/home' });
  await addScreen({ projectRoot: root, name: 'settings', path: '/settings' });
  const a = await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ux-pass', camera: camera(root) });
  await writeFile(path.join(root, 'content.txt'), '/home=1\n/settings=2\n');
  const b = await commitAll(root);
  await takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera: camera(root) });
  let changed;
  const cost = await gitWork(async () => { changed = await changedScreenshots({ projectRoot: root, pass: 'ui-pass' }); });
  // The earlier commit's pictures are still found.
  assert.deepEqual([changed.unchanged, changed.changed.length], [shotsOf(b, 'home'), shotsOf(a, 'settings').length]);
  // A full commit id is 41 bytes a line: far fewer than the 300 old commits' were read, though some were.
  assert.ok(cost.processes > 0 && cost.bytes > 0, `${cost.processes} Git processes printed ${cost.bytes} bytes`);
  assert.ok(cost.bytes < 41 * 30, `${cost.bytes} bytes read from Git`);
});

// 24 Dec 2026 (review): take, changed and hand-over at a few screens and commits and at a realistic number. Each reads
// the commit, the tree and the index in the same Git processes however many screens are listed or commits are behind,
// and take starts one camera per picture, the pictures it must take.
test('shots take, changed and handover start the same Git processes for 1 screen over 2 commits as for 8 over 6', { skip: process.platform === 'win32' && 'the camera is the POSIX cp command' }, async (t) => {
  const work = {};
  for (const [screens, commits] of [[1, 2], [8, 6]]) {
    const root = await testProject(t, { files: { 'content.txt': CONTENT } });
    // Every picture is the same, so each is unchanged from the commit before.
    const camera = ['cp', path.join(root, 'content.txt'), '{output}'];
    const take = () => countedWork(() => takeScreenshots({ projectRoot: root, pass: 'ui-pass', camera }));
    let taken;
    for (let index = 0; index < commits; index += 1) {
      await writeFile(path.join(root, 'work.txt'), `${index}\n`);
      await commitAll(root);
      if (index === 0) for (let screen = 0; screen < screens; screen += 1) await addScreen({ projectRoot: root, name: `screen-${screen}`, path: `/screen-${screen}` });
      taken = await take();
    }
    const changed = await countedWork(() => changedScreenshots({ projectRoot: root, pass: 'ui-pass' }));
    const handed = await countedWork(() => handoverScreenshots({ projectRoot: root, pass: 'ui-pass' }));
    const pictures = screens * SHOT_WIDTHS.length * SHOT_THEMES.length;
    assert.deepEqual([taken.result.taken.length, changed.result.unchanged.length, handed.result.unchanged], [pictures, pictures, pictures]);
    work[`${screens} screens, ${commits} commits`] = {
      take: taken.git, cameras: taken.processes.filter(({ command }) => command === 'cp').length, changed: changed.git, handover: handed.git,
    };
  }
  t.diagnostic(`processes: ${JSON.stringify(work)}`);
  const [few, many] = Object.values(work);
  assert.ok(few.take > 0 && few.changed > 0 && few.handover > 0, JSON.stringify(few));
  assert.deepEqual([many.take, many.changed, many.handover], [few.take, few.changed, few.handover]);
  // One camera per picture taken: 6 for one screen, 48 for eight.
  assert.deepEqual([few.cameras, many.cameras], [6, 48]);
});
