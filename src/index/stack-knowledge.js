import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  activateAgentSkill,
  readAgentSkillMetadata,
} from './agent-skills.js';
import { GenesisError } from './errors.js';
import { readTechnologyProfile } from './technology-profiles.js';
import {
  readRegularFileInside,
  sha256,
  stableJson,
  textDecoder,
} from './utils.js';

const require = createRequire(import.meta.url);
const genesisPackageRoot = fileURLToPath(new URL('../../', import.meta.url));
const GENESIS_PACKAGE_NAME = 'genesis-compiler';
const JSKIT_AGENT_DOCS_VERSION = '0.1.114';
const MAX_PACKAGE_MANIFEST_BYTES = 64 * 1024;
const MAX_COMPONENTS = 64;
const COMPONENT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

const REGISTRATIONS = Object.freeze({
  nodejs: Object.freeze({
    agentSkill: Object.freeze({
      name: 'nodejs',
      packageName: GENESIS_PACKAGE_NAME,
      directory: 'skills/nodejs',
      path: 'skills/nodejs/SKILL.md',
    }),
    technologyProfile: Object.freeze({
      name: 'nodejs',
      packageName: GENESIS_PACKAGE_NAME,
      path: 'technology-profiles/nodejs.md',
    }),
  }),
  jskit: Object.freeze({
    agentSkill: Object.freeze({
      name: 'jskit',
      packageName: '@jskit-ai/agent-docs',
      packageVersion: JSKIT_AGENT_DOCS_VERSION,
      directory: 'skills/jskit',
      path: 'skills/jskit/SKILL.md',
    }),
    technologyProfile: Object.freeze({
      name: 'jskit',
      packageName: GENESIS_PACKAGE_NAME,
      path: 'technology-profiles/jskit.md',
    }),
  }),
});

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

function invalidStack(message, details = undefined) {
  throw new GenesisError('STACK_KNOWLEDGE_STACK_INVALID', message, details);
}

function invalidRegistration(message, details = undefined) {
  throw new GenesisError('STACK_KNOWLEDGE_REGISTRATION_INVALID', message, details);
}

function unavailable(component, kind, registration, error) {
  const label = kind === 'agentSkill' ? 'Agent Skill' : 'technology profile';
  const expectedVersion = registration.packageVersion || null;
  const packageSpecifier = expectedVersion === null
    ? registration.packageName
    : `${registration.packageName}@${expectedVersion}`;
  const action = registration.packageName === GENESIS_PACKAGE_NAME
    ? `Reinstall \`${GENESIS_PACKAGE_NAME}\` with that package-owned asset, then rerun Genesis.`
    : `Install \`${packageSpecifier}\` with that exact asset, then rerun Genesis.`;
  throw new GenesisError(
    'STACK_KNOWLEDGE_UNAVAILABLE',
    `Selected component \`${component}\` requires ${label} \`${registration.name}\` from `
      + `\`${registration.packageName}\` at \`${registration.path}\`, but it is unavailable. ${action}`,
    {
      component,
      kind,
      name: registration.name,
      packageName: registration.packageName,
      expectedVersion,
      actualVersion: error?.details?.actualVersion ?? null,
      path: registration.path,
      causeCode: typeof error?.code === 'string' ? error.code : null,
    },
  );
}

function normalizedComponents(stack) {
  if (
    !stack
    || typeof stack !== 'object'
    || stack.format !== 'ledger'
    || stack.catalogResolved !== true
    || !Array.isArray(stack.components)
    || stack.components.length > MAX_COMPONENTS
  ) {
    invalidStack(
      'Stack knowledge requires a catalog-hydrated compact stack ledger.',
      {
        format: stack?.format ?? null,
        catalogResolved: stack?.catalogResolved ?? null,
        componentCount: Array.isArray(stack?.components) ? stack.components.length : null,
      },
    );
  }

  const components = stack.components.map((component) => {
    if (!component || typeof component !== 'object' || !COMPONENT_ID.test(component.id || '')) {
      invalidStack('A hydrated stack component has an invalid id.', {
        component: component?.id ?? null,
      });
    }
    for (const field of ['agentSkill', 'technologyProfile']) {
      if (component[field] !== null && typeof component[field] !== 'string') {
        invalidStack(`Hydrated stack component \`${component.id}\` has an invalid ${field} reference.`, {
          component: component.id,
          field,
          value: component[field],
        });
      }
    }
    return {
      id: component.id,
      agentSkill: component.agentSkill,
      technologyProfile: component.technologyProfile,
    };
  }).sort((left, right) => (
    left.id < right.id ? -1 : left.id > right.id ? 1 : 0
  ));

  const duplicate = components.find((component, index) => (
    index > 0 && components[index - 1].id === component.id
  ));
  if (duplicate) {
    invalidStack('A hydrated compact stack may select each component only once.', {
      component: duplicate.id,
    });
  }
  return components;
}

