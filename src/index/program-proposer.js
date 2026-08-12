import {
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

import { readInstalledAsset } from './assets.js';
import { buildCodexResponseFormatSchema } from './codex-response-schema.js';
import { isCodexThreadId } from './codex-identities.js';
import {
  DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
  DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
  runDirectCodexRole,
} from './direct-codex-role.js';
import { GenesisError } from './errors.js';
import { analyzeProgramGraph, readProgramGraph } from './graph.js';
import {
  BLUEPRINT_PATH,
  isDiscoverableProgramPath,
  isNeutralProgramProposalPath,
} from './program-paths.js';
import { parseBlueprintSource } from './blueprint.js';
import { validateSemanticDefaultCatalog } from './semantic-default-catalog.js';
import {
  compareText,
  countOccurrences,
  deepFreeze,
  listRegularFiles,
  readRegularFileInside,
  sha256,
  stableJson,
  textDecoder,
} from './utils.js';

export const PROGRAM_PROPOSAL_SCHEMA_VERSION = 3;
export const PROGRAM_PROPOSAL_MAX_TURNS = 3;
export const PROGRAM_PROPOSAL_MAX_FILES = 64;
export const PROGRAM_PROPOSAL_MAX_OPERATIONS = 128;
export const PROGRAM_PROPOSAL_MAX_FILE_BYTES = 256 * 1024;
export const PROGRAM_PROPOSAL_MAX_TOTAL_BYTES = 1024 * 1024;

const MODE = 'AUTHOR_PROGRAM';
const LEGACY_PROGRAM_PROPOSAL_SCHEMA_VERSION = 2;
const MAX_DIAGNOSTICS = 24;
const MAX_DIAGNOSTIC_MESSAGE = 320;
const MAX_BLUEPRINT_BYTES = 1024 * 1024;
const OUTPUT_SCHEMA_PATH = 'authoring-assets/program-proposal.schema.json';
const RESULT_PATH = 'output/program-proposal.json';
const WHOLE_FILE_REPLACEMENT_DIAGNOSTIC = 'Legacy replace.before must equal the complete frozen Program file; use rewrite with only the complete corrected source.';
const SAFE_PROGRAM_PATH = /^genesis\/(?:[a-z0-9][a-z0-9._-]*\/)*[a-z0-9][a-z0-9._-]*\.md$/u;
const AUTHORITIES = new Set(['preserve', 'blueprint']);

const IMPLEMENTATION_FILE_EXTENSION = String.raw`(?:astro|c|cc|cjs|clj|cljs|coffee|cpp|cs|cshtml|css|cxx|dart|eex|elm|env|ex|exs|fs|fsx|go|gql|graphql|h|handlebars|hbs|heex|hpp|htm|html|ini|java|js|json|jsx|kt|kts|less|lock|lua|mjs|php|pl|pm|proto|py|r|razor|rb|rs|sass|scala|scss|sh|sql|svelte|swift|toml|ts|tsx|vue|wasm|xml|yaml|yml)`;
const IMPLEMENTATION_TECHNOLOGY = String.raw`(?:Angular|Astro|C\+\+|CSS|Deno|Django|Docker|Drizzle|Electron|Express(?:\.js)?|FastAPI|Flask|GraphQL|Hibernate|HTML|Java|JavaScript|JSKIT|Kotlin|Laravel|MongoDB|MySQL|Next(?:\.js)?|Node(?:\.js)?|Nuxt(?:\.js)?|PHP|Playwright|PostgreSQL|Prisma|Python|Rails|React|Redis|Ruby|Rust|Sass|Spring|SQLite|Svelte|Tailwind|TypeScript|Vite|Vue(?:\.js)?|Webpack)`;
const IMPLEMENTATION_PROSE_PATTERNS = Object.freeze([
  Object.freeze({
    kind: 'a native implementation path',
    pattern: /(?:^|[\s("'`])(?:@\/|\.{0,2}\/)?(?:app|apps|bin|build|dist|lib|libs|node_modules|package|packages|public|source|src|test|tests|vendor)\/[a-z0-9@._/\[\]-]+/imu,
  }),
  Object.freeze({
    kind: 'a target-bound Program provider path',
    pattern: new RegExp(
      String.raw`@\/[a-z0-9_./\[\]-]+\.${IMPLEMENTATION_FILE_EXTENSION}\.md(?:#[a-z0-9_-]+)?`,
      'iu',
    ),
  }),
  Object.freeze({
    kind: 'a native implementation filename',
    pattern: new RegExp(
      String.raw`\b(?:configuration|implementation|manifest|native|source|template)\s+(?:file|filename|path)\b[^\n]{0,96}\.${IMPLEMENTATION_FILE_EXTENSION}\b`,
      'iu',
    ),
  }),
  Object.freeze({
    kind: 'a native implementation filename',
    pattern: new RegExp(
      '`(?!https?://|/)[^`\\n]*\\.' + IMPLEMENTATION_FILE_EXTENSION + '`',
      'iu',
    ),
  }),
  Object.freeze({
    kind: 'a native package dependency',
    pattern: /\]\(package:[^)\n]+\)/u,
  }),
  Object.freeze({
    kind: 'an explicit technology persistence directive',
    pattern: new RegExp(
      String.raw`(?:\b(?:persist|store|save|load|query|index|migrate)[a-z]*\b[^\n.!?]{0,160}\b(?:in|to|from|with|via|using|on)\s+(?:(?:a|an|the)\s+)?${IMPLEMENTATION_TECHNOLOGY}\b|\b${IMPLEMENTATION_TECHNOLOGY}\b[^\n.!?]{0,80}\b(?:persist|store|save|load|query|index|migrate)[a-z]*\b)`,
      'iu',
    ),
  }),
  Object.freeze({
    kind: 'an explicit technology implementation directive',
    pattern: new RegExp(
      String.raw`\b(?:(?:use|uses|using|require|requires|select|selects)\s+|(?:build|builds|built|compile|compiles|compiled|implement|implements|implemented|render|renders|rendered|run|runs|ran|scaffold|scaffolds|scaffolded|write|writes|written)\s+(?:(?:it|this|the|a|an)\s+)?(?:(?:boundary|component|implementation|module|page|program|project|service)\s+)?(?:with|using|in|on|as)\s+)(?:(?:a|an|the)\s+)?${IMPLEMENTATION_TECHNOLOGY}\b`,
      'iu',
    ),
  }),
  Object.freeze({
    kind: 'an implementation-specific technology construct',
    pattern: new RegExp(
      String.raw`\b${IMPLEMENTATION_TECHNOLOGY}\s+(?:application|bundle|class|client|component|controller|database|element|framework|function|generator|markup|middleware|model|module|package|plugin|router|runtime|server|service|table|template|view|widget)\b`,
      'iu',
    ),
  }),
  Object.freeze({
    kind: 'a native package-manager or build command',
    pattern: /\b(?:bun|cargo|composer|dotnet|gradle|mvn|npm|npx|pip|pip3|pnpm|yarn)\s+(?:add|build|compile|exec|install|run|start|test|verify)\b/iu,
  }),
  Object.freeze({
    kind: 'a native storage or presentation shape',
    pattern: /\b(?:CSS\s+(?:class|rule|selector|stylesheet)|database\s+(?:column|index|row|schema|table)|DOM\s+(?:element|node|tree)|HTML\s+(?:element|markup|template)|SQL\s+(?:column|index|migration|query|row|schema|table))\b/iu,
  }),
]);

function failRequest(message, details = {}) {
  throw new GenesisError('PROGRAM_PROPOSER_REQUEST_INVALID', message, details);
}

function failInput(message, details = {}) {
  throw new GenesisError('PROGRAM_PROPOSER_INPUT_INVALID', message, details);
}

function failProposal(message, details = {}) {
  throw new GenesisError('PROGRAM_PROPOSAL_INVALID', message, details);
}

function normalizedAuthority(value) {
  if (!AUTHORITIES.has(value)) {
    failRequest('Program proposal authority must be preserve or blueprint.', {
      authority: value,
    });
  }
  return value;
}

function exactKeys(value, expected, label, invalid = failProposal) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    invalid(`${label} must be an object.`);
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (stableJson(actual) !== stableJson(wanted)) {
    invalid(`${label} has unexpected or missing fields.`, { actual, expected: wanted });
  }
}

function safeProgramPath(value) {
  return typeof value === 'string'
    && Buffer.byteLength(value, 'utf8') <= 240
    && SAFE_PROGRAM_PATH.test(value)
    && isDiscoverableProgramPath(value)
    && path.posix.normalize(value) === value;
}

function safeExistingProgramPath(value) {
  return typeof value === 'string'
    && Buffer.byteLength(value, 'utf8') <= 240
    && !/[\u0000-\u001f\u007f]/u.test(value)
    && isDiscoverableProgramPath(value)
    && path.posix.normalize(value) === value;
}

function normalizedUtf8(value) {
  return typeof value === 'string'
    && Buffer.from(value, 'utf8').toString('utf8') === value;
}

function proposalIdentity(files) {
  return sha256(stableJson({
    schemaVersion: 1,
    files: files.map(({ path: filePath, contentHash }) => ({
      path: filePath,
      contentHash,
    })),
  }));
}

function lineAt(source, offset) {
  let line = 1;
  for (let index = 0; index < offset; index += 1) {
    if (source.charCodeAt(index) === 10) line += 1;
  }
  return line;
}

function firstNewPatternMatch(source, baseline, pattern) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const prior = new Map();
  for (const match of baseline.matchAll(new RegExp(pattern.source, flags))) {
    prior.set(match[0], (prior.get(match[0]) || 0) + 1);
  }
  for (const match of source.matchAll(new RegExp(pattern.source, flags))) {
    const remaining = prior.get(match[0]) || 0;
    if (remaining > 0) {
      prior.set(match[0], remaining - 1);
      continue;
    }
    return match;
  }
  return null;
}

