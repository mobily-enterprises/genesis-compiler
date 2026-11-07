import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { inspectSubsystems } from './subsystems.js';
import { GenesisError } from './errors.js';
import { isProjectContentPath, PROGRAM_ROOT } from './paths.js';
import { normalizeRelative } from './utils.js';

const SOURCE_LINE = /^- (Main: )?`([^`]+)`$/u;
const CONCEPT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

async function markdownFiles(projectRoot) {
  const root = path.join(projectRoot, PROGRAM_ROOT);
  const files = [];
  let found = true;

  async function visit(directory, relative = '') {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error?.code) && directory === root) {
        found = false;
        return;
      }
      throw error;
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const child = path.join(directory, entry.name);
      const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await visit(child, childRelative);
      else if (entry.isFile() && entry.name.endsWith('.md')) files.push(`${PROGRAM_ROOT}/${childRelative}`);
      else {
        throw new GenesisError(
          'PROGRAM_INVALID',
          `Program may contain only directories and Markdown modules: ${PROGRAM_ROOT}/${childRelative}.`,
        );
      }
    }
  }

  await visit(root);
  return { files, found };
}

async function sourceExists(projectRoot, sourcePath) {
  try {
    return (await stat(path.join(projectRoot, sourcePath))).isFile();
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return false;
    throw error;
  }
}

function moduleIdentity(programPath) {
  const relative = programPath.slice(`${PROGRAM_ROOT}/`.length, -3);
  const normalized = normalizeRelative(relative);
  const segments = normalized.split('/');
  if (segments.some((segment) => !CONCEPT_NAME.test(segment))) {
    throw new GenesisError(
      'PROGRAM_INVALID',
      `Program module needs lowercase path names: ${programPath}.`,
      { path: programPath },
    );
  }
  return {
    name: segments.at(-1),
  };
}

function moduleContents(source, programPath) {
  const lines = source.replace(/\r\n?/gu, '\n').split('\n');
  const title = lines.find((line) => /^#\s+\S/u.test(line))?.replace(/^#\s+/u, '').trim() || '';
  const headings = lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => /^##\s+/u.test(line));
  const sourcesHeading = headings.filter(({ line }) => line === '## Sources');
  const contractHeading = headings.filter(({ line }) => line === '## Public contract');
  if (
    sourcesHeading.length !== 1
    || contractHeading.length !== 1
    || sourcesHeading[0].index >= contractHeading[0].index
  ) {
    throw new GenesisError(
      'PROGRAM_INVALID',
      `Program module needs one Sources section before one Public contract: ${programPath}.`,
      { path: programPath },
    );
  }
  const sourceLines = lines
    .slice(sourcesHeading[0].index + 1, contractHeading[0].index)
    .filter((line) => line.trim());
  const sourceMatches = sourceLines.map((line) => line.match(SOURCE_LINE));
  const sources = sourceMatches.map((match) => match?.[2]);
  const mainSources = sourceMatches.filter((match) => match?.[1]).map((match) => match[2]);
  if (mainSources.length !== 1) {
    throw new GenesisError(
      'PROGRAM_MAIN_REQUIRED',
      `Program module needs exactly one Main source bullet (- Main: \`path/to/source\`): ${programPath}. Choose the reading anchor in its owning subsystem.`,
      { path: programPath },
    );
  }
  const nextHeading = headings.find(({ index }) => index > contractHeading[0].index);
  const contractLines = lines
    .slice(contractHeading[0].index + 1, nextHeading?.index ?? lines.length);
  if (
    sources.length === 0
    || sources.some((sourcePath) => sourcePath === undefined)
    || new Set(sources).size !== sources.length
    || !contractLines.some((line) => line.trim())
  ) {
    throw new GenesisError(
      'PROGRAM_INVALID',
      `Program module needs distinct backticked source bullets and a non-empty public contract: ${programPath}.`,
      { path: programPath },
    );
  }
  const implementationHeading = headings.filter(({ line }) => line === '## Implementation map');
  if (implementationHeading.length > 1) {
    throw new GenesisError(
      'PROGRAM_INVALID',
      `Program module has duplicate Implementation maps: ${programPath}.`,
      { path: programPath },
    );
  }
  const description = lines
    .slice(lines.findIndex((line) => /^#\s+\S/u.test(line)) + 1, sourcesHeading[0].index)
    .join('\n')
    .trim();
  let implementationMap = '';
  if (implementationHeading.length === 1) {
    const heading = implementationHeading[0];
    const following = headings.find(({ index }) => index > heading.index);
    implementationMap = lines.slice(heading.index + 1, following?.index ?? lines.length).join('\n').trim();
  }
  return {
    title,
    description,
    sources: sources.map((sourcePath) => normalizeRelative(sourcePath)),
    mainSource: normalizeRelative(mainSources[0]),
    publicContract: contractLines.join('\n').trim(),
    implementationMap,
  };
}

export async function inspectProgram(projectRoot) {
  const { files, found } = await markdownFiles(projectRoot);
  const subsystemMap = await inspectSubsystems({ projectRoot });
  const assignments = new Map(subsystemMap.subsystems.flatMap((entry) => entry.program.map((file) => [file, entry.id])));
  for (const file of assignments.keys()) {
    if (!files.includes(file)) throw new GenesisError('SUBSYSTEMS_PROGRAM_MISSING', `Subsystem cites missing Program module: ${file}.`);
  }
  if (!found || files.length === 0) {
    return { status: subsystemMap.status === 'valid' ? 'valid' : 'missing', files: [], modules: [], subsystems: subsystemMap.subsystems.map(({ id }) => id), subsystemMap };
  }

  if (subsystemMap.status !== 'valid') {
    throw new GenesisError('SUBSYSTEMS_REQUIRED', 'Program needs an authored directory-bound subsystem map. Assign every module once in genesis/subsystems.md.');
  }

  const modules = [];
  for (const programPath of files) {
    const source = await readFile(path.join(projectRoot, programPath), 'utf8');
    if ((source.match(/^#\s+\S.*$/gmu) || []).length !== 1) {
      throw new GenesisError('PROGRAM_INVALID', `Program module has an invalid explanatory format: ${programPath}.`, {
        path: programPath,
      });
    }
    const identity = moduleIdentity(programPath);
    const contents = moduleContents(source, programPath);
    if (!assignments.has(programPath)) throw new GenesisError('SUBSYSTEMS_PROGRAM_UNASSIGNED', `Program module has no declared subsystem: ${programPath}.`);
    const { sources } = contents;
    // A module cites dozens of sources; check them all at once and report the first problem in citation order.
    const checks = await Promise.allSettled(sources.map((sourcePath) => (
      sourcePath && isProjectContentPath(sourcePath) && sourceExists(projectRoot, sourcePath)
    )));
    for (const [index, sourcePath] of sources.entries()) {
      if (checks[index].status === 'rejected') throw checks[index].reason;
      if (!checks[index].value) {
        throw new GenesisError(
          'PROGRAM_SOURCE_MISSING',
          `Program module cites a missing or ineligible source file: ${sourcePath}.`,
          { path: programPath, sourcePath },
        );
      }
    }
    const mainOwner = subsystemMap.subsystems
      .filter((entry) => entry.sourceRoot === '.' || contents.mainSource.startsWith(`${entry.sourceRoot}/`))
      .sort((left, right) => (right.sourceRoot === '.' ? 0 : right.sourceRoot.length) - (left.sourceRoot === '.' ? 0 : left.sourceRoot.length))[0];
    if (mainOwner?.id !== assignments.get(programPath)) {
      throw new GenesisError(
        'PROGRAM_MAIN_OWNER',
        `Program main source must belong to its owning subsystem: ${contents.mainSource} in ${programPath}. Choose an owned source or correct the Program assignment.`,
        { path: programPath, mainSource: contents.mainSource, subsystem: assignments.get(programPath) },
      );
    }
    modules.push({
      path: programPath,
      name: identity.name,
      sources,
      mainSource: contents.mainSource,
      subsystem: assignments.get(programPath) ?? null,
      title: contents.title,
      description: contents.description,
      publicContract: contents.publicContract,
      implementationMap: contents.implementationMap,
    });
  }

  return {
    status: 'valid',
    files,
    modules,
    subsystems: subsystemMap.subsystems.map(({ id }) => id),
    subsystemMap,
  };
}
