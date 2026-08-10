import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { acquirePrivateRunLock } from '../src/index/private-run-lock.js';
import { stableJson } from '../src/index/utils.js';

const execFileAsync = promisify(execFile);

function owner({
  token,
  pid = process.pid,
  runId = 'run-under-test',
  host = os.hostname(),
}) {
  return stableJson({
    schemaVersion: 1,
    token,
    host,
    pid,
    processIdentity: null,
    startedAt: Date.now(),
    runId,
  });
}

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'genesis-private-run-lock-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return {
    directory,
    lockPath: path.join(directory, 'state.lock'),
  };
}

const lockOptions = (lockPath, faultInjector = null) => ({
  lockPath,
  runId: 'run-under-test',
  concurrentCode: 'TEST_RUN_CONCURRENT_CHANGE',
  concurrentMessage: 'The test run is changing.',
  faultInjector,
});

test('release restores a foreign lock swapped in after the owned inode was observed', async (t) => {
  const { directory, lockPath } = await fixture(t);
  const heldPath = path.join(directory, 'original-owner');
  const foreignSource = owner({ token: 'b'.repeat(48) });
  const lock = await acquirePrivateRunLock(lockOptions(lockPath, async (point) => {
    if (point !== 'before-lock-release-rename') return;
    await fs.rename(lockPath, heldPath);
    await fs.writeFile(lockPath, foreignSource, { flag: 'wx', mode: 0o600 });
  }));

  await assert.rejects(
    lock.release(),
    (error) => error.code === 'TEST_RUN_CONCURRENT_CHANGE'
      && /changed during release/u.test(error.message)
      && error.details.restored === true,
  );
  assert.equal(await fs.readFile(lockPath, 'utf8'), foreignSource);
  await fs.access(heldPath);
  assert.deepEqual(
    (await fs.readdir(directory)).filter((entry) => entry.includes('.released-')),
    [],
  );
});

test('stale recovery restores a foreign generation swapped in before rename', async (t) => {
  const { directory, lockPath } = await fixture(t);
  const stalePath = path.join(directory, 'observed-stale-owner');
  const staleSource = owner({ token: 'a'.repeat(48), pid: 2147483647 });
  const foreignSource = owner({ token: 'c'.repeat(48) });
  await fs.writeFile(lockPath, staleSource, { flag: 'wx', mode: 0o600 });

  await assert.rejects(
    acquirePrivateRunLock(lockOptions(lockPath, async (point) => {
      if (point !== 'before-stale-lock-rename') return;
      await fs.rename(lockPath, stalePath);
      await fs.writeFile(lockPath, foreignSource, { flag: 'wx', mode: 0o600 });
    })),
    (error) => error.code === 'TEST_RUN_CONCURRENT_CHANGE'
      && /changed during recovery/u.test(error.message)
      && error.details.restored === true,
  );
  assert.equal(await fs.readFile(lockPath, 'utf8'), foreignSource);
  assert.equal(await fs.readFile(stalePath, 'utf8'), staleSource);
  assert.deepEqual(
    (await fs.readdir(directory)).filter((entry) => entry.includes('.abandoned-')),
    [],
  );
});

test('claim verification rejects a same-source inode swap after publication', async (t) => {
  const { directory, lockPath } = await fixture(t);
  const published = path.join(directory, 'published-owner');
  await assert.rejects(
    acquirePrivateRunLock(lockOptions(lockPath, async (point) => {
      if (point !== 'after-lock-link') return;
      const source = await fs.readFile(lockPath, 'utf8');
      await fs.rename(lockPath, published);
      await fs.writeFile(lockPath, source, { flag: 'wx', mode: 0o600 });
    })),
    (error) => error.code === 'TEST_RUN_CONCURRENT_CHANGE'
      && /published lock owner could not be verified/u.test(error.message),
  );
  assert.equal(await fs.readFile(lockPath, 'utf8'), await fs.readFile(published, 'utf8'));
  assert.notEqual((await fs.stat(lockPath)).ino, (await fs.stat(published)).ino);
});

