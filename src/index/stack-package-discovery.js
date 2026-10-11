import path from 'node:path';
import { GenesisError } from './errors.js';

export function parsePackageDiscovery(lines) {
  if (lines === undefined) return { status: 'unconfigured', discoveries: [] };
  if (lines.join('\n').trim() === '- Nothing.') return { status: 'configured', discoveries: [] };
  const discoveries = []; let current;
  const invalid = message => { throw new GenesisError('PACKAGE_DISCOVERY_INVALID', message); };
  for (const raw of lines) {
    const line = raw.trim(); if (!line) continue;
    const heading = line.match(/^### Discovery `([a-z0-9]+(?:-[a-z0-9]+)*)`: (.+)$/u);
    if (heading) { current = { id: heading[1], title: heading[2], manifests: [] }; discoveries.push(current); continue; }
    const field = line.match(/^- (Adapter|Manifest|Package root): `([^`]+)`$/u);
    if (!current || !field) invalid(`Invalid Package discovery entry: ${line}`);
    const [, name, value] = field;
    if (name === 'Adapter') { if (current.adapter || !/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/u.test(value)) invalid('Invalid or duplicate package adapter.'); current.adapter = value; }
    else {
      if (!value || path.posix.normalize(value) !== value || path.posix.isAbsolute(value) || /[\\\0]/u.test(value) || value.split('/').includes('..')) invalid('Package discovery paths must be canonical project paths.');
      if (name === 'Manifest') { if (value === '.' || current.manifests.includes(value)) invalid('Invalid or duplicate package manifest.'); current.manifests.push(value); }
      else { if (value === '.' || current.packageRoot) invalid('Package root must be a distinct dependency directory.'); current.packageRoot = value; }
    }
  }
  if (!discoveries.length || new Set(discoveries.map(entry => entry.id)).size !== discoveries.length || discoveries.some(entry => !entry.adapter || !entry.manifests.length || !entry.packageRoot)) invalid('Each unique package discovery needs Adapter, Manifest and Package root.');
  return { status: 'configured', discoveries };
}
