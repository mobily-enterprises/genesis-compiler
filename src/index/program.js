import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

import { inspectSubsystemsAtRoot, subsystemOwning } from './subsystems.js';
import { GenesisError } from './errors.js';
import { isProjectContentPath, PROGRAM_ROOT } from './paths.js';
import { normalizeRelative, textCache } from './utils.js';

const SOURCE_LINE = /^- (Main: )?`([^`]+)`$/u;
const TITLE_LINE = /^#\s+\S/u;
// A CommonMark code fence's opening or closing line: three or more backticks or tildes, indented at most three spaces.
const FENCE_LINE = /^ {0,3}(`{3,}|~{3,})(.*)$/u;
// The latest texts seen at each Program path, with what they parse to: an unchanged module is not parsed again on the
// next inspection, an edited one is, and one that fails to parse is never kept.
const parsedModules = textCache({ keys: 1024 });
// A source bullet with more after its path, such as function names: the commonest malformed Sources line.
const SOURCE_LINE_WITH_MORE = /^- (?:Main: )?`[^`]+`(.+)$/u;
const CONCEPT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SOURCE_FORM = 'Each Sources bullet is a project file path alone in backticks, - `path/to/source`, '
  + 'and exactly one of them is the reading anchor, - Main: `path/to/source`; only these bullets sit between '
  + '`## Sources` and `## Public contract`.';
// Every consumer has `genesis --help`; a skill's installed copy exists only after a skill sync.
const PROGRAM_GUIDE = 'See Program modules in `genesis --help`.';

// A Program module is the project's own file: each refusal names it, the line when there is one, what to change and
// where the format is.
function refuse(code, programPath, line, message, details = {}) {
  const where = line === undefined ? programPath : `${programPath}:${line}`;
  throw new GenesisError(code, `${where}: ${message} ${PROGRAM_GUIDE}`, {
    path: programPath,
    ...(line === undefined ? {} : { line }),
    ...details,
  });
}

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
        refuse('PROGRAM_INVALID', `${PROGRAM_ROOT}/${childRelative}`, undefined,
          `Program holds only directories and Markdown modules (.md); move this file out of ${PROGRAM_ROOT}/ or delete it.`);
      }
    }
  }

  await visit(root);
  return { files, found };
}

async function statIsFile(location) {
  try {
    return (await stat(location)).isFile();
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) return false;
    throw error;
  }
}

/**
 * Whether a cited source is a file, as `stat` says, from one listing of each folder the citations sit in rather than a
 * `stat` per citation: Programs cite thousands of sources from a few hundred folders. A name the listing shows as a
 * file is one and a folder or special file is not; a link, a name the listing does not show (on a filesystem that
 * ignores case, `stat` may still find it), a path ending in a separator and a folder that cannot be listed are left to
 * `stat`. A folder that does not exist holds no file.
 */
function citedFiles(projectRoot) {
  const listings = new Map();
  const listing = (directory) => {
    if (!listings.has(directory)) {
      listings.set(directory, readdir(directory, { withFileTypes: true }).then(
        (entries) => new Map(entries.map((entry) => [entry.name, entry])),
        (error) => (['ENOENT', 'ENOTDIR'].includes(error?.code) ? new Map() : null),
      ));
    }
    return listings.get(directory);
  };
  return async (sourcePath) => {
    const location = path.join(projectRoot, sourcePath);
    if (location.endsWith(path.sep)) return statIsFile(location);
    const entries = await listing(path.dirname(location));
    if (entries?.size === 0) return false;
    const entry = entries?.get(path.basename(location));
    if (entry && !entry.isSymbolicLink()) return entry.isFile();
    return statIsFile(location);
  };
}

function moduleIdentity(programPath) {
  const relative = programPath.slice(`${PROGRAM_ROOT}/`.length, -3);
  const normalized = normalizeRelative(relative);
  const segments = normalized.split('/');
  const invalidSegment = segments.find((segment) => !CONCEPT_NAME.test(segment));
  if (invalidSegment !== undefined) {
    refuse('PROGRAM_INVALID', programPath, undefined, `\`${invalidSegment}\` in its path is not a plain lowercase name; name `
      + `each folder and the file with lowercase letters, digits and single hyphens, such as ${PROGRAM_ROOT}/billing/create-invoice.md.`);
  }
  return {
    name: segments.at(-1),
  };
}

