import { rm } from 'node:fs/promises';
import path from 'node:path';

import { isProjectContentPath, VERIFICATION_PATH } from './paths.js';
import { gitVisibleFileIdentities } from './project-files.js';
import { readRegularFile, sha256, stableJson, writeFileAtomic } from './utils.js';

// Version 2 names each file by its Git object id; evidence version 1 recorded the code by content hashes it can no
// longer be compared with, so it reads as stale until verification runs again.
const SCHEMA_VERSION = 2;
const STALE_SCHEMA_VERSIONS = new Set([1]);
const HASH = /^sha256:[0-9a-f]{64}$/u;

function commandRecords(stack) {
  return stack.verificationCommands.map(({ label, argv }) => ({ label, argv }));
}

// The project's own files by their Git identities: Git answers for every file it knows unchanged without reading it,
// so checking the evidence reads only the files changed since the last commit or staging, however large the codebase.
export async function codebaseHash(projectRoot) {
  const identities = await gitVisibleFileIdentities(projectRoot, { includePath: isProjectContentPath });
  return sha256(stableJson([...identities].map(([file, { oid, mode }]) => ({ path: file, oid, mode }))));
}

async function readEvidence(projectRoot) {
  try {
    const value = JSON.parse(await readRegularFile(path.join(projectRoot, VERIFICATION_PATH)));
    const exactFields = value && typeof value === 'object'
      && Object.keys(value).sort().join(',') === 'codeHash,commands,schemaVersion,stackHash';
    const validCommands = Array.isArray(value?.commands) && value.commands.every((command) => (
      command
      && typeof command === 'object'
      && Object.keys(command).sort().join(',') === 'argv,label'
      && typeof command.label === 'string'
      && command.label.length > 0
      && Array.isArray(command.argv)
      && command.argv.length > 0
      && command.argv.every((argument) => typeof argument === 'string' && argument.length > 0)
    ));
    if (
      !exactFields
      || (value.schemaVersion !== SCHEMA_VERSION && !STALE_SCHEMA_VERSIONS.has(value.schemaVersion))
      || !HASH.test(value.codeHash)
      || !HASH.test(value.stackHash)
      || !validCommands
    ) return { status: 'invalid', evidence: null };
    return { status: 'recorded', evidence: value };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return { status: 'missing', evidence: null };
    // Evidence in a FIFO or behind a link is no evidence Genesis wrote: it reads as invalid, never waited on or followed.
    if (error instanceof SyntaxError || error?.code === 'FILE_NOT_REGULAR') return { status: 'invalid', evidence: null };
    throw error;
  }
}

export async function inspectVerification({ projectRoot, stack }) {
  if (stack.verificationCommands.length === 0) return { status: 'unconfigured', evidence: null };
  const saved = await readEvidence(projectRoot);
  if (saved.status !== 'recorded') return saved;
  if (saved.evidence.schemaVersion !== SCHEMA_VERSION) return { status: 'stale', evidence: saved.evidence };
  const expected = {
    codeHash: await codebaseHash(projectRoot),
    stackHash: stack.identityHash,
    commands: commandRecords(stack),
  };
  return {
    status: stableJson({
      codeHash: saved.evidence.codeHash,
      stackHash: saved.evidence.stackHash,
      commands: saved.evidence.commands,
    }) === stableJson(expected) ? 'current' : 'stale',
    evidence: saved.evidence,
  };
}

export async function clearVerification(projectRoot) {
  await rm(path.join(projectRoot, VERIFICATION_PATH), { force: true });
}

/** Evidence for `codeHash`, the code the commands ran on (the code as it is now by default). */
export async function writeVerification({ projectRoot, stack, codeHash = null }) {
  const location = path.join(projectRoot, VERIFICATION_PATH);
  const evidence = {
    schemaVersion: SCHEMA_VERSION,
    codeHash: codeHash ?? await codebaseHash(projectRoot),
    stackHash: stack.identityHash,
    commands: commandRecords(stack),
  };
  await writeFileAtomic(location, stableJson(evidence));
  return evidence;
}