function neutralityDiagnostics(files) {
  const diagnostics = [];
  for (const file of files) {
    if (file.checkPath !== false && !isNeutralProgramProposalPath(file.path)) {
      diagnostics.push({
        value: {
          code: 'PROGRAM_PATH_NOT_NEUTRAL',
          path: file.path,
          line: 1,
          message: 'A new Program path must name a semantic boundary, not mirror an implementation directory or native filename suffix.',
        },
        path: file.path,
      });
    }
    for (const { kind, pattern } of IMPLEMENTATION_PROSE_PATTERNS) {
      const match = firstNewPatternMatch(file.source, file.baseline || '', pattern);
      if (!match) continue;
      diagnostics.push({
        value: {
          code: 'PROGRAM_PROSE_NOT_NEUTRAL',
          path: file.path,
          line: lineAt(file.source, match.index),
          message: `Program prose prescribes ${kind}; move that choice to the stack or realization and state only product meaning.`,
        },
        path: file.path,
      });
      break;
    }
  }
  return boundedDiagnostics(diagnostics);
}

/**
 * Validates the bounded v3 envelope returned by AUTHOR_PROGRAM. The v2 branch
 * is a controller-only adapter for callers that still supply whole-file
 * replace operations; it is intentionally absent from the model-facing schema.
 */
