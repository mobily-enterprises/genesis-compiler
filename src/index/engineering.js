import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { GENESIS_CONTRACTS } from './contracts.js';
import { GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { ENGINEERING_PATH } from './paths.js';
import { normalizeSource, writeFileAtomic } from './utils.js';

const PROFILE_ID_PATTERN = /^[a-z][a-z0-9-]*\.v[1-9][0-9]*$/u;
const PROFILE_IDS = Object.freeze(['focused.v1', 'durable.v1', 'high-assurance.v1']);
const PROFILE_ASSETS = new Map(PROFILE_IDS.map((id) => [
  id,
  new URL(`../../profiles/engineering/${id}.md`, import.meta.url),
]));
const BASELINE_ASSET = new URL('../../profiles/engineering/baseline.md', import.meta.url);

export const DEFAULT_ENGINEERING_PROFILE_ID = 'focused.v1';
export const ENGINEERING_SKELETON_SOURCE = `# Engineering approach

## Profile

- \`${DEFAULT_ENGINEERING_PROFILE_ID}\`

## Project requirements

- Nothing.
`;

function normalizeProfileId(value) {
  const id = String(value ?? '').trim();
  if (!PROFILE_ID_PATTERN.test(id)) {
    throw new GenesisError(
      'ENGINEERING_PROFILE_INVALID',
      'Engineering profile ids use a lowercase name followed by a version, such as `focused.v1`.',
      { profile: value },
    );
  }
  return id;
}

function sections(source, { title, sourcePath }) {
  const lines = normalizeSource(source).split('\n');
  if (lines.filter((line) => line.trim() === title).length !== 1) {
    throw new GenesisError('ENGINEERING_INVALID', `${sourcePath} needs exactly one \`${title}\` title.`);
  }
  const result = new Map();
  let current = null;
  for (const line of lines) {
    const heading = line.match(/^##\s+(.+?)\s*$/u);
    if (heading) {
      if (result.has(heading[1])) {
        throw new GenesisError('ENGINEERING_INVALID', `Duplicate engineering section: ${heading[1]}.`, {
          path: sourcePath,
        });
      }
      current = [];
      result.set(heading[1], current);
    } else if (current) {
      current.push(line);
    } else if (line.trim() && line.trim() !== title) {
      throw new GenesisError('ENGINEERING_INVALID', `${sourcePath} contains content outside an engineering section.`);
    }
  }
  return result;
}

function sectionText(all, name) {
  return (all.get(name) || []).join('\n').trim();
}

function parseProfileSource(source, { id }) {
  const normalized = normalizeSource(source);
  const titleMatch = normalized.match(/^# ([^\r\n]+)[ \t]*$/mu);
  if (!titleMatch || normalized.match(/^# [^\r\n]+[ \t]*$/gmu)?.length !== 1) {
    throw new GenesisError('ENGINEERING_PROFILE_INVALID', `Engineering profile ${id} needs one title.`);
  }
  const all = sections(normalized, {
    sourcePath: `profiles/engineering/${id}.md`,
    title: titleMatch[0].trim(),
  });
  const unknown = [...all.keys()].filter((name) => !['Description', 'Guidance'].includes(name));
  const description = sectionText(all, 'Description');
  const guidance = sectionText(all, 'Guidance');
  if (unknown.length > 0 || !description || !guidance) {
    throw new GenesisError(
      'ENGINEERING_PROFILE_INVALID',
      `Engineering profile ${id} needs only non-empty Description and Guidance sections.`,
      { profile: id },
    );
  }
  return Object.freeze({ id, name: titleMatch[1].trim(), description, guidance });
}

export async function engineeringProfile(value) {
  const id = normalizeProfileId(value);
  const location = PROFILE_ASSETS.get(id);
  if (!location) {
    throw new GenesisError(
      'ENGINEERING_PROFILE_UNKNOWN',
      `No installed engineering profile exists for ${id}.`,
      { profile: id },
    );
  }
  return parseProfileSource(await readFile(location, 'utf8'), { id });
}

export async function readEngineeringBaseline() {
  const source = normalizeSource(await readFile(BASELINE_ASSET, 'utf8')).trim();
  if (!/^# Engineering baseline[ \t]*$/mu.test(source)) {
    throw new GenesisError('ENGINEERING_PROFILE_INVALID', 'The installed engineering baseline is invalid.');
  }
  return source.replace(/^# Engineering baseline[ \t]*\n?/mu, '').trim();
}

export function parseEngineeringSource(source) {
  const normalized = normalizeSource(source);
  const all = sections(normalized, {
    sourcePath: ENGINEERING_PATH,
    title: '# Engineering approach',
  });
  const unknown = [...all.keys()].filter((name) => !['Profile', 'Project requirements'].includes(name));
  if (unknown.length > 0 || !all.has('Profile') || !all.has('Project requirements')) {
    throw new GenesisError(
      'ENGINEERING_INVALID',
      `${ENGINEERING_PATH} needs only Profile and Project requirements sections.`,
      { path: ENGINEERING_PATH },
    );
  }
  const profileLines = (all.get('Profile') || []).filter((line) => line.trim());
  const match = profileLines.length === 1
    ? profileLines[0].trim().match(/^- `([^`]+)`$/u)
    : null;
  if (!match) {
    throw new GenesisError(
      'ENGINEERING_INVALID',
      'The engineering Profile must be exactly one bullet containing a backticked profile id.',
      { path: ENGINEERING_PATH },
    );
  }
  const requirementsSource = sectionText(all, 'Project requirements');
  if (!requirementsSource) {
    throw new GenesisError(
      'ENGINEERING_INVALID',
      'Project requirements must contain requirements or `- Nothing.`.',
      { path: ENGINEERING_PATH },
    );
  }
  if (Buffer.byteLength(requirementsSource, 'utf8') > 64 * 1024) {
    throw new GenesisError('ENGINEERING_INVALID', 'Project engineering requirements exceed 64 KiB.', {
      path: ENGINEERING_PATH,
    });
  }
  return {
    path: ENGINEERING_PATH,
    profileId: normalizeProfileId(match[1]),
    requirements: requirementsSource === '- Nothing.' ? '' : requirementsSource,
    source: normalized,
  };
}

function renderEngineering({ profileId, requirements = '' }) {
  return [
    '# Engineering approach',
    '',
    '## Profile',
    '',
    `- \`${profileId}\``,
    '',
    '## Project requirements',
    '',
    requirements.trim() || '- Nothing.',
    '',
  ].join('\n');
}

function effectiveGuidance({ baseline, profile, requirements }) {
  return [
    '## Universal complexity gate',
    '',
    baseline,
    '',
    `## Selected profile: ${profile.name} (\`${profile.id}\`)`,
    '',
    profile.guidance,
    ...(requirements ? [
      '',
      '## Project requirements',
      '',
      requirements,
    ] : []),
  ].join('\n');
}

export async function readEngineering(projectRoot) {
  const location = path.join(projectRoot, ENGINEERING_PATH);
  let parsed;
  let status = 'configured';
  try {
    parsed = parseEngineeringSource(await readFile(location, 'utf8'));
  } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
    parsed = parseEngineeringSource(ENGINEERING_SKELETON_SOURCE);
    status = 'defaulted';
  }
  const [baseline, profile] = await Promise.all([
    readEngineeringBaseline(),
    engineeringProfile(parsed.profileId),
  ]);
  return {
    contract: GENESIS_CONTRACTS.engineering,
    path: ENGINEERING_PATH,
    status,
    profile,
    requirements: parsed.requirements,
    source: status === 'configured' ? parsed.source : null,
    guidance: effectiveGuidance({ baseline, profile, requirements: parsed.requirements }),
  };
}

export function engineeringPromptContext(engineering) {
  return {
    path: engineering.path,
    status: engineering.status,
    profile: {
      id: engineering.profile.id,
      name: engineering.profile.name,
      description: engineering.profile.description,
    },
    requirements: engineering.requirements || 'Nothing.',
  };
}

export function listEngineeringProfileCatalog() {
  return Promise.all(PROFILE_IDS.map(engineeringProfile));
}

export async function inspectProjectEngineering({ projectRoot, rootMode = 'repository' } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Engineering' });
  const [engineering, profiles] = await Promise.all([
    readEngineering(root),
    listEngineeringProfileCatalog(),
  ]);
  return {
    contract: engineering.contract,
    path: engineering.path,
    status: engineering.status,
    profile: engineering.profile,
    profiles,
    requirements: engineering.requirements,
    guidance: engineering.guidance,
  };
}

export async function selectEngineeringProfile({ profile, projectRoot, rootMode = 'repository' } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Engineering' });
  const selected = await engineeringProfile(profile);
  // Only the file's grammar is read, not its recorded profile, so selecting one repairs a profile this Genesis lacks.
  let current = null;
  try { current = parseEngineeringSource(await readFile(path.join(root, ENGINEERING_PATH), 'utf8')); } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error?.code)) throw error;
  }
  const rendered = renderEngineering({
    profileId: selected.id,
    requirements: current?.requirements,
  });
  const changed = current?.source !== rendered;
  if (changed) await writeFileAtomic(path.join(root, ENGINEERING_PATH), rendered);
  return {
    contract: GENESIS_CONTRACTS.engineering,
    status: changed ? 'updated' : 'unchanged',
    summary: changed
      ? `Selected engineering profile: ${selected.id}.`
      : `Engineering profile ${selected.id} is already selected.`,
    profile: selected,
    changedFiles: changed ? [ENGINEERING_PATH] : [],
  };
}
