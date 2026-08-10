import { parseProgramSource } from './parser.js';
import { GenesisError } from './errors.js';
import {
  normalizeSource,
  sha256,
  stableJson,
  stableObject,
  symbolAnchor,
  targetDetails,
} from './utils.js';
import {
  conventionalAuxiliaryRoot,
  targetDescriptor,
} from './target-adapters.js';

function projectedProvide(programPath, provide) {
  const projected = {
    id: `@/${programPath.replace(/^genesis\//, '')}#${symbolAnchor(
      provide.kind === 'class' ? `class-${provide.name}` : provide.name,
    )}`,
    name: provide.name,
    kind: provide.kind,
    description: provide.description,
    source: provide.source,
  };
  if (provide.owner) projected.owner = provide.owner;
  if (provide.memberKind) projected.memberKind = provide.memberKind;
  if (provide.kind === 'type' && Object.hasOwn(provide, 'fields')) {
    projected.fields = provide.fields;
  }
  if (provide.kind === 'function' || provide.kind === 'method' || provide.kind === 'command') {
    projected.parameters = provide.parameters;
    projected.behavior = provide.behavior;
    projected.returns = provide.returns;
  }
  return projected;
}

function projectedDefaultReference(reference) {
  const projected = {
    id: reference.id,
    label: reference.label,
    provide: reference.provide,
    source: reference.source,
  };
  for (const key of [
    'subject',
    'overrides',
    'semanticHash',
    'includedDefaults',
    'selectedFields',
    'navigation',
    'assertions',
  ]) {
    if (Object.hasOwn(reference, key)) projected[key] = reference[key];
  }
  return projected;
}

const RESOLVED_DEFAULT_KEYS = new Set([
  'id',
  'label',
  'provide',
  'source',
  'subject',
  'overrides',
  'semanticHash',
  'includedDefaults',
  'selectedFields',
  'navigation',
  'assertions',
]);

function invalidResolvedDefaults(message, details = undefined) {
  throw new GenesisError('SEMANTIC_DEFAULT_REFERENCE_INVALID', message, details);
}

function authoredDefaultFacts(reference) {
  return {
    id: reference?.id,
    label: reference?.label,
    provide: reference?.provide,
    source: reference?.source,
    subject: reference?.subject ?? null,
    overridesPresent: Object.hasOwn(reference || {}, 'overrides'),
    overrides: reference?.overrides,
  };
}

function selectedDefaultReferences(parsed, resolvedDefaults) {
  const authored = parsed.defaultReferences || [];
  if (resolvedDefaults === undefined) return authored;
  if (!Array.isArray(resolvedDefaults) || resolvedDefaults.length !== authored.length) {
    invalidResolvedDefaults(
      'Resolved semantic defaults must contain exactly one entry for every parsed default reference.',
      { expected: authored.length, observed: Array.isArray(resolvedDefaults) ? resolvedDefaults.length : null },
    );
  }
  return resolvedDefaults.map((resolved, index) => {
    if (!resolved || typeof resolved !== 'object' || Array.isArray(resolved)) {
      invalidResolvedDefaults('A resolved semantic default must be an object.', { index });
    }
    const unexpected = Object.keys(resolved).filter((key) => !RESOLVED_DEFAULT_KEYS.has(key));
    if (unexpected.length > 0) {
      invalidResolvedDefaults('A resolved semantic default contains unsupported fields.', {
        index,
        unexpected: unexpected.sort(),
      });
    }
    if (stableJson(authoredDefaultFacts(resolved)) !== stableJson(authoredDefaultFacts(authored[index]))) {
      invalidResolvedDefaults(
        'Resolved semantic defaults must match parsed references exactly and in source order.',
        { index, expected: authoredDefaultFacts(authored[index]), observed: authoredDefaultFacts(resolved) },
      );
    }
    for (const key of ['subject', 'semanticHash', 'includedDefaults', 'selectedFields', 'assertions']) {
      if (!Object.hasOwn(resolved, key)) {
        invalidResolvedDefaults('A resolved semantic default is missing collective resolution facts.', {
          index,
          missing: key,
        });
      }
    }
    if (
      typeof resolved.semanticHash !== 'string'
      || !/^sha256:[0-9a-f]{64}$/u.test(resolved.semanticHash)
      || !Array.isArray(resolved.includedDefaults)
      || !Array.isArray(resolved.selectedFields)
      || !Array.isArray(resolved.assertions)
    ) {
      invalidResolvedDefaults('A resolved semantic default contains malformed resolution facts.', {
        index,
      });
    }
    return resolved;
  });
}

export function buildProjection({
  parsedProgram,
  programPath,
  programSource,
  resolvedDefaults,
  realization = null,
}) {
  const parsed = parsedProgram || parseProgramSource(programSource, { programPath });
  const defaultReferences = selectedDefaultReferences(parsed, resolvedDefaults);
  const canonicalPath = programPath || parsed.programPath;
  const source = normalizeSource(parsed.source ?? programSource ?? '');
  const shorthand = targetDetails(canonicalPath);
  const primary = realization?.files?.find((entry) => entry.role === 'primary')?.path
    || shorthand.targetFile;
  const adapter = primary ? targetDescriptor(primary) : null;
  const auxiliaryRoot = primary ? conventionalAuxiliaryRoot(primary) : null;
  const projection = {
    schemaVersion: 4,
    programFile: canonicalPath,
    boundaryKind: parsed.boundaryKind,
    environment: realization ? realization.environment || 'project' : null,
    targetFile: primary || null,
    targetAdapter: adapter?.adapter || null,
    targetKind: adapter?.kind || shorthand.targetKind,
    auxiliaryRoot,
    sourceHash: sha256(source),
    title: parsed.title,
    preamble: parsed.preamble,
    typeReferences: parsed.typeReferences.map((reference) => ({
      name: reference.name,
      provider: `@/types.md#${symbolAnchor(reference.name)}`,
      source: reference.source,
    })),
    defaultReferences: defaultReferences.map(projectedDefaultReference),
    provides: parsed.provides.map((provide) => projectedProvide(canonicalPath, provide)),
    uses: parsed.uses.map((use) => ({
      symbol: use.symbol,
      provider: use.provider,
      kind: use.provider.startsWith('asset:')
        || (
          use.provider.startsWith('@/')
          && !use.provider.slice(2).split('#')[0].includes('/')
        )
        ? 'generation'
        : 'runtime',
      source: use.source,
    })),
    diagnostics: parsed.diagnostics,
  };
  return stableObject(projection);
}
