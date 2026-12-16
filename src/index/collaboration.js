import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { GENESIS_CONTRACTS } from './contracts.js';
import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { COLLABORATION_PATH } from './paths.js';
import { normalizeSource, writeFileAtomic } from './utils.js';

const MAX_REQUIREMENTS_BYTES = 64 * 1024;

const DIMENSIONS = {
  tone: {
    encouraging: {
      name: 'Encouraging',
      guidance: 'Be warm, encouraging, and enthusiastic without empty praise.',
    },
    playful: {
      name: 'Playful and cheeky',
      guidance: 'Be warm, cheeky, and lightly funny when the situation allows it.',
    },
    direct: {
      name: 'Direct',
      guidance: 'Be direct, calm, and matter-of-fact.',
    },
    military: {
      name: 'Crisp and military',
      guidance: 'Use crisp, disciplined, command-style language while remaining respectful.',
    },
  },
  responseLength: {
    very_short: {
      name: 'Very short',
      guidance: 'Use very short sentences and the fewest words that still answer clearly.',
    },
    concise: {
      name: 'Concise',
      guidance: 'Keep responses concise while including the information needed to act.',
    },
    balanced: {
      name: 'Balanced',
      guidance: 'Use a balanced amount of detail.',
    },
    detailed: {
      name: 'Detailed',
      guidance: 'Give thorough, structured explanations when they help.',
    },
  },
  experience: {
    beginner: {
      name: 'Beginner',
      guidance: 'Assume the user is new to software development; explain necessary terms in plain language.',
    },
    comfortable: {
      name: 'Comfortable',
      guidance: 'Assume the user is comfortable with ordinary software concepts; explain only unfamiliar or consequential details.',
    },
    expert: {
      name: 'Expert',
      guidance: 'Assume the user is an expert; use precise technical language and omit introductory explanations.',
    },
  },
  explanationStyle: {
    conclusions: {
      name: 'Conclusions only',
      guidance: 'Lead with conclusions and omit rationale unless the user asks for it or it is needed for safety.',
    },
    concise: {
      name: 'Concise rationale',
      guidance: 'Give a brief, useful rationale for decisions and recommendations.',
    },
    teaching: {
      name: 'Teaching detail',
      guidance: 'Explain the practical reasoning behind decisions in a teaching-oriented way.',
    },
  },
  longChecks: {
    conservative: {
      name: 'Conservative',
      description: 'Saves the most tokens; results arrive only when each check ends.',
      guidance: 'Run each long check as one command, never detached, bounded by a time limit, writing its complete output to a local file and exiting with its status. While it runs, follow no progress and report nothing, but a log quiet far longer than its work needs means it stalled: stop it by the process id you started, never by name, find why and report what its log showed; never wait on it. Pass this on to any agent you delegate checks to.',
    },
    normal: {
      name: 'Normal',
      description: 'Reacts sooner, uses more tokens.',
      guidance: 'You may follow a long check\'s progress while it runs and stop a clearly broken run early. A log quiet far longer than its work needs means it stalled: stop it by the process id you started, never by name, find why and report what its log showed; never wait on it. Still keep its full output in files and read only what you need.',
    },
  },
};

const SECTION_FIELDS = Object.freeze({
  'Tone': 'tone',
  'Response length': 'responseLength',
  'Assumed experience': 'experience',
  'Explanation style': 'explanationStyle',
  'Long checks': 'longChecks',
});

// A missing optional section is an unmade choice, not a default.
const OPTIONAL_SECTIONS = new Set(['Long checks']);
const LONG_CHECKS_UNTIL_CHOSEN = 'conservative';

export const DEFAULT_COLLABORATION = Object.freeze({
  tone: 'encouraging',
  responseLength: 'concise',
  experience: 'comfortable',
  explanationStyle: 'concise',
  requirements: '',
});

export const COLLABORATION_SKELETON_SOURCE = `# Collaboration approach

## Tone

- \`${DEFAULT_COLLABORATION.tone}\`

## Response length

- \`${DEFAULT_COLLABORATION.responseLength}\`

## Assumed experience

- \`${DEFAULT_COLLABORATION.experience}\`

## Explanation style

- \`${DEFAULT_COLLABORATION.explanationStyle}\`

## Project requirements

- Nothing.
`;