export function validateProgramProposal(value) {
  exactKeys(value, ['schemaVersion', 'strategy', 'operations'], 'Program proposal');
  const legacyEnvelope = value.schemaVersion === LEGACY_PROGRAM_PROPOSAL_SCHEMA_VERSION;
  if (!legacyEnvelope && value.schemaVersion !== PROGRAM_PROPOSAL_SCHEMA_VERSION) {
    failProposal('Program proposal schema version is unsupported.', {
      expected: PROGRAM_PROPOSAL_SCHEMA_VERSION,
      observed: value.schemaVersion,
    });
  }
  if (
    !['incremental', 'replacement'].includes(value.strategy)
    || !Array.isArray(value.operations)
    || value.operations.length > PROGRAM_PROPOSAL_MAX_OPERATIONS
  ) {
    failProposal('Program proposal must contain one supported strategy and a bounded operation list.', {
      maximumOperations: PROGRAM_PROPOSAL_MAX_OPERATIONS,
      observedOperations: Array.isArray(value.operations) ? value.operations.length : null,
      strategy: value.strategy,
    });
  }

  let inputBytes = 0;
  let outputBytes = 0;
  const operations = value.operations.map((operation, index) => {
    const label = `Program proposal operation ${index + 1}`;
    const expected = operation?.action === 'rewrite' && !legacyEnvelope
      ? ['action', 'path', 'source']
      : operation?.action === 'write'
        ? ['action', 'path', 'source']
        : operation?.action === 'replace' && legacyEnvelope
          ? ['action', 'path', 'before', 'after']
          : operation?.action === 'delete'
            ? ['action', 'path']
            : [];
    if (expected.length === 0) {
      failProposal('Program proposal contains an unsupported operation.', {
        action: operation?.action,
        index,
      });
    }
    exactKeys(operation, expected, label);
    const pathSafe = operation.action === 'write'
      ? safeProgramPath(operation.path)
      : safeExistingProgramPath(operation.path);
    if (!pathSafe) {
      failProposal('Program proposal contains an unsafe or reserved path.', {
        path: operation.path,
      });
    }
    const strings = operation.action === 'replace'
      ? [operation.before, operation.after]
      : operation.action === 'write' || operation.action === 'rewrite'
        ? [operation.source]
        : [];
    if (
      strings.some((source) => !normalizedUtf8(source))
      || (operation.action === 'replace' && operation.before.length === 0)
      || (['rewrite', 'write'].includes(operation.action) && !operation.source.trim())
    ) {
      failProposal('Program proposal operation text must be bounded UTF-8 with a non-empty match or file source.', {
        path: operation.path,
        action: operation.action,
      });
    }
    for (const [sourceIndex, source] of strings.entries()) {
      const bytes = Buffer.byteLength(source, 'utf8');
      if (bytes > PROGRAM_PROPOSAL_MAX_FILE_BYTES) {
        failProposal('A Program proposal operation text exceeds the size limit.', {
          path: operation.path,
          action: operation.action,
          bytes,
          maximumBytes: PROGRAM_PROPOSAL_MAX_FILE_BYTES,
        });
      }
      if (operation.action === 'replace' && sourceIndex === 0) inputBytes += bytes;
      else outputBytes += bytes;
    }
    return { ...operation };
  });
  if (
    legacyEnvelope
    && inputBytes + outputBytes > PROGRAM_PROPOSAL_MAX_TOTAL_BYTES
  ) {
    failProposal('Legacy Program proposal text exceeds the combined total size limit.', {
      bytes: inputBytes + outputBytes,
      maximumBytes: PROGRAM_PROPOSAL_MAX_TOTAL_BYTES,
    });
  }
  if (!legacyEnvelope && outputBytes > PROGRAM_PROPOSAL_MAX_TOTAL_BYTES) {
    failProposal('Program proposal candidate output exceeds the total size limit.', {
      bytes: outputBytes,
      maximumBytes: PROGRAM_PROPOSAL_MAX_TOTAL_BYTES,
    });
  }

  const paths = operations.map(({ path: filePath }) => filePath);
  const sorted = [...paths].sort(compareText);
  if (stableJson(paths) !== stableJson(sorted)) {
    failProposal('Program proposal operations must be sorted by path.', { paths });
  }
  const seen = new Set();
  for (const operation of operations) {
    if (seen.has(operation.path)) {
      failProposal('A Program proposal may contain at most one operation for each path.', {
        path: operation.path,
      });
    }
    seen.add(operation.path);
  }
  return deepFreeze({
    schemaVersion: value.schemaVersion,
    strategy: value.strategy,
    operations,
    inputBytes,
    outputBytes,
    totalBytes: inputBytes + outputBytes,
  });
}

export function validateCompleteProgramProposal(files, { checkNeutrality = true } = {}) {
  if (!Array.isArray(files) || files.length === 0 || files.length > PROGRAM_PROPOSAL_MAX_FILES) {
    failProposal('The assembled Program must contain a bounded, non-empty file list.', {
      maximumFiles: PROGRAM_PROPOSAL_MAX_FILES,
      observedFiles: Array.isArray(files) ? files.length : null,
    });
  }
  let totalBytes = 0;
  const complete = files.map((file) => {
    const pathSafe = checkNeutrality
      ? safeProgramPath(file.path)
      : safeExistingProgramPath(file.path);
    if (!pathSafe || !normalizedUtf8(file.source) || !file.source.trim()) {
      failProposal('The assembled Program contains an invalid file.', { path: file.path });
    }
    const bytes = Buffer.byteLength(file.source, 'utf8');
    if (bytes > PROGRAM_PROPOSAL_MAX_FILE_BYTES) {
      failProposal('An assembled Program file exceeds the size limit.', {
        path: file.path,
        bytes,
        maximumBytes: PROGRAM_PROPOSAL_MAX_FILE_BYTES,
      });
    }
    totalBytes += bytes;
    return { path: file.path, source: file.source, contentHash: sha256(file.source) };
  });
  if (totalBytes > PROGRAM_PROPOSAL_MAX_TOTAL_BYTES) {
    failProposal('The assembled Program exceeds the total size limit.', {
      bytes: totalBytes,
      maximumBytes: PROGRAM_PROPOSAL_MAX_TOTAL_BYTES,
    });
  }
  const paths = complete.map(({ path: filePath }) => filePath);
  if (stableJson(paths) !== stableJson([...paths].sort(compareText)) || new Set(paths).size !== paths.length) {
    failProposal('Assembled Program paths must be unique and sorted.', { paths });
  }
  const diagnostics = checkNeutrality ? neutralityDiagnostics(complete) : [];
  if (diagnostics.length > 0) {
    failProposal('The assembled Program must remain technology- and implementation-neutral.', {
      diagnostics,
    });
  }
  return deepFreeze({
    schemaVersion: 1,
    files: complete,
    totalBytes,
    proposalHash: proposalIdentity(complete),
  });
}