function validatePackageRoots(packageRoots) {
  if (
    packageRoots === undefined
    || (
      packageRoots
      && typeof packageRoots === 'object'
      && !Array.isArray(packageRoots)
    )
  ) return packageRoots || {};
  invalidStack('Injected stack-knowledge package roots must be an object keyed by package name.');
}

function installedPackageRoot(packageName, packageRoots, component, kind, registration) {
  if (Object.hasOwn(packageRoots, packageName)) {
    const root = packageRoots[packageName];
    if (typeof root !== 'string' || !path.isAbsolute(root)) {
      unavailable(component, kind, registration, { code: 'PACKAGE_ROOT_INVALID' });
    }
    return path.resolve(root);
  }
  if (packageName === GENESIS_PACKAGE_NAME) return genesisPackageRoot;

  try {
    return path.dirname(require.resolve(`${packageName}/package.json`));
  } catch (error) {
    unavailable(component, kind, registration, error);
  }
}

async function readPackageIdentity(packageRoot, packageName, expectedVersion = null) {
  const bytes = await readRegularFileInside(
    packageRoot,
    'package.json',
    'STACK_KNOWLEDGE_PACKAGE_INVALID',
    MAX_PACKAGE_MANIFEST_BYTES,
  );
  let value;
  try {
    value = JSON.parse(textDecoder.decode(bytes));
  } catch {
    throw new GenesisError(
      'STACK_KNOWLEDGE_PACKAGE_INVALID',
      `Knowledge package \`${packageName}\` has an invalid package.json.`,
      { packageName },
    );
  }
  if (
    !value
    || typeof value !== 'object'
    || Array.isArray(value)
    || value.name !== packageName
    || typeof value.version !== 'string'
    || value.version.trim().length === 0
    || value.version !== value.version.trim()
    || value.version.length > 128
  ) {
    throw new GenesisError(
      'STACK_KNOWLEDGE_PACKAGE_INVALID',
      `Knowledge package root does not identify \`${packageName}\` with a bounded version.`,
      {
        packageName,
        actualName: value?.name ?? null,
        version: value?.version ?? null,
      },
    );
  }
  if (expectedVersion !== null && value.version !== expectedVersion) {
    throw new GenesisError(
      'STACK_KNOWLEDGE_PACKAGE_VERSION_MISMATCH',
      `Knowledge package \`${packageName}\` is version \`${value.version}\`, but selected component requires exact version \`${expectedVersion}\`.`,
      {
        packageName,
        expectedVersion,
        actualVersion: value.version,
      },
    );
  }
  return Object.freeze({
    name: value.name,
    version: value.version,
  });
}

function assertRegistration(component, registration) {
  if (!registration) {
    if (component.agentSkill === null && component.technologyProfile === null) return;
    invalidRegistration(
      `Selected component \`${component.id}\` references unregistered stack knowledge.`,
      {
        component: component.id,
        agentSkill: component.agentSkill,
        technologyProfile: component.technologyProfile,
      },
    );
  }
  const expectedSkill = registration.agentSkill.name;
  const expectedProfile = registration.technologyProfile.name;
  if (
    component.agentSkill !== expectedSkill
    || component.technologyProfile !== expectedProfile
  ) {
    invalidRegistration(
      `Selected component \`${component.id}\` does not match its exact skill/profile registration.`,
      {
        component: component.id,
        expectedAgentSkill: expectedSkill,
        actualAgentSkill: component.agentSkill,
        expectedTechnologyProfile: expectedProfile,
        actualTechnologyProfile: component.technologyProfile,
      },
    );
  }
}

function packageIdentityReader() {
  const reads = new Map();
  return (packageRoot, packageName, expectedVersion = null) => {
    const key = `${packageName}\0${packageRoot}\0${expectedVersion || ''}`;
    if (!reads.has(key)) {
      reads.set(key, readPackageIdentity(packageRoot, packageName, expectedVersion));
    }
    return reads.get(key);
  };
}

function projectedAgentSkill(value) {
  if (value === null) return null;
  return {
    name: value.name,
    packageName: value.packageName,
    packageVersion: value.packageVersion,
    directory: value.directory,
    path: value.path,
    contentHash: value.contentHash,
    directoryHash: value.directoryHash,
    directoryManifest: value.directoryManifest.map((file) => ({
      path: file.path,
      contentHash: file.contentHash,
      size: file.size,
      mode: file.mode,
    })),
  };
}

