import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import { isProjectContentPath, PROGRAM_ROOT } from './paths.js';
import { normalizeRelative } from './utils.js';

const SOURCE_LINE = /^Source: `([^`]+)`$/mu;
const SUBSYSTEM_LINE = /^Subsystem: `([^`]+)`$/mu;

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

function expectedProgramPath(sourcePath) {
  return `${PROGRAM_ROOT}/${sourcePath}.md`;
}

function sourceSubsystem(sourcePath) {
  return path.posix.dirname(sourcePath);
}

async function sourceExists(projectRoot, sourcePath) {
  try {
    return (await stat(path.join(projectRoot, sourcePath))).isFile();
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return false;
    throw error;
  }
}

export async function inspectProgram(projectRoot) {
  const { files, found } = await markdownFiles(projectRoot);
  if (!found || files.length === 0) {
    return { status: 'missing', files: [], modules: [], subsystems: [] };
  }

  const modules = [];
  for (const programPath of files) {
    const source = await readFile(path.join(projectRoot, programPath), 'utf8');
    const sourceMatch = source.match(SOURCE_LINE);
    const subsystemMatch = source.match(SUBSYSTEM_LINE);
    if (!sourceMatch || !subsystemMatch || !/^#\s+\S/mu.test(source) || !/^## Public contract$/mu.test(source)) {
      throw new GenesisError('PROGRAM_INVALID', `Program module has an invalid explanatory format: ${programPath}.`, {
        path: programPath,
      });
    }
    const sourcePath = normalizeRelative(sourceMatch[1]);
    const subsystem = subsystemMatch[1] === '.' ? '.' : normalizeRelative(subsystemMatch[1]);
    if (
      !sourcePath
      || !isProjectContentPath(sourcePath)
      || programPath !== expectedProgramPath(sourcePath)
      || subsystem !== sourceSubsystem(sourcePath)
    ) {
      throw new GenesisError(
        'PROGRAM_INVALID',
        `Program module does not mirror its exact source file and subsystem: ${programPath}.`,
        { path: programPath, sourcePath, subsystem },
      );
    }
    if (!await sourceExists(projectRoot, sourcePath)) {
      throw new GenesisError(
        'PROGRAM_SOURCE_MISSING',
        `Program module describes a missing source file: ${sourcePath}.`,
        { path: programPath, sourcePath },
      );
    }
    modules.push({
      path: programPath,
      sourcePath,
      subsystem,
    });
  }

  return {
    status: 'valid',
    files,
    modules,
    subsystems: [...new Set(modules.map(({ subsystem }) => subsystem))].sort(),
  };
}
