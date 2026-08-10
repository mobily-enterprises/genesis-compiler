import path from 'node:path';

import { installedAssetPath } from './assets.js';
import { diagnostic, GenesisError } from './errors.js';
import { readProgramGraph } from './graph.js';
import {
  BLUEPRINT_PATH,
  isDiscoverableProgramPath,
  isOrdinaryProgramModulePath,
} from './program-paths.js';
import {
  loadSemanticDefaultCatalog,
  semanticDefaultHash,
} from './semantic-default-catalog.js';
import {
  readRegularFileInside,
  sha256,
  stableJson,
  textDecoder,
} from './utils.js';

export const PROGRAM_RECEIPT_PATH = '.genesis/program.json';
export const PROGRAM_RECEIPT_SCHEMA_VERSION = 2;
export const PROGRAM_LANGUAGE_VERSION = 2;
const HASH = /^sha256:[0-9a-f]{64}$/u;
const DEFAULT_ID = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+@[1-9][0-9]*$/u;
const PROVIDE_ID = /^@\/[^#]+\.md#[^#\s]+$/u;
const TYPE_PROVIDER = /^@\/types\.md#[^#\s]+$/u;
const MAXIMUM_RECEIPT_BYTES = 8 * 1024 * 1024;

function receiptError(message, details = {}) {
  throw new GenesisError('PROGRAM_RECEIPT_INVALID', message, {
    path: PROGRAM_RECEIPT_PATH,
    ...details,
  });
}

function object(value, label, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    receiptError(`${label} must be an object.`, { observed: value });
  }
  const observed = Object.keys(value).sort();
  const expected = [...keys].sort();
  if (stableJson(observed) !== stableJson(expected)) {
    receiptError(`${label} has unexpected or missing fields.`, { observed, expected });
  }
}

function contentHash(value, label) {
  if (typeof value !== 'string' || !HASH.test(value)) {
    receiptError(`${label} must be a SHA-256 identity.`, { observed: value });
  }
  return value;
}

function position(value, label) {
  object(value, label, ['line', 'column']);
  if (!Number.isInteger(value.line) || value.line < 1 || !Number.isInteger(value.column) || value.column < 1) {
    receiptError(`${label} must contain positive one-based line and column values.`, {
      observed: value,
    });
  }
  return { line: value.line, column: value.column };
}

function sourceRange(value) {
  object(value, 'Accepted default source range', ['start', 'end']);
  const start = position(value.start, 'Accepted default source start');
  const end = position(value.end, 'Accepted default source end');
  if (end.line < start.line || (end.line === start.line && end.column <= start.column)) {
    receiptError('An accepted default source span end must follow its start.', { start, end });
  }
  return { start, end };
}

function acceptedProgramFile(value) {
  object(value, 'Accepted Program file', ['path', 'contentHash']);
  if (!isDiscoverableProgramPath(value.path)) {
    receiptError('An accepted Program file path is not a discoverable Program path.', {
      programFile: value.path,
    });
  }
  return { path: value.path, contentHash: contentHash(value.contentHash, 'Accepted Program hash') };
}

function acceptedSubject(value) {
  if (value === null) return null;
  object(value, 'Accepted default subject', ['name', 'provider']);
  if (typeof value.name !== 'string' || !value.name || !TYPE_PROVIDER.test(value.provider)) {
    receiptError('An accepted default subject must name one canonical shared semantic type.', {
      subject: value,
    });
  }
  return { name: value.name, provider: value.provider };
}

