import { readFile, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';

import { GenesisError } from './errors.js';
import { processAlive } from './process.js';
import { stableJson } from './utils.js';

async function owner(lockPath) {
  try {
    const value = JSON.parse(await readFile(lockPath, 'utf8'));
    return value && Number.isSafeInteger(value.pid) ? value : null;
  } catch {
    return null;
  }
}

async function removeOwned(lockPath, token) {
  const observed = await owner(lockPath);
  if (!observed || observed.token !== token) return false;
  await unlink(lockPath).catch((error) => {
    if (error?.code !== 'ENOENT') throw error;
  });
  return true;
}

/** One process lock. A dead local owner's lock is reclaimed once. */
export async function acquireRunLock({
  lockPath,
  runId,
  concurrentCode,
  concurrentMessage,
}) {
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const source = stableJson({ pid: process.pid, host: os.hostname(), runId, token });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await writeFile(lockPath, source, { flag: 'wx', mode: 0o600 });
      let released = false;
      return Object.freeze({
        async release() {
          if (released) return;
          if (!await removeOwned(lockPath, token)) {
            throw new GenesisError(concurrentCode, `${concurrentMessage} Lock ownership was lost.`);
          }
          released = true;
        },
      });
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const existing = await owner(lockPath);
      if (existing?.host === os.hostname() && !processAlive(existing.pid)) {
        await removeOwned(lockPath, existing.token);
        continue;
      }
      throw new GenesisError(concurrentCode, concurrentMessage, { runId });
    }
  }
  throw new GenesisError(concurrentCode, concurrentMessage, { runId });
}
