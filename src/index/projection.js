import { parseProgramSource } from './parser.js';
import {
  normalizeSource,
  sha256,
  stableObject,
  symbolAnchor,
  targetDetails,
} from './utils.js';

function projectedProvide(programPath, provide) {
  const projected = {
    id: `@/${programPath.replace(/^program\//, '')}#${symbolAnchor(
      provide.kind === 'class' ? `class-${provide.name}` : provide.name,
    )}`,
    name: provide.name,
    kind: provide.kind,
    description: provide.description,
    source: provide.source,
  };
  if (provide.owner) projected.owner = provide.owner;
  if (provide.memberKind) projected.memberKind = provide.memberKind;
  if (provide.kind === 'function' || provide.kind === 'method' || provide.kind === 'command') {
    projected.parameters = provide.parameters;
    projected.behavior = provide.behavior;
    projected.returns = provide.returns;
  }
  return projected;
}

export function buildProjection({ parsedProgram, programPath, programSource }) {
  const parsed = parsedProgram || parseProgramSource(programSource, { programPath });
  const canonicalPath = programPath || parsed.programPath;
  const source = normalizeSource(parsed.source ?? programSource ?? '');
  const target = targetDetails(canonicalPath);
  const projection = {
    schemaVersion: 2,
    programFile: canonicalPath,
    targetFile: target.targetFile,
    targetKind: target.targetKind,
    auxiliaryRoot: target.auxiliaryRoot,
    sourceHash: sha256(source),
    title: parsed.title,
    preamble: parsed.preamble,
    typeReferences: parsed.typeReferences.map((reference) => ({
      name: reference.name,
      provider: `@/types.md#${symbolAnchor(reference.name)}`,
      source: reference.source,
    })),
    provides: parsed.provides.map((provide) => projectedProvide(canonicalPath, provide)),
    uses: parsed.uses.map((use) => {
      const value = {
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
      };
      if (use.description) value.description = use.description;
      return value;
    }),
    diagnostics: parsed.diagnostics,
  };
  return stableObject(projection);
}
