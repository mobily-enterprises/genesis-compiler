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

/**
 * The project's own source a pass covers, each file with its line count: Git-visible text files outside Genesis's
 * own files, the Stack's package folders and lockfiles. One walk, one Git listing and one read per file, whatever is
 * sized from it, so a listing costs what the project's files cost, never that times its passes.
 * @returns {Promise<Map<string, number>>}
 */
export async function projectSourceLines(root, stack) {
  const packageRoots = stackPackageRoots(stack);
  const files = (await visiblePaths(root)).filter((file) => isProjectContentPath(file)
    && !LOCKFILES.has(path.posix.basename(file))
    && !packageRoots.some((directory) => file === directory || file.startsWith(`${directory}/`)));
  const lines = new Map();
  for (let index = 0; index < files.length; index += BATCH) {
    await Promise.all(files.slice(index, index + BATCH).map(async (file) => {
      const full = path.join(root, file);
      // A link, folder or binary file is not source an agent reads line by line.
      if (!(await lstat(full)).isFile()) return;
      const content = await readFile(full);
      if (!content.includes(0)) lines.set(file, lineCount(content));
    }));
  }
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