function assembleProgramProposal(proposal, currentFiles, authority) {
  const expectedStrategy = authority === 'blueprint' ? 'replacement' : 'incremental';
  if (proposal.strategy !== expectedStrategy) {
    failProposal('Program proposal strategy does not match the selected authority.', {
      authority,
      expectedStrategy,
      observedStrategy: proposal.strategy,
    });
  }
  const frozenSources = new Map(currentFiles.map((file) => [file.path, file.source]));
  const legacyReplacementDiagnostics = [];
  const resolvedOperations = proposal.operations.map((operation) => {
    if (proposal.strategy === 'replacement') {
      if (operation.action !== 'write') {
        failProposal('A Blueprint-winning replacement may contain only complete write operations.', {
          path: operation.path,
          action: operation.action,
        });
      }
      return { ...operation, before: null };
    }
    const frozenSource = frozenSources.get(operation.path);
    if (operation.action === 'write') {
      if (frozenSource !== undefined) {
        failProposal('Incremental Program writes may create only new files; use rewrite for an existing file.', {
          path: operation.path,
        });
      }
      return { ...operation, before: null };
    }
    if (frozenSource === undefined) {
      failProposal('A Program operation targets a file absent from the frozen Program.', {
        path: operation.path,
        action: operation.action,
      });
    }
    if (operation.action === 'delete') return { ...operation, before: frozenSource };
    if (operation.action === 'replace' && operation.before !== frozenSource) {
      legacyReplacementDiagnostics.push({
        code: 'PROGRAM_WHOLE_FILE_REPLACEMENT_REQUIRED',
        path: operation.path,
        message: WHOLE_FILE_REPLACEMENT_DIAGNOSTIC,
        occurrences: countOccurrences(frozenSource, operation.before),
      });
    }
    return {
      action: 'rewrite',
      path: operation.path,
      before: frozenSource,
      source: operation.action === 'replace' ? operation.after : operation.source,
    };
  });
  if (legacyReplacementDiagnostics.length > 0) {
    failProposal('Legacy Program replacements must use complete frozen files.', {
      diagnostics: legacyReplacementDiagnostics,
    });
  }
  const frozenInputBytes = resolvedOperations.reduce((total, operation) => (
    operation.action === 'rewrite'
      ? total + Buffer.byteLength(operation.before, 'utf8')
      : total
  ), 0);
  if (frozenInputBytes > PROGRAM_PROPOSAL_MAX_TOTAL_BYTES) {
    failProposal('Program proposal mechanically supplied rewrite input exceeds the total size limit.', {
      bytes: frozenInputBytes,
      maximumBytes: PROGRAM_PROPOSAL_MAX_TOTAL_BYTES,
    });
  }
  const introduced = resolvedOperations.flatMap((operation) => {
    if (operation.action === 'delete') return [];
    return [{
      path: operation.path,
      source: operation.source,
      baseline: operation.before || '',
      checkPath: operation.action === 'write',
    }];
  });
  const introducedDiagnostics = neutralityDiagnostics(introduced);
  if (introducedDiagnostics.length > 0) {
    failProposal('Program proposal introduces technology- or implementation-specific prose.', {
      diagnostics: introducedDiagnostics,
    });
  }
  const sources = new Map((authority === 'blueprint' ? [] : currentFiles).map((file) => (
    [file.path, file.source]
  )));
  for (const operation of resolvedOperations) {
    if (operation.action === 'write') {
      sources.set(operation.path, operation.source);
      continue;
    }
    if (operation.action === 'delete') {
      sources.delete(operation.path);
      continue;
    }
    if (!operation.source.trim()) {
      failProposal('A whole-file Program rewrite cannot leave an empty file.', {
        path: operation.path,
      });
    }
    sources.set(operation.path, operation.source);
  }
  return validateCompleteProgramProposal([...sources.entries()]
    .sort(([left], [right]) => compareText(left, right))
    .map(([filePath, source]) => ({ path: filePath, source })), {
    checkNeutrality: false,
  });
}

async function captureCurrentProgram(projectRoot) {
  const entries = await listRegularFiles(projectRoot, 'genesis');
  const selected = entries.filter(({ path: filePath }) => isDiscoverableProgramPath(filePath));
  const invalid = selected.find(({ symlink, special }) => symlink || special);
  if (invalid) {
    failInput('Current Program evidence contains a symbolic or special path.', {
      path: invalid.path,
    });
  }
  if (selected.length > PROGRAM_PROPOSAL_MAX_FILES) {
    failInput('Current Program evidence exceeds the file-count limit.', {
      files: selected.length,
      maximumFiles: PROGRAM_PROPOSAL_MAX_FILES,
    });
  }
  const files = [];
  let totalBytes = 0;
  for (const entry of selected.sort((left, right) => compareText(left.path, right.path))) {
    if (!safeExistingProgramPath(entry.path)) {
      failInput('Current Program evidence contains a non-canonical path.', {
        path: entry.path,
      });
    }
    const content = await readRegularFileInside(
      projectRoot,
      entry.path,
      'PROGRAM_PROPOSER_INPUT_INVALID',
      PROGRAM_PROPOSAL_MAX_FILE_BYTES,
    );
    totalBytes += content.length;
    if (totalBytes > PROGRAM_PROPOSAL_MAX_TOTAL_BYTES) {
      failInput('Current Program evidence exceeds the total size limit.', {
        bytes: totalBytes,
        maximumBytes: PROGRAM_PROPOSAL_MAX_TOTAL_BYTES,
      });
    }
    let source;
    try {
      source = textDecoder.decode(content);
    } catch (error) {
      failInput('Current Program evidence must be UTF-8 text.', {
        path: entry.path,
        cause: error.message,
      });
    }
    if (!source.trim()) {
      failInput('Current Program evidence must not be empty.', { path: entry.path });
    }
    files.push({ path: entry.path, source, contentHash: sha256(content) });
  }
  return deepFreeze(files);
}

async function captureBlueprint(projectRoot) {
  let content;
  try {
    content = await readRegularFileInside(
      projectRoot,
      BLUEPRINT_PATH,
      'BLUEPRINT_INVALID',
      MAX_BLUEPRINT_BYTES,
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      throw new GenesisError('BLUEPRINT_REQUIRED', `Blueprint does not exist: ${BLUEPRINT_PATH}`, {
        path: BLUEPRINT_PATH,
      });
    }
    throw error;
  }
  let source;
  try {
    source = textDecoder.decode(content);
  } catch (error) {
    throw new GenesisError('BLUEPRINT_INVALID', 'Blueprint must be valid UTF-8 text.', {
      path: BLUEPRINT_PATH,
      cause: error.message,
    });
  }
  parseBlueprintSource(source, { requireDescription: true });
  return deepFreeze({
    path: BLUEPRINT_PATH,
    source,
    contentHash: sha256(content),
  });
}

async function captureInputs(projectRoot) {
  const [blueprint, programFiles] = await Promise.all([
    captureBlueprint(projectRoot),
    captureCurrentProgram(projectRoot),
  ]);
  return deepFreeze({
    blueprint,
    programFiles,
  });
}

function inputIdentity(inputs, assets, authority) {
  return sha256(stableJson({
    schemaVersion: 3,
    authority,
    blueprint: {
      path: inputs.blueprint.path,
      contentHash: inputs.blueprint.contentHash,
    },
    programFiles: inputs.programFiles.map(({ path: filePath, contentHash }) => ({
      path: filePath,
      contentHash,
    })),
    assets,
  }));
}

function installedCatalog(source) {
  try {
    return validateSemanticDefaultCatalog(JSON.parse(source), {
      source: 'installed semantic-default catalog',
    });
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new GenesisError(
        'SEMANTIC_DEFAULT_CATALOG_INVALID',
        'Installed semantic-default catalog is not valid JSON.',
        { cause: error.message },
      );
    }
    throw error;
  }
}

async function captureProposerContext(projectRoot, authority = 'preserve') {
  const selectedAuthority = normalizedAuthority(authority);
  const [inputs, instructions, catalogSource, schemaSource] = await Promise.all([
    captureInputs(projectRoot),
    readInstalledAsset('programAuthor'),
    readInstalledAsset('semanticDefaultCatalog'),
    readInstalledAsset('programProposalSchema'),
  ]);
  const semanticDefaultCatalog = installedCatalog(catalogSource);
  const assets = deepFreeze([
    { id: 'program-author', contentHash: sha256(instructions) },
    { id: 'program-proposal-schema', contentHash: sha256(schemaSource) },
    { id: 'semantic-default-catalog', contentHash: sha256(catalogSource) },
  ]);
  return {
    snapshot: deepFreeze({
      inputs,
      assets,
      authority: selectedAuthority,
      inputHash: inputIdentity(inputs, assets, selectedAuthority),
    }),
    instructions,
    catalogSource,
    schemaSource,
    semanticDefaultCatalog,
  };
}

