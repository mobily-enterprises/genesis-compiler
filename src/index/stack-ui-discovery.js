import { GenesisError } from './errors.js';

export function parseUiDiscovery(lines, { path = 'genesis/stack.md' } = {}) {
  if (lines === undefined) return { status: 'unconfigured', discoveries: [] };
  if (lines.join('\n').trim() === '- Nothing.') return { status: 'configured', discoveries: [] };
  const discoveries = [];
  let current;
  const invalid = message => { throw new GenesisError('UI_DISCOVERY_INVALID', `${path}: ${message}`); };
  for (const line of lines) {
    if (!line.trim()) continue;
    const heading = line.match(/^### Discovery `([a-z0-9]+(?:-[a-z0-9]+)*)`: (\S.*)$/u);
    if (heading) {
      current = { id: heading[1], title: heading[2], pageRoots: [], registrations: [], componentRoots: [] };
      discoveries.push(current);
      continue;
    }
    const field = line.match(/^- (Adapter|Surface|Mode|Page root|Registration|Component root): `([^`]+)`$/u);
    if (!current || !field) invalid(`Invalid UI discovery entry: ${line}`);
    const [, name, value] = field;
    const key = { Adapter: 'adapter', Surface: 'surface', Mode: 'mode', 'Page root': 'pageRoots', Registration: 'registrations', 'Component root': 'componentRoots' }[name];
    if (Array.isArray(current[key])) {
      if (value.includes('\0') || value.includes('\\') || value.startsWith('/') || (value !== '.' && value.split('/').some(part => !part || part === '.' || part === '..'))) invalid(`Invalid ${name} path: ${value}`);
      if (current[key].includes(value)) invalid(`Duplicate ${name}: ${value}`);
      current[key].push(value);
    } else {
      if (Object.hasOwn(current, key)) invalid(`Duplicate ${name}.`);
      if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/u.test(value)) invalid(`Invalid ${name}: ${value}`);
      current[key] = value;
    }
  }
  if (!discoveries.length || new Set(discoveries.map(entry => entry.id)).size !== discoveries.length) invalid('Supply unique discovery entries or - Nothing.');
  for (const entry of discoveries) {
    if (!entry.adapter || !entry.surface || !['registered', 'filesystem'].includes(entry.mode)) invalid(`${entry.id} needs Adapter, Surface and registered/filesystem Mode.`);
    if (entry.mode === 'registered' && !entry.registrations.length) invalid(`${entry.id} needs Registration.`);
    if (entry.mode === 'filesystem' && !entry.pageRoots.length) invalid(`${entry.id} needs Page root.`);
  }
  return { status: 'configured', discoveries };
}
