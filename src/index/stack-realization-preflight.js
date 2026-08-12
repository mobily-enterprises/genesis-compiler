import { GenesisError } from './errors.js';
import { runProcess } from './process.js';
import { stableJson } from './utils.js';

function blocked(message, details = {}) {
  return Object.freeze({
    code: 'REALIZATION_STACK_PREFLIGHT_BLOCKED',
    message,
    details: Object.freeze(details),
  });
}

function missingEnvironment(environment, names) {
  return names.filter((name) => {
    const value = environment[name];
    if (typeof value !== 'string' || value.trim().length === 0) return true;
    const trimmed = value.trim();
    return trimmed === `$${name}` || trimmed === `\${${name}}`;
  });
}

function connectionEnvironment(resource) {
  const fields = [
    'hostEnvironment',
    'portEnvironment',
    'databaseEnvironment',
    'userEnvironment',
    'passwordEnvironment',
  ];
  const declared = Object.fromEntries(fields.map((field) => [field, resource.connection?.[field]]));
  if (Object.values(declared).some((name) => (
    typeof name !== 'string'
    || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)
  ))) return null;
  return declared;
}

function uniqueResources(input) {
  const byIdentity = new Map();
  for (const declaration of input.stack?.realizationResources || []) {
    const resource = declaration?.resource;
    if (!resource || typeof resource.strategy !== 'string') continue;
    const identity = stableJson({
      component: declaration.component,
      strategy: resource.strategy,
      id: resource.id,
      connection: resource.connection,
    });
    if (!byIdentity.has(identity)) byIdentity.set(identity, declaration);
  }
  return [...byIdentity.values()];
}

async function preflightMysqlSchema({ declaration, environment, processRunner, projectRoot }) {
  const { component, resource } = declaration;
  const declared = connectionEnvironment(resource);
  if (declared === null) {
    return blocked(
      `The selected ${component} Stack resource has an invalid connection declaration.`,
      { component, resource: resource.id, strategy: resource.strategy },
    );
  }
  const names = Object.values(declared);
  const missing = missingEnvironment(environment, names);
  if (missing.length > 0) {
    return blocked(
      `The selected ${component} Stack resource requires non-empty ${missing.join(', ')} before realization.`,
      { component, resource: resource.id, strategy: resource.strategy, missing },
    );
  }

  const value = (field) => environment[declared[field]].trim();
  const port = value('portEnvironment');
  if (!/^[1-9][0-9]{0,4}$/u.test(port) || Number(port) > 65_535) {
    return blocked(
      `The selected ${component} Stack resource requires ${declared.portEnvironment} to be a valid TCP port.`,
      {
        component,
        resource: resource.id,
        strategy: resource.strategy,
        invalid: [declared.portEnvironment],
      },
    );
  }

  try {
    await processRunner('mariadb', [
      '--protocol=TCP',
      `--host=${value('hostEnvironment')}`,
      `--port=${port}`,
      `--user=${value('userEnvironment')}`,
      `--database=${value('databaseEnvironment')}`,
      '--batch',
      '--silent',
      '--execute=SELECT 1',
    ], {
      cwd: projectRoot,
      env: {
        ...environment,
        MYSQL_PWD: value('passwordEnvironment'),
      },
      timeout: 10_000,
      maxBytes: 64 * 1024,
      code: 'REALIZATION_STACK_PREFLIGHT_FAILED',
    });
  } catch (error) {
    return blocked(
      `The selected ${component} Stack resource could not connect to its declared database.`,
      {
        component,
        resource: resource.id,
        strategy: resource.strategy,
        cause: error?.code || error?.message || String(error),
      },
    );
  }
  return null;
}

const RESOURCE_PREFLIGHTS = Object.freeze({
  'mysql-schema@1': preflightMysqlSchema,
});

/**
 * Executes realization prerequisites declared by selected built-in Stack
 * components. It never starts a model or mutates the project.
 */
export async function preflightRealizationStack({
  environment = process.env,
  input,
  processRunner = runProcess,
  projectRoot,
  resourcePreflights = RESOURCE_PREFLIGHTS,
} = {}) {
  if (!input || typeof projectRoot !== 'string' || !projectRoot) {
    throw new GenesisError(
      'REALIZATION_STACK_PREFLIGHT_INVALID',
      'Stack realization preflight requires one frozen input and project root.',
    );
  }
  for (const declaration of uniqueResources(input)) {
    const strategy = declaration.resource.strategy;
    const preflight = resourcePreflights[strategy];
    if (typeof preflight !== 'function') {
      return blocked(
        `The selected ${declaration.component} Stack resource has no registered realization preflight for ${strategy}.`,
        {
          component: declaration.component,
          resource: declaration.resource.id,
          strategy,
        },
      );
    }
    const result = await preflight({ declaration, environment, processRunner, projectRoot });
    if (result !== null) return result;
  }
  return null;
}

export { RESOURCE_PREFLIGHTS };
