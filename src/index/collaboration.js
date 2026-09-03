import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { GENESIS_CONTRACTS } from './contracts.js';
import { GenesisError } from './errors.js';
import { gitContext } from './git.js';
import { COLLABORATION_PATH } from './paths.js';
import { normalizeSource, sha256, stableJson, writeFileAtomic } from './utils.js';

const MAX_REQUIREMENTS_BYTES = 64 * 1024;

const DIMENSIONS = Object.freeze({
  tone: Object.freeze({
    encouraging: 'Be warm, encouraging, and enthusiastic without empty praise.',
    playful: 'Be warm, cheeky, and lightly funny when the situation allows it.',
    direct: 'Be direct, calm, and matter-of-fact.',
    military: 'Use crisp, disciplined, command-style language while remaining respectful.',
  }),
  responseLength: Object.freeze({
    very_short: 'Use very short sentences and the fewest words that still answer clearly.',
    concise: 'Keep responses concise while including the information needed to act.',
    balanced: 'Use a balanced amount of detail.',
    detailed: 'Give thorough, structured explanations when they help.',
  }),
  experience: Object.freeze({
    beginner: 'Assume the user is new to software development; explain necessary terms in plain language.',
    comfortable: 'Assume the user is comfortable with ordinary software concepts; explain only unfamiliar or consequential details.',
    expert: 'Assume the user is an expert; use precise technical language and omit introductory explanations.',
  }),
  explanationStyle: Object.freeze({
    conclusions: 'Lead with conclusions and omit rationale unless the user asks for it or it is needed for safety.',
    concise: 'Give a brief, useful rationale for decisions and recommendations.',
    teaching: 'Explain the practical reasoning behind decisions in a teaching-oriented way.',
  }),
});

const SECTION_FIELDS = Object.freeze({
  'Tone': 'tone',
  'Response length': 'responseLength',
  'Assumed experience': 'experience',
  'Explanation style': 'explanationStyle',
});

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

function collaborationIdentity(value) {
  return sha256(stableJson({
    contract: GENESIS_CONTRACTS.collaboration,
    tone: value.tone,
    responseLength: value.responseLength,
    experience: value.experience,
    explanationStyle: value.explanationStyle,
    requirements: value.requirements,
  }));
}

function collaborationCatalog() {
  return Object.fromEntries(Object.entries(DIMENSIONS).map(([field, choices]) => [
    field,
    Object.entries(choices).map(([id, guidance]) => ({ id, guidance })),
  ]));
}

function collaborationGuidance(value) {
  return [
    '## Tone',
    '',
    DIMENSIONS.tone[value.tone],
    '',
    '## Response length',
    '',
    DIMENSIONS.responseLength[value.responseLength],
    '',
    '## Assumed experience',
    '',
    DIMENSIONS.experience[value.experience],
    '',
    '## Explanation style',
    '',
    DIMENSIONS.explanationStyle[value.explanationStyle],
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
  const missing = [...expected].filter((name) => !parsed.sections.has(name));
  if (unknown.length > 0 || missing.length > 0) {
    throw new GenesisError(
      'COLLABORATION_INVALID',
      `${COLLABORATION_PATH} needs only Tone, Response length, Assumed experience, Explanation style, and Project requirements sections.`,
      { path: COLLABORATION_PATH },
    );
  }
  const values = Object.fromEntries(Object.entries(SECTION_FIELDS).map(([sectionName, field]) => [
    field,
    dimensionValue(parsed.sections, sectionName, field),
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
    identityHash: collaborationIdentity(parsed),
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
    '## Project requirements',
    '',
    value.requirements || '- Nothing.',
    '',
  ].join('\n');
}

function normalizedCollaboration(value) {
  return parseCollaborationSource(renderCollaboration(value));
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

export async function inspectProjectCollaboration({ projectRoot } = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  return readCollaboration(root);
}

export async function setProjectCollaboration({
  experience,
  explanationStyle,
  projectRoot,
  requirements,
  responseLength,
  tone,
} = {}) {
  const root = (await gitContext(projectRoot)).repositoryRoot;
  const current = await readCollaboration(root);
  const next = normalizedCollaboration({
    tone: tone ?? current.tone,
    responseLength: responseLength ?? current.responseLength,
    experience: experience ?? current.experience,
    explanationStyle: explanationStyle ?? current.explanationStyle,
    requirements: requirements ?? current.requirements,
  });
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
    requirements: next.requirements,
    choices: collaborationCatalog(),
    guidance: collaborationGuidance(next),
    identityHash: collaborationIdentity(next),
    changedFiles: changed ? [COLLABORATION_PATH] : [],
  };
}
