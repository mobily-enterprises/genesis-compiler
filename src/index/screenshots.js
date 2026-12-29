import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { PASSES } from './passes.js';
import { runGitText, runProcess } from './process.js';
import { readRegularFile, refuseLinkedFolders, writeFileAtomic } from './utils.js';

// A pass's screenshots of a committed state are kept in Git's own directory, never committed, and named after the
// commit they show, so a later pass reuses a picture only while HEAD is that commit and the tree is clean. A picture of
// uncommitted work describes nothing that can be found again: it stays in the pass's own folder instead.
// Beside the pictures, the folder keeps the app's one screen list (screens.json), shared by every pass, and an index of
// the pictures (index.json): which pass took each, its fingerprint, when it was viewed, and whether it is identical to
// the same picture at the previous commit, so a pass opens only the pictures that changed.

function fail(code, message, details) {
  throw new GenesisError(code, message, details);
}

/** The widths and themes every pass that takes screenshots shoots, declared once and named in its prompt. */
export const SHOT_WIDTHS = Object.freeze([390, 768, 1280]);
export const SHOT_THEMES = Object.freeze(['light', 'dark']);

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
// A commit as the index keeps it: a short id, Git's shortest abbreviation upward.
const COMMIT = /^[0-9a-f]{4,64}$/u;
const NAME = /^([0-9a-f]+)__([a-z0-9]+(?:-[a-z0-9]+)*)__([a-z0-9]+(?:-[a-z0-9]+)*)__([1-9][0-9]*)__(light|dark)__([a-z0-9]+(?:-[a-z0-9]+)*)\.png$/u;

// The folder, the short HEAD and whether the tree is clean, read at once. A repository with no commit yet has no HEAD
// and nothing a screenshot could show, so it counts as not clean. The folder is in Git's own directory, which the agent
// writes: a link in place of it, or of `genesis` or `passes` above it, is refused, so nothing is written or deleted
// where the link leads.
async function screenshotState(projectRoot, rootMode) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Screenshot' });
  const [folder, commit, status] = await Promise.all([
    runGitText(root, ['rev-parse', '--git-path', 'genesis/passes/screens']),
    runGitText(root, ['rev-parse', '--short', 'HEAD']).catch(() => null),
    runGitText(root, ['status', '--porcelain', '--untracked-files=normal']),
  ]);
  const resolved = path.resolve(root, folder);
  await refuseLinkedFolders(path.dirname(path.dirname(resolved)), resolved, 'SHOTS_FOLDER_LINKED');
  return { root, folder: resolved, commit, clean: commit !== null && status === '' };
}

function screenshotParts({ screen, state = 'default', width, theme, role = 'guest' }) {
  for (const [part, value] of Object.entries({ screen, state, role })) {
    if (typeof value !== 'string' || !SLUG.test(value)) fail('SHOTS_INVALID', `A screenshot's ${part} is lowercase letters, digits and hyphens: ${JSON.stringify(value)}.`);
  }
  const pixels = typeof width === 'string' && /^[1-9][0-9]*$/u.test(width) ? Number(width) : width;
  if (!Number.isSafeInteger(pixels) || pixels < 1) fail('SHOTS_INVALID', `A screenshot's width is a positive integer: ${JSON.stringify(width)}.`);
  if (!SHOT_THEMES.includes(theme)) fail('SHOTS_INVALID', `A screenshot's theme is light or dark: ${JSON.stringify(theme)}.`);
  return [screen, state, pixels, theme, role];
}

function refuseDirty(clean) {
  if (!clean) {
    fail('SHOTS_DIRTY', 'The tree has changes not yet committed: commit first, since a kept screenshot shows a commit. '
      + 'Pictures of work not yet committed stay in the pass\'s own folder.');
  }
}

function shotName(commit, parts) {
  return `${[commit, ...parts].join('__')}.png`;
}

function passId(pass) {
  if (!PASSES.some(({ task }) => task === pass)) fail('SHOTS_INVALID', `${JSON.stringify(pass)} is not a pass.`);
  return pass;
}

// Seconds are enough for a record a person reads, and keep it the same width every time.
const now = () => new Date().toISOString().replace(/\.\d{3}Z$/u, 'Z');

async function readJson(file, empty) {
  try {
    return JSON.parse(await readRegularFile(file));
  } catch (error) {
    if (error?.code === 'ENOENT') return empty;
    throw error;
  }
}