function projectedTechnologyProfile(value) {
  if (value === null) return null;
  return {
    name: value.name,
    packageName: value.packageName,
    packageVersion: value.packageVersion,
    path: value.path,
    contentHash: value.contentHash,
  };
}

function knowledgeIdentity(components) {
  return {
    schemaVersion: 2,
    components: components.map((component) => ({
      component: component.component,
      agentSkill: projectedAgentSkill(component.agentSkill),
      technologyProfile: projectedTechnologyProfile(component.technologyProfile),
    })),
  };
}

/**
 * Returns the compact, location-free identity suitable for `.genesis/stack.json`.
 * Instructions and absolute package roots deliberately never enter the public
 * projection.
 */
export function buildStackKnowledgeProjection(knowledge) {
  if (
    !knowledge
    || typeof knowledge !== 'object'
    || knowledge.schemaVersion !== 2
    || !Array.isArray(knowledge.components)
    || typeof knowledge.knowledgeHash !== 'string'
  ) {
    invalidStack('A stack projection requires resolved stack knowledge.');
  }
  const identity = knowledgeIdentity(knowledge.components);
  const expectedHash = sha256(stableJson(identity));
  if (knowledge.knowledgeHash !== expectedHash) {
    invalidStack('Resolved stack knowledge does not match its frozen identity.', {
      expectedHash,
      actualHash: knowledge.knowledgeHash,
    });
  }
  return deepFreeze({
    ...identity,
    knowledgeHash: knowledge.knowledgeHash,
  });
}

async function resolveRegisteredComponent(component, registration, packageRoots, packageIdentity) {
  assertRegistration(component, registration);
  if (!registration) {
    return Object.freeze({
      component: component.id,
      agentSkill: null,
      technologyProfile: null,
    });
  }

  const skill = registration.agentSkill;
  const profile = registration.technologyProfile;
  const skillRoot = installedPackageRoot(
    skill.packageName,
    packageRoots,
    component.id,
    'agentSkill',
    skill,
  );
  const profileRoot = installedPackageRoot(
    profile.packageName,
    packageRoots,
    component.id,
    'technologyProfile',
    profile,
  );

  let activatedSkill;
  let skillPackage;
  try {
    [activatedSkill, skillPackage] = await Promise.all([
      readAgentSkillMetadata({
        packageRoot: skillRoot,
        skillDirectory: skill.directory,
        expectedName: skill.name,
      }).then(activateAgentSkill),
      packageIdentity(skillRoot, skill.packageName, skill.packageVersion || null),
    ]);
  } catch (error) {
    unavailable(component.id, 'agentSkill', skill, error);
  }

  let technologyProfile;
  let profilePackage;
  try {
    [technologyProfile, profilePackage] = await Promise.all([
      readTechnologyProfile({
        packageRoot: profileRoot,
        profilePath: profile.path,
        expectedName: profile.name,
      }),
      packageIdentity(profileRoot, profile.packageName, profile.packageVersion || null),
    ]);
  } catch (error) {
    unavailable(component.id, 'technologyProfile', profile, error);
  }

  return deepFreeze({
    component: component.id,
    agentSkill: {
      name: activatedSkill.name,
      description: activatedSkill.description,
      packageName: skillPackage.name,
      packageVersion: skillPackage.version,
      directory: skill.directory,
      path: skill.path,
      contentHash: activatedSkill.sourceHash,
      directoryHash: activatedSkill.directoryHash,
      directoryManifest: activatedSkill.directoryManifest,
      instructions: activatedSkill.instructions,
      referencedResources: activatedSkill.referencedResources,
      packageRoot: skillRoot,
    },
    technologyProfile: {
      name: technologyProfile.name,
      packageName: profilePackage.name,
      packageVersion: profilePackage.version,
      path: profile.path,
      contentHash: technologyProfile.contentHash,
      instructions: technologyProfile.instructions,
      packageRoot: profileRoot,
    },
  });
}

/**
 * Resolves the exact reusable and Genesis-only knowledge selected by one
 * catalog-hydrated compact stack. Package roots may be injected by tests or a
 * package-aware host; normal execution resolves registered installed packages
 * without scanning, copying, installing, or marketplace discovery.
 */
export async function resolveStackKnowledge(stack, { packageRoots } = {}) {
  const components = normalizedComponents(stack);
  const roots = validatePackageRoots(packageRoots);
  const packageIdentity = packageIdentityReader();
  const resolved = await Promise.all(components.map((component) => (
    resolveRegisteredComponent(
      component,
      REGISTRATIONS[component.id] || null,
      roots,
      packageIdentity,
    )
  )));
  const identity = knowledgeIdentity(resolved);
  return deepFreeze({
    schemaVersion: 2,
    components: resolved,
    knowledgeHash: sha256(stableJson(identity)),
  });
}