/** Returns the exact bounded Program-authoring identity without invoking a model. */
export async function inspectProgramProposalInput({
  authority = 'preserve',
  projectRoot,
} = {}) {
  if (typeof projectRoot !== 'string' || !projectRoot) {
    failRequest('Program proposal input inspection requires projectRoot.');
  }
  let project;
  try {
    project = await realpath(path.resolve(projectRoot));
  } catch (error) {
    failRequest('Program proposal input inspection requires an existing project root.', {
      cause: error?.code || error?.message || String(error),
    });
  }
  return (await captureProposerContext(project, authority)).snapshot;
}

async function assertInputHashCurrent(projectRoot, expectedInputHash, authority) {
  const observed = await captureProposerContext(projectRoot, authority);
  if (observed.snapshot.inputHash !== expectedInputHash) {
    throw new GenesisError(
      'PROGRAM_PROPOSER_INPUT_CHANGED',
      'Blueprint, accepted Program, or authoring assets changed while AUTHOR_PROGRAM was running.',
      { expectedInputHash, observedInputHash: observed.snapshot.inputHash },
    );
  }
}

function currentProgramText(files) {
  if (files.length === 0) return '(There is no accepted Program yet.)';
  return files.map((file) => [
    `--- BEGIN ${file.path} ---`,
    file.source,
    `--- END ${file.path} ---`,
  ].join('\n')).join('\n\n');
}

function initialPrompt({ authority, instructions, catalog, inputs }) {
  const preservation = authority === 'blueprint'
    ? 'The complete current Blueprint is the sole winning product authority for this explicit reconciliation. Use strategy "replacement" and return one complete write operation for every final Program file. The current Program below is reference material only, not a preservation baseline: discard Program-only meaning that the Blueprint does not state and never merge the two authorities.'
    : 'Use strategy "incremental". Omitted accepted files are preserved byte-for-byte by the controller. For every changed existing file, return exactly one rewrite operation containing only its existing path and complete corrected source. Genesis mechanically binds rewrite to the exact frozen file; do not echo that file as a before value and do not use contextual replace operations. Use write only for a new file and delete only for a removed file. An empty operation list is a substantive assertion that the complete accepted Program already expresses every guarantee in the current Blueprint; use it only when that is genuinely true, never to avoid authoring, and expect it to be reviewed as a no-change proposal. An independently additive requirement belongs in the smallest new module or modules; do not add reciprocal Uses, navigation, discoverability, cleanup, or stylistic changes to accepted modules unless the Blueprint explicitly changes that existing behavior.';
  const programLabel = authority === 'blueprint'
    ? 'CURRENT DIVERGENT PROGRAM (NON-AUTHORITATIVE REFERENCE)'
    : 'CURRENT ACCEPTED PROGRAM (BYTE-PRESERVATION BASELINE)';
  return `${instructions.trim()}\n\nWHOLE-PROGRAM INVOCATION\n\nYou are the only Program role. Return one bounded operation envelope from which Genesis will assemble and validate the complete Program. ${preservation} Operations must be sorted by path. Use only Markdown paths beneath genesis/; genesis/blueprint.md and genesis/stack.md are reserved. Program dependency links use semantic destinations such as \`@/module.md#provider\`; never use a \`package:\` destination or a native implementation path. Do not wait for a classifier, planner, per-module author, checker, or reviewer. Do not use or infer any technology, stack, implementation, manifest, ownership, or source-code facts. Return only the value required by program-proposal.schema.json.\n\nEXACT CURRENT BLUEPRINT\n\n--- BEGIN genesis/blueprint.md ---\n${inputs.blueprint.source}\n--- END genesis/blueprint.md ---\n\n${programLabel}\n\n${currentProgramText(inputs.programFiles)}\n\nIMMUTABLE SEMANTIC-DEFAULT CATALOG\n\n${catalog.trim()}\n`;
}

function legacyWholeFileReplacementDiagnostic(diagnostic) {
  return diagnostic?.code === 'PROGRAM_WHOLE_FILE_REPLACEMENT_REQUIRED'
    && diagnostic?.message === WHOLE_FILE_REPLACEMENT_DIAGNOSTIC
    && safeExistingProgramPath(diagnostic.path)
    && Number.isSafeInteger(diagnostic.occurrences)
    && diagnostic.occurrences >= 0;
}

function repairPrompt(candidate, diagnostics, authority) {
  const previous = candidate
    ? stableJson({
      proposalHash: candidate.proposalHash,
      files: candidate.files.map(({ path: filePath, contentHash }) => ({
        path: filePath,
        contentHash,
      })),
    })
    : '(The prior response was not a structurally usable complete candidate.)\n';
  const legacyReplacementFailed = diagnostics.some(legacyWholeFileReplacementDiagnostic);
  const authorityInstruction = authority === 'blueprint'
    ? 'The complete Blueprint remains the sole authority. Return a corrected replacement envelope with one complete write for every final file; do not restore Program-only meaning.'
    : `Return a corrected incremental envelope. Omitted accepted files remain byte-identical. Every changed existing file requires exactly one rewrite operation containing its path and complete corrected source.${legacyReplacementFailed ? ' Convert each rejected legacy replace operation to rewrite; do not copy or return the frozen file.' : ''}`;
  const packageDependencyFailed = diagnostics.some(({ message }) => (
    message.includes('a native package dependency')
  ));
  const deterministicGuidance = packageDependencyFailed
    ? '\n\nDETERMINISTIC REPAIR RULE\n\nA Markdown link destination beginning `package:` is forbidden Program prose. Remove every such destination from the affected file. Express a Program dependency with its semantic `@/module.md#provider` link, or state only the product behavior when no Program provider exists.'
    : '';
  return `Your previous operation envelope remains in this session and its assembled complete Program failed deterministic validation. Return the entire corrected operation envelope. ${authorityInstruction} Preserve every unaffected operation from the prior envelope retained in this session; a repair must not silently drop a valid Program change or collapse a materially changed Blueprint into the unchanged accepted Program. Change only what the deterministic diagnostics require, except where that exact correction mechanically requires one whole-file rewrite. Do not introduce technology or implementation detail.\n\nPREVIOUS CANDIDATE IDENTITY\n\n${previous}\nDETERMINISTIC DIAGNOSTICS\n\n${stableJson(diagnostics)}${deterministicGuidance}`;
}