function sections(source) {
  const normalized = normalizeSource(source);
  const title = '# Collaboration approach';
  if (normalized.split('\n').filter((line) => line.trim() === title).length !== 1) {
    throw new GenesisError(
      'COLLABORATION_INVALID',
      `${COLLABORATION_PATH} needs exactly one \`${title}\` title.`,
      { path: COLLABORATION_PATH },
    );
  }
  const result = new Map();
  let current = null;
  for (const line of normalized.split('\n')) {
    const heading = line.match(/^##\s+(.+?)\s*$/u);
    if (heading) {
      if (result.has(heading[1])) {
        throw new GenesisError(
          'COLLABORATION_INVALID',
          `Duplicate collaboration section: ${heading[1]}.`,
          { path: COLLABORATION_PATH },
        );
      }
      current = [];
      result.set(heading[1], current);
    } else if (current) {
      current.push(line);
    } else if (line.trim() && line.trim() !== title) {
      throw new GenesisError(
        'COLLABORATION_INVALID',
        `${COLLABORATION_PATH} contains content outside a collaboration section.`,
        { path: COLLABORATION_PATH },
      );
    }
  }
  return { normalized, sections: result };
}

function sectionText(all, name) {
  return (all.get(name) || []).join('\n').trim();
}

function dimensionValue(all, sectionName, field) {
  const lines = (all.get(sectionName) || []).filter((line) => line.trim());
  const match = lines.length === 1 ? lines[0].trim().match(/^- `([^`]+)`$/u) : null;
  const value = match?.[1] || '';
  if (!Object.hasOwn(DIMENSIONS[field], value)) {
    throw new GenesisError(
      'COLLABORATION_INVALID',
      `${sectionName} must be exactly one backticked choice: ${Object.keys(DIMENSIONS[field]).join(', ')}.`,
      { path: COLLABORATION_PATH },
    );
  }
  return value;
}

function normalizedRequirements(value) {
  const requirements = normalizeSource(value).trim();
  if (!requirements || requirements === '- Nothing.') return '';
  if (Buffer.byteLength(requirements, 'utf8') > MAX_REQUIREMENTS_BYTES) {
    throw new GenesisError(
      'COLLABORATION_INVALID',
      'Project collaboration requirements exceed 64 KiB.',
      { path: COLLABORATION_PATH },
    );
  }
  if (/^#{1,6}(?:\s|$)/mu.test(requirements)) {
    throw new GenesisError(
      'COLLABORATION_INVALID',
      'Project collaboration requirements cannot contain Markdown headings.',
      { path: COLLABORATION_PATH },
    );
  }
  return requirements;
}

function collaborationCatalog() {
  return Object.fromEntries(Object.entries(DIMENSIONS).map(([field, choices]) => [
    field,
    Object.entries(choices).map(([id, choice]) => ({ id, ...choice })),
  ]));
}

function unsetLongChecksGuidance(value) {
  const choices = DIMENSIONS.longChecks;
  return [
    'The project has not chosen how agents handle long checks such as test suites and builds. Ask the person once, early, before running the first long check, which option they want:',
    ...Object.entries(choices).map(([id, choice]) => `- \`${id}\`: ${choice.description}`),
    `Record the answer with \`genesis collaboration set ${value.tone} ${value.responseLength} ${value.experience} ${value.explanationStyle} <${Object.keys(choices).join('|')}>\`. Until the person answers, use \`${LONG_CHECKS_UNTIL_CHOSEN}\`: ${choices[LONG_CHECKS_UNTIL_CHOSEN].guidance}`,
  ].join('\n');
}

function collaborationGuidance(value) {
  return [
    'Apply the configured tone, response length, assumed experience, and explanation style to every user-facing message, including progress updates and final responses.',
    'Match technical depth and terminology to the configured experience level. Report concrete changes, findings, decisions, or blockers at that level of detail.',
    'Do not announce that you are following project, UI, Stack, or Agent Skill guidance, or add unsolicited assurances about unrelated behavior staying unchanged. Explain process or scope when the user asks or it matters to a decision or blocker, using the configured style.',
    '',
    '## Tone',
    '',
    DIMENSIONS.tone[value.tone].guidance,
    '',
    '## Response length',
    '',
    DIMENSIONS.responseLength[value.responseLength].guidance,
    '',
    '## Assumed experience',
    '',
    DIMENSIONS.experience[value.experience].guidance,
    '',
    '## Explanation style',
    '',
    DIMENSIONS.explanationStyle[value.explanationStyle].guidance,
    '',
    '## Long checks',
    '',
    value.longChecks ? DIMENSIONS.longChecks[value.longChecks].guidance : unsetLongChecksGuidance(value),
    ...(value.requirements ? [
      '',
      '## Project requirements',
      '',
      'Additional project-specific collaboration requirements:',
      value.requirements,
    ] : []),
  ].join('\n');
}

