import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';

import { isProjectContentPath } from './paths.js';
import { runGit } from './process.js';
import { visiblePaths } from './project-files.js';

// Written by package managers, never the project's own source.
const LOCKFILES = new Set([
  'Cargo.lock', 'Gemfile.lock', 'Package.resolved', 'Pipfile.lock', 'Podfile.lock', 'bun.lock', 'bun.lockb',
  'composer.lock', 'go.sum', 'gradle.lockfile', 'mix.lock', 'npm-shrinkwrap.json', 'package-lock.json',
  'packages.lock.json', 'pnpm-lock.yaml', 'poetry.lock', 'pubspec.lock', 'uv.lock', 'yarn.lock',
]);
const BATCH = 32;

/** The folders the selected Stack discovers packages in, such as dependency folders it declares. */
export function stackPackageRoots(stack) {
  return stack.packageDiscovery.discoveries.flatMap((discovery) => discovery.manifests
    .map((manifest) => path.posix.join(path.posix.dirname(manifest), discovery.packageRoot)));
}

function lineCount(content) {
  let lines = 0;
  for (let index = content.indexOf(10); index !== -1; index = content.indexOf(10, index + 1)) lines += 1;
  return content.length > 0 && content.at(-1) !== 10 ? lines + 1 : lines;
}

// One repository's Git-visible text files outside Genesis's own files, the package folders and lockfiles, each with
// its line count, named from `prefix`.
async function repositorySourceLines(root, packageRoots, prefix, lines) {
  const files = (await visiblePaths(root)).filter((file) => isProjectContentPath(file)
    && !LOCKFILES.has(path.posix.basename(file))
    && !packageRoots.some((directory) => file === directory || file.startsWith(`${directory}/`)));
  for (let index = 0; index < files.length; index += BATCH) {
    await Promise.all(files.slice(index, index + BATCH).map(async (file) => {
      const full = path.join(root, file);
      // A link, folder or binary file is not source an agent reads line by line.
      if (!(await lstat(full)).isFile()) return;
      const content = await readFile(full);
      if (!content.includes(0)) lines.set(prefix ? path.posix.join(prefix, file) : file, lineCount(content));
    }));
  }
}

/**
 * The repositories the app is built from beside the project's own (a host's copies of its connected repositories),
 * as the project's source names them, relative to its root: `../connected/<name>`.
 * @param {string} root
 * @param {string[]} connectedRoots absolute paths
 */
export function connectedSourceNames(root, connectedRoots = []) {
  if (!Array.isArray(connectedRoots) || connectedRoots.some((entry) => typeof entry !== 'string' || !path.isAbsolute(entry))) {
    throw new TypeError('connectedRoots lists the absolute roots of the repositories the app is built from.');
  }
  return connectedRoots.map((entry) => path.relative(root, entry).split(path.sep).join('/'));
}

/**
 * The source a pass covers, each file with its line count: the project's own (Git-visible text files outside
 * Genesis's own files, the Stack's package folders and lockfiles) and each repository the app is built from
 * (`connectedRoots`), whose files are named from the project's root (`../connected/<name>/<file>`). One walk, one Git
 * listing and one read per file, whatever is sized from it, so a listing costs what the files cost, never that times
 * its passes.
 * @returns {Promise<Map<string, number>>}
 */
export async function projectSourceLines(root, stack, connectedRoots = []) {
  const names = connectedSourceNames(root, connectedRoots);
  const lines = new Map();
  await repositorySourceLines(root, stackPackageRoots(stack), '', lines);
  for (const [index, connected] of connectedRoots.entries()) await repositorySourceLines(connected, [], names[index], lines);
  return new Map([...lines].sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** The number of files and lines among `sources`, of all of them or of only `files`. */
export function sourceSize(sources, files = [...sources.keys()]) {
  const sized = files.filter((file) => sources.has(file));
  return { files: sized.length, lines: sized.reduce((total, file) => total + sources.get(file), 0) };
}

/** The files the changes since `commit` touch, as `git diff <commit>` shows them. */
export async function changedSince(root, commit) {
  const { stdout } = await runGit(root, ['diff', '--name-only', '-z', commit, '--']);
  return stdout.toString('utf8').split('\0').filter(Boolean);
}