function compactMessage(value) {
  const message = String(value || 'Program proposal failed deterministic validation.')
    .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return message.length <= MAX_DIAGNOSTIC_MESSAGE
    ? message
    : `${message.slice(0, MAX_DIAGNOSTIC_MESSAGE - 3)}...`;
}

function compactDiagnostic(value, fallbackPath = null) {
  const code = typeof value?.code === 'string' && /^[A-Z][A-Z0-9_]*$/u.test(value.code)
    ? value.code
    : 'PROGRAM_PROPOSAL_INVALID';
  const candidatePath = value?.path || value?.details?.path || fallbackPath;
  const diagnosticPath = safeExistingProgramPath(candidatePath) ? candidatePath : null;
  const line = Number.isSafeInteger(value?.line) && value.line > 0 ? value.line : null;
  const candidateOccurrences = value?.occurrences ?? value?.details?.occurrences;
  const occurrences = Number.isSafeInteger(candidateOccurrences) && candidateOccurrences >= 0
    ? candidateOccurrences
    : null;
  return {
    code,
    path: diagnosticPath,
    line,
    message: compactMessage(value?.message),
    ...(occurrences === null ? {} : { occurrences }),
  };
}

function boundedDiagnostics(values) {
  const sorted = values.map(({ value, path: filePath = null }) => (
    compactDiagnostic(value, filePath)
  )).sort((left, right) => (
    compareText(String(left.path), String(right.path))
    || (left.line ?? Number.MAX_SAFE_INTEGER) - (right.line ?? Number.MAX_SAFE_INTEGER)
    || compareText(left.code, right.code)
    || compareText(left.message, right.message)
  ));
  const unique = sorted.filter((entry, index) => (
    index === 0 || stableJson(entry) !== stableJson(sorted[index - 1])
  ));
  const maximum = unique.every(legacyWholeFileReplacementDiagnostic)
    ? PROGRAM_PROPOSAL_MAX_FILES
    : MAX_DIAGNOSTICS;
  if (unique.length <= maximum) return deepFreeze(unique);
  return deepFreeze([
    ...unique.slice(0, maximum - 1),
    {
      code: 'PROGRAM_DIAGNOSTICS_TRUNCATED',
      path: null,
      line: null,
      message: `${unique.length - (maximum - 1)} additional deterministic diagnostics were omitted.`,
    },
  ]);
}

function dependencyCycleDiagnostics(modules, analysis) {
  const dependencies = new Map(modules.map(({ programPath }) => [programPath, new Set()]));
  for (const module of modules) {
    for (const use of module.parsed.uses) {
      const provider = analysis.providers.get(use.provider)?.module;
      if (provider) dependencies.get(module.programPath).add(provider.programPath);
    }
  }
  const visiting = [];
  const active = new Map();
  const visited = new Set();
  const cycles = new Map();
  const visit = (modulePath) => {
    if (active.has(modulePath)) {
      const cycle = visiting.slice(active.get(modulePath));
      const key = [...new Set(cycle)].sort().join('\0');
      if (!cycles.has(key)) cycles.set(key, cycle);
      return;
    }
    if (visited.has(modulePath)) return;
    active.set(modulePath, visiting.length);
    visiting.push(modulePath);
    for (const dependency of [...dependencies.get(modulePath)].sort(compareText)) {
      visit(dependency);
    }
    visiting.pop();
    active.delete(modulePath);
    visited.add(modulePath);
  };
  for (const modulePath of [...dependencies.keys()].sort(compareText)) visit(modulePath);
  return [...cycles.values()].map((cycle) => ({
    value: {
      code: 'PROGRAM_GRAPH_CYCLE',
      message: `Program Uses graph contains a cycle: ${[...cycle, cycle[0]].join(' -> ')}.`,
      line: 1,
    },
    path: cycle[0],
  }));
}

/** Uses the one parser/graph/default/cycle authority for an already-materialized Program. */
export async function validateMaterializedProgramCandidate(
  candidateRoot,
  semanticDefaultCatalog,
) {
  const modules = await readProgramGraph(candidateRoot);
  const analysis = await analyzeProgramGraph(candidateRoot, modules, {
    realizationEvidence: false,
    semanticDefaultCatalog,
  });
  const diagnostics = [];
  for (const module of modules) {
    for (const value of analysis.diagnosticsByPath.get(module.programPath) || []) {
      diagnostics.push({ value, path: module.programPath });
    }
  }
  diagnostics.push(...dependencyCycleDiagnostics(modules, analysis));
  return {
    modules,
    analysis,
    diagnostics: boundedDiagnostics(diagnostics),
  };
}

async function materializeAndValidate(
  candidateParent,
  response,
  currentFiles,
  authority,
  semanticDefaultCatalog,
) {
  const proposal = assembleProgramProposal(response, currentFiles, authority);
  const candidateRoot = await mkdtemp(path.join(candidateParent, 'candidate-'));
  await mkdir(path.join(candidateRoot, 'genesis'), { recursive: true, mode: 0o700 });
  for (const file of proposal.files) {
    const absolute = path.join(candidateRoot, ...file.path.split('/'));
    await mkdir(path.dirname(absolute), { recursive: true, mode: 0o700 });
    await writeFile(absolute, file.source, { flag: 'wx', mode: 0o600 });
  }
  const diagnostics = (await validateMaterializedProgramCandidate(
    candidateRoot,
    semanticDefaultCatalog,
  )).diagnostics;
  return { proposal, diagnostics };
}

async function canonicalPrivateRoot(projectRoot, privateRoot) {
  let project;
  let privateDirectory;
  try {
    [project, privateDirectory] = await Promise.all([
      realpath(projectRoot),
      realpath(privateRoot),
    ]);
  } catch (error) {
    failRequest('Program proposer project and private roots must already exist.', {
      cause: error?.code || error?.message || String(error),
    });
  }
  if (privateDirectory !== path.resolve(privateRoot)) {
    failRequest('Program proposer private root must be a canonical physical path.');
  }
  const relative = path.relative(project, privateDirectory);
  const insideProject = relative === '' || (
    relative !== '..'
    && !relative.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relative)
  );
  const insideGitMetadata = relative === '.git' || relative.startsWith(`.git${path.sep}`);
  if (insideProject && !insideGitMetadata) {
    failRequest('Program proposer private root must not be inside the public project tree.', {
      privateRoot: privateDirectory,
    });
  }
  return { project, privateDirectory };
}

