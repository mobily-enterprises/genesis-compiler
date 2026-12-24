import { HOST_CONTEXT_MAX_BYTES } from './host-context.js';

// Claude spills each hook output over 10,000 characters to a file, so its session hooks deliver the guide in parts of
// at most this many characters, each below that spill with its heading.
export const CLAUDE_PART_CHARACTERS = 9000;
// The project's own guidance: the operating guide, the engineering and collaboration approaches and the skill catalogue.
export const CLAUDE_GUIDE_MAX_CHARACTERS = 36000;
const HOST_HEADING = '\n\nHOST CONTEXT\n\n';
// Enough parts for the guide at its cap beside the host's part at its bound (a byte is at most one UTF-16 character),
// so a host using all of its bound never costs Claude the guide.
export const CLAUDE_SESSION_PARTS = Math.ceil(
  (CLAUDE_GUIDE_MAX_CHARACTERS + HOST_HEADING.length + HOST_CONTEXT_MAX_BYTES.session) / CLAUDE_PART_CHARACTERS,
);
export const CLAUDE_SESSION_CAPACITY = CLAUDE_SESSION_PARTS * CLAUDE_PART_CHARACTERS;

const count = (value) => value.toLocaleString('en-US');

/**
 * How many characters of a composed session guide are the host's: all of a complete host delivery, or what follows the
 * HOST CONTEXT heading for a host contribution.
 * @param {string} output the composed guide
 * @param {{ kind: 'contribution' | 'delivery' } | null} hostContext what the host resolver returned, if anything
 */
export function hostPartCharacters(output, hostContext) {
  if (hostContext?.kind === 'delivery') return output.length;
  if (hostContext?.kind !== 'contribution') return 0;
  const heading = output.lastIndexOf(HOST_HEADING);
  return heading < 0 ? 0 : output.length - heading - HOST_HEADING.length;
}

/**
 * Claude's part `part` of the guide, with its heading, or '' when the guide ends before it. A guide over the parts'
 * capacity is never delivered in part: part 1 says why, naming the part over its own bound, and the others are empty.
 * @param {string} output the composed guide
 * @param {number} part from 1 to CLAUDE_SESSION_PARTS
 * @param {number} hostCharacters how many of its characters are the host's (hostPartCharacters)
 */
export function claudeSessionPart(output, part, hostCharacters) {
  if (output.length > CLAUDE_SESSION_CAPACITY) {
    if (part !== 1) return '';
    const project = output.length - hostCharacters;
    const over = hostCharacters > HOST_CONTEXT_MAX_BYTES.session
      ? `the host's part is ${count(hostCharacters)} characters, over its ${count(HOST_CONTEXT_MAX_BYTES.session)}, beside the project guidance of ${count(project)}`
      : `the project guidance is ${count(project)} characters, over its ${count(CLAUDE_GUIDE_MAX_CHARACTERS)}, beside the host's part of ${count(hostCharacters)}`;
    const shorten = hostCharacters > HOST_CONTEXT_MAX_BYTES.session ? "the host's guidance" : 'the project guidance';
    return `GENESIS GUIDANCE UNAVAILABLE: The session guide is ${count(output.length)} characters, over the `
      + `${count(CLAUDE_SESSION_CAPACITY)} the ${CLAUDE_SESSION_PARTS} Claude session hooks deliver: ${over}. The guide was `
      + `not delivered. Tell the user before doing project work. Shorten ${shorten} and restart the conversation to load `
      + 'it completely.\n';
  }
  let start = (part - 1) * CLAUDE_PART_CHARACTERS;
  let end = start + CLAUDE_PART_CHARACTERS;
  // Keep UTF-16 surrogate pairs together at the shared part boundaries.
  if (/[\uDC00-\uDFFF]/u.test(output[start] || '')) start--;
  if (/[\uDC00-\uDFFF]/u.test(output[end] || '')) end--;
  const text = output.slice(start, end);
  return text
    ? `Genesis session guidance, part ${part} of ${Math.ceil(output.length / CLAUDE_PART_CHARACTERS)} (read in numeric order):\n${text}`
    : '';
}
