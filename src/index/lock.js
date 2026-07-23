import { createHash, randomBytes } from 'node:crypto';
import {
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

import { ProgSyncError } from './errors.js';

function processAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

async function processIdentity(pid) {
  if (process.platform !== 'linux' || !Number.isInteger(pid) || pid <= 0) return null;
  try {
    const [statSource, bootId] = await Promise.all([
      readFile(`/proc/${pid}/stat`, 'utf8'),
      readFile('/proc/sys/kernel/random/boot_id', 'utf8'),
    ]);
    const commandEnd = statSource.lastIndexOf(')');
    if (commandEnd < 0) return null;
    const fields = statSource.slice(commandEnd + 1).trim().split(/\s+/);
    const startTicks = fields[19];
    const boot = bootId.trim();
    if (!/^\d+$/.test(startTicks) || !/^[0-9a-f-]+$/i.test(boot)) return null;
    return `linux-proc:${boot}:${startTicks}`;
  } catch {
    return null;
  }
}

function validProcessIdentity(identity) {
  return typeof identity === 'string'
    && /^linux-proc:[0-9a-f-]+:\d+$/i.test(identity);
}

const localDeadOwnerGraceMs = 30_000;
const maximumHeartbeatAgeMs = 5 * 60 * 1000;
const maximumSameHostClaimAgeMs = 24 * 60 * 60 * 1000;
const heartbeatIntervalMs = 15_000;

async function readOwner(lockPath) {
  try {
    const owner = JSON.parse(await readFile(path.join(lockPath, 'owner.json'), 'utf8'));
    return owner && typeof owner === 'object' ? owner : null;
  } catch {
    return null;
  }
}

function sameOwnerClaim(left, right) {
  if (!left || !right) return left === right;
  return left.token === right.token
    && left.host === right.host
    && Number(left.pid) === Number(right.pid)
    && left.processIdentity === right.processIdentity
    && Number(left.startedAt) === Number(right.startedAt)
    && left.programPath === right.programPath;
}

async function restoreDisplacedLock(lockPath, displacedPath) {
  try {
    await rename(displacedPath, lockPath);
    return true;
  } catch (error) {
    if (error?.code === 'EEXIST') return false;
    throw error;
  }
}

export async function acquirePairLock(context, programPath) {
  const digest = createHash('sha256')
    .update(`${context.subtree}\0${programPath}`)
    .digest('hex');
  const parent = path.join(context.gitDirectory, 'progsync', 'locks');
  const lockPath = path.join(parent, digest);
  const host = os.hostname();
  const token = randomBytes(24).toString('hex');
  const identity = await processIdentity(process.pid);
  await mkdir(parent, { recursive: true });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      await mkdir(lockPath);
      const owner = {
        host,
        pid: process.pid,
        processIdentity: identity,
        processStartedAt: Math.floor(Date.now() - process.uptime() * 1000),
        startedAt: Date.now(),
        programPath,
        token,
      };
      try {
        await writeFile(
          path.join(lockPath, 'owner.json'),
          `${JSON.stringify(owner)}\n`,
          { flag: 'wx', mode: 0o600 },
        );
      } catch (error) {
        await rm(lockPath, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
      const heartbeat = setInterval(() => {
        void (async () => {
          const observed = await readOwner(lockPath);
          if (
            observed?.token !== token
            || observed?.host !== host
            || Number(observed?.pid) !== process.pid
            || observed?.processIdentity !== identity
          ) return;
          const now = new Date();
          await utimes(lockPath, now, now);
        })().catch(() => {});
      }, heartbeatIntervalMs);
      heartbeat.unref();
      const assertOwned = async () => {
        const observed = await readOwner(lockPath);
        if (
          observed?.token !== token
          || observed?.host !== host
          || Number(observed?.pid) !== process.pid
          || observed?.processIdentity !== identity
        ) {
          throw new ProgSyncError(
            'PAIR_LOCK_LOST',
            `Program pair lock ownership was lost: ${programPath}`,
            { programPath, expectedOwner: { host, pid: process.pid }, observedOwner: observed },
          );
        }
      };
      const release = async () => {
        clearInterval(heartbeat);
        try {
          await assertOwned();
        } catch (error) {
          if (error?.code === 'PAIR_LOCK_LOST') return;
          throw error;
        }
        const releasedPath = `${lockPath}.released-${token}`;
        try {
          await rename(lockPath, releasedPath);
        } catch (error) {
          if (error?.code === 'ENOENT') return;
          throw error;
        }
        await rm(releasedPath, { recursive: true, force: true }).catch(() => {});
      };
      return { assertOwned, release };
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      const owner = await readOwner(lockPath);
      const lockInfo = await stat(lockPath).catch(() => null);
      const now = Date.now();
      const recordedClaimAt = Number(owner?.startedAt);
      const hasRecordedClaim = Number.isFinite(recordedClaimAt) && recordedClaimAt >= 0;
      const directoryClaimAt = Number(lockInfo?.mtimeMs);
      const latestClaim = Math.max(
        hasRecordedClaim ? recordedClaimAt : 0,
        Number.isFinite(directoryClaimAt) && directoryClaimAt > 0
          ? directoryClaimAt
          : now,
      );
      const ownerAge = now - latestClaim;
      const ownerPid = Number(owner?.pid);
      const hasLocalOwnerPid = Number.isInteger(ownerPid) && ownerPid > 0;
      const sameHost = owner?.host === host;
      const pidAlive = sameHost && hasLocalOwnerPid && processAlive(ownerPid);
      const observedIdentity = pidAlive ? await processIdentity(ownerPid) : null;
      const hasRecordedIdentity = validProcessIdentity(owner?.processIdentity);
      const identityKnown = hasRecordedIdentity && observedIdentity !== null;
      const localOwnerAlive = pidAlive
        && identityKnown
        && owner.processIdentity === observedIdentity;
      const recycledPid = pidAlive
        && identityKnown
        && owner.processIdentity !== observedIdentity;
      const localDeadOwner = owner?.host === host
        && hasLocalOwnerPid
        && hasRecordedClaim
        && now - recordedClaimAt > localDeadOwnerGraceMs
        && (!pidAlive || recycledPid);
      const stale = sameHost
        ? localOwnerAlive
          ? false
          : identityKnown || !pidAlive
            ? localDeadOwner || ownerAge > maximumSameHostClaimAgeMs
            : ownerAge > maximumHeartbeatAgeMs
        : ownerAge > maximumHeartbeatAgeMs;
      if (!stale) {
        throw new ProgSyncError('PAIR_BUSY', `Program pair is already being synchronized: ${programPath}`, {
          programPath,
          owner,
        });
      }
      const abandonedPath = `${lockPath}.abandoned-${token}-${attempt}`;
      try {
        await rename(lockPath, abandonedPath);
      } catch (renameError) {
        if (renameError?.code === 'ENOENT') continue;
        throw renameError;
      }
      const displacedOwner = await readOwner(abandonedPath);
      const displacedInfo = await stat(abandonedPath).catch(() => null);
      if (
        !sameOwnerClaim(owner, displacedOwner)
        || Number(displacedInfo?.mtimeMs) !== Number(lockInfo?.mtimeMs)
      ) {
        const restored = await restoreDisplacedLock(lockPath, abandonedPath);
        throw new ProgSyncError(
          'PAIR_BUSY',
          `Program pair ownership changed while its stale lock was displaced: ${programPath}`,
          {
            programPath,
            owner,
            displacedOwner,
            restored,
          },
        );
      }
      await rm(abandonedPath, { recursive: true, force: true });
    }
  }
  throw new ProgSyncError('PAIR_BUSY', `Program pair could not be claimed: ${programPath}`, {
    programPath,
  });
}
