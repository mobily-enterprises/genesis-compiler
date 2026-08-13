import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { readBlueprint } from './blueprint.js';
import { GenesisError } from './errors.js';
import { gitVisibleFileStates } from './initialization-tree.js';
import { processAlive } from './process.js';
import { BLUEPRINT_PATH, STACK_PATH } from './program-paths.js';
import { normalizeRelative, sha256, stableJson } from './utils.js';

export const COMPANION_PROGRAM_ROOT = 'genesis/program';
export const COMPANION_STATE_PATH = '.genesis/companion.json';
export const COMPANION_RUN_PATH = '.genesis/run.json';
const PROGRAM_SOURCE_LINE = /^Source: `([^`]+)`$/mu;
const PROGRAM_SUBSYSTEM_LINE = /^Subsystem: `([^`]+)`$/mu;
const STATE_VERSION = 1;
const RUN_VERSION = 1;

function ignoredCodePath(file) {
  const first = file.split('/')[0];
  return first === '.genesis' || first === 'genesis';
}

function fileIdentity(states) {
  return sha256(stableJson([...states].map(([file, state]) => ({
    path: file,
    hash: state.hash,
    mode: state.mode,
  }))));
}

async function codebaseIdentity(projectRoot) {
  const states = await gitVisibleFileStates(projectRoot, {
    includePath: (file) => !ignoredCodePath(file),
  });
  return fileIdentity(states);
}

async function programMarkdownFiles(projectRoot) {
  const root = path.join(projectRoot, COMPANION_PROGRAM_ROOT);
  const files = [];
  async function visit(directory, relative = '') {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return;
      throw error;
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const child = path.join(directory, entry.name);
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(child, childRelative);
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        files.push(`${COMPANION_PROGRAM_ROOT}/${childRelative}`);
      } else {
        throw new GenesisError(
          'COMPANION_PROGRAM_INVALID',
          `Program may contain only directories and Markdown modules: ${COMPANION_PROGRAM_ROOT}/${childRelative}.`,
        );
      }
    }
  }
  await visit(root);
  return files;
}

async function sourceExists(projectRoot, sourcePath) {
  try {
    await readFile(path.join(projectRoot, sourcePath));
    return true;
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return false;
    throw error;
  }
}

function expectedProgramPath(sourcePath) {
  return `${COMPANION_PROGRAM_ROOT}/${sourcePath}.md`;
}

function sourceSubsystem(sourcePath) {
  return path.posix.dirname(sourcePath) === '.' ? '.' : path.posix.dirname(sourcePath);
}

export async function inspectCompanionProgram(projectRoot) {
  const modules = [];
  for (const programPath of await programMarkdownFiles(projectRoot)) {
    const source = await readFile(path.join(projectRoot, programPath), 'utf8');
    const sourceMatch = source.match(PROGRAM_SOURCE_LINE);
    const subsystemMatch = source.match(PROGRAM_SUBSYSTEM_LINE);
    if (!sourceMatch || !subsystemMatch || !/^#\s+\S/mu.test(source) || !/^## Public contract$/mu.test(source)) {
      throw new GenesisError(
        'COMPANION_PROGRAM_INVALID',
        `Program module has an invalid explanatory format: ${programPath}.`,
        { path: programPath },
      );
    }
    const sourcePath = normalizeRelative(sourceMatch[1]);
    const subsystem = subsystemMatch[1] === '.' ? '.' : normalizeRelative(subsystemMatch[1]);
    if (
      !sourcePath
      || ignoredCodePath(sourcePath)
      || programPath !== expectedProgramPath(sourcePath)
      || subsystem !== sourceSubsystem(sourcePath)
    ) {
      throw new GenesisError(
        'COMPANION_PROGRAM_INVALID',
        `Program module does not mirror its exact source file and subsystem: ${programPath}.`,
        { path: programPath, sourcePath, subsystem },
      );
    }
    if (!await sourceExists(projectRoot, sourcePath)) {
      throw new GenesisError(
        'COMPANION_PROGRAM_SOURCE_MISSING',
        `Program module describes a missing source file: ${sourcePath}.`,
        { path: programPath, sourcePath },
      );
    }
    modules.push(Object.freeze({
      path: programPath,
      contentHash: sha256(source),
      sourcePath,
      subsystem,
    }));
  }
  return Object.freeze(modules);
}