async function stageTurnWorkspace(invocationRoot, schemaSource) {
  const workspaceRoot = await mkdtemp(path.join(invocationRoot, 'turn-'));
  await Promise.all([
    mkdir(path.join(workspaceRoot, 'authoring-assets'), { recursive: true, mode: 0o700 }),
    mkdir(path.join(workspaceRoot, 'output'), { recursive: true, mode: 0o700 }),
  ]);
  await Promise.all([
    writeFile(
      path.join(workspaceRoot, ...OUTPUT_SCHEMA_PATH.split('/')),
      stableJson(buildCodexResponseFormatSchema(schemaSource, 'Program proposal schema')),
      { flag: 'wx', mode: 0o400 },
    ),
    writeFile(
      path.join(workspaceRoot, ...RESULT_PATH.split('/')),
      '',
      { flag: 'wx', mode: 0o600 },
    ),
  ]);
  return workspaceRoot;
}

function observedSessionId(returned) {
  const value = returned?.runner?.sessionId;
  return isCodexThreadId(value) ? value : null;
}

async function defaultProgramAuthorRunner({
  availableBounds,
  mode,
  onEvent,
  outputSchemaPath,
  persistent,
  prompt,
  resultPath,
  roleStateDirectory,
  sessionId,
  workspaceRoot,
}) {
  if (!persistent || typeof roleStateDirectory !== 'string') {
    failRequest('AUTHOR_PROGRAM requires one invocation-private persistent role state.');
  }
  return runDirectCodexRole({
    disableTools: true,
    failureCode: 'PROGRAM_AUTHORING_ROLE_FAILED',
    maxJsonlBytes: availableBounds.jsonlBytes,
    maxMilliseconds: availableBounds.modelMilliseconds,
    mode,
    onEvent,
    outputSchemaPath,
    prompt,
    resultPath,
    resultInvalidCode: 'PROGRAM_AUTHORING_RESULT_INVALID',
    roleStateDirectory,
    sessionId,
    workspaceRoot,
  });
}

function programBudgetExceeded(budget, limit, observed) {
  return new GenesisError(
    'DIRECT_CODEX_BUDGET_EXCEEDED',
    `${MODE} exhausted its ${budget} budget (${observed} observed; limit ${limit}).`,
    { mode: MODE, budget, limit, observed },
  );
}

function remapProgramBudgetError(error) {
  if (error?.code !== 'DIRECT_CODEX_BUDGET_EXCEEDED') return error;
  const budget = error.details?.budget;
  const limits = {
    jsonlBytes: DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
    modelMilliseconds: DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
  };
  if (!Object.hasOwn(limits, budget)) return error;
  return programBudgetExceeded(
    budget,
    limits[budget],
    Math.ceil(error.details?.observed || 0),
  );
}

function returnedRunnerCount(value, name) {
  const count = value?.runner?.[name];
  return Number.isSafeInteger(count) && count >= 0 ? count : 0;
}

function proposalResult({
  attempts,
  diagnostics,
  inputHash,
  proposal,
  blueprintHash,
  sessionId,
  status,
  usage,
}) {
  return deepFreeze({
    status,
    attempts,
    sessionId,
    blueprintHash,
    inputHash,
    proposalHash: proposal?.proposalHash || null,
    files: proposal?.files || [],
    diagnostics,
    usage,
  });
}

function usageCounter() {
  const totals = {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningOutputTokens: 0,
  };
  let measuredTurns = 0;
  const aliases = {
    inputTokens: ['input_tokens', 'inputTokens'],
    cachedInputTokens: ['cached_input_tokens', 'cachedInputTokens'],
    outputTokens: ['output_tokens', 'outputTokens'],
    reasoningOutputTokens: ['reasoning_output_tokens', 'reasoningOutputTokens'],
  };
  return {
    observe(event) {
      if (event?.code !== 'CODEX_TURN_COMPLETED') return;
      const raw = event.details?.usage;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
      let measured = false;
      for (const [target, sources] of Object.entries(aliases)) {
        const count = sources.map((source) => raw[source]).find((value) => (
          Number.isSafeInteger(value) && value >= 0
        ));
        if (!Number.isSafeInteger(count) || count < 0) continue;
        totals[target] += count;
        measured = true;
      }
      if (measured) measuredTurns += 1;
    },
    summary({
      activityObserved,
      attempts,
      budgetObserved,
      deterministicStartedAt,
      modelMilliseconds,
      status,
    }) {
      return deepFreeze({
        modelTurns: attempts,
        firstProposalPassed: attempts === 0 ? null : status === 'ready' && attempts === 1,
        tokenUsage: measuredTurns === 0 ? null : { measuredTurns, ...totals },
        modelMilliseconds: Math.max(0, Math.round(modelMilliseconds)),
        deterministicToolMilliseconds: Math.max(
          0,
          Math.round(performance.now() - deterministicStartedAt - modelMilliseconds),
        ),
        activity: { ...activityObserved },
        budget: {
          limitScope: 'per-turn',
          observedScope: 'operation',
          maxTurns: PROGRAM_PROPOSAL_MAX_TURNS,
          limits: {
            jsonlBytes: DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
            modelMilliseconds: DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
          },
          observed: { ...budgetObserved },
        },
      });
    },
  };
}

/**
 * Runs the single Transaction-A role. The injected runner is called at most
 * three times, always as AUTHOR_PROGRAM and always on the first session it
 * returns. Candidate files exist only below privateRoot and are never written
 * to the public project.
 */
