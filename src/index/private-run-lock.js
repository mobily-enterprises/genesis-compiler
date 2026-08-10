import { randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  link,
  lstat,
  open,
  readFile,
  rename,
  rm,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { stableJson } from './utils.js';

const LOCK_SCHEMA_VERSION = 1;
const HEARTBEAT_MS = 15 * 1000;

function processAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

async function processIdentity(pid) {
  if (process.platform !== 'linux' || !Number.isSafeInteger(pid) || pid <= 0) return null;
  try {
    const [source, bootId] = await Promise.all([
      readFile(`/proc/${pid}/stat`, 'utf8'),
      readFile('/proc/sys/kernel/random/boot_id', 'utf8'),
    ]);
    const commandEnd = source.lastIndexOf(')');
    if (commandEnd < 0) return null;
    const fields = source.slice(commandEnd + 1).trim().split(/\s+/u);
    const startTicks = fields[19];
    const boot = bootId.trim();
    if (!/^\d+$/u.test(startTicks) || !/^[0-9a-f-]+$/iu.test(boot)) return null;
    return `linux-proc:${boot}:${startTicks}`;
  } catch {
    return null;
  }
}

async function syncDirectory(directory) {
  let handle;
  try {
    handle = await open(directory, 'r');
    await handle.sync();
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR', 'EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'].includes(error?.code)) {
      throw error;
    }
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function durableCreate(file, source) {
  let handle;
  try {
    handle = await open(file, 'wx', 0o600);
    await handle.writeFile(source, 'utf8');
    await handle.sync();
  } finally {
    await handle?.close().catch(() => {});
  }
}

function validOwner(value) {
  return value !== null
    && typeof value === 'object'
    && !Array.isArray(value)
    && value.schemaVersion === LOCK_SCHEMA_VERSION
    && typeof value.token === 'string'
    && /^[0-9a-f]{48}$/u.test(value.token)
    && typeof value.host === 'string'
    && value.host.length > 0
    && Number.isSafeInteger(value.pid)
    && value.pid > 0
    && (value.processIdentity === null || (
      typeof value.processIdentity === 'string'
      && /^linux-proc:[0-9a-f-]+:\d+$/iu.test(value.processIdentity)
    ))
    && Number.isSafeInteger(value.startedAt)
    && value.startedAt >= 0
    && typeof value.runId === 'string'
    && value.runId.length > 0;
}

function legacyOwner(source) {
  const match = /^(\d+):[0-9a-f]+$/u.exec(source.trim());
  if (!match) return null;
  const pid = Number(match[1]);
  return Number.isSafeInteger(pid) && pid > 0 ? { legacy: true, pid } : null;
}

async function observeLock(lockPath) {
  if (!Number.isInteger(fsConstants.O_NOFOLLOW)) {
    return { unsafe: true, source: null, info: null, owner: null };
  }
  let handle;
  try {
    handle = await open(
      lockPath,
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    if (error?.code === 'ELOOP') return { unsafe: true, source: null, info: null, owner: null };
    throw error;
  }
  let source;
  let info;
  try {
    info = await handle.stat();
    if (!info.isFile()) return { unsafe: true, source: null, info, owner: null };
    source = await handle.readFile('utf8');
  } finally {
    await handle.close().catch(() => {});
  }
  let owner = null;
  try {
    const parsed = JSON.parse(source);
    if (validOwner(parsed)) owner = parsed;
  } catch {
    owner = legacyOwner(source);
  }
  return { source, info, owner };
}

async function refreshOwnedLock(lockPath, expected, faultInjector) {
  if (!Number.isInteger(fsConstants.O_NOFOLLOW)) return false;
  let handle;
  try {
    handle = await open(
      lockPath,
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
    );
  } catch (error) {
    if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error?.code)) return false;
    throw error;
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return false;
    const observed = {
      source: await handle.readFile('utf8'),
      info,
      unsafe: false,
    };
    if (!sameObservation(expected, observed)) return false;
    await faultInjector?.('before-lock-refresh');
    const now = new Date();
    await handle.utimes(now, now);
    return true;
  } finally {
    await handle.close().catch(() => {});
  }
}

async function staleLock(observed, host) {
  if (observed.unsafe || !observed.info) return false;
  const owner = observed.owner;
  // Neither malformed records nor remote-host leases can be reclaimed safely:
  // mtime has no atomic relationship with the rename used for displacement.
  // Keep them fail-closed unless a future cross-host fencing primitive exists.
  if (!owner) return false;
  if (owner.legacy) return !processAlive(owner.pid);
  if (owner.host !== host) return false;
  if (!processAlive(owner.pid)) return true;
  if (owner.processIdentity === null) return false;
  const identity = await processIdentity(owner.pid);
  return identity !== null && identity !== owner.processIdentity;
}

function sameObservation(left, right) {
  return left !== null
    && right !== null
    && !left.unsafe
    && !right.unsafe
    && left.source === right.source
    && left.info.dev === right.info.dev
    && left.info.ino === right.info.ino;
}

function concurrentError(code, message, runId, details = {}) {
  return new GenesisError(code, message, { runId, ...details });
}

async function restoreDisplacedLock(lockPath, displacedPath) {
  try {
    await link(displacedPath, lockPath);
  } catch (error) {
    if (error?.code === 'EEXIST') return false;
    throw error;
  }
  await rm(displacedPath, { force: true });
  await syncDirectory(path.dirname(lockPath));
  return true;
}

/**
 * Claims a private run using an atomically published, process-instance-bound
 * owner record. A SIGKILL leaves a reclaimable record rather than a permanent
 * `O_EXCL` lock. The caller still owns revision/CAS validation.
 */
export async function acquirePrivateRunLock({
  lockPath: suppliedLockPath,
  runId,
  concurrentCode,
  concurrentMessage,
  faultInjector = null,
}) {
  const lockPath = path.resolve(suppliedLockPath);
  const directory = path.dirname(lockPath);
  const host = os.hostname();
  const token = randomBytes(24).toString('hex');
  const owner = {
    schemaVersion: LOCK_SCHEMA_VERSION,
    token,
    host,
    pid: process.pid,
    processIdentity: await processIdentity(process.pid),
    startedAt: Date.now(),
    runId,
  };
  const source = stableJson(owner);
  const directoryInfo = await lstat(directory).catch((error) => {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  });
  if (!directoryInfo?.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw concurrentError(
      concurrentCode,
      `${concurrentMessage} The durable run directory is unavailable.`,
      runId,
    );
  }

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = `${lockPath}.candidate-${token}-${attempt}`;
    try {
      await durableCreate(candidate, source);
      const candidateObservation = await observeLock(candidate);
      await link(candidate, lockPath);
      await faultInjector?.('after-lock-link');
      await syncDirectory(directory);
      const claimed = await observeLock(lockPath);
      if (
        candidateObservation === null
        || candidateObservation.unsafe
        || candidateObservation.source !== source
        || !sameObservation(candidateObservation, claimed)
      ) {
        throw concurrentError(
          concurrentCode,
          `${concurrentMessage} The published lock owner could not be verified.`,
          runId,
        );
      }
      await rm(candidate, { force: true });

      const heartbeat = setInterval(() => {
        void refreshOwnedLock(lockPath, claimed, faultInjector).catch(() => {});
      }, HEARTBEAT_MS);
      heartbeat.unref();

      const assertOwned = async () => {
        const observed = await observeLock(lockPath);
        if (!sameObservation(claimed, observed)) {
          throw concurrentError(
            concurrentCode,
            `${concurrentMessage} Lock ownership was lost.`,
            runId,
          );
        }
      };
      let released = false;
      let releasePromise = null;
      const releaseOnce = async () => {
        clearInterval(heartbeat);
        const observed = await observeLock(lockPath);
        if (observed === null) {
          throw concurrentError(
            concurrentCode,
            `${concurrentMessage} Lock ownership was lost before release.`,
            runId,
          );
        }
        if (!sameObservation(claimed, observed)) {
          throw concurrentError(
            concurrentCode,
            `${concurrentMessage} Lock ownership was lost before release.`,
            runId,
          );
        }
        await faultInjector?.('before-lock-release-rename');
        const releasedPath = `${lockPath}.released-${token}`;
        try {
          await rename(lockPath, releasedPath);
        } catch (error) {
          if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
            throw concurrentError(
              concurrentCode,
              `${concurrentMessage} Lock ownership was lost during release.`,
              runId,
            );
          }
          throw error;
        }
        const displaced = await observeLock(releasedPath);
        if (sameObservation(observed, displaced)) {
          await rm(releasedPath, { force: true });
          await syncDirectory(directory);
          released = true;
          return;
        }
        const restored = await restoreDisplacedLock(lockPath, releasedPath);
        throw concurrentError(
          concurrentCode,
          `${concurrentMessage} Lock ownership changed during release.`,
          runId,
          { restored },
        );
      };
      const release = async () => {
        if (released) return;
        if (releasePromise !== null) return releasePromise;
        releasePromise = releaseOnce();
        try {
          await releasePromise;
        } finally {
          if (!released) releasePromise = null;
        }
      };
      const refresh = () => refreshOwnedLock(lockPath, claimed, faultInjector);
      let retained = false;
      const retain = async () => {
        clearInterval(heartbeat);
        await assertOwned();
        retained = true;
      };
      return { assertOwned, refresh, release, retain, token, get retained() { return retained; } };
    } catch (error) {
      await rm(candidate, { force: true }).catch(() => {});
      if (error?.code !== 'EEXIST') throw error;
      const observed = await observeLock(lockPath);
      if (observed === null) continue;
      if (!await staleLock(observed, host)) {
        throw concurrentError(concurrentCode, concurrentMessage, runId, { busy: true });
      }
      const abandoned = `${lockPath}.abandoned-${token}-${attempt}`;
      await faultInjector?.('before-stale-lock-rename');
      try {
        await rename(lockPath, abandoned);
      } catch (renameError) {
        if (renameError?.code === 'ENOENT' || renameError?.code === 'ENOTDIR') continue;
        throw renameError;
      }
      const displaced = await observeLock(abandoned);
      if (!sameObservation(observed, displaced)) {
        const restored = await restoreDisplacedLock(lockPath, abandoned);
        throw concurrentError(
          concurrentCode,
          `${concurrentMessage} Lock ownership changed during recovery.`,
          runId,
          { restored },
        );
      }
      await rm(abandoned, { force: true });
      await syncDirectory(directory);
    }
  }
  throw concurrentError(concurrentCode, concurrentMessage, runId);
}
