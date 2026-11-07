import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { asDiagnostic, GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import {
  BLUEPRINT_PATH,
  COLLABORATION_PATH,
  ENGINEERING_PATH,
  PROGRAM_ROOT,
  PROJECT_VERSION_PATH,
  STACK_PATH,
} from './paths.js';
import { normalizeSource, pathState, writeFileAtomic } from './utils.js';

export const CURRENT_PROJECT_FORMAT_VERSION = 3;
export const CURRENT_PROJECT_FORMAT_SOURCE = `${CURRENT_PROJECT_FORMAT_VERSION}\n`;

const VERSION_PATTERN = /^(0|[1-9][0-9]*)\n?$/u;

function projectFormat(status, projectVersion, action, diagnostic = null) {
  return {
    path: PROJECT_VERSION_PATH,
    status,
    projectVersion,
    supportedVersion: CURRENT_PROJECT_FORMAT_VERSION,
    action,
    ...(diagnostic ? { diagnostic } : {}),
  };
}

export function parseProjectFormatVersion(source) {
  const normalized = normalizeSource(source);
  const match = normalized.match(VERSION_PATTERN);
  const version = match ? Number(match[1]) : NaN;
  if (!Number.isSafeInteger(version)) {
    throw new GenesisError(
      'PROJECT_FORMAT_INVALID',
      `${PROJECT_VERSION_PATH} must contain exactly one non-negative integer.`,
      { path: PROJECT_VERSION_PATH },
    );
  }
  return version;
}

async function hasGenesisSource(projectRoot) {
  const states = await Promise.all([
    BLUEPRINT_PATH,
    COLLABORATION_PATH,
    ENGINEERING_PATH,
    STACK_PATH,
    PROGRAM_ROOT,
  ].map((relative) => pathState(path.join(projectRoot, relative))));
  return states.some(({ exists }) => exists);
}

export async function inspectProjectFormatAtRoot(projectRoot) {
  let source;
  try {
    source = await readFile(path.join(projectRoot, PROJECT_VERSION_PATH), 'utf8');
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error?.code)) {
      const genesisSource = await hasGenesisSource(projectRoot);
      return projectFormat(
        genesisSource ? 'unversioned' : 'uninitialized',
        null,
        genesisSource ? 'migrate' : 'init',
      );
    }
    const diagnostic = asDiagnostic(new GenesisError(
      'PROJECT_FORMAT_INVALID',
      `${PROJECT_VERSION_PATH} could not be read: ${error.message}.`,
      { path: PROJECT_VERSION_PATH, cause: error.code || error.message },
    ));
    return projectFormat('invalid', null, 'repair', diagnostic);
  }

  let version;
  try {
    version = parseProjectFormatVersion(source);
  } catch (error) {
    return projectFormat('invalid', null, 'repair', asDiagnostic(error));
  }
  if (version < CURRENT_PROJECT_FORMAT_VERSION) {
    return projectFormat('outdated', version, 'migrate');
  }
  if (version > CURRENT_PROJECT_FORMAT_VERSION) {
    return projectFormat('newer', version, 'update-genesis');
  }
  return projectFormat('current', version, null);
}

export async function inspectProjectFormat({ projectRoot, rootMode = 'repository' } = {}) {
  return inspectProjectFormatAtRoot(await inspectionRoot({ projectRoot, rootMode, subject: 'Project format' }));
}

export function projectFormatDiagnostic(format) {
  if (!format || ['current', 'uninitialized'].includes(format.status)) return null;
  if (format.status === 'invalid') return format.diagnostic;
  if (format.status === 'unversioned') {
    return {
      code: 'PROJECT_FORMAT_UNVERSIONED',
      message: `Genesis project files are unversioned; this CLI uses project format ${format.supportedVersion}. Run \`genesis migrate\`.`,
      details: { path: format.path, supportedVersion: format.supportedVersion },
    };
  }
  if (format.status === 'outdated') {
    return {
      code: 'PROJECT_FORMAT_OUTDATED',
      message: `Project format ${format.projectVersion} is older than this CLI's format ${format.supportedVersion}. Run \`genesis migrate\`.`,
      details: {
        path: format.path,
        projectVersion: format.projectVersion,
        supportedVersion: format.supportedVersion,
      },
    };
  }
  return {
    code: 'PROJECT_FORMAT_NEWER',
    message: `Project format ${format.projectVersion} is newer than this CLI's format ${format.supportedVersion}. Update Genesis before using this project.`,
    details: {
      path: format.path,
      projectVersion: format.projectVersion,
      supportedVersion: format.supportedVersion,
    },
  };
}

export function requireCurrentProjectFormat(format, { allowUninitialized = false } = {}) {
  if (format.status === 'current' || (allowUninitialized && format.status === 'uninitialized')) return;
  const diagnostic = projectFormatDiagnostic(format);
  throw new GenesisError(diagnostic.code, diagnostic.message, diagnostic.details);
}

export function writeProjectFormatVersion(projectRoot, version) {
  const source = `${version}\n`;
  parseProjectFormatVersion(source);
  return writeFileAtomic(path.join(projectRoot, PROJECT_VERSION_PATH), source);
}
