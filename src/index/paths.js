export const BLUEPRINT_PATH = 'genesis/blueprint.md';
export const STACK_PATH = 'genesis/stack.md';
export const PROGRAM_ROOT = 'genesis/program';
export const VERIFICATION_PATH = '.genesis/verification.json';

export function isProjectContentPath(file) {
  const first = file.split('/')[0];
  return first !== '.genesis' && first !== 'genesis';
}
