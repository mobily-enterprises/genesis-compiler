import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  normalizeSource,
  normalizeRelative,
  pathState,
  readRegularFileInside,
  sha256,
  stableJson,
  textDecoder,
} from './utils.js';

export const STACK_PATH = 'genesis/stack.md';
export const STACK_PROJECTION_PATH = '.genesis/stack.json';
const MAXIMUM_CONTEXT_FILES = 32;
const MAXIMUM_CONTEXT_FILE_BYTES = 512 * 1024;
const MAXIMUM_CONTEXT_BYTES = 4 * 1024 * 1024;

function headingLines(source) {
  const lines = source.split('\n');
  const headings = [];
  let fence = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (fence !== null) {
      const closing = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/u)?.[1] || null;
      if (
        closing
        && closing[0] === fence.marker
        && closing.length >= fence.length
      ) {
        fence = null;
      }
      continue;
    }
    const opening = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/u);
    if (
      opening
      && (opening[1][0] !== '`' || !opening[2].includes('`'))
    ) {
      fence = { marker: opening[1][0], length: opening[1].length };
      continue;
    }
    const match = line.match(/^##[ \t]+(.+?)[ \t]*$/u);
    if (match) headings.push({ index, name: match[1] });
  }
  return { headings, lines };
}

function normalizedSection(lines) {
  return lines.join('\n').trim();
}

function plainProvided(source) {
  const lines = source.split('\n');
  const firstContent = lines.findIndex((line) => line.trim().length > 0);
  if (firstContent >= 0 && /^#[ \t]+.+$/u.test(lines[firstContent])) {
    lines.splice(firstContent, 1);
  }
  return normalizedSection(lines);
}

function commandDiagnostic(message, line, details = {}) {
  throw new GenesisError(
    'STACK_COMMANDS_INVALID',
    message,
    {
      path: STACK_PATH,
      ...(line === undefined ? {} : { line }),
      ...details,
    },
  );
}

function structuralHeadings(lines, start = 0) {
  const headings = [];
  let fence = null;
  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index];
    if (fence !== null) {
      const closing = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/u)?.[1] || null;
      if (
        closing
        && closing[0] === fence.marker
        && closing.length >= fence.length
      ) fence = null;
      continue;
    }
    const opening = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/u);
    if (
      opening
      && (opening[1][0] !== '`' || !opening[2].includes('`'))
    ) {
      fence = { marker: opening[1][0], length: opening[1].length };
      continue;
    }
    const heading = line.match(/^(#{1,3})[ \t]+(.+?)[ \t]*$/u);
    if (heading) {
      headings.push({
        index,
        level: heading[1].length,
        name: heading[2],
      });
    }
  }
  return headings;
}

function decidedSection(lines, decidedStart, name, duplicate) {
  const all = structuralHeadings(lines);
  const named = all.filter((heading) => heading.level === 3 && heading.name === name);
  const inside = named.filter((heading) => heading.index >= decidedStart);
  if (named.length !== inside.length) {
    duplicate(
      `### ${name} must be inside ## Decided.`,
      named.find((heading) => heading.index < decidedStart)?.index + 1,
    );
  }
  if (inside.length > 1) {
    duplicate(
      `${STACK_PATH} may contain only one ### ${name} section.`,
      inside[1].index + 1,
    );
  }
  if (inside.length === 0) return null;
  const heading = inside[0];
  const following = all.find((candidate) => (
    candidate.index > heading.index && candidate.level <= 3
  ));
  return {
    start: heading.index + 1,
    end: following?.index ?? lines.length,
  };
}

function commandSection(lines, decidedStart) {
  return decidedSection(
    lines,
    decidedStart,
    'Commands',
    (message, line) => commandDiagnostic(message, line),
  );
}