// The one `## Sources` and the one `## Public contract` after it, or the refusal that says which is missing or extra.
function moduleSections(headings, programPath) {
  const sourcesHeading = headings.filter(({ line }) => line === '## Sources');
  const contractHeading = headings.filter(({ line }) => line === '## Public contract');
  const sectionForm = 'a module has one `## Sources` listing its source files, then one `## Public contract`.';
  if (sourcesHeading.length !== 1) {
    refuse('PROGRAM_INVALID', programPath, sourcesHeading[1] && sourcesHeading[1].index + 1, sourcesHeading.length
      ? `has a second \`## Sources\` (the first is on line ${sourcesHeading[0].index + 1}); ${sectionForm}`
      : `has no \`## Sources\` heading; ${sectionForm}`);
  }
  if (contractHeading.length !== 1) {
    refuse('PROGRAM_INVALID', programPath, contractHeading[1] && contractHeading[1].index + 1, contractHeading.length
      ? `has a second \`## Public contract\` (the first is on line ${contractHeading[0].index + 1}); ${sectionForm}`
      : `has no \`## Public contract\` heading; ${sectionForm}`);
  }
  if (sourcesHeading[0].index >= contractHeading[0].index) {
    refuse('PROGRAM_INVALID', programPath, sourcesHeading[0].index + 1,
      `\`## Sources\` comes after \`## Public contract\` (line ${contractHeading[0].index + 1}); ${sectionForm}`);
  }
  return { sources: sourcesHeading[0].index, contract: contractHeading[0].index };
}

// Each Sources bullet with its line, checked against the one allowed form, with exactly one Main and each path once.
function moduleSources(lines, sections, programPath) {
  const entries = [];
  for (let index = sections.sources + 1; index < sections.contract; index += 1) {
    const text = lines[index];
    if (!text.trim()) continue;
    const line = index + 1;
    const match = text.match(SOURCE_LINE);
    if (!match) {
      const more = text.match(SOURCE_LINE_WITH_MORE)?.[1];
      refuse('PROGRAM_INVALID', programPath, line, more === undefined
        ? `${JSON.stringify(text.trim())} is not a Sources bullet. ${SOURCE_FORM}`
        : `this Sources bullet has ${JSON.stringify(more.trim())} after its path; keep the path alone and name functions `
          + `in the Public contract or an \`## Implementation map\`. ${SOURCE_FORM}`,
      { observed: text });
    }
    let sourcePath;
    try { sourcePath = normalizeRelative(match[2]); } catch {
      refuse('PROGRAM_INVALID', programPath, line, `cites \`${match[2]}\`, which is outside the project; cite a source by `
        + `its path from the project root. ${SOURCE_FORM}`, { observed: text });
    }
    entries.push({ main: Boolean(match[1]), sourcePath, line });
  }
  const mains = entries.filter(({ main }) => main);
  if (mains.length !== 1) {
    refuse('PROGRAM_MAIN_REQUIRED', programPath, mains.length ? mains[1].line : sections.sources + 1, mains.length
      ? `has a second Main source bullet (the first is on line ${mains[0].line}); keep exactly one - Main: \`path/to/source\`, `
        + 'the reading anchor, and make the others - `path/to/source`.'
      : `\`## Sources\` ${entries.length ? 'has no Main source bullet' : 'lists no source'}; mark the file to start reading `
        + 'as - Main: `path/to/source`, chosen in its owning subsystem.');
  }
  const firstLine = new Map();
  for (const { sourcePath, line } of entries) {
    if (firstLine.has(sourcePath)) {
      refuse('PROGRAM_INVALID', programPath, line, `cites \`${sourcePath}\` again (first on line ${firstLine.get(sourcePath)}); `
        + 'cite each source once.');
    }
    firstLine.set(sourcePath, line);
  }
  return { entries, main: mains[0] };
}

// Whether each line is Markdown structure rather than fenced code: a `#` comment quoted in a code block is not a heading.
function outsideFences(lines) {
  let fence = null;
  return lines.map((line) => {
    const match = FENCE_LINE.exec(line);
    if (fence === null) {
      if (match && !(match[1][0] === '`' && match[2].includes('`'))) fence = match[1];
      return fence === null;
    }
    if (match && match[1][0] === fence[0] && match[1].length >= fence.length && !match[2].trim()) fence = null;
    return false;
  });
}