// A screen as the list keeps it, or refused. The list is in Git's own directory, which the agent writes, so each entry
// read back is held to the same rules, `from` naming the list: a name with `/` or `..` would lead a picture out of the
// folder, and a path that is not one would reach the camera as an option.
function screenEntry({ name, path: screenPath, state = 'default', role = 'guest' }, from = '') {
  for (const [part, value] of Object.entries({ name, state, role })) {
    if (typeof value !== 'string' || !SLUG.test(value)) fail('SHOTS_INVALID', `A screen's ${part} is lowercase letters, digits and hyphens: ${JSON.stringify(value)}${from}.`);
  }
  if (typeof screenPath !== 'string' || !/^\/\S*$/u.test(screenPath)) {
    fail('SHOTS_INVALID', `A screen's path starts with / and has no spaces: ${JSON.stringify(screenPath)}${from}.`);
  }
  return { name, path: screenPath, state, role };
}

const writeJson = (file, value) => writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`);
const readScreens = async (folder) => {
  const list = path.join(folder, 'screens.json');
  const screens = (await readJson(list, { screens: [] }))?.screens;
  if (!Array.isArray(screens)) fail('SHOTS_INVALID', `${list} holds no list of screens: correct or remove it.`);
  return screens.map((screen) => screenEntry(screen && typeof screen === 'object' ? screen : { name: screen }, ` (in ${list}: correct or remove that entry)`));
};
// The index as take records it, or refused, naming it: it too is in Git's own directory, which the agent writes. Each
// key is a picture's name as take builds it, so no path made of one leaves the folder, and each entry an object with a
// commit id, the only value of it that reaches Git.
const readIndex = async (folder) => {
  const file = path.join(folder, 'index.json');
  const shots = (await readJson(file, { shots: {} }))?.shots;
  if (!shots || typeof shots !== 'object' || Array.isArray(shots)) fail('SHOTS_INVALID', `${file} holds no index of screenshots: correct or remove it.`);
  for (const [name, entry] of Object.entries(shots)) {
    if (!NAME.test(name) || !entry || typeof entry !== 'object' || typeof entry.commit !== 'string' || !COMMIT.test(entry.commit)) {
      fail('SHOTS_INVALID', `${file} has an entry shots take would not record, ${JSON.stringify(name)}: correct or remove that entry.`);
    }
  }
  return shots;
};
const writeIndex = (folder, shots) => writeJson(path.join(folder, 'index.json'), { shots });

async function pictures(folder) {
  try {
    return (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name.endsWith('.png')).map(({ name }) => name).sort();
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
}

/**
 * The path a screenshot of the committed state takes: `<short HEAD>__<screen>__<state>__<width>__<theme>__<role>.png`
 * in Git's own directory, created when missing. It refuses a tree with changes not yet committed. It writes no picture.
 * @returns {Promise<{ path: string, name: string, commit: string }>}
 */
export async function screenshotPath({ projectRoot, rootMode = 'repository', ...shot } = {}) {
  const parts = screenshotParts(shot);
  const { folder, commit, clean } = await screenshotState(projectRoot, rootMode);
  refuseDirty(clean);
  await mkdir(folder, { recursive: true });
  const name = shotName(commit, parts);
  return { path: path.join(folder, name), name, commit };
}

// Every picture in the folder, sorted, each with its parts when it is valid.
async function inventory(projectRoot, rootMode) {
  const { folder, commit, clean } = await screenshotState(projectRoot, rootMode);
  const valid = [];
  const stale = [];
  const ofHead = [];
  for (const name of await pictures(folder)) {
    const match = NAME.exec(name);
    if (!match || match[1] !== commit) { stale.push(name); continue; }
    ofHead.push(name);
    if (!clean) continue;
    const [, , screen, state, width, theme, role] = match;
    valid.push({ name, path: path.join(folder, name), screen, state, width: Number(width), theme, role });
  }
  return { folder, commit, clean, valid, stale, ofHead };
}

/**
 * The kept screenshots: valid ones were taken at HEAD and the tree is still clean; pictures of another commit, and
 * any not named by the pattern, are stale. Pictures of HEAD are neither while the tree is dirty.
 */
export async function listScreenshots({ projectRoot, rootMode = 'repository' } = {}) {
  const { commit, clean, valid, stale } = await inventory(projectRoot, rootMode);
  return { commit, clean, valid, stale };
}

/**
 * Deletes the screenshots of one owner, with their index entries: `stale`, every picture of another commit and every
 * file not named by the pattern; `pass`, every picture that pass took, of any commit; `all`, every picture. Exactly one
 * is chosen. With `stale`, pictures of HEAD stay while the tree is dirty: they are not valid then, but are again once
 * the work is committed or put back. The screen list stays.
 * @returns {Promise<{ removed: string[] }>}
 */
export async function pruneScreenshots({ projectRoot, rootMode = 'repository', stale = false, pass, all = false } = {}) {
  if ([stale, pass !== undefined, all].filter(Boolean).length !== 1) {
    fail('SHOTS_INVALID', 'Say which screenshots prune removes: choose --stale, --pass <id> or --all.');
  }
  if (pass !== undefined) passId(pass);
  const inventoried = await inventory(projectRoot, rootMode);
  const { folder } = inventoried;
  const shots = await readIndex(folder);
  const removed = (all ? [...inventoried.ofHead, ...inventoried.stale]
    : stale ? inventoried.stale
      : (await pictures(folder)).filter((name) => shots[name]?.pass === pass)).sort();
  await Promise.all(removed.map((name) => rm(path.join(folder, name), { force: true })));
  const kept = all ? {} : Object.fromEntries(Object.entries(shots).filter(([name, entry]) => (
    !removed.includes(name) && !(stale && entry.commit !== inventoried.commit) && !(pass !== undefined && entry.pass === pass))));
  if (Object.keys(kept).length !== Object.keys(shots).length) await writeIndex(folder, kept);
  return { removed };
}

/**
 * Adds a screen to the app's one list, shared by every pass that takes screenshots, replacing the entry with the same
 * name, state and role in place. `path` is what the camera opens, starting with `/`; a state is its own entry, with
 * the path that shows it.
 * @returns {Promise<{ screens: Array<{ name: string, path: string, state: string, role: string }> }>}
 */
export async function addScreen({ projectRoot, rootMode = 'repository', name, path: screenPath, state, role } = {}) {
  const entry = screenEntry({ name, path: screenPath, state, role });
  const { folder } = await screenshotState(projectRoot, rootMode);
  const screens = await readScreens(folder);
  const at = screens.findIndex((screen) => screen.name === entry.name && screen.state === entry.state && screen.role === entry.role);
  if (at < 0) screens.push(entry);
  else screens[at] = entry;
  await writeJson(path.join(folder, 'screens.json'), { screens });
  return { screens };
}

/** The app's screen list, in the order take shoots it. */
export async function listScreens({ projectRoot, rootMode = 'repository' } = {}) {
  const { folder } = await screenshotState(projectRoot, rootMode);
  return { screens: await readScreens(folder) };
}

/**
 * Takes every screen of the list at every width and theme at HEAD with nothing uncommitted, by running `camera` (an
 * argv array) with `{url}`, `{width}`, `{theme}` and `{output}` replaced in each argument, `parallel` pictures at once.
 * A picture `pass` already took at this commit, its file still there, is kept unless `again`. Each picture taken is
 * recorded in the index for `pass` with its fingerprint, not yet viewed or compared. A picture the camera fails, or
 * writes none for, is tried once more, then left while the others go on; the take then fails with SHOTS_CAMERA_FAILED,
 * naming each, so the next run takes only what is missing. The camera must refuse to take a sign-in page.
 * @returns {Promise<{ commit: string, taken: string[], kept: string[], failed: [] }>}
 */
export async function takeScreenshots({ projectRoot, rootMode = 'repository', pass, camera, again = false, parallel = 3 } = {}) {
  passId(pass);
  if (!Array.isArray(camera) || !camera.length || camera.some((arg) => typeof arg !== 'string') || !camera[0]) {
    fail('SHOTS_INVALID', 'The camera is a command: a program and its arguments, with {url}, {width}, {theme} and {output}.');
  }
  if (!Number.isInteger(parallel) || parallel < 1) fail('SHOTS_INVALID', `--parallel is a whole number of pictures at once, 1 or more, not ${JSON.stringify(parallel)}.`);
  const { root, folder, commit, clean } = await screenshotState(projectRoot, rootMode);
  refuseDirty(clean);
  const screens = await readScreens(folder);
  if (!screens.length) fail('SHOTS_NO_SCREENS', 'The screen list is empty: add each screen with genesis shots screens add <name> <path>.');
  await mkdir(folder, { recursive: true });
  const shots = await readIndex(folder);
  const wanted = screens.flatMap((screen) => SHOT_WIDTHS.flatMap((width) => SHOT_THEMES.map((theme) => (
    { screen, width, theme, name: shotName(commit, [screen.name, screen.state, width, theme, screen.role]) }))));
  // A picture this pass already took at this commit, its file still there, is kept: a run picks up where one stopped.
  const kept = [];
  const todo = [];
  for (const shot of wanted) {
    const entry = shots[shot.name];
    const there = !again && entry?.pass === pass && entry.commit === commit
      && await stat(path.join(folder, shot.name)).then((info) => info.isFile(), () => false);
    (there ? kept : todo).push(shot);
  }
  // One picture: the camera's, or the reason it took none. An earlier picture at the same path must not pass for the
  // camera's; what is known of it is kept only when the new picture is identical.
  const shoot = async ({ screen, width, theme, name }) => {
    const output = path.join(folder, name);
    await rm(output, { force: true });
    const values = { url: screen.path, width: String(width), theme, output };
    const [command, ...args] = camera.map((arg) => arg.replace(/\{(url|width|theme|output)\}/gu, (_, key) => values[key]));
    let failure = null;
    let stderr;
    try {
      stderr = (await runProcess(command, args, { cwd: root, timeoutMs: 60_000, code: 'SHOTS_CAMERA_FAILED' })).stderr.toString('utf8');
    } catch (error) {
      failure = error.message;
      stderr = error.details?.stderr ?? '';
    }
    const bytes = failure ? null : await readFile(output).catch(() => null);
    if (bytes) return { bytes };
    await rm(output, { force: true });
    const said = stderr.trim() ? ` ${stderr.trim().slice(-500)}` : '';
    return { reason: `${failure ?? 'it wrote nothing at {output}.'}${said}` };
  };
  const taken = [];
  const failed = [];
  let next = 0;
  try {
    // A few at once, each picture tried twice before it is left, so one failure costs that picture alone.
    await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, async () => {
      while (next < todo.length) {
        const shot = todo[next++];
        const earlier = shots[shot.name];
        delete shots[shot.name];
        let result = await shoot(shot);
        if (!result.bytes) result = await shoot(shot);
        if (!result.bytes) {
          failed.push({ name: shot.name, reason: result.reason });
          continue;
        }
        const sha256 = createHash('sha256').update(result.bytes).digest('hex');
        const same = earlier?.sha256 === sha256;
        shots[shot.name] = { pass, commit, screen: shot.screen.name, state: shot.screen.state, width: shot.width, theme: shot.theme,
          role: shot.screen.role, sha256, takenAt: now(), viewed: same ? earlier.viewed : null, unchanged: same ? earlier.unchanged : null };
        taken.push(shot.name);
      }
    }));
  } finally {
    // The index holds this take's pictures in the list's order, however the parallel takes finished.
    for (const { name } of wanted) {
      if (!Object.hasOwn(shots, name)) continue;
      const entry = shots[name];
      delete shots[name];
      shots[name] = entry;
    }
    await writeIndex(folder, shots);
  }
  const order = (names) => wanted.map(({ name }) => name).filter((name) => names.includes(name));
  const failures = order(failed.map(({ name }) => name)).map((name) => failed.find((entry) => entry.name === name));
  if (failures.length) {
    fail('SHOTS_CAMERA_FAILED', `${failures.length} of ${wanted.length} pictures failed, each tried twice; the others were taken, and the next run takes only what is missing:\n${failures.map(({ name, reason }) => `- ${name}: ${reason}`).join('\n')}`,
      { taken: order(taken), kept: kept.map(({ name }) => name), failed: failures });
  }
  return { commit, taken: order(taken), kept: kept.map(({ name }) => name), failed: [] };
}

// The parts that make two pictures the same shot at different commits.
const shotKey = ({ screen, state, width, theme, role }) => [screen, state, width, theme, role].join('__');

// HEAD's ancestors, newest first, back only as far as the oldest of `commits` (short ids the index holds) by commit
// time, so the walk costs what those commits span, never the whole history: an index commit's place among them, or
// none for a commit HEAD does not descend from. Commits Git no longer has are left out; with none left, no walk.
async function recentHistory(root, commits) {
  // Only commit ids reach Git: the index is in Git's own directory, which the agent writes, and any other value, such as
  // `--output=<file>`, could be an option.
  const distinct = [...new Set(commits)].filter((commit) => typeof commit === 'string' && COMMIT.test(commit));
  if (!distinct.length) return [];
  const times = (await runGitText(root, ['log', '--no-walk', '--ignore-missing', '--format=%ct', '--end-of-options', ...distinct]).catch(() => ''))
    .split('\n').filter(Boolean).map(Number);
  if (!times.length) return [];
  return (await runGitText(root, ['rev-list', '--topo-order', `--max-age=${Math.min(...times)}`, 'HEAD'])).split('\n');
}

/**
 * Compares each picture `pass` took at HEAD with the same shot at the most recent earlier commit the index has, taken
 * by any pass. One identical to it is recorded as unchanged, with the earlier picture's name and their shared
 * fingerprint; one with no earlier picture, or a different one, changed and is for the pass to open. One already viewed
 * at this commit (kept by an identical retake) is seen, and not listed to open again.
 * @returns {Promise<{ commit: string, changed: Array<{ name: string, path: string }>, unchanged: string[], seen: string[] }>}
 */
export async function changedScreenshots({ projectRoot, rootMode = 'repository', pass } = {}) {
  passId(pass);
  const { root, folder, commit } = await screenshotState(projectRoot, rootMode);
  const shots = await readIndex(folder);
  // In the order take shot them, which the index keeps.
  const ofHead = Object.keys(shots).filter((name) => shots[name].pass === pass && shots[name].commit === commit);
  const changed = [];
  const unchanged = [];
  const seen = [];
  if (!ofHead.length) return { commit, changed, unchanged, seen };
  const history = await recentHistory(root, Object.values(shots).map((entry) => entry.commit).filter((short) => short !== commit));
  const places = new Map();
  const place = (short) => {
    if (!places.has(short)) {
      const at = history.findIndex((full) => full.startsWith(short));
      places.set(short, at < 0 ? null : at);
    }
    return places.get(short);
  };
  const latest = new Map();
  for (const [name, entry] of Object.entries(shots)) {
    if (entry.commit === commit) continue;
    const at = place(entry.commit);
    const key = shotKey(entry);
    if (at !== null && at > 0 && (!latest.has(key) || at < latest.get(key).at)) latest.set(key, { at, name });
  }
  for (const name of ofHead) {
    const entry = shots[name];
    // Already opened at this very commit, by this run or one before it: nothing new to look at.
    if (entry.viewed) { seen.push(name); continue; }
    const previous = latest.get(shotKey(entry))?.name;
    if (previous && shots[previous].sha256 === entry.sha256) {
      entry.unchanged = { previous, sha256: entry.sha256 };
      unchanged.push(name);
    } else {
      entry.unchanged = null;
      changed.push({ name, path: path.join(folder, name) });
    }
  }
  await writeIndex(folder, shots);
  return { commit, changed, unchanged, seen };
}

/**
 * Records that each named picture was opened and looked at, now. It refuses names the index does not have, recording
 * none of them.
 * @returns {Promise<{ viewed: string[], at: string }>}
 */
export async function markViewed({ projectRoot, rootMode = 'repository', names } = {}) {
  if (!Array.isArray(names) || !names.length) fail('SHOTS_INVALID', 'Name the screenshots you viewed.');
  const { folder } = await screenshotState(projectRoot, rootMode);
  const shots = await readIndex(folder);
  const unknown = names.filter((name) => !Object.hasOwn(shots, name));
  if (unknown.length) fail('SHOTS_UNKNOWN', `No screenshot is recorded as ${unknown.join(', ')}: name one shots take recorded.`);
  const at = now();
  for (const name of names) shots[name].viewed = at;
  await writeIndex(folder, shots);
  return { viewed: names, at };
}

/**
 * Whether `pass` may hand over: nothing uncommitted, pictures it took at HEAD, each changed one (or one never
 * compared) viewed. It refuses with every reason at once.
 * @returns {Promise<{ ok: true, commit: string, changed: number, unchanged: number, viewed: number }>}
 */
export async function handoverScreenshots({ projectRoot, rootMode = 'repository', pass } = {}) {
  passId(pass);
  const { folder, commit, clean } = await screenshotState(projectRoot, rootMode);
  const reasons = [];
  if (!clean) reasons.push('The tree has changes not yet committed: commit, then take the screenshots again.');
  const entries = Object.entries(await readIndex(folder)).filter(([, entry]) => entry.pass === pass && entry.commit === commit);
  if (!entries.length) reasons.push(`${pass} has no screenshot of HEAD ${commit ?? '(no commit yet)'}: run genesis shots take --pass ${pass}.`);
  const unviewed = entries.filter(([, entry]) => entry.unchanged === null && entry.viewed === null).map(([name]) => name).sort();
  if (unviewed.length) {
    reasons.push(`${unviewed.length} changed screenshots have no recorded view (run shots changed, open each, then shots viewed): ${unviewed.join(', ')}.`);
  }
  if (reasons.length) {
    throw new GenesisError('SHOTS_HANDOVER_REFUSED', `${pass} cannot hand over yet:\n${reasons.map((reason) => `- ${reason}`).join('\n')}`, { reasons });
  }
  return {
    ok: true,
    commit,
    changed: entries.filter(([, entry]) => entry.unchanged === null).length,
    unchanged: entries.filter(([, entry]) => entry.unchanged !== null).length,
    viewed: entries.filter(([, entry]) => entry.viewed !== null).length,
  };
}
