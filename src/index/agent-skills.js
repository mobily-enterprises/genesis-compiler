import path from 'node:path';
import {
  lstat,
  opendir,
} from 'node:fs/promises';

import {
  isMap,
  isScalar,
  parseDocument,
} from 'yaml';

import { GenesisError } from './errors.js';
import {
  normalizeRelative,
  normalizeSource,
  readRegularFileInside,
  sha256,
  stableJson,
  textDecoder,
} from './utils.js';

export const AGENT_SKILL_FILE = 'SKILL.md';
export const MAX_AGENT_SKILL_BYTES = 512 * 1024;
export const MAX_AGENT_SKILL_FRONTMATTER_BYTES = 64 * 1024;
export const MAX_AGENT_SKILL_RESOURCE_BYTES = 512 * 1024;
export const MAX_AGENT_SKILL_REFERENCED_RESOURCES = 64;
export const MAX_AGENT_SKILL_REFERENCED_BYTES = 4 * 1024 * 1024;
export const MAX_AGENT_SKILL_DIRECTORY_ENTRIES = 512;
export const MAX_AGENT_SKILL_DIRECTORY_FILES = 256;
export const MAX_AGENT_SKILL_DIRECTORY_DEPTH = 16;
export const MAX_AGENT_SKILL_DIRECTORY_PATH_BYTES = 1024;
export const MAX_AGENT_SKILL_DIRECTORY_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_AGENT_SKILL_DIRECTORY_BYTES = 8 * 1024 * 1024;

const AGENT_SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const AGENT_SKILL_HASH = /^sha256:[0-9a-f]{64}$/u;
const FRONTMATTER_FIELDS = Object.freeze([
  'allowed-tools',
  'compatibility',
  'description',
  'license',
  'metadata',
  'name',
]);
const FRONTMATTER_FIELD_SET = new Set(FRONTMATTER_FIELDS);

function invalidSkill(message, details = undefined) {
  throw new GenesisError('AGENT_SKILL_INVALID', message, details);
}

