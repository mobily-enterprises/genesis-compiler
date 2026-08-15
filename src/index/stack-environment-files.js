import { GenesisError } from './errors.js';
import { isCanonicalProjectWorkdir } from './stack-process.js';

const DOTENV_LINE = /^- Dotenv `([^`\r\n]+)`[ \t]*$/u;

function invalid(environmentPath, message, line, details = {}) {
  throw new GenesisError('STACK_ENVIRONMENT_FILES_INVALID', message, {
    path: environmentPath,
    ...(line === undefined ? {} : { line }),
    ...details,
  });
}

function environmentFilePath(value, environmentPath, line) {
  if (value === '.' || !isCanonicalProjectWorkdir(value)) {
    invalid(
      environmentPath,
      'Environment file paths must be canonical project-relative file paths.',
      line,
      { observed: value },
    );
  }
  return value;
}

export function parseStackEnvironmentFileLines(lines, {
  path: environmentPath = 'stack environment files',
} = {}) {
  if (lines === undefined) return null;
  const entries = lines.map((line) => line.trim()).filter(Boolean);
  if (entries.length === 1 && entries[0] === '- Nothing.') return [];
  const files = [];
  for (let index = 0; index < lines.length; index += 1) {
    const source = lines[index].trim();
    if (!source) continue;
    const entry = source.match(DOTENV_LINE);
    if (!entry) {
      invalid(
        environmentPath,
        'Every Environment files entry must use `- Dotenv `project-relative-path``.',
        index + 1,
        { observed: source },
      );
    }
    files.push({
      format: 'dotenv',
      path: environmentFilePath(entry[1], environmentPath, index + 1),
    });
  }
  if (files.length === 0) {
    invalid(environmentPath, '## Environment files needs at least one Dotenv entry.');
  }
  const paths = files.map((file) => file.path);
  if (new Set(paths).size !== paths.length) {
    invalid(environmentPath, '## Environment files contains a duplicate path.');
  }
  return files;
}

export function composeStackEnvironmentFiles(components, projectFiles) {
  if (projectFiles !== null) {
    return projectFiles.map((file) => ({ ...file, source: 'project' }));
  }
  const files = new Map();
  for (const component of components) {
    for (const file of component.environmentFiles) {
      const existing = files.get(file.path);
      if (existing && existing.format !== file.format) {
        invalid(
          `component:${component.id}`,
          `Stack components declare incompatible environment file formats for ${file.path}.`,
        );
      }
      if (!existing) {
        files.set(file.path, {
          ...file,
          source: `component:${component.id}`,
        });
      }
    }
  }
  return [...files.values()].sort((left, right) => left.path.localeCompare(right.path));
}
