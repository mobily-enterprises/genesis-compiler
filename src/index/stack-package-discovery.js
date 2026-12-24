import path from 'node:path';
import { GenesisError } from './errors.js';

export function parsePackageDiscovery(lines, { path: stackPath = 'genesis/stack.md' } = {}) {
  if (lines === undefined) return { status: 'unconfigured', discoveries: [] };
  if (lines.join('\n').trim() === '- Nothing.') return { status: 'configured', discoveries: [] };
  const discoveries = []; let current;
  const invalid = message => { throw new GenesisError('PACKAGE_DISCOVERY_INVALID', `${stackPath}: ${message}`); };
  for (const raw of lines) {
    const line = raw.trim(); if (!line) continue;
    const heading = line.match(/^### Discovery `([a-z0-9]+(?:-[a-z0-9]+)*)`: (.+)$/u);
    if (heading) { current = { id: heading[1], title: heading[2], manifests: [] }; discoveries.push(current); continue; }
    const field = line.match(/^- (Adapter|Manifest|Package root): `([^`]+)`$/u);
    if (!current || !field) invalid(`Invalid Package discovery entry: ${line}`);
    const [, name, value] = field;
    if (name === 'Adapter') { if (current.adapter || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/u.test(value)) invalid(current.adapter ? `Duplicate Adapter in ${current.id}: ${value}` : `Invalid Adapter in ${current.id}: ${value}`); current.adapter = value; }
    else {
      if (!value || path.posix.normalize(value) !== value || path.posix.isAbsolute(value) || /[\\\0]/u.test(value) || value.split('/').includes('..')) invalid(`${name} in ${current.id} must be a canonical project path: ${value}`);
      if (name === 'Manifest') { if (value === '.' || current.manifests.includes(value)) invalid(value === '.' ? `Manifest in ${current.id} must be a file: ${value}` : `Duplicate Manifest in ${current.id}: ${value}`); current.manifests.push(value); }
      else { if (value === '.' || current.packageRoot) invalid(value === '.' ? `Package root in ${current.id} must be a dependency directory, not the project: ${value}` : `Duplicate Package root in ${current.id}: ${value}`); current.packageRoot = value; }
    }
  }
  if (!discoveries.length) invalid('Supply package discovery entries or - Nothing.');
  const incomplete = discoveries.find((entry, index) => discoveries.findIndex(other => other.id === entry.id) !== index
    || !entry.adapter || !entry.manifests.length || !entry.packageRoot);
  if (incomplete) invalid(`Each package discovery needs a unique id and Adapter, Manifest and Package root: ${incomplete.id}`);
  return { status: 'configured', discoveries };
}
