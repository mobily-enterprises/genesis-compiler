import { createRequire } from 'node:module';

import { GenesisError } from './errors.js';
import { parseBoundaryHarnessMechanics } from './boundary-harness.js';
import {
  normalizedMarkdownSection,
  scanMarkdownHeadings,
} from './markdown.js';
import { normalizeSource, sha256 } from './utils.js';

const require = createRequire(import.meta.url);
const semanticDefaultCatalog = require('../../semantic-defaults/catalog.v1.json');

export const STACK_CAPABILITY_ID_PATTERN = /^(capability|platform|technology):([a-z0-9]+(?:[.-][a-z0-9]+)*)$/u;
export const STACK_BOUNDARY_HARNESS_KINDS = Object.freeze([
  'command',
  'component',
  'document',
  'library',
  'plugin',
  'service',
]);

const EXACT_SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/u;
const KNOWN_SEMANTIC_DEFAULT_IDS = new Set(
  semanticDefaultCatalog.entries.map(({ id }) => id),
);

function capabilityDiagnostic(code, message, details = {}) {
  throw new GenesisError(code, message, details);
}

function capabilitySource(source, line, canonicalLine) {
  if (source.kind === 'component') {
    return {
      kind: 'component',
      component: source.component,
      line,
    };
  }
  return {
    kind: 'project',
    decisionId: sha256(canonicalLine),
    line,
  };
}

export function parseStackCapabilities(value, {
  lineOffset = 0,
  path = 'genesis/stack.md',
  requireCapabilities = false,
  source = { kind: 'project' },
} = {}) {
  const lines = normalizeSource(value).split('\n');
  const capabilities = [];
  for (let index = 0; index < lines.length; index += 1) {
    const canonicalLine = lines[index];
    if (!canonicalLine.trim()) continue;
    const line = lineOffset + index + 1;
    const match = canonicalLine.match(
      /^- `((capability|platform|technology):([a-z0-9]+(?:[.-][a-z0-9]+)*))`(?: version `((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))`)?$/u,
    );
    if (!match || (match[4] !== undefined && !EXACT_SEMVER.test(match[4]))) {
      capabilityDiagnostic(
        'STACK_CAPABILITY_INVALID',
        'Every Capabilities entry must be one exact capability bullet with an optional exact stable semantic version.',
        { path, line, observed: canonicalLine },
      );
    }
    const capability = {
      id: match[1],
      kind: match[2],
      subject: match[3],
      version: match[4] ?? null,
      source: capabilitySource(source, line, canonicalLine),
    };
    const duplicate = capabilities.find((candidate) => candidate.id === capability.id);
    if (duplicate) {
      capabilityDiagnostic(
        duplicate.version === capability.version
          ? 'STACK_CAPABILITY_INVALID'
          : 'STACK_CAPABILITY_AMBIGUOUS',
        duplicate.version === capability.version
          ? `Capabilities repeats ${capability.id} in one contribution.`
          : `Capabilities gives ${capability.id} conflicting exact versions.`,
        {
          path,
          line,
          id: capability.id,
          versions: [duplicate.version, capability.version],
        },
      );
    }
    capabilities.push(capability);
  }
  if (requireCapabilities && capabilities.length === 0) {
    capabilityDiagnostic(
      'STACK_CAPABILITY_INVALID',
      'A declared Capabilities section must contain at least one exact capability fact.',
      { path },
    );
  }
  return capabilities;
}

export function assertUnambiguousStackCapabilities(capabilities, {
  path = 'genesis/stack.md',
} = {}) {
  const facts = new Map();
  for (const capability of capabilities) {
    const previous = facts.get(capability.id);
    if (
      previous
      && previous.version !== null
      && capability.version !== null
      && previous.version !== capability.version
    ) {
      capabilityDiagnostic(
        'STACK_CAPABILITY_AMBIGUOUS',
        `Stack capability ${capability.id} has conflicting exact versions.`,
        {
          path,
          id: capability.id,
          versions: [previous.version, capability.version],
          sources: [previous.source, capability.source],
        },
      );
    }
    if (!previous || (previous.version === null && capability.version !== null)) {
      facts.set(capability.id, capability);
    }
  }
  return [...facts.values()];
}