export async function proposeProgram({
  authority = 'preserve',
  expectedInputHash = null,
  onEvent = null,
  privateRoot,
  projectRoot,
  runner = null,
} = {}) {
  const selectedAuthority = normalizedAuthority(authority);
  if (
    typeof projectRoot !== 'string'
    || !projectRoot
    || typeof privateRoot !== 'string'
    || !privateRoot
    || (runner !== null && typeof runner !== 'function')
    || (expectedInputHash !== null && !/^sha256:[0-9a-f]{64}$/u.test(expectedInputHash))
    || (onEvent !== null && typeof onEvent !== 'function')
  ) {
    failRequest('Program proposer requires projectRoot, privateRoot, and a valid optional runner.');
  }

  const deterministicStartedAt = performance.now();
  const usage = usageCounter();
  const observeEvent = async (event) => {
    usage.observe(event);
    if (onEvent) await onEvent(event);
  };
  let modelMilliseconds = 0;
  const budgetObserved = {
    jsonlBytes: 0,
    modelMilliseconds: 0,
  };
  const activityObserved = {
    modelStartedActions: 0,
    commandToolActions: 0,
    fileChangeActions: 0,
  };

  const roots = await canonicalPrivateRoot(path.resolve(projectRoot), path.resolve(privateRoot));
  const context = await captureProposerContext(roots.project, selectedAuthority);
  if (expectedInputHash !== null && expectedInputHash !== context.snapshot.inputHash) {
    throw new GenesisError(
      'PROGRAM_PROPOSER_INPUT_CHANGED',
      'Expected Program proposer input no longer matches the current project.',
      { expectedInputHash, observedInputHash: context.snapshot.inputHash },
    );
  }
  const selectedInputs = context.snapshot.inputs;

  const {
    instructions,
    catalogSource,
    schemaSource,
    semanticDefaultCatalog,
  } = context;
  const inputHash = context.snapshot.inputHash;
  const usesBuiltInRunner = runner === null;
  const invokeAuthor = runner || defaultProgramAuthorRunner;
  const invocationRoot = await mkdtemp(path.join(roots.privateDirectory, 'program-proposal-'));
  let attempts = 0;
  let prompt = initialPrompt({
    authority: selectedAuthority,
    instructions,
    catalog: catalogSource,
    inputs: selectedInputs,
  });
  let sessionId = null;
  let previousFailureHash = null;
  let lastProposal = null;
  let lastDiagnostics = deepFreeze([]);
  try {
    const roleStateDirectory = path.join(invocationRoot, 'role-state');
    await mkdir(roleStateDirectory, { recursive: true, mode: 0o700 });
    // One stable private cwd accompanies the one preserved repair session.
    // A repair turn changes only the prompt and replaces the result file.
    const workspaceRoot = await stageTurnWorkspace(invocationRoot, schemaSource);
    const blockedByBudget = (error) => {
      budgetObserved[error.details.budget] = Math.max(
        budgetObserved[error.details.budget] || 0,
        error.details.observed,
      );
      return proposalResult({
        status: 'blocked',
        attempts,
        sessionId,
        blueprintHash: selectedInputs.blueprint.contentHash,
        inputHash,
        proposal: lastProposal,
        diagnostics: boundedDiagnostics([{ value: error }]),
        usage: usage.summary({
          activityObserved,
          attempts,
          budgetObserved,
          deterministicStartedAt,
          modelMilliseconds,
          status: 'blocked',
        }),
      });
    };
    while (attempts < PROGRAM_PROPOSAL_MAX_TURNS) {
      attempts += 1;
      const modelStartedAt = performance.now();
      let returned;
      try {
        returned = await invokeAuthor(Object.freeze({
          workspaceRoot,
          prompt,
          mode: MODE,
          outputSchemaPath: OUTPUT_SCHEMA_PATH,
          resultPath: RESULT_PATH,
          allowedOutputPaths: Object.freeze([RESULT_PATH]),
          availableBounds: Object.freeze({
            jsonlBytes: DIRECT_CODEX_PROGRAM_MAX_JSONL_BYTES,
            modelMilliseconds: DIRECT_CODEX_PROGRAM_MAX_MILLISECONDS,
          }),
          onEvent: observeEvent,
          persistent: true,
          sessionId,
          roleStateDirectory,
          turn: attempts,
          inputIdentity: inputHash,
        }));
      } catch (error) {
        modelMilliseconds += performance.now() - modelStartedAt;
        budgetObserved.modelMilliseconds = Math.ceil(modelMilliseconds);
        if (!usesBuiltInRunner) throw error;
        const mapped = remapProgramBudgetError(error);
        if (mapped?.code === 'DIRECT_CODEX_BUDGET_EXCEEDED') {
          return blockedByBudget(mapped);
        }
        throw mapped;
      }
      modelMilliseconds += performance.now() - modelStartedAt;
      budgetObserved.modelMilliseconds = Math.ceil(modelMilliseconds);
      for (const name of Object.keys(activityObserved)) {
        activityObserved[name] += returnedRunnerCount(returned, name);
      }
      budgetObserved.jsonlBytes += returnedRunnerCount(returned, 'jsonlBytes');
      const returnedSessionId = observedSessionId(returned);
      if (returnedSessionId === null) {
        throw new GenesisError(
          'PROGRAM_PROPOSER_SESSION_REQUIRED',
          'AUTHOR_PROGRAM must return one valid session id on every turn.',
          { attempts },
        );
      }
      if (sessionId !== null && returnedSessionId !== sessionId) {
        throw new GenesisError(
          'PROGRAM_PROPOSER_SESSION_CHANGED',
          'AUTHOR_PROGRAM changed model session during deterministic repair.',
          { expectedSessionId: sessionId, observedSessionId: returnedSessionId },
        );
      }
      if (sessionId === null) sessionId = returnedSessionId;

      let proposal = null;
      let diagnostics;
      try {
        const response = validateProgramProposal(returned);
        const assembled = await materializeAndValidate(
          invocationRoot,
          response,
          selectedInputs.programFiles,
          selectedAuthority,
          semanticDefaultCatalog,
        );
        proposal = assembled.proposal;
        diagnostics = assembled.diagnostics;
      } catch (error) {
        if (error?.code !== 'PROGRAM_PROPOSAL_INVALID') throw error;
        diagnostics = Array.isArray(error.details?.diagnostics)
          ? boundedDiagnostics(error.details.diagnostics.map((value) => ({
            value,
            path: value.path,
          })))
          : boundedDiagnostics([{ value: error }]);
      }
      lastProposal = proposal;
      lastDiagnostics = diagnostics;
      if (diagnostics.length === 0) {
        await assertInputHashCurrent(roots.project, inputHash, selectedAuthority);
        return proposalResult({
          status: 'ready',
          attempts,
          sessionId,
          blueprintHash: selectedInputs.blueprint.contentHash,
          inputHash,
          proposal,
          diagnostics,
          usage: usage.summary({
            activityObserved,
            attempts,
            budgetObserved,
            deterministicStartedAt,
            modelMilliseconds,
            status: 'ready',
          }),
        });
      }

      const failureHash = sha256(stableJson(diagnostics));
      if (
        attempts === PROGRAM_PROPOSAL_MAX_TURNS
        || failureHash === previousFailureHash
      ) break;
      previousFailureHash = failureHash;
      prompt = repairPrompt(
        proposal,
        diagnostics,
        selectedAuthority,
      );
    }
    return proposalResult({
      status: 'blocked',
      attempts,
      sessionId,
      blueprintHash: selectedInputs.blueprint.contentHash,
      inputHash,
      proposal: lastProposal,
      diagnostics: lastDiagnostics,
      usage: usage.summary({
        activityObserved,
        attempts,
        budgetObserved,
        deterministicStartedAt,
        modelMilliseconds,
        status: 'blocked',
      }),
    });
  } finally {
    await rm(invocationRoot, { recursive: true, force: true });
  }
}