function parseStackCommands(lines, decidedStart) {
  const section = commandSection(lines, decidedStart);
  if (section === null) return [];
  const commands = [];
  for (let index = section.start; index < section.end; index += 1) {
    const source = lines[index];
    if (!source.trim()) continue;
    const entry = source.match(
      /^- (Prepare|Develop|Verify) `([^`\r\n]+)`:[ \t]+(.+)$/u,
    );
    if (!entry) {
      commandDiagnostic(
        'Every Commands entry must use `- Prepare|Develop|Verify `label`: `command` `argument`...`.',
        index + 1,
        { observed: source },
      );
    }
    const tokenSource = entry[3].trim();
    const matches = [...tokenSource.matchAll(/`([^`\r\n]+)`/gu)];
    if (
      matches.length === 0
      || matches.map((match) => match[0]).join(' ') !== tokenSource
    ) {
      commandDiagnostic(
        'Every command and argument must be one separate non-empty backticked value.',
        index + 1,
        { observed: source },
      );
    }
    const argv = matches.map((match) => match[1]);
    const command = argv[0];
    if (
      command.includes('\0')
      || /\s/u.test(command)
      || path.isAbsolute(command)
      || command.split(/[\\/]/u).includes('..')
    ) {
      commandDiagnostic(
        'A stack command executable must be a PATH name or project-relative path without traversal.',
        index + 1,
        { command },
      );
    }
    commands.push({
      kind: entry[1].toLowerCase(),
      label: entry[2],
      argv,
      line: index + 1,
    });
  }
  if (commands.length === 0) {
    commandDiagnostic('The ### Commands section must contain at least one command.');
  }
  return commands;
}

function contextDiagnostic(message, line, details = {}) {
  throw new GenesisError(
    'STACK_CONTEXT_INVALID',
    message,
    {
      path: STACK_PATH,
      ...(line === undefined ? {} : { line }),
      ...details,
    },
  );
}

function canonicalContextPath(value, line) {
  let canonical;
  try {
    canonical = normalizeRelative(value);
  } catch {
    contextDiagnostic('A stack context reference must be a canonical project-root path.', line, {
      contextPath: value,
    });
  }
  if (
    !canonical
    || canonical !== value
    || /\s/u.test(value)
    || value.includes('#')
    || value.includes('?')
    || value === 'genesis'
    || value.startsWith('genesis/')
    || value === '.genesis'
    || value.startsWith('.genesis/')
    || value === '.git'
    || value.startsWith('.git/')
    || value.split('/').includes('node_modules')
  ) {
    contextDiagnostic(
      'A stack context reference must name one canonical retained project file outside genesis/, .genesis/, .git/, and node_modules/.',
      line,
      { contextPath: value },
    );
  }
  return canonical;
}

function parseContextReferences(lines, decidedStart) {
  const section = decidedSection(
    lines,
    decidedStart,
    'Context',
    (message, line) => contextDiagnostic(message, line),
  );
  if (section === null) return [];
  const references = [];
  for (let index = section.start; index < section.end; index += 1) {
    const source = lines[index];
    if (!source.trim()) continue;
    const entry = source.match(
      /^- \[([^\]\r\n]+)\]\(project:([^)\r\n]+)\)$/u,
    );
    if (!entry) {
      contextDiagnostic(
        'Every Context entry must use `- [label](project:path/from/project/root)`.',
        index + 1,
        { observed: source },
      );
    }
    const label = entry[1].trim();
    if (!label) {
      contextDiagnostic('A stack context reference must have a label.', index + 1);
    }
    references.push({
      label,
      path: canonicalContextPath(entry[2], index + 1),
      line: index + 1,
    });
  }
  if (references.length === 0) {
    contextDiagnostic('The ### Context section must contain at least one reference.');
  }
  if (references.length > MAXIMUM_CONTEXT_FILES) {
    contextDiagnostic(
      `The stack may reference at most ${MAXIMUM_CONTEXT_FILES} context files.`,
      undefined,
      { maximumFiles: MAXIMUM_CONTEXT_FILES, observedFiles: references.length },
    );
  }
  const duplicatePath = references.find((reference, index) => (
    references.findIndex((candidate) => candidate.path === reference.path) !== index
  ));
  const duplicateLabel = references.find((reference, index) => (
    references.findIndex((candidate) => candidate.label === reference.label) !== index
  ));
  if (duplicatePath || duplicateLabel) {
    contextDiagnostic(
      'Stack context reference paths and labels must be unique.',
      (duplicatePath || duplicateLabel).line,
      {
        duplicatePath: duplicatePath?.path,
        duplicateLabel: duplicateLabel?.label,
      },
    );
  }
  return references;
}

