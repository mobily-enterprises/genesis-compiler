import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { isProjectContentPath, VERIFICATION_PATH } from './paths.js';
import { gitVisibleFileStates } from './project-files.js';
import { sha256, stableJson } from './utils.js';

const SCHEMA_VERSION = 1;
const HASH = /^sha256:[0-9a-f]{64}$/u;

function commandRecords(stack) {
  return stack.commands.map(({ label, argv }) => ({ label, argv }));
}

async function codebaseHash(projectRoot) {
  const states = await gitVisibleFileStates(projectRoot, { includePath: isProjectContentPath });
  return sha256(stableJson([...states].map(([file, state]) => ({
    path: file,
    hash: state.hash,
    mode: state.mode,
  }))));
}

async function readEvidence(projectRoot) {
  try {
    const value = JSON.parse(await readFile(path.join(projectRoot, VERIFICATION_PATH), 'utf8'));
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
      || value.schemaVersion !== SCHEMA_VERSION
      || !HASH.test(value.codeHash)
      || !HASH.test(value.stackHash)
      || !validCommands
    ) return { status: 'invalid', evidence: null };
    return { status: 'recorded', evidence: value };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return { status: 'missing', evidence: null };
    if (error instanceof SyntaxError) return { status: 'invalid', evidence: null };
    throw error;
  }
}

export async function inspectVerification({ projectRoot, stack }) {
  if (stack.commands.length === 0) return { status: 'unconfigured', evidence: null };
  const saved = await readEvidence(projectRoot);
  if (saved.status !== 'recorded') return saved;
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

export async function writeVerification({ projectRoot, stack }) {
  const location = path.join(projectRoot, VERIFICATION_PATH);
  const temporary = `${location}.${randomUUID()}.tmp`;
  const evidence = {
    schemaVersion: SCHEMA_VERSION,
    codeHash: await codebaseHash(projectRoot),
    stackHash: stack.identityHash,
    commands: commandRecords(stack),
  };
  await mkdir(path.dirname(location), { recursive: true });
  try {
    await writeFile(temporary, stableJson(evidence), { flag: 'wx', mode: 0o644 });
    await rename(temporary, location);
  } finally {
    await rm(temporary, { force: true });
  }
  return evidence;
}
