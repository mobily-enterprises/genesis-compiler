export const BLUEPRINT_PATH = 'genesis/blueprint.md';
export const COLLABORATION_PATH = 'genesis/collaboration.md';
export const ENGINEERING_PATH = 'genesis/engineering.md';
export const STACK_PATH = 'genesis/stack.md';
export const PROGRAM_ROOT = 'genesis/program';
export const PROJECT_VERSION_PATH = 'genesis/version';
export const VERIFICATION_PATH = '.genesis/verification.json';
export const OPENCODE_PLUGIN_PATH = '.opencode/plugins/genesis-project-guidance.js';

export function isProjectContentPath(file) {
  const slash = file.indexOf('/');
  const first = slash === -1 ? file : file.slice(0, slash);
  if (file === '.agents/skills' || file.startsWith('.agents/skills/')) return false;
  return !['.codex', '.genesis', 'genesis'].includes(first);
}