function acceptedDefaultReference(value) {
  const required = ['programFile', 'provide', 'id', 'semanticHash', 'subject', 'source'];
  const allowed = new Set(required);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    receiptError('An accepted default reference must be an object.');
  }
  const unexpected = Object.keys(value).filter((key) => !allowed.has(key));
  const missing = required.filter((key) => !Object.hasOwn(value, key));
  if (unexpected.length || missing.length) {
    receiptError('An accepted default reference has unexpected or missing fields.', {
      unexpected,
      missing,
    });
  }
  if (!isOrdinaryProgramModulePath(value.programFile)) {
    receiptError('An accepted default reference must belong to an ordinary Program module.', {
      programFile: value.programFile,
    });
  }
  const expectedPrefix = `@/${value.programFile.slice('genesis/'.length)}#`;
  if (typeof value.provide !== 'string' || !PROVIDE_ID.test(value.provide) || !value.provide.startsWith(expectedPrefix)) {
    receiptError('An accepted default reference Provide does not belong to its Program file.', {
      programFile: value.programFile,
      provide: value.provide,
    });
  }
  if (typeof value.id !== 'string' || !DEFAULT_ID.test(value.id)) {
    receiptError('An accepted default reference id is invalid.', { id: value.id });
  }
  return {
    programFile: value.programFile,
    provide: value.provide,
    id: value.id,
    semanticHash: contentHash(value.semanticHash, 'Accepted semantic-default hash'),
    subject: acceptedSubject(value.subject),
    source: sourceRange(value.source),
  };
}

function defaultReferenceOrder(left, right) {
  return left.programFile.localeCompare(right.programFile)
    || left.source.start.line - right.source.start.line
    || left.source.start.column - right.source.start.column
    || left.id.localeCompare(right.id);
}

export function validateProgramReceipt(value) {
  object(value, 'Accepted Program receipt', [
    'schemaVersion',
    'programLanguageVersion',
    'defaultCatalogVersion',
    'blueprint',
    'programFiles',
    'defaultReferences',
  ]);
  if (value.schemaVersion !== PROGRAM_RECEIPT_SCHEMA_VERSION) {
    throw new GenesisError(
      'PROGRAM_RECEIPT_UNSUPPORTED',
      `Accepted Program receipt schema ${value.schemaVersion} is unsupported.`,
      { path: PROGRAM_RECEIPT_PATH, schemaVersion: value.schemaVersion },
    );
  }
  if (value.programLanguageVersion !== PROGRAM_LANGUAGE_VERSION) {
    throw new GenesisError(
      'PROGRAM_RECEIPT_UNSUPPORTED',
      `Program language ${value.programLanguageVersion} is unsupported.`,
      { path: PROGRAM_RECEIPT_PATH, programLanguageVersion: value.programLanguageVersion },
    );
  }
  if (!Number.isInteger(value.defaultCatalogVersion) || value.defaultCatalogVersion < 1) {
    receiptError('Accepted Program receipt catalog version must be a positive integer.');
  }
  object(value.blueprint, 'Accepted Program Blueprint', ['path', 'contentHash']);
  if (value.blueprint.path !== BLUEPRINT_PATH) {
    receiptError(`Accepted Program Blueprint path must be ${BLUEPRINT_PATH}.`);
  }
  const blueprint = {
    path: BLUEPRINT_PATH,
    contentHash: contentHash(value.blueprint.contentHash, 'Accepted Blueprint hash'),
  };
  if (!Array.isArray(value.programFiles) || value.programFiles.length === 0) {
    receiptError('Accepted Program receipt must contain at least one Program file.');
  }
  const programFiles = value.programFiles.map(acceptedProgramFile);
  const duplicateProgram = programFiles.find((entry, index) => (
    programFiles.findIndex((candidate) => candidate.path === entry.path) !== index
  ));
  if (duplicateProgram || programFiles.some((entry, index) => (
    index > 0 && entry.path.localeCompare(programFiles[index - 1].path) <= 0
  ))) {
    receiptError('Accepted Program files must be unique and ordered by path.', {
      duplicate: duplicateProgram?.path,
    });
  }
  if (!Array.isArray(value.defaultReferences)) {
    receiptError('Accepted default references must be an array.');
  }
  const defaultReferences = value.defaultReferences.map(acceptedDefaultReference);
  if (defaultReferences.some((entry, index) => (
    index > 0 && defaultReferenceOrder(entry, defaultReferences[index - 1]) <= 0
  ))) {
    receiptError('Accepted default references must be unique and in canonical source order.');
  }
  const programPaths = new Set(programFiles.map((entry) => entry.path));
  const unlisted = defaultReferences.find((entry) => !programPaths.has(entry.programFile));
  if (unlisted) {
    receiptError('An accepted default reference names a Program file absent from the receipt.', {
      programFile: unlisted.programFile,
    });
  }
  return Object.freeze({
    schemaVersion: PROGRAM_RECEIPT_SCHEMA_VERSION,
    programLanguageVersion: PROGRAM_LANGUAGE_VERSION,
    defaultCatalogVersion: value.defaultCatalogVersion,
    blueprint: Object.freeze(blueprint),
    programFiles: Object.freeze(programFiles.map(Object.freeze)),
    defaultReferences: Object.freeze(defaultReferences.map(Object.freeze)),
  });
}