function sourceChanged(message, details = undefined) {
  throw new GenesisError('AGENT_SKILL_SOURCE_CHANGED', message, details);
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function comparePath(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function scalarCharacterLength(value) {
  return Array.from(value).length;
}

function validateString(value, field, {
  allowEmpty = false,
  maxCharacters = null,
} = {}) {
  if (typeof value !== 'string' || (!allowEmpty && value.trim().length === 0)) {
    invalidSkill(`Agent Skill frontmatter field \`${field}\` must be a non-empty string.`, {
      field,
    });
  }
  const characters = scalarCharacterLength(value);
  if (maxCharacters !== null && characters > maxCharacters) {
    invalidSkill(
      `Agent Skill frontmatter field \`${field}\` exceeds ${maxCharacters} characters.`,
      { field, characters, maxCharacters },
    );
  }
  return value;
}

function sourceCoordinates(packageRootValue, skillDirectoryValue) {
  if (typeof packageRootValue !== 'string' || packageRootValue.trim().length === 0) {
    invalidSkill('An Agent Skill requires an explicit package root.', {
      packageRoot: packageRootValue,
    });
  }
  if (!path.isAbsolute(packageRootValue)) {
    invalidSkill('The Agent Skill package root must be an absolute path.', {
      packageRoot: packageRootValue,
    });
  }
  if (typeof skillDirectoryValue !== 'string' || skillDirectoryValue.length === 0) {
    invalidSkill('An Agent Skill requires an exact package-relative skill directory.', {
      skillDirectory: skillDirectoryValue,
    });
  }

  let skillDirectory;
  try {
    skillDirectory = normalizeRelative(skillDirectoryValue);
  } catch (error) {
    if (error?.code === 'PROJECT_PATH_OUTSIDE_ROOT') {
      invalidSkill('The Agent Skill directory must remain inside its package root.', {
        skillDirectory: skillDirectoryValue,
      });
    }
    throw error;
  }
  if (!skillDirectory || skillDirectory !== skillDirectoryValue) {
    invalidSkill('The Agent Skill directory must be a canonical relative path.', {
      skillDirectory: skillDirectoryValue,
      canonical: skillDirectory,
    });
  }

  const packageRoot = path.resolve(packageRootValue);
  const skillRoot = path.join(packageRoot, ...skillDirectory.split('/'));
  const relativeSkillFile = `${skillDirectory}/${AGENT_SKILL_FILE}`;
  return Object.freeze({
    packageRoot,
    skillDirectory,
    skillRoot,
    location: path.join(skillRoot, AGENT_SKILL_FILE),
    relativeSkillFile,
  });
}

async function readSkillBytes(coordinates) {
  try {
    const info = await lstat(coordinates.location);
    if (info.isSymbolicLink() || !info.isFile()) {
      invalidSkill('Agent Skill SKILL.md must be a regular non-symbolic file.', {
        location: coordinates.location,
      });
    }
    if (info.size > MAX_AGENT_SKILL_BYTES) {
      invalidSkill('Agent Skill SKILL.md exceeds its size limit.', {
        location: coordinates.location,
        size: info.size,
        maxBytes: MAX_AGENT_SKILL_BYTES,
      });
    }
    return await readRegularFileInside(
      coordinates.packageRoot,
      coordinates.relativeSkillFile,
      'AGENT_SKILL_INVALID',
      MAX_AGENT_SKILL_BYTES,
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      invalidSkill('The exact package-owned Agent Skill does not contain SKILL.md.', {
        location: coordinates.location,
      });
    }
    throw error;
  }
}

function splitSkillSource(bytes, location) {
  let source;
  try {
    source = normalizeSource(textDecoder.decode(bytes));
  } catch (error) {
    if (error instanceof TypeError) {
      invalidSkill('Agent Skill SKILL.md must contain valid UTF-8.', { location });
    }
    throw error;
  }

  const lines = source.split('\n');
  if (lines[0] !== '---') {
    invalidSkill('Agent Skill SKILL.md must start with an exact `---` YAML delimiter.', {
      location,
    });
  }
  const closing = lines.indexOf('---', 1);
  if (closing < 0) {
    invalidSkill('Agent Skill SKILL.md frontmatter must end with an exact `---` delimiter.', {
      location,
    });
  }

  const frontmatter = lines.slice(1, closing).join('\n');
  const frontmatterBytes = Buffer.byteLength(frontmatter, 'utf8');
  if (frontmatterBytes > MAX_AGENT_SKILL_FRONTMATTER_BYTES) {
    invalidSkill('Agent Skill SKILL.md frontmatter exceeds its size limit.', {
      location,
      frontmatterBytes,
      maxBytes: MAX_AGENT_SKILL_FRONTMATTER_BYTES,
    });
  }
  return Object.freeze({
    frontmatter,
    instructions: lines.slice(closing + 1).join('\n').trim(),
  });
}

function parseYamlMapping(frontmatter, location) {
  let document;
  try {
    document = parseDocument(frontmatter, {
      prettyErrors: false,
      schema: 'core',
      strict: true,
      uniqueKeys: true,
    });
  } catch {
    invalidSkill('Agent Skill SKILL.md frontmatter is not valid YAML.', { location });
  }
  if (document.errors.length > 0 || document.warnings.length > 0) {
    invalidSkill('Agent Skill SKILL.md frontmatter is not strict YAML.', {
      location,
      diagnostics: [
        ...document.errors.map((error) => error.message),
        ...document.warnings.map((warning) => warning.message),
      ],
    });
  }
  if (!isMap(document.contents)) {
    invalidSkill('Agent Skill SKILL.md frontmatter must be a YAML mapping.', { location });
  }
  for (const pair of document.contents.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string') {
      invalidSkill('Agent Skill SKILL.md frontmatter keys must be strings.', { location });
    }
  }

  let value;
  try {
    value = document.toJS({ maxAliasCount: 0 });
  } catch {
    invalidSkill('Agent Skill SKILL.md frontmatter may not use YAML aliases.', { location });
  }
  return Object.freeze({ document, value });
}

function validateMetadataMap(document, value, location) {
  if (!Object.hasOwn(value, 'metadata')) return undefined;
  const pair = document.contents.items.find((item) => item.key.value === 'metadata');
  if (!isMap(pair?.value) || !value.metadata || typeof value.metadata !== 'object') {
    invalidSkill('Agent Skill frontmatter field `metadata` must map strings to strings.', {
      field: 'metadata',
      location,
    });
  }
  for (const item of pair.value.items) {
    if (!isScalar(item.key) || typeof item.key.value !== 'string') {
      invalidSkill('Agent Skill metadata keys must be strings.', { location });
    }
  }
  const entries = Object.entries(value.metadata);
  if (entries.some(([, item]) => typeof item !== 'string')) {
    invalidSkill('Agent Skill metadata values must be strings.', { location });
  }
  return Object.freeze(Object.fromEntries(entries.sort(([left], [right]) => (
    left < right ? -1 : left > right ? 1 : 0
  ))));
}

function validateFrontmatter(frontmatter, {
  directoryName,
  expectedName,
  location,
}) {
  const { document, value } = parseYamlMapping(frontmatter, location);
  const unexpected = Object.keys(value)
    .filter((field) => !FRONTMATTER_FIELD_SET.has(field))
    .sort();
  if (unexpected.length > 0) {
    invalidSkill('Agent Skill SKILL.md frontmatter contains unsupported fields.', {
      location,
      fields: unexpected,
      allowedFields: FRONTMATTER_FIELDS,
    });
  }

  const name = validateString(value.name, 'name', { maxCharacters: 64 });
  if (!AGENT_SKILL_NAME.test(name)) {
    invalidSkill(
      'Agent Skill `name` must use lowercase ASCII letters, digits, and single hyphens.',
      { location, name },
    );
  }
  if (name !== directoryName) {
    invalidSkill('Agent Skill `name` must match its parent directory.', {
      location,
      name,
      directoryName,
    });
  }
  if (expectedName !== undefined && name !== expectedName) {
    invalidSkill('The package-owned Agent Skill does not match the selected skill name.', {
      location,
      name,
      expectedName,
    });
  }

  const description = validateString(value.description, 'description', {
    maxCharacters: 1024,
  });
  const license = Object.hasOwn(value, 'license')
    ? validateString(value.license, 'license')
    : undefined;
  const compatibility = Object.hasOwn(value, 'compatibility')
    ? validateString(value.compatibility, 'compatibility', { maxCharacters: 500 })
    : undefined;
  const allowedTools = Object.hasOwn(value, 'allowed-tools')
    ? validateString(value['allowed-tools'], 'allowed-tools')
    : undefined;
  const metadata = validateMetadataMap(document, value, location);

  return Object.freeze({
    name,
    description,
    ...(license === undefined ? {} : { license }),
    ...(compatibility === undefined ? {} : { compatibility }),
    ...(metadata === undefined ? {} : { metadata }),
    ...(allowedTools === undefined ? {} : { allowedTools }),
  });
}

function markdownWithoutCode(source) {
  const lines = source.split('\n');
  let fence = null;
  const visible = lines.map((line) => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/u)?.[1] || null;
    if (fence) {
      if (
        marker
        && marker[0] === fence.character
        && marker.length >= fence.length
      ) fence = null;
      return '';
    }
    if (marker) {
      fence = { character: marker[0], length: marker.length };
      return '';
    }
    return line;
  }).join('\n');
  return visible
    .replace(/<!--[\s\S]*?-->/gu, '')
    .replace(/(`+)[\s\S]*?\1/gu, '');
}

function markdownLinkDestinations(instructions) {
  const source = markdownWithoutCode(instructions);
  const destinations = [];
  const inline = /(?<!!)\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|((?:\\.|[^()\s])+))/gu;
  const definitions = /^ {0,3}\[[^\]\n]+\]:[ \t]*(?:<([^>\n]+)>|((?:\\.|\S)+))/gmu;
  for (const expression of [inline, definitions]) {
    for (const match of source.matchAll(expression)) {
      destinations.push(match[1] ?? match[2]);
    }
  }
  return destinations;
}

function referencedResourcePath(destination, location) {
  const unescaped = destination.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/gu, '$1');
  if (
    unescaped.startsWith('#')
    || unescaped.startsWith('?')
    || /^https?:/iu.test(unescaped)
    || /^mailto:/iu.test(unescaped)
  ) return null;

  const suffix = unescaped.search(/[?#]/u);
  const encodedPath = suffix < 0 ? unescaped : unescaped.slice(0, suffix);
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(encodedPath);
  } catch {
    invalidSkill('Agent Skill SKILL.md contains a malformed local resource link.', {
      location,
      destination,
    });
  }
  if (
    decodedPath.length === 0
    || path.posix.isAbsolute(decodedPath)
    || /^[a-z][a-z0-9+.-]*:/iu.test(decodedPath)
  ) {
    invalidSkill('Agent Skill SKILL.md resource links must be relative to the skill root.', {
      location,
      destination,
    });
  }

  let canonical;
  try {
    canonical = normalizeRelative(decodedPath);
  } catch (error) {
    if (error?.code === 'PROJECT_PATH_OUTSIDE_ROOT') {
      invalidSkill('Agent Skill SKILL.md resource links must remain inside the skill root.', {
        location,
        destination,
      });
    }
    throw error;
  }
  if (!canonical || canonical !== decodedPath) {
    invalidSkill('Agent Skill SKILL.md resource links must use canonical relative paths.', {
      location,
      destination,
      canonical,
    });
  }
  if (canonical.split('/').length > 2) {
    invalidSkill('Agent Skill resources linked from SKILL.md may be only one directory deep.', {
      location,
      destination,
      path: canonical,
    });
  }
  return canonical;
}

async function readReferencedResources(parsed) {
  const paths = [...new Set(
    markdownLinkDestinations(parsed.instructions)
      .map((destination) => referencedResourcePath(destination, parsed.coordinates.location))
      .filter((resourcePath) => resourcePath !== null),
  )].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
  if (paths.length > MAX_AGENT_SKILL_REFERENCED_RESOURCES) {
    invalidSkill('Agent Skill SKILL.md links too many local resources.', {
      location: parsed.coordinates.location,
      count: paths.length,
      maxResources: MAX_AGENT_SKILL_REFERENCED_RESOURCES,
    });
  }

  let totalBytes = 0;
  const resources = [];
  for (const resourcePath of paths) {
    const location = path.join(parsed.coordinates.skillRoot, ...resourcePath.split('/'));
    let info;
    try {
      info = await lstat(location);
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
        invalidSkill('Agent Skill SKILL.md links a missing local resource.', {
          location,
          path: resourcePath,
        });
      }
      throw error;
    }
    if (info.isSymbolicLink() || !info.isFile()) {
      invalidSkill('Agent Skill resources must be regular non-symbolic files.', {
        location,
        path: resourcePath,
      });
    }
    if (info.size > MAX_AGENT_SKILL_RESOURCE_BYTES) {
      invalidSkill('An Agent Skill referenced resource exceeds its size limit.', {
        location,
        path: resourcePath,
        size: info.size,
        maxBytes: MAX_AGENT_SKILL_RESOURCE_BYTES,
      });
    }

    const bytes = await readRegularFileInside(
      parsed.coordinates.skillRoot,
      resourcePath,
      'AGENT_SKILL_INVALID',
      MAX_AGENT_SKILL_RESOURCE_BYTES,
    );
    let source;
    try {
      source = normalizeSource(textDecoder.decode(bytes));
    } catch (error) {
      if (error instanceof TypeError) {
        invalidSkill('Agent Skill referenced resources must contain valid UTF-8.', {
          location,
          path: resourcePath,
        });
      }
      throw error;
    }
    totalBytes += bytes.length;
    if (totalBytes > MAX_AGENT_SKILL_REFERENCED_BYTES) {
      invalidSkill('Agent Skill referenced resources exceed their total size limit.', {
        location: parsed.coordinates.location,
        totalBytes,
        maxBytes: MAX_AGENT_SKILL_REFERENCED_BYTES,
      });
    }
    resources.push(Object.freeze({
      path: resourcePath,
      contentHash: sha256(bytes),
      source,
    }));
  }
  return Object.freeze(resources);
}

function boundedDirectoryPath(relativePath, depth, location) {
  let canonical;
  try {
    canonical = normalizeRelative(relativePath);
  } catch {
    invalidSkill('Agent Skill directory entries must use canonical relative paths.', {
      location,
      path: relativePath,
    });
  }
  const pathBytes = Buffer.byteLength(relativePath, 'utf8');
  if (
    !canonical
    || canonical !== relativePath
    || depth > MAX_AGENT_SKILL_DIRECTORY_DEPTH
    || pathBytes > MAX_AGENT_SKILL_DIRECTORY_PATH_BYTES
  ) {
    invalidSkill('An Agent Skill directory entry exceeds its path bounds.', {
      location,
      path: relativePath,
      depth,
      maxDepth: MAX_AGENT_SKILL_DIRECTORY_DEPTH,
      pathBytes,
      maxPathBytes: MAX_AGENT_SKILL_DIRECTORY_PATH_BYTES,
    });
  }
  return canonical;
}

async function readSkillDirectoryManifest(parsed) {
  let rootInfo;
  try {
    rootInfo = await lstat(parsed.coordinates.skillRoot);
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      invalidSkill('The selected Agent Skill directory does not exist.', {
        location: parsed.coordinates.skillRoot,
      });
    }
    throw error;
  }
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    invalidSkill('The selected Agent Skill root must be a regular non-symbolic directory.', {
      location: parsed.coordinates.skillRoot,
    });
  }

  let entryCount = 0;
  let fileCount = 0;
  let totalBytes = 0;
  const files = [];

  async function visit(relativeDirectory, depth) {
    const directory = relativeDirectory
      ? path.join(parsed.coordinates.skillRoot, ...relativeDirectory.split('/'))
      : parsed.coordinates.skillRoot;
    let handle;
    const names = [];
    try {
      handle = await opendir(directory);
      for await (const entry of handle) {
        names.push(entry.name);
        if (entryCount + names.length > MAX_AGENT_SKILL_DIRECTORY_ENTRIES) {
          invalidSkill('An Agent Skill directory contains too many entries.', {
            location: parsed.coordinates.skillRoot,
            entryCount: entryCount + names.length,
            maxEntries: MAX_AGENT_SKILL_DIRECTORY_ENTRIES,
          });
        }
      }
    } catch (error) {
      if (error?.code === 'AGENT_SKILL_INVALID') throw error;
      invalidSkill('Genesis could not enumerate the complete Agent Skill directory.', {
        location: directory,
        causeCode: error?.code || null,
      });
    } finally {
      await handle?.close().catch((error) => {
        if (error?.code !== 'ERR_DIR_CLOSED') throw error;
      });
    }

    for (const name of names.sort(comparePath)) {
      const relativePath = relativeDirectory ? `${relativeDirectory}/${name}` : name;
      const entryDepth = depth + 1;
      boundedDirectoryPath(relativePath, entryDepth, parsed.coordinates.location);
      entryCount += 1;
      const location = path.join(parsed.coordinates.skillRoot, ...relativePath.split('/'));
      let info;
      try {
        info = await lstat(location);
      } catch (error) {
        invalidSkill('An Agent Skill directory entry changed while it was enumerated.', {
          location,
          path: relativePath,
          causeCode: error?.code || null,
        });
      }
      if (info.isSymbolicLink()) {
        invalidSkill('Agent Skill directories may not contain symbolic links.', {
          location,
          path: relativePath,
        });
      }
      if (info.isDirectory()) {
        await visit(relativePath, entryDepth);
        continue;
      }
      if (!info.isFile()) {
        invalidSkill('Agent Skill directories may contain only directories and regular files.', {
          location,
          path: relativePath,
        });
      }

      fileCount += 1;
      if (fileCount > MAX_AGENT_SKILL_DIRECTORY_FILES) {
        invalidSkill('An Agent Skill directory contains too many files.', {
          location: parsed.coordinates.skillRoot,
          fileCount,
          maxFiles: MAX_AGENT_SKILL_DIRECTORY_FILES,
        });
      }
      if (info.size > MAX_AGENT_SKILL_DIRECTORY_FILE_BYTES) {
        invalidSkill('An Agent Skill directory file exceeds its size limit.', {
          location,
          path: relativePath,
          size: info.size,
          maxBytes: MAX_AGENT_SKILL_DIRECTORY_FILE_BYTES,
        });
      }
      if (totalBytes + info.size > MAX_AGENT_SKILL_DIRECTORY_BYTES) {
        invalidSkill('Agent Skill directory files exceed their total size limit.', {
          location: parsed.coordinates.skillRoot,
          totalBytes: totalBytes + info.size,
          maxBytes: MAX_AGENT_SKILL_DIRECTORY_BYTES,
        });
      }

      const bytes = await readRegularFileInside(
        parsed.coordinates.skillRoot,
        relativePath,
        'AGENT_SKILL_INVALID',
        MAX_AGENT_SKILL_DIRECTORY_FILE_BYTES,
      );
      totalBytes += bytes.length;
      if (totalBytes > MAX_AGENT_SKILL_DIRECTORY_BYTES) {
        invalidSkill('Agent Skill directory files exceed their total size limit.', {
          location: parsed.coordinates.skillRoot,
          totalBytes,
          maxBytes: MAX_AGENT_SKILL_DIRECTORY_BYTES,
        });
      }
      files.push(Object.freeze({
        path: relativePath,
        contentHash: sha256(bytes),
        size: bytes.length,
        mode: (info.mode & 0o111) === 0 ? 0o100644 : 0o100755,
      }));
    }
  }

  await visit('', 0);
  files.sort((left, right) => comparePath(left.path, right.path));
  const skillFile = files.find((file) => file.path === AGENT_SKILL_FILE);
  if (!skillFile || skillFile.contentHash !== parsed.sourceHash) {
    sourceChanged('Agent Skill SKILL.md changed while its directory was frozen.', {
      location: parsed.coordinates.location,
      expectedHash: parsed.sourceHash,
      actualHash: skillFile?.contentHash || null,
    });
  }
  const directoryManifest = Object.freeze(files);
  return Object.freeze({
    directoryManifest,
    directoryHash: sha256(stableJson({
      schemaVersion: 1,
      files: directoryManifest,
    })),
  });
}

async function readParsedAgentSkill(options, expectedSourceHash = null) {
  const coordinates = sourceCoordinates(options?.packageRoot, options?.skillDirectory);
  const directoryName = path.posix.basename(coordinates.skillDirectory);
  const expectedName = options?.expectedName === undefined
    ? directoryName
    : options.expectedName;
  if (typeof expectedName !== 'string' || !AGENT_SKILL_NAME.test(expectedName)) {
    invalidSkill('The selected Agent Skill name is invalid.', { expectedName });
  }

  const bytes = await readSkillBytes(coordinates);
  const sourceHash = sha256(bytes);
  if (expectedSourceHash !== null && sourceHash !== expectedSourceHash) {
    sourceChanged('Agent Skill SKILL.md changed after metadata discovery.', {
      location: coordinates.location,
      expectedHash: expectedSourceHash,
      actualHash: sourceHash,
    });
  }
  const split = splitSkillSource(bytes, coordinates.location);
  const frontmatter = validateFrontmatter(split.frontmatter, {
    directoryName,
    expectedName,
    location: coordinates.location,
  });
  return Object.freeze({
    coordinates,
    frontmatter,
    instructions: split.instructions,
    sourceHash,
  });
}

function metadataResult(parsed) {
  return deepFreeze({
    ...parsed.frontmatter,
    packageRoot: parsed.coordinates.packageRoot,
    skillDirectory: parsed.coordinates.skillDirectory,
    skillRoot: parsed.coordinates.skillRoot,
    location: parsed.coordinates.location,
    sourceHash: parsed.sourceHash,
  });
}

/**
 * Reads the catalog tier of one exact package-owned Agent Skill. Genesis does
 * not scan ambient directories, search a marketplace, or copy the skill.
 */
export async function readAgentSkillMetadata(options) {
  return metadataResult(await readParsedAgentSkill(options));
}

/**
 * Activates a previously discovered skill. The source hash is rechecked so a
 * package change cannot silently alter an in-flight proposal's instructions.
 * Activation also freezes every file in the bounded skill directory; only
 * explicitly linked text resources are disclosed as model instructions.
 */
export async function activateAgentSkill(discovered) {
  if (
    !discovered
    || typeof discovered !== 'object'
    || typeof discovered.packageRoot !== 'string'
    || typeof discovered.skillDirectory !== 'string'
    || typeof discovered.name !== 'string'
    || typeof discovered.sourceHash !== 'string'
    || !AGENT_SKILL_HASH.test(discovered.sourceHash)
  ) {
    invalidSkill('Agent Skill activation requires discovered metadata with a source hash.');
  }

  const parsed = await readParsedAgentSkill({
    packageRoot: discovered.packageRoot,
    skillDirectory: discovered.skillDirectory,
    expectedName: discovered.name,
  }, discovered.sourceHash);
  const directory = await readSkillDirectoryManifest(parsed);
  const referencedResources = await readReferencedResources(parsed);
  return deepFreeze({
    ...metadataResult(parsed),
    instructions: parsed.instructions,
    referencedResources,
    ...directory,
  });
}
