import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsPromises, { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import test from 'node:test';

import { inspectProgram } from '../src/index/program.js';
import { readStack } from '../src/index/stack.js';
import { testProject, writeSubsystemMap } from './helpers.js';

/** Runs `operation` and returns its result with the paths it passed to the counted fs/promises functions. */
async function counted(names, operation) {
  const saved = Object.fromEntries(names.map((name) => [name, fsPromises[name]]));
  const calls = Object.fromEntries(names.map((name) => [name, []]));
  for (const name of names) {
    fsPromises[name] = function countedCall(file, ...rest) {
      calls[name].push(String(file));
      return saved[name].call(this, file, ...rest);
    };
  }
  syncBuiltinESMExports();
  try {
    return { result: await operation(), calls };
  } finally {
    Object.assign(fsPromises, saved);
    syncBuiltinESMExports();
  }
}

const module = (title, sources) => `# ${title}\n\n## Sources\n\n${sources.map((source, index) => `- ${index ? '' : 'Main: '}\`${source}\``).join('\n')}\n\n## Public contract\n\n${title} does its work.\n`;

async function citingProject(t, { files = {}, sources }) {
  const root = await testProject(t, {
    files: {
      'src/a/one.js': 'export const one = 1;\n',
      'src/a/two.js': 'export const two = 2;\n',
      'src/a/three.js': 'export const three = 3;\n',
      'src/b/four.js': 'export const four = 4;\n',
      'src/b/five.js': 'export const five = 5;\n',
      'genesis/program/parts/first.md': module('First', ['src/a/one.js', 'src/a/two.js', 'src/b/four.js']),
      'genesis/program/parts/second.md': module('Second', sources),
      ...files,
    },
  });
  await writeSubsystemMap(root, [['parts', ['genesis/program/parts/first.md', 'genesis/program/parts/second.md'], '.']]);
  return root;
}

test('Program inspection lists each folder its modules cite once, and stats none of the files it listed', async (t) => {
  const root = await citingProject(t, { sources: ['src/a/three.js', 'src/a/one.js', 'src/b/five.js'] });
  for (const pass of ['first', 'again']) {
    const { result, calls } = await counted(['stat', 'readdir'], () => inspectProgram(root));
    assert.equal(result.status, 'valid', pass);
    assert.deepEqual(result.modules.map(({ sources }) => sources), [
      ['src/a/one.js', 'src/a/two.js', 'src/b/four.js'],
      ['src/a/three.js', 'src/a/one.js', 'src/b/five.js'],
    ]);
    assert.deepEqual(calls.stat.filter((file) => file.includes(`${path.sep}src${path.sep}`)), [], pass);
    const cited = calls.readdir.filter((file) => file.startsWith(path.join(root, 'src')));
    assert.deepEqual(cited.sort(), [path.join(root, 'src/a'), path.join(root, 'src/b')], pass);
  }
});

test('Program inspection still refuses a cited folder, a missing file, a file in a missing folder and a link to a folder, and accepts a link to a file', { skip: process.platform === 'win32' }, async (t) => {
  for (const [cited, expected] of [
    ['src/b', 'PROGRAM_SOURCE_MISSING'],
    ['src/a/missing.js', 'PROGRAM_SOURCE_MISSING'],
    ['src/absent/one.js', 'PROGRAM_SOURCE_MISSING'],
    ['src/a/one.js/inner.js', 'PROGRAM_SOURCE_MISSING'],
    ['src/links/folder', 'PROGRAM_SOURCE_MISSING'],
    ['src/links/file.js', null],
  ]) {
    const root = await citingProject(t, { sources: ['src/b/five.js', cited] });
    await mkdir(path.join(root, 'src/links'));
    await symlink('../a/one.js', path.join(root, 'src/links/file.js'));
    await symlink('../b', path.join(root, 'src/links/folder'));
    if (expected) await assert.rejects(inspectProgram(root), (error) => error.code === expected && error.details.sourcePath === cited, cited);
    else assert.equal((await inspectProgram(root)).status, 'valid', cited);
  }
});

test('an edited Program module is read anew, and restoring it answers as before', async (t) => {
  const root = await citingProject(t, { sources: ['src/a/three.js'] });
  const location = path.join(root, 'genesis/program/parts/second.md');
  const original = await readFile(location, 'utf8');
  const before = await inspectProgram(root);
  await writeFile(location, original.replace('# Second', '# Second, renamed').replace('src/a/three.js', 'src/b/five.js'));
  const edited = await inspectProgram(root);
  assert.equal(edited.modules[1].title, 'Second, renamed');
  assert.deepEqual(edited.modules[1].sources, ['src/b/five.js']);
  await writeFile(location, original.replace('## Sources', '## Origins'));
  await assert.rejects(inspectProgram(root), (error) => error.code === 'PROGRAM_INVALID');
  await writeFile(location, original);
  assert.deepEqual(await inspectProgram(root), before);
  // A removed source is noticed although the module's text did not change.
  await rm(path.join(root, 'src/a/three.js'));
  await assert.rejects(inspectProgram(root), (error) => error.code === 'PROGRAM_SOURCE_MISSING');
});

test('a Stack read hashes no catalogue piece, and an edited piece is read anew', async (t) => {
  const root = await testProject(t, { stack: ['nodejs'], stackPackages: ['editable-stack'] });
  const pieces = path.join(root, 'node_modules/editable-stack/stacks/pieces');
  const sources = new Set(await Promise.all((await readdir(pieces)).map((name) => readFile(path.join(pieces, name), 'utf8'))));
  await readStack(root, { stackPackages: ['editable-stack'] });
  const { createHash } = crypto;
  const hashed = [];
  crypto.createHash = function recordedHash(...args) {
    const hash = createHash.apply(this, args);
    const update = hash.update;
    hash.update = function recordedUpdate(data, ...rest) {
      hashed.push(String(data));
      return update.call(this, data, ...rest);
    };
    return hash;
  };
  syncBuiltinESMExports();
  let stack;
  try {
    stack = await readStack(root, { stackPackages: ['editable-stack'] });
  } finally {
    crypto.createHash = createHash;
    syncBuiltinESMExports();
  }
  assert.deepEqual(hashed.filter((data) => sources.has(data)), []);
  assert.ok(stack.components.some(({ id }) => id === 'nodejs'));

  const nodejs = path.join(pieces, 'nodejs.md');
  const original = await readFile(nodejs, 'utf8');
  await writeFile(nodejs, original.replace(/^(## Guidance\n+)/mu, '$1Edited Node.js guidance.\n\n'));
  assert.match((await readStack(root, { stackPackages: ['editable-stack'] })).guidance, /Edited Node\.js guidance\./u);
  await writeFile(nodejs, original);
  assert.doesNotMatch((await readStack(root, { stackPackages: ['editable-stack'] })).guidance, /Edited Node\.js guidance\./u);
});