async function resolveContextFiles(projectRoot, references) {
  const files = [];
  let totalBytes = 0;
  for (const reference of references) {
    let content;
    try {
      content = await readRegularFileInside(
        projectRoot,
        reference.path,
        'STACK_CONTEXT_INVALID',
        MAXIMUM_CONTEXT_FILE_BYTES,
      );
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
        throw new GenesisError(
          'STACK_CONTEXT_MISSING',
          `Stack context file does not exist: ${reference.path}`,
          {
            path: STACK_PATH,
            contextPath: reference.path,
            line: reference.line,
          },
        );
      }
      throw error;
    }
    totalBytes += content.length;
    if (totalBytes > MAXIMUM_CONTEXT_BYTES) {
      throw new GenesisError(
        'STACK_CONTEXT_INVALID',
        'Stack context files exceed the combined size limit.',
        {
          path: STACK_PATH,
          maximumBytes: MAXIMUM_CONTEXT_BYTES,
          observedBytes: totalBytes,
        },
      );
    }
    let source;
    try {
      source = textDecoder.decode(content);
    } catch (error) {
      throw new GenesisError(
        'STACK_CONTEXT_INVALID',
        `Stack context file is not valid UTF-8 text: ${reference.path}`,
        {
          path: STACK_PATH,
          contextPath: reference.path,
          line: reference.line,
          cause: error.message,
        },
      );
    }
    files.push({
      label: reference.label,
      path: reference.path,
      source,
      sourceHash: sha256(content),
    });
  }
  return files;
}

export function technologyStackContext(stack) {
  return {
    path: stack.path,
    format: stack.format,
    provided: stack.provided,
    environment: stack.environment,
    decided: stack.decided,
    contextFiles: stack.contextFiles,
    sourceHash: stack.sourceHash,
    contextHash: stack.contextHash,
  };
}

export function buildStackProjection(stack) {
  return {
    schemaVersion: 1,
    stackPath: STACK_PATH,
    sourceHash: stack.sourceHash,
    providedHash: stack.providedHash,
    commands: stack.commands.map(({ kind, label, argv }) => ({
      kind,
      label,
      argv,
    })),
  };
}

export function parseStackSource(value) {
  const source = normalizeSource(value);
  const { headings, lines } = headingLines(source);
  if (headings.length === 0) {
    const provided = plainProvided(source);
    if (!provided) {
      throw new GenesisError(
        'STACK_INVALID',
        `${STACK_PATH} must contain the user's application and technology context.`,
        { path: STACK_PATH },
      );
    }
    return {
      path: STACK_PATH,
      format: 'plain',
      source,
      provided,
      environment: '',
      environmentDeclared: false,
      decided: '',
      commands: [],
      contextReferences: [],
      providedHash: sha256(provided),
      sourceHash: sha256(source),
    };
  }

  const unexpected = headings.filter((heading) => (
    heading.name !== 'Provided'
    && heading.name !== 'Environment'
    && heading.name !== 'Decided'
  ));
  const providedHeadings = headings.filter((heading) => heading.name === 'Provided');
  const environmentHeadings = headings.filter((heading) => heading.name === 'Environment');
  const decidedHeadings = headings.filter((heading) => heading.name === 'Decided');
  const environmentHeading = environmentHeadings[0] || null;
  if (
    unexpected.length > 0
    || providedHeadings.length !== 1
    || environmentHeadings.length > 1
    || decidedHeadings.length !== 1
    || providedHeadings[0].index > decidedHeadings[0].index
    || (
      environmentHeading !== null
      && (
        providedHeadings[0].index > environmentHeading.index
        || environmentHeading.index > decidedHeadings[0].index
      )
    )
  ) {
    throw new GenesisError(
      'STACK_INVALID',
      `${STACK_PATH} must contain ## Provided, optional ## Environment, and ## Decided in that order.`,
      {
        path: STACK_PATH,
        headings: headings.map((heading) => heading.name),
      },
    );
  }

  const providedStart = providedHeadings[0].index + 1;
  const environmentStart = environmentHeading === null
    ? null
    : environmentHeading.index + 1;
  const decidedStart = decidedHeadings[0].index + 1;
  const provided = normalizedSection(lines.slice(
    providedStart,
    environmentHeading?.index ?? decidedHeadings[0].index,
  ));
  const environment = environmentStart === null
    ? ''
    : normalizedSection(lines.slice(environmentStart, decidedHeadings[0].index));
  const decided = normalizedSection(lines.slice(decidedStart));
  if (!provided) {
    throw new GenesisError(
      'STACK_INVALID',
      `${STACK_PATH} must state at least one user-provided requirement under ## Provided.`,
      { path: STACK_PATH },
    );
  }
  return {
    path: STACK_PATH,
    format: 'structured',
    source,
    provided,
    environment,
    environmentDeclared: environmentHeading !== null,
    decided,
    commands: parseStackCommands(lines, decidedStart),
    contextReferences: parseContextReferences(lines, decidedStart),
    providedHash: sha256(provided),
    sourceHash: sha256(source),
  };
}