function guidanceDiagnostic(code, label, message, details) {
  throw new GenesisError(code, `${label} ${message}`, details);
}

function guidanceEntries(value, {
  code,
  entryLevel,
  identity,
  label,
  lineOffset = 0,
  path,
  component,
  requireGuidance = false,
}) {
  const source = normalizeSource(value);
  const { headings, lines } = scanMarkdownHeadings(source);
  const entries = headings.filter((heading) => heading.level === entryLevel);
  const first = entries[0]?.index ?? lines.length;
  if (lines.slice(0, first).some((line) => line.trim())) {
    guidanceDiagnostic(
      code,
      label,
      `content must be nested beneath an H${entryLevel} identity heading.`,
      { path, line: lineOffset + 1 },
    );
  }
  const shallow = headings.find((heading) => heading.level < entryLevel);
  if (shallow) {
    guidanceDiagnostic(
      code,
      label,
      `may not contain a heading shallower than H${entryLevel}.`,
      { path, line: lineOffset + shallow.index + 1, observed: shallow.name },
    );
  }
  const result = [];
  for (const heading of entries) {
    const parsedIdentity = identity(heading.name);
    if (!parsedIdentity) {
      guidanceDiagnostic(
        code,
        label,
        'contains an unsupported identity heading.',
        {
          path,
          line: lineOffset + heading.index + 1,
          observed: heading.name,
        },
      );
    }
    const following = headings.find((candidate) => (
      candidate.index > heading.index && candidate.level <= entryLevel
    ));
    const section = {
      start: heading.index + 1,
      end: following?.index ?? lines.length,
    };
    const content = normalizedMarkdownSection(lines, section);
    if (!content) {
      guidanceDiagnostic(
        code,
        label,
        'identity headings require non-empty realization guidance.',
        {
          path,
          line: lineOffset + heading.index + 1,
          identity: parsedIdentity,
        },
      );
    }
    if (result.some((entry) => entry.identity === parsedIdentity)) {
      guidanceDiagnostic(
        code,
        label,
        'may define each identity only once per contribution.',
        {
          path,
          line: lineOffset + heading.index + 1,
          identity: parsedIdentity,
        },
      );
    }
    result.push({
      identity: parsedIdentity,
      content,
      line: lineOffset + heading.index + 1,
      component,
    });
  }
  if (entries.length === 0 && (requireGuidance || lines.some((line) => line.trim()))) {
    guidanceDiagnostic(
      code,
      label,
      `requires H${entryLevel} identity headings.`,
      { path, line: lineOffset + 1 },
    );
  }
  return result;
}

export function parseStackSemanticDefaultGuidance(value, options = {}) {
  return guidanceEntries(value, {
    ...options,
    code: 'STACK_SEMANTIC_DEFAULT_UNKNOWN',
    label: 'Semantic-default guidance',
    identity(name) {
      const match = name.match(/^`([^`]+)`$/u);
      return match && KNOWN_SEMANTIC_DEFAULT_IDS.has(match[1])
        ? match[1]
        : null;
    },
  }).map(({ identity: id, ...entry }) => ({ id, ...entry }));
}

export function parseStackBoundaryHarnessGuidance(value, options = {}) {
  return guidanceEntries(value, {
    ...options,
    code: 'STACK_BOUNDARY_HARNESS_INVALID',
    label: 'Boundary-harness guidance',
    identity(name) {
      const match = name.match(/^`([^`]+)`$/u);
      return match && STACK_BOUNDARY_HARNESS_KINDS.includes(match[1])
        ? match[1]
        : null;
    },
  }).map(({ identity: kind, ...entry }) => ({
    kind,
    ...entry,
    mechanics: parseBoundaryHarnessMechanics(entry.content, {
      code: 'STACK_BOUNDARY_HARNESS_INVALID',
      expectedKind: kind,
    }),
  }));
}
