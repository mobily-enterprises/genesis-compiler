export function helper(value) {
  return value + 1;
}
export const twice = (value) => helper(helper(value));
export function format(value) { return String(value); }
export default function main() { return 0; }
