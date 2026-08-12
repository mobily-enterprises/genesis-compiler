import path from 'node:path';

import { fail } from './errors.js';
import { scanMarkdownHeadings } from './markdown.js';

const RESERVED_DOCUMENT_ROOTS = new Set([
  '.genesis',
  '.genesis-builder',
  '.genesis-proposal',
  '.git',
  'genesis',
  'node_modules',
]);

function maskText(value) {
  return value.replace(/[^\n]/gu, ' ');
}

function withoutFencedOrIndentedCode(source) {
  const lines = source.split('\n');
  let fence = null;
  return lines.map((line) => {
    if (fence !== null) {
      const closing = line.match(/^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/u)?.[1] || null;
      if (closing && closing[0] === fence.marker && closing.length >= fence.length) {
        fence = null;
      }
      return '';
    }
    const opening = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/u);
    if (opening && (opening[1][0] !== '`' || !opening[2].includes('`'))) {
      fence = { marker: opening[1][0], length: opening[1].length };
      return '';
    }
    if (/^(?: {4}|\t)/u.test(line)) return '';
    return line;
  }).join('\n');
}

function withoutHtmlComments(source) {
  return source.replace(/<!--[\s\S]*?(?:-->|$)/gu, maskText);
}

function withoutInlineCode(source) {
  return source.replace(/(`+)[^\n]*?\1/gu, maskText);
}

function normalizedReferenceLabel(value) {
  return value.trim().replace(/[ \t\r\n]+/gu, ' ').toLowerCase();
}

function localDestination(value) {
  const destination = String(value || '')
    .replace(/\\([\\() ])/gu, '$1')
    .trim();
  if (
    !destination
    || destination.startsWith('#')
    || destination.startsWith('//')
    || /^[a-z][a-z0-9+.-]*:/iu.test(destination)
  ) return null;
  return destination.startsWith('.') || destination.startsWith('/')
    ? destination
    : `./${destination}`;
}

function localMarkdownLinks(source) {
  const visible = withoutHtmlComments(withoutFencedOrIndentedCode(source));
  const prose = withoutInlineCode(visible);
  const links = [];
  const pattern = /!?\[[^\]\n]*\]\((?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\)/gu;
  let match;
  while ((match = pattern.exec(prose))) {
    const destination = localDestination(match[1] || match[2]);
    if (destination) links.push(destination);
  }

  const definitions = new Map();
  const definitionLines = new Set();
  for (const [index, line] of prose.split('\n').entries()) {
    const definition = line.match(
      /^[ \t]{0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]+)>|([^\s]+))(?:[ \t]+(?:"[^"]*"|'[^']*'|\([^)]*\)))?[ \t]*$/u,
    );
    if (!definition) continue;
    const label = normalizedReferenceLabel(definition[1]);
    const destination = localDestination(definition[2] || definition[3]);
    if (label && destination && !definitions.has(label)) definitions.set(label, destination);
    definitionLines.add(index);
  }
  const references = prose.split('\n')
    .map((line, index) => definitionLines.has(index) ? '' : line)
    .join('\n');
  for (const reference of references.matchAll(/!?\[([^\]\n]+)\]\[([^\]\n]*)\]/gu)) {
    const label = normalizedReferenceLabel(reference[2] || reference[1]);
    if (definitions.has(label)) links.push(definitions.get(label));
  }
  for (const reference of references.matchAll(/!?\[([^\]\n]+)\](?![[(])/gu)) {
    const label = normalizedReferenceLabel(reference[1]);
    if (definitions.has(label)) links.push(definitions.get(label));
  }

  for (const match of visible.matchAll(/`((?:\.\/)?docs\/[A-Za-z0-9._/-]+\.md)`/gu)) {
    links.push(match[1].startsWith('.') ? match[1] : `./${match[1]}`);
  }
  return [...new Set(links)].sort();
}

export function resolveFileDocumentReference(importer, reference) {
  if (typeof importer !== 'string' || typeof reference !== 'string') return null;
  const rawPath = reference.split(/[?#]/u, 1)[0];
  let pathOnly;
  try {
    pathOnly = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  if (!pathOnly || pathOnly.includes('\\') || pathOnly.startsWith('//')) return null;
  const joined = pathOnly.startsWith('/')
    ? pathOnly.slice(1)
    : path.posix.join(path.posix.dirname(importer), pathOnly);
  const target = path.posix.normalize(joined);
  const first = target.split('/')[0];
  if (
    !target
    || target === '.'
    || target === '..'
    || target.startsWith('../')
    || path.posix.isAbsolute(target)
    || target.includes('\0')
    || RESERVED_DOCUMENT_ROOTS.has(first)
    || !target.endsWith('.md')
  ) return null;
  return target;
}

export function directFileDocumentTargets(source, primary) {
  return [...new Set(localMarkdownLinks(source)
    .map((reference) => resolveFileDocumentReference(primary, reference))
    .filter((target) => target && target !== primary))]
    .sort();
}

export function analyzeFileDocumentSource(source) {
  return {
    ambientNames: [],
    diagnostics: [],
    entrypoint: null,
    exports: [],
    imports: localMarkdownLinks(source).map((link) => ({
      source: link,
      names: [{ local: '*', imported: '*' }],
    })),
  };
}

export function validateFileDocumentSource(source, file) {
  if (typeof source !== 'string' || source.trim().length === 0) {
    fail('INVALID_IMPLEMENTATION', `File document is empty: ${file}`, { file });
  }
  const titles = scanMarkdownHeadings(source).headings.filter(({ level }) => level === 1);
  if (titles.length !== 1 || titles[0].name.trim().length === 0) {
    fail(
      'INVALID_IMPLEMENTATION',
      `File document must contain exactly one meaningful level-one title: ${file}`,
      { file, observedTitles: titles.map(({ name }) => name) },
    );
  }
  return analyzeFileDocumentSource(source);
}