test('heartbeat refreshes the opened owned inode and never a swapped foreign path', async (t) => {
  const { directory, lockPath } = await fixture(t);
  const heldPath = path.join(directory, 'original-owner');
  const foreignSource = owner({ token: 'd'.repeat(48) });
  const fixed = new Date('2001-02-03T04:05:06.000Z');
  let foreignMtime;
  const lock = await acquirePrivateRunLock(lockOptions(lockPath, async (point) => {
    if (point !== 'before-lock-refresh') return;
    await fs.rename(lockPath, heldPath);
    await fs.writeFile(lockPath, foreignSource, { flag: 'wx', mode: 0o600 });
    await fs.utimes(lockPath, fixed, fixed);
    foreignMtime = (await fs.stat(lockPath)).mtimeMs;
  }));

  assert.equal(await lock.refresh(), true);
  assert.equal((await fs.stat(lockPath)).mtimeMs, foreignMtime);
  assert.equal(await fs.readFile(lockPath, 'utf8'), foreignSource);
  assert.ok((await fs.stat(heldPath)).mtimeMs > fixed.getTime());
  await assert.rejects(
    lock.release(),
    (error) => error.code === 'TEST_RUN_CONCURRENT_CHANGE'
      && /ownership was lost before release/u.test(error.message),
  );
  assert.equal(await fs.readFile(lockPath, 'utf8'), foreignSource);
});

test('release fails closed if its canonical owner disappears', async (t) => {
  await t.test('deleted before release observation', async (subtest) => {
    const { lockPath } = await fixture(subtest);
    const lock = await acquirePrivateRunLock(lockOptions(lockPath));
    await fs.rm(lockPath);
    await assert.rejects(
      lock.release(),
      (error) => error.code === 'TEST_RUN_CONCURRENT_CHANGE'
        && /lost before release/u.test(error.message),
    );
  });

  await t.test('deleted between release observation and rename', async (subtest) => {
    const { lockPath } = await fixture(subtest);
    const lock = await acquirePrivateRunLock(lockOptions(lockPath, async (point) => {
      if (point === 'before-lock-release-rename') await fs.rm(lockPath);
    }));
    await assert.rejects(
      lock.release(),
      (error) => error.code === 'TEST_RUN_CONCURRENT_CHANGE'
        && /lost during release/u.test(error.message),
    );
  });

  await t.test('a completed local release remains idempotent', async (subtest) => {
    const { lockPath } = await fixture(subtest);
    const lock = await acquirePrivateRunLock(lockOptions(lockPath));
    await lock.release();
    await lock.release();
    await assert.rejects(fs.access(lockPath), { code: 'ENOENT' });
  });
});

test('remote and malformed lock records remain fail-closed regardless of age', async (t) => {
  for (const [label, source] of [
    ['remote owner', owner({ token: 'f'.repeat(48), host: 'remote.invalid' })],
    ['malformed owner', '{"schemaVersion":1,"token":"private-secret"}'],
  ]) {
    await t.test(label, async (subtest) => {
      const { lockPath } = await fixture(subtest);
      await fs.writeFile(lockPath, source, { flag: 'wx', mode: 0o600 });
      const old = new Date('2001-02-03T04:05:06.000Z');
      await fs.utimes(lockPath, old, old);
      let failure;
      try {
        await acquirePrivateRunLock(lockOptions(lockPath));
      } catch (error) {
        failure = error;
      }
      assert.equal(failure?.code, 'TEST_RUN_CONCURRENT_CHANGE');
      assert.deepEqual(failure?.details, { runId: 'run-under-test', busy: true });
      const serialized = JSON.stringify(failure);
      assert.equal(serialized.includes('private-secret'), false);
      assert.equal(serialized.includes('remote.invalid'), false);
      assert.equal(serialized.includes('processIdentity'), false);
      assert.equal(await fs.readFile(lockPath, 'utf8'), source);
    });
  }
});

test('symbolic and special lock paths fail closed and are never displaced', async (t) => {
  await t.test('symbolic lock', async (subtest) => {
    const { directory, lockPath } = await fixture(subtest);
    const target = path.join(directory, 'target');
    await fs.writeFile(target, owner({ token: 'e'.repeat(48) }));
    await fs.symlink(target, lockPath);
    await assert.rejects(
      acquirePrivateRunLock(lockOptions(lockPath)),
      (error) => error.code === 'TEST_RUN_CONCURRENT_CHANGE',
    );
    assert.equal((await fs.lstat(lockPath)).isSymbolicLink(), true);
  });

  await t.test('directory lock', async (subtest) => {
    const { lockPath } = await fixture(subtest);
    await fs.mkdir(lockPath);
    await assert.rejects(
      acquirePrivateRunLock(lockOptions(lockPath)),
      (error) => error.code === 'TEST_RUN_CONCURRENT_CHANGE',
    );
    assert.equal((await fs.lstat(lockPath)).isDirectory(), true);
  });

  await t.test('fifo lock', async (subtest) => {
    const { lockPath } = await fixture(subtest);
    await execFileAsync('mkfifo', [lockPath]);
    await assert.rejects(
      acquirePrivateRunLock(lockOptions(lockPath)),
      (error) => error.code === 'TEST_RUN_CONCURRENT_CHANGE',
    );
    assert.equal((await fs.lstat(lockPath)).isFIFO(), true);
  });
});
