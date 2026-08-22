import { GENESIS_CONTRACTS } from './contracts.js';
import { gitContext } from './git.js';
import { readStack } from './stack.js';
import { normalizeStackSectionName } from './stack-section.js';
import { sha256, stableJson } from './utils.js';

/** Inspect one consumer-owned Stack section without interpreting its contents. */
export async function inspectProjectStackSection({
  name,
  projectRoot,
  stackPackages = [],
} = {}) {
  const sectionName = normalizeStackSectionName(name);
  const root = (await gitContext(projectRoot)).repositoryRoot;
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