async function currentHash(projectRoot, relativePath) {
  try {
    return sha256(await readRegularFileInside(
      projectRoot,
      relativePath,
      'PROGRAM_RECEIPT_INVALID',
      MAXIMUM_RECEIPT_BYTES,
    ));
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
}

function acceptedDefaultsFromProgram(modules) {
  return modules.flatMap((module) => (
    (module.parsed.defaultReferences || []).map((reference) => ({
      programFile: module.programPath,
      provide: reference.provide,
      id: reference.id,
      subject: reference.subject
        ? {
          name: reference.subject.name,
          provider: reference.subject.provider,
        }
        : null,
      source: {
        start: { ...reference.source.start },
        end: { ...reference.source.end },
      },
    }))
  )).sort(defaultReferenceOrder);
}

export function buildProgramReceipt({
  blueprint,
  modules,
  semanticDefaultCatalog,
}) {
  if (
    !blueprint
    || blueprint.path !== BLUEPRINT_PATH
    || typeof blueprint.source !== 'string'
    || !Array.isArray(modules)
    || modules.length === 0
    || !semanticDefaultCatalog
  ) {
    receiptError('Accepted Program receipt construction requires the exact Blueprint, Program graph, and semantic-default catalog.');
  }
  const programFiles = modules
    .map((module) => {
      if (
        !module
        || !isDiscoverableProgramPath(module.programPath)
        || typeof module.source !== 'string'
      ) {
        receiptError('Accepted Program receipt construction received an invalid Program module.', {
          programFile: module?.programPath,
        });
      }
      return {
        path: module.programPath,
        contentHash: sha256(module.source),
      };
    })
    .sort((left, right) => left.path.localeCompare(right.path));
  const duplicate = programFiles.find((entry, index) => (
    index > 0 && entry.path === programFiles[index - 1].path
  ));
  if (duplicate) {
    receiptError('Accepted Program receipt construction received a duplicate Program path.', {
      programFile: duplicate.path,
    });
  }
  const defaultReferences = acceptedDefaultsFromProgram(modules).map((reference) => ({
    ...reference,
    semanticHash: semanticDefaultHash(semanticDefaultCatalog, reference.id),
  }));
  return validateProgramReceipt({
    schemaVersion: PROGRAM_RECEIPT_SCHEMA_VERSION,
    programLanguageVersion: PROGRAM_LANGUAGE_VERSION,
    defaultCatalogVersion: semanticDefaultCatalog.catalogVersion,
    blueprint: {
      path: BLUEPRINT_PATH,
      contentHash: blueprint.contentHash || blueprint.sourceHash || sha256(blueprint.source),
    },
    programFiles,
    defaultReferences,
  });
}

export async function readProgramReceipt(projectRoot, { catalog = null } = {}) {
  const root = path.resolve(projectRoot);
  let content;
  try {
    content = await readRegularFileInside(
      root,
      PROGRAM_RECEIPT_PATH,
      'PROGRAM_RECEIPT_INVALID',
      MAXIMUM_RECEIPT_BYTES,
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      return {
        path: PROGRAM_RECEIPT_PATH,
        status: 'absent',
        present: false,
        valid: true,
        programCurrent: null,
        blueprintCurrent: null,
        catalogCurrent: null,
        receipt: null,
        diagnostics: [],
      };
    }
    return {
      path: PROGRAM_RECEIPT_PATH,
      status: 'invalid',
      present: true,
      valid: false,
      programCurrent: null,
      blueprintCurrent: null,
      catalogCurrent: null,
      receipt: null,
      diagnostics: [diagnostic(error.code || 'PROGRAM_RECEIPT_INVALID', error.message, undefined, error.details)],
    };
  }
  try {
    const source = textDecoder.decode(content);
    const receipt = validateProgramReceipt(JSON.parse(source));
    const resolvedCatalog = catalog || await loadSemanticDefaultCatalog(
      installedAssetPath('semanticDefaultCatalog'),
    );
    const modules = await readProgramGraph(root);
    const currentProgramFiles = modules.map((module) => ({
      path: module.programPath,
      contentHash: sha256(module.source),
    }));
    const blueprintHash = await currentHash(root, receipt.blueprint.path);
    const programCurrent = (
      currentProgramFiles.length === receipt.programFiles.length
      && receipt.programFiles.every((entry, index) => (
        currentProgramFiles[index]?.path === entry.path
        && currentProgramFiles[index]?.contentHash === entry.contentHash
      ))
    );
    if (programCurrent) {
      const invalidProgram = modules.find((module) => !module.parsed.valid);
      if (invalidProgram) {
        receiptError('Accepted Program receipt names structurally invalid Program.', {
          programFile: invalidProgram.programPath,
          diagnostics: invalidProgram.parsed.diagnostics,
        });
      }
      const observedDefaults = acceptedDefaultsFromProgram(modules);
      const acceptedDefaults = receipt.defaultReferences.map(({
        semanticHash: _semanticHash,
        ...reference
      }) => reference);
      if (stableJson(observedDefaults) !== stableJson(acceptedDefaults)) {
        receiptError('Accepted Program receipt defaults do not match the exact accepted Program.', {
          accepted: acceptedDefaults,
          observed: observedDefaults,
        });
      }
    }
    const catalogCurrent = receipt.defaultReferences.every((entry) => {
      try {
        return semanticDefaultHash(resolvedCatalog, entry.id) === entry.semanticHash;
      } catch {
        return false;
      }
    });
    const blueprintCurrent = blueprintHash === receipt.blueprint.contentHash;
    const status = !catalogCurrent
      ? 'catalog-mismatch'
      : !programCurrent && !blueprintCurrent
        ? 'program-and-blueprint-stale'
        : !programCurrent
          ? 'program-stale'
          : !blueprintCurrent
            ? 'blueprint-stale'
            : 'current';
    return {
      path: PROGRAM_RECEIPT_PATH,
      status,
      present: true,
      valid: true,
      programCurrent,
      blueprintCurrent,
      catalogCurrent,
      receipt,
      diagnostics: catalogCurrent
        ? []
        : [diagnostic(
          'SEMANTIC_DEFAULT_CATALOG_MISMATCH',
          'The installed semantic-default catalog does not preserve every accepted default identity.',
          undefined,
          {
            path: PROGRAM_RECEIPT_PATH,
            defaultReferences: receipt.defaultReferences.map(({ id, semanticHash }) => ({
              id,
              semanticHash,
            })),
          },
        )],
    };
  } catch (error) {
    const code = error?.code === 'PROGRAM_RECEIPT_UNSUPPORTED'
      ? error.code
      : 'PROGRAM_RECEIPT_INVALID';
    return {
      path: PROGRAM_RECEIPT_PATH,
      status: 'invalid',
      present: true,
      valid: false,
      programCurrent: null,
      blueprintCurrent: null,
      catalogCurrent: null,
      receipt: null,
      diagnostics: [diagnostic(code, error.message || code, undefined, error.details)],
    };
  }
}
