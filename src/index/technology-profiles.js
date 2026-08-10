import { lstat } from 'node:fs/promises';
import path from 'node:path';

import { GenesisError } from './errors.js';
import {
  normalizeRelative,
  normalizeSource,
  readRegularFileInside,
  sha256,
  textDecoder,
} from './utils.js';

export const MAX_TECHNOLOGY_PROFILE_BYTES = 256 * 1024;

const PROFILE_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

function invalidProfile(message, details = undefined) {
  throw new GenesisError('TECHNOLOGY_PROFILE_INVALID', message, details);
}

function profileCoordinates(packageRootValue, profilePathValue) {
  if (
    typeof packageRootValue !== 'string'
    || packageRootValue.trim().length === 0
    || !path.isAbsolute(packageRootValue)
  ) {
    invalidProfile('A technology profile requires an explicit absolute package root.', {
      packageRoot: packageRootValue,
    });
  }
  if (typeof profilePathValue !== 'string' || profilePathValue.length === 0) {
    invalidProfile('A technology profile requires an exact package-relative Markdown path.', {
      profilePath: profilePathValue,
    });
  }

  let profilePath;
  try {
    profilePath = normalizeRelative(profilePathValue);
  } catch (error) {
    if (error?.code === 'PROJECT_PATH_OUTSIDE_ROOT') {
      invalidProfile('The technology profile path must remain inside its package root.', {
        profilePath: profilePathValue,
      });
    }
    throw error;
  }
  if (!profilePath || profilePath !== profilePathValue || !profilePath.endsWith('.md')) {
    invalidProfile('The technology profile must use a canonical relative `.md` path.', {
      profilePath: profilePathValue,
      canonical: profilePath,
    });
  }

  const name = path.posix.basename(profilePath, '.md');
  if (name.length > 64 || !PROFILE_NAME.test(name)) {
    invalidProfile('The technology profile filename must be a valid lowercase technology name.', {
      profilePath,
      name,
    });
  }
  const packageRoot = path.resolve(packageRootValue);
  const location = path.join(packageRoot, ...profilePath.split('/'));
  return Object.freeze({
    name,
    packageRoot,
    profilePath,
    profileRoot: path.dirname(location),
    location,
  });
}

async function readProfileBytes(coordinates) {
  try {
    const info = await lstat(coordinates.location);
    if (info.isSymbolicLink() || !info.isFile()) {
      invalidProfile('A technology profile must be a regular non-symbolic Markdown file.', {
        location: coordinates.location,
      });
    }
    if (info.size > MAX_TECHNOLOGY_PROFILE_BYTES) {
      invalidProfile('A technology profile exceeds its size limit.', {
        location: coordinates.location,
        size: info.size,
        maxBytes: MAX_TECHNOLOGY_PROFILE_BYTES,
      });
    }
    return await readRegularFileInside(
      coordinates.packageRoot,
      coordinates.profilePath,
      'TECHNOLOGY_PROFILE_INVALID',
      MAX_TECHNOLOGY_PROFILE_BYTES,
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      invalidProfile('The exact package-owned technology profile does not exist.', {
        location: coordinates.location,
      });
    }
    throw error;
  }
}

/**
 * Loads one selected package-owned Genesis technology profile. Profiles are
 * deliberately direct assets: there is no ambient discovery or activation
 * protocol analogous to Agent Skills.
 */
export async function readTechnologyProfile(options) {
  const coordinates = profileCoordinates(options?.packageRoot, options?.profilePath);
  const expectedName = options?.expectedName === undefined
    ? coordinates.name
    : options.expectedName;
  if (
    typeof expectedName !== 'string'
    || !PROFILE_NAME.test(expectedName)
    || expectedName !== coordinates.name
  ) {
    invalidProfile('The package-owned technology profile does not match the selected name.', {
      name: coordinates.name,
      expectedName,
      location: coordinates.location,
    });
  }

  const bytes = await readProfileBytes(coordinates);
  let instructions;
  try {
    instructions = normalizeSource(textDecoder.decode(bytes)).trim();
  } catch (error) {
    if (error instanceof TypeError) {
      invalidProfile('A technology profile must contain valid UTF-8 Markdown.', {
        location: coordinates.location,
      });
    }
    throw error;
  }
  if (!instructions) {
    invalidProfile('A technology profile must contain non-empty Markdown instructions.', {
      location: coordinates.location,
    });
  }

  return Object.freeze({
    ...coordinates,
    contentHash: sha256(bytes),
    instructions,
  });
}
