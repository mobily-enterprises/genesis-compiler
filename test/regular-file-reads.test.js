import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdir, open, rename, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { inspectPassRun } from '../src/index.js';
import { inspectPassRecord } from '../src/index/pass-record.js';
import { readStack } from '../src/index/stack.js';
import { testProject } from './helpers.js';

// Files Genesis reads from a working tree an agent can write, refused unless each is a regular file: a FIFO would hang
// the read until something writes to it, and a link would read whatever it points at.

// Opens `fifo` for writing once a reader has it open, then closes it, so a read that waits on it ends; a reader that
// refused the FIFO leaves no one to open it for, and the writer gives up.
async function releaseWhenRead(fifo) {
  for (let tries = 0; tries < 40; tries += 1) {
    try {
      await (await open(fifo, constants.O_WRONLY | constants.O_NONBLOCK)).close();
      return;
    } catch (error) {
      if (error.code !== 'ENXIO') throw error;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
  }
}

// `relative` swapped for a FIFO, then for a link to a regular file; each read must be refused as no regular file.
async function refusesEach(root, relative, read) {
  const file = path.join(root, relative);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.real`, '{}\n');
  await rm(file, { force: true });
  execFileSync('mkfifo', [file]);
  const released = releaseWhenRead(file);
  await assert.rejects(read(), (error) => {
    assert.equal(error.code, 'FILE_NOT_REGULAR', `${relative} as a FIFO: ${error.message}`);
    assert.match(error.message, new RegExp(relative.replaceAll('.', '\\.'), 'u'));
    return true;
  });
  await released;
  await rm(file);
  await symlink(`${file}.real`, file);
  await assert.rejects(read(), { code: 'FILE_NOT_REGULAR' }, `${relative} as a link`);
  await rm(file);
  await rename(`${file}.real`, file);
}

test('the pass record files must be regular files', async (t) => {
  const root = await testProject(t, { stack: [] });
  await refusesEach(root, 'genesis/passes.json', () => inspectPassRecord(root));
  await refusesEach(root, 'genesis/passes-added.json', () => inspectPassRecord(root));
});

test('genesis/stack.md must be a regular file', async (t) => {
  const root = await testProject(t, { stack: [] });
  const stack = path.join(root, 'genesis/stack.md');
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(stack, 'utf8');
  await refusesEach(root, 'genesis/stack.md', () => readStack(root));
  await writeFile(stack, source);
  await readStack(root);
});

test('a pass run\'s events file must be a regular file', async (t) => {
  const root = await testProject(t, { stack: [] });
  await refusesEach(root, '.git/genesis/passes/master-pass.events.jsonl', () => inspectPassRun({ projectRoot: root }));
});