export function stackDecidedSection(stack, name) {
  if (stack.format !== 'structured') return null;
  const lines = stack.source.split('\n');
  const headings = structuralHeadings(lines);
  const decided = headings.find((heading) => (
    heading.level === 2 && heading.name === 'Decided'
  ));
  if (!decided) return null;
  const section = decidedSection(
    lines,
    decided.index + 1,
    name,
    (message, line) => {
      throw new GenesisError('STACK_INVALID', message, {
        path: STACK_PATH,
        ...(line === undefined ? {} : { line }),
      });
    },
  );
  if (!section) return null;
  return normalizedSection(lines.slice(section.start, section.end)) || null;
}

export function technologyStackNeedsResolution(stack) {
  return stack.format === 'plain';
}

export async function readTechnologyStack(projectRoot, { required = true } = {}) {
  const state = await pathState(path.join(projectRoot, STACK_PATH));
  if (!state.exists) {
    if (!required) return null;
    throw new GenesisError(
      'STACK_REQUIRED',
      `Genesis requires ${STACK_PATH}. The user or project agent must provide it before compilation.`,
      {
        path: STACK_PATH,
        guidance: `Create ${STACK_PATH} with the application and technology context. Genesis does not choose it through an interactive wizard.`,
      },
    );
  }
  if (state.symlink || state.special) {
    throw new GenesisError(
      'STACK_INVALID',
      `${STACK_PATH} must be a regular project file.`,
      { path: STACK_PATH },
    );
  }
  const source = (
    await readRegularFileInside(projectRoot, STACK_PATH, 'STACK_INVALID', 1024 * 1024)
  ).toString('utf8');
  const stack = parseStackSource(source);
  const contextFiles = await resolveContextFiles(
    projectRoot,
    stack.contextReferences,
  );
  return {
    ...stack,
    contextFiles,
    contextHash: sha256(stableJson(contextFiles.map((file) => ({
      label: file.label,
      path: file.path,
      sourceHash: file.sourceHash,
    })))),
  };
}

export function assertSuppliedStackUnchanged(previous, current) {
  const before = typeof previous === 'string' ? parseStackSource(previous) : previous;
  const after = typeof current === 'string' ? parseStackSource(current) : current;
  if (before.provided !== after.provided) {
    throw new GenesisError(
      'STACK_PROVIDED_CHANGED',
      'Genesis initialization must preserve the user-owned ## Provided stack requirements.',
      {
        path: STACK_PATH,
        expectedProvidedHash: before.providedHash,
        actualProvidedHash: after.providedHash,
      },
    );
  }
  if (
    before.environmentDeclared
    && (
      !after.environmentDeclared
      || !after.environment.includes(before.environment)
    )
  ) {
    throw new GenesisError(
      'STACK_ENVIRONMENT_CHANGED',
      'Genesis must preserve supplied ## Environment entries exactly; it may only add missing declarations.',
      {
        path: STACK_PATH,
        expectedEnvironmentHash: sha256(before.environment),
        actualEnvironmentHash: sha256(after.environment),
      },
    );
  }
  const expectedReferences = before.contextReferences || [];
  const actualReferences = after.contextReferences || [];
  const missingReferences = expectedReferences.filter((expected) => (
    !actualReferences.some((actual) => (
      actual.label === expected.label && actual.path === expected.path
    ))
  ));
  if (missingReferences.length > 0) {
    throw new GenesisError(
      'STACK_CONTEXT_CHANGED',
      'Genesis initialization must preserve supplied stack Context references.',
      {
        path: STACK_PATH,
        missingReferences: missingReferences.map(({ label, path: contextPath }) => ({
          label,
          path: contextPath,
        })),
      },
    );
  }
  return after;
}