async function inputIdentity(projectRoot, stackHash) {
  const blueprint = await readBlueprint(projectRoot, { required: true, requireDescription: true });
  return Object.freeze({
    blueprintHash: blueprint.sourceHash,
    stackHash,
    identity: sha256(stableJson({ blueprint: blueprint.sourceHash, stack: stackHash })),
  });
}

function programSummary(modules) {
  return Object.freeze({
    files: Object.freeze(modules.map(({ path: file }) => file)),
    subsystems: Object.freeze([...new Set(modules.map(({ subsystem }) => subsystem))].sort()),
  });
}

async function observeCompanion({ projectRoot, stack, verification = [] }) {
  const [inputs, codebase, modules] = await Promise.all([
    inputIdentity(projectRoot, stack.identityHash),
    codebaseIdentity(projectRoot),
    inspectCompanionProgram(projectRoot),
  ]);
  return Object.freeze({ state: Object.freeze({
    schemaVersion: STATE_VERSION,
    inputs: { blueprintHash: inputs.blueprintHash, stackHash: inputs.stackHash },
    codebase,
    program: sha256(stableJson(modules.map(({ path: file, contentHash }) => ({ file, contentHash })))),
    verification: verification.map(({ label, argv }) => ({
      label,
      argv,
    })),
  }), program: programSummary(modules) });
}

async function buildCompanionState(options) {
  return (await observeCompanion(options)).state;
}

export async function writeCompanionState(options) {
  const observation = await observeCompanion(options);
  const location = path.join(options.projectRoot, COMPANION_STATE_PATH);
  await writeJson(location, observation.state, 0o644);
  return observation;
}

async function writeJson(location, value, mode) {
  await mkdir(path.dirname(location), { recursive: true });
  const temporary = path.join(path.dirname(location), `${path.basename(location)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, stableJson(value), { flag: 'wx', mode });
    await rename(temporary, location);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readJson(location) {
  try {
    return JSON.parse(await readFile(location, 'utf8'));
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return null;
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

export async function inspectCompanionState({ projectRoot, stack }) {
  const saved = await readJson(path.join(projectRoot, COMPANION_STATE_PATH));
  let observed;
  try {
    observed = await observeCompanion({
      projectRoot,
      stack,
      verification: saved?.verification || [],
    });
  } catch (error) {
    return Object.freeze({
      status: 'invalid',
      current: false,
      saved,
      diagnostic: { code: error.code || 'COMPANION_PROGRAM_INVALID', message: error.message },
    });
  }
  const valid = saved?.schemaVersion === STATE_VERSION;
  const current = valid && stableJson(saved) === stableJson(observed.state);
  return Object.freeze({
    status: !valid ? 'missing' : current ? 'current' : 'stale',
    current,
    saved,
    observed: observed.state,
    program: observed.program,
    diagnostic: null,
  });
}

export async function readCompanionRun(projectRoot) {
  const run = await readJson(path.join(projectRoot, COMPANION_RUN_PATH));
  if (run?.schemaVersion !== RUN_VERSION) return null;
  if (run.status === 'running' && !processAlive(run.pid)) {
    return { ...run, status: 'abandoned', diagnostic: run.diagnostic || 'The prior Genesis process ended during this phase.' };
  }
  return run;
}

export async function writeCompanionRun(projectRoot, value) {
  const location = path.join(projectRoot, COMPANION_RUN_PATH);
  await writeJson(location, {
    schemaVersion: RUN_VERSION,
    ...value,
    ...(value.status === 'running' ? { pid: process.pid } : { pid: null }),
  }, 0o600);
}

export async function clearCompanionRun(projectRoot) {
  await rm(path.join(projectRoot, COMPANION_RUN_PATH), { force: true });
}

export async function companionInputIdentity(projectRoot, stack) {
  return Object.freeze({
    ...await inputIdentity(projectRoot, stack.identityHash),
    workspaceRoot: projectRoot,
  });
}