function moduleContents(lines, structural, titleIndex, programPath) {
  const title = lines[titleIndex].replace(/^#\s+/u, '').trim();
  const headings = [];
  for (const [index, line] of lines.entries()) {
    if (structural[index] && line.startsWith('##') && /^##\s+/u.test(line)) headings.push({ line, index });
  }
  const sections = moduleSections(headings, programPath);
  const { entries, main } = moduleSources(lines, sections, programPath);
  const nextHeading = headings.find(({ index }) => index > sections.contract);
  const contractLines = lines
    .slice(sections.contract + 1, nextHeading?.index ?? lines.length);
  if (!contractLines.some((line) => line.trim())) {
    refuse('PROGRAM_INVALID', programPath, sections.contract + 1, '`## Public contract` is empty; describe below it the '
      + "operation's meaningful inputs, outputs, effects, failures and guarantees.");
  }
  const implementationHeading = headings.filter(({ line }) => line === '## Implementation map');
  if (implementationHeading.length > 1) {
    refuse('PROGRAM_INVALID', programPath, implementationHeading[1].index + 1, 'has a second `## Implementation map` '
      + `(the first is on line ${implementationHeading[0].index + 1}); merge them into one.`);
  }
  const description = lines
    .slice(titleIndex + 1, sections.sources)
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
    sources: entries.map(({ sourcePath }) => sourcePath),
    sourceLines: entries.map(({ line }) => line),
    mainSource: main.sourcePath,
    mainLine: main.line,
    publicContract: contractLines.join('\n').trim(),
    implementationMap,
  };
}

// One module's parse, or its refusal: its one title, its path's identity and its sections.
function parseModule(source, programPath) {
  const lines = source.replace(/\r\n?/gu, '\n').split('\n');
  const structural = outsideFences(lines);
  const titleLines = [];
  for (const [index, line] of lines.entries()) if (structural[index] && TITLE_LINE.test(line)) titleLines.push(index + 1);
  if (titleLines.length !== 1) {
    refuse('PROGRAM_INVALID', programPath, titleLines[1], titleLines.length
      ? `has a second \`# \` title (the first is on line ${titleLines[0]}); keep one title and make its sections \`## \` headings.`
      : 'has no title; start it with one `# <operation name>` line.');
  }
  return { identity: moduleIdentity(programPath), contents: moduleContents(lines, structural, titleLines[0] - 1, programPath) };
}

export async function inspectProgram(projectRoot, { stackPackages = [] } = {}) {
  const { files, found } = await markdownFiles(projectRoot);
  // Every caller passes the project root it resolved: the map is read there, never discovered again.
  const subsystemMap = await inspectSubsystemsAtRoot(projectRoot, { stackPackages });
  const assignments = new Map(subsystemMap.subsystems.flatMap((entry) => entry.program.map((file) => [file, entry.id])));
  for (const [file, subsystem] of assignments) {
    if (!files.includes(file)) {
      throw new GenesisError('SUBSYSTEMS_PROGRAM_MISSING', `genesis/subsystems.md: subsystem \`${subsystem}\` lists ${file} under `
        + `\`### Program\`, but there is no such module; write it, or remove that bullet. ${PROGRAM_GUIDE}`, { path: file, subsystem });
    }
  }
  if (!found || files.length === 0) {
    return { status: subsystemMap.status === 'valid' ? 'valid' : 'missing', files: [], modules: [], subsystems: subsystemMap.subsystems.map(({ id }) => id), subsystemMap };
  }

  if (subsystemMap.status !== 'valid') {
    throw new GenesisError('SUBSYSTEMS_REQUIRED', 'Program needs an authored directory-bound subsystem map. Assign every module once in genesis/subsystems.md.');
  }

  const modules = [];
  const isCitedFile = citedFiles(projectRoot);
  for (const programPath of files) {
    const source = await readFile(path.join(projectRoot, programPath), 'utf8');
    const { identity, contents } = parsedModules(programPath, source, () => parseModule(source, programPath));
    if (!assignments.has(programPath)) {
      refuse('SUBSYSTEMS_PROGRAM_UNASSIGNED', programPath, undefined, 'no subsystem lists this module; add '
        + `- \`${programPath}\` under one subsystem's \`### Program\` in genesis/subsystems.md.`);
    }
    const { sources } = contents;
    // A module cites dozens of sources; check them all at once and report the first problem in citation order.
    const checks = await Promise.allSettled(sources.map((sourcePath) => (
      sourcePath && isProjectContentPath(sourcePath) && isCitedFile(sourcePath)
    )));
    for (const [index, sourcePath] of sources.entries()) {
      if (checks[index].status === 'rejected') throw checks[index].reason;
      if (!checks[index].value) {
        refuse('PROGRAM_SOURCE_MISSING', programPath, contents.sourceLines[index], isProjectContentPath(sourcePath)
          ? `cites \`${sourcePath}\`, which is not a file in the project; cite an existing source file by its path from the project root.`
          : `cites \`${sourcePath}\`, which is Genesis or agent material, not a project source; cite the application's own files.`,
        { sourcePath });
      }
    }
    const mainOwner = subsystemOwning(subsystemMap.subsystems, contents.mainSource);
    if (mainOwner?.id !== assignments.get(programPath)) {
      const owner = subsystemMap.subsystems.find(({ id }) => id === assignments.get(programPath));
      refuse('PROGRAM_MAIN_OWNER', programPath, contents.mainLine, `its Main source \`${contents.mainSource}\` belongs to `
        + `${mainOwner ? `subsystem \`${mainOwner.id}\`` : 'no subsystem'}, but genesis/subsystems.md assigns this module to `
        + `\`${owner.id}\`, which owns directory \`${owner.sourceRoot}\`; choose a Main source there, or move the module to `
        + 'the subsystem that owns its Main source.', { mainSource: contents.mainSource, subsystem: owner.id });
    }
    modules.push({
      path: programPath,
      name: identity.name,
      sources: [...sources],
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