export function parseCollaborationSource(source) {
  const parsed = sections(source);
  const expected = new Set([...Object.keys(SECTION_FIELDS), 'Project requirements']);
  const unknown = [...parsed.sections.keys()].filter((name) => !expected.has(name));
  const missing = [...expected].filter((name) => !parsed.sections.has(name) && !OPTIONAL_SECTIONS.has(name));
  if (unknown.length > 0 || missing.length > 0) {
    throw new GenesisError(
      'COLLABORATION_INVALID',
      `${COLLABORATION_PATH} needs only Tone, Response length, Assumed experience, Explanation style, optional Long checks, and Project requirements sections.`,
      { path: COLLABORATION_PATH },
    );
  }
  const values = Object.fromEntries(Object.entries(SECTION_FIELDS).map(([sectionName, field]) => [
    field,
    parsed.sections.has(sectionName) ? dimensionValue(parsed.sections, sectionName, field) : null,
  ]));
  const requirementsSource = sectionText(parsed.sections, 'Project requirements');
  if (!requirementsSource) {
    throw new GenesisError(
      'COLLABORATION_INVALID',
      'Project requirements must contain requirements or `- Nothing.`.',
      { path: COLLABORATION_PATH },
    );
  }
  return {
    path: COLLABORATION_PATH,
    ...values,
    requirements: normalizedRequirements(requirementsSource),
    source: parsed.normalized,
  };
}

function collaborationResult(parsed, status = 'configured') {
  return {
    contract: GENESIS_CONTRACTS.collaboration,
    status,
    ...parsed,
    choices: collaborationCatalog(),
    guidance: collaborationGuidance(parsed),
  };
}

export function defaultCollaboration() {
  return collaborationResult(
    parseCollaborationSource(COLLABORATION_SKELETON_SOURCE),
    'defaulted',
  );
}

function renderCollaboration(value) {
  return [
    '# Collaboration approach',
    '',
    '## Tone',
    '',
    `- \`${value.tone}\``,
    '',
    '## Response length',
    '',
    `- \`${value.responseLength}\``,
    '',
    '## Assumed experience',
    '',
    `- \`${value.experience}\``,
    '',
    '## Explanation style',
    '',
    `- \`${value.explanationStyle}\``,
    '',
    ...(value.longChecks === null ? [] : ['## Long checks', '', `- \`${value.longChecks}\``, '']),
    '## Project requirements',
    '',
    value.requirements || '- Nothing.',
    '',
  ].join('\n');
}

export async function readCollaboration(projectRoot) {
  let parsed;
  try {
    parsed = parseCollaborationSource(
      await readFile(path.join(projectRoot, COLLABORATION_PATH), 'utf8'),
    );
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
    throw new GenesisError(
      'COLLABORATION_REQUIRED',
      `${COLLABORATION_PATH} is required for the current Genesis project format.`,
      { path: COLLABORATION_PATH },
    );
  }
  return collaborationResult(parsed);
}

export async function materializeDefaultCollaboration({ projectRoot } = {}) {
  const location = path.join(projectRoot, COLLABORATION_PATH);
  try {
    await readCollaboration(projectRoot);
    return { changedFiles: [] };
  } catch (error) {
    if (error?.code !== 'COLLABORATION_REQUIRED') throw error;
  }
  await writeFileAtomic(location, COLLABORATION_SKELETON_SOURCE);
  return { changedFiles: [COLLABORATION_PATH] };
}

/**
 * The project's collaboration approach. The default `rootMode: 'repository'` discovers the enclosing Git worktree;
 * `'directory'` reads an explicit absolute directory the caller knows is the project root, starting no Git process.
 */
export async function inspectProjectCollaboration({ projectRoot, rootMode = 'repository' } = {}) {
  return readCollaboration(await inspectionRoot({ projectRoot, rootMode, subject: 'Collaboration' }));
}

export async function setProjectCollaboration({
  experience,
  explanationStyle,
  longChecks,
  projectRoot,
  requirements,
  responseLength,
  tone,
  rootMode = 'repository',
} = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Collaboration' });
  const current = await readCollaboration(root);
  const next = parseCollaborationSource(renderCollaboration({
    tone: tone ?? current.tone,
    responseLength: responseLength ?? current.responseLength,
    experience: experience ?? current.experience,
    explanationStyle: explanationStyle ?? current.explanationStyle,
    longChecks: longChecks ?? current.longChecks,
    requirements: requirements ?? current.requirements,
  }));
  const rendered = renderCollaboration(next);
  const changed = current.source !== rendered;
  if (changed) await writeFileAtomic(path.join(root, COLLABORATION_PATH), rendered);
  return {
    contract: GENESIS_CONTRACTS.collaboration,
    status: changed ? 'updated' : 'unchanged',
    summary: changed
      ? 'Updated the project collaboration approach.'
      : 'The project collaboration approach is already selected.',
    tone: next.tone,
    responseLength: next.responseLength,
    experience: next.experience,
    explanationStyle: next.explanationStyle,
    longChecks: next.longChecks,
    requirements: next.requirements,
    choices: collaborationCatalog(),
    guidance: collaborationGuidance(next),
    changedFiles: changed ? [COLLABORATION_PATH] : [],
  };
}
