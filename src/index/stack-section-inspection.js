import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { GENESIS_CONTRACTS } from './contracts.js';
import { gitContext } from './git.js';
import { readStack } from './stack.js';
import { normalizeStackSectionName } from './stack-section.js';
import { sha256, stableJson } from './utils.js';

/** Inspect one consumer-owned Stack section without interpreting its contents. */
export async function inspectProjectStackSection({
  name,
  projectRoot,
  rootMode = 'repository',
  stackPackages = [],
} = {}) {
  const sectionName = normalizeStackSectionName(name);
  let root;
  if (rootMode === 'repository') {
    root = (await gitContext(projectRoot)).repositoryRoot;
  } else if (rootMode === 'directory') {
    if (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot)) {
      throw new TypeError('Directory inspection requires an explicit absolute projectRoot.');
    }
    root = await realpath(projectRoot);
    if (!(await stat(root)).isDirectory()) throw new TypeError('Directory inspection requires a directory.');
  } else {
    throw new TypeError('Stack section rootMode must be repository or directory.');
  }
  const stack = await readStack(root, { stackPackages });
  const section = stack.extensions.find((candidate) => candidate.name === sectionName);
  const diagnostics = [...(section?.diagnostics || [])];
  const status = diagnostics.length > 0 ? 'blocked' : section ? 'ready' : 'unconfigured';
  const lines = section ? [...section.lines] : [];
  return {
    contract: GENESIS_CONTRACTS.stackSection,
    status,
    stackHash: stack.identityHash,
    sectionHash: status === 'ready' ? sha256(stableJson({ name: sectionName, lines })) : '',
    components: stack.components.map(({ id }) => id),
    name: sectionName,
    source: section?.source || null,
    content: lines.join('\n'),
    lines,
    diagnostics,
  };
}
