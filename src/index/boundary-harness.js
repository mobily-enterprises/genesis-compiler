import { GenesisError } from './errors.js';
import { httpRouteSurfaceIdentity } from './public-surface.js';
import { sha256, stableJson } from './utils.js';

const ADAPTER = /^[a-z][a-z0-9-]*@[1-9][0-9]*$/u;
const ENVIRONMENT_NAME = /^[A-Z][A-Z0-9_]*$/u;
const TOKEN = /\{\{(host|port|baseUrl|workspace|runId|schema)\}\}/gu;
const UNKNOWN_TOKEN = /\{\{[^{}]+\}\}/u;
const INVOCATION_KIND = Object.freeze({
  command: 'command',
  component: 'browser',
  document: 'document',
  library: 'library',
  plugin: 'plugin',
  service: 'http',
});
const INVOCATION_KINDS = new Set([
  'command',
  'library',
  'http',
  'browser',
  'document',
  'plugin',
]);
const SECRET_NAME = /(PASSWORD|PASSWD|SECRET|TOKEN|PRIVATE|CREDENTIAL|API_KEY|ACCESS_KEY)/u;

function object(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function invalid(code, message, details = {}) {
  throw new GenesisError(code, message, details);
}

function exactKeys(value, expected, label, code) {
  if (!object(value)) invalid(code, `${label} must be an object.`);
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (stableJson(actual) !== stableJson(wanted)) {
    invalid(code, `${label} has unexpected or missing fields.`, { actual, expected: wanted });
  }
}

function text(value, label, code, { empty = false, max = 4096 } = {}) {
  if (
    typeof value !== 'string'
    || (!empty && value.length === 0)
    || value.length > max
    || value.includes('\0')
    || value.includes('\r')
    || value.includes('\n')
  ) invalid(code, `${label} must be bounded single-line text.`);
  return value;
}

function tokenText(value, label, code, options = {}) {
  const normalized = text(value, label, code, options);
  if (UNKNOWN_TOKEN.test(normalized.replace(TOKEN, ''))) {
    invalid(code, `${label} contains an unknown Genesis token.`, { value });
  }
  return normalized;
}

function environment(value, label, code) {
  exactKeys(value, ['inherit', 'set'], label, code);
  if (!Array.isArray(value.inherit)) invalid(code, `${label}.inherit must be an array.`);
  const inherit = [...value.inherit];
  if (
    inherit.some((name) => typeof name !== 'string' || !ENVIRONMENT_NAME.test(name))
    || new Set(inherit).size !== inherit.length
    || stableJson(inherit) !== stableJson([...inherit].sort())
  ) invalid(code, `${label}.inherit must contain sorted unique environment names.`);
  if (!object(value.set)) invalid(code, `${label}.set must be an object.`);
  const set = {};
  for (const name of Object.keys(value.set).sort()) {
    if (!ENVIRONMENT_NAME.test(name) || inherit.includes(name)) {
      invalid(code, `${label}.set contains an invalid or inherited name.`, { name });
    }
    if (SECRET_NAME.test(name)) {
      invalid(code, `${label}.set cannot embed a secret-bearing environment value.`, { name });
    }
    set[name] = tokenText(value.set[name], `${label}.set.${name}`, code, { empty: true, max: 512 });
  }
  if (stableJson(Object.keys(value.set)) !== stableJson(Object.keys(value.set).sort())) {
    invalid(code, `${label}.set keys must be sorted.`);
  }
  return { inherit, set };
}

function argv(value, label, code) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 64) {
    invalid(code, `${label} must be a non-empty bounded argv array.`);
  }
  return value.map((entry, index) => tokenText(entry, `${label}[${index}]`, code, { max: 2048 }));
}

function lifecycleCommand(value, label, code) {
  exactKeys(value, ['argv', 'environment', 'idempotent'], label, code);
  if (value.idempotent !== true) {
    invalid(code, `${label} must explicitly be idempotent.`);
  }
  return {
    argv: argv(value.argv, `${label}.argv`, code),
    environment: environment(value.environment, `${label}.environment`, code),
    idempotent: true,
  };
}

function lifecycleCommands(value, label, code) {
  if (!Array.isArray(value) || value.length > 16) {
    invalid(code, `${label} must be a bounded command array.`);
  }
  return value.map((entry, index) => lifecycleCommand(entry, `${label}[${index}]`, code));
}

function mysqlSchemaResource(value, label, code) {
  exactKeys(
    value,
    ['kind', 'id', 'strategy', 'connection', 'schemaName', 'migrate'],
    label,
    code,
  );
  if (value.kind !== 'mysql-schema' || value.strategy !== 'mysql-schema@1') {
    invalid(code, `${label} requires the registered mysql-schema@1 strategy.`);
  }
  const id = text(value.id, `${label}.id`, code, { max: 128 });
  if (!/^[a-z][a-z0-9-]*$/u.test(id)) invalid(code, `${label}.id is invalid.`);
  exactKeys(
    value.connection,
    [
      'hostEnvironment',
      'portEnvironment',
      'databaseEnvironment',
      'userEnvironment',
      'passwordEnvironment',
      'callerDatabaseDisposable',
    ],
    `${label}.connection`,
    code,
  );
  const connection = {};
  for (const name of [
    'hostEnvironment',
    'portEnvironment',
    'databaseEnvironment',
    'userEnvironment',
    'passwordEnvironment',
  ]) {
    if (!ENVIRONMENT_NAME.test(value.connection[name] || '')) {
      invalid(code, `${label}.connection.${name} must name a Stack Environment input.`);
    }
    connection[name] = value.connection[name];
  }
  if (
    new Set(Object.values(connection)).size !== Object.keys(connection).length
    || value.connection.callerDatabaseDisposable !== false
  ) {
    invalid(
      code,
      `${label} must use distinct connection inputs and must not treat the caller database as disposable.`,
    );
  }
  const schemaName = tokenText(value.schemaName, `${label}.schemaName`, code, { max: 128 });
  if (schemaName !== 'genesis_{{runId}}') {
    invalid(code, `${label}.schemaName must use the unique Genesis run token.`);
  }
  const migrate = lifecycleCommand(value.migrate, `${label}.migrate`, code);
  if (migrate.environment.set[connection.databaseEnvironment] !== '{{schema}}') {
    invalid(code, `${label}.migrate must bind the application database input to {{schema}}.`);
  }
  return {
    kind: 'mysql-schema',
    id,
    strategy: 'mysql-schema@1',
    connection: { ...connection, callerDatabaseDisposable: false },
    schemaName,
    migrate,
  };
}

function resources(value, role, code) {
  if (!Array.isArray(value) || value.length > 8) {
    invalid(code, 'Harness resources must be a bounded array.');
  }
  const normalized = value.map((entry, index) => {
    if (entry?.kind === 'mysql-schema') {
      return mysqlSchemaResource(entry, `Harness resource[${index}]`, code);
    }
    invalid(code, 'Harness resource kind is unsupported.', { kind: entry?.kind });
  });
  if (new Set(normalized.map(({ id }) => id)).size !== normalized.length) {
    invalid(code, 'Harness resources repeat an identity.');
  }
  if (role === 'resource' && normalized.length === 0) {
    invalid(code, 'A resource harness must declare at least one exact resource.');
  }
  return normalized;
}

function readiness(value, code) {
  exactKeys(value, ['kind', 'method', 'path', 'statuses', 'intervalMs', 'timeoutMs'], 'Readiness probe', code);
  if (
    value.kind !== 'http'
    || !['GET', 'HEAD'].includes(value.method)
    || typeof value.path !== 'string'
    || !value.path.startsWith('/')
    || value.path.startsWith('//')
    || value.path.includes('\\')
    || value.path.includes('\0')
    || value.path.includes('{{')
    || !Array.isArray(value.statuses)
    || value.statuses.length === 0
    || value.statuses.some((status) => !Number.isSafeInteger(status) || status < 100 || status > 599)
    || new Set(value.statuses).size !== value.statuses.length
    || !Number.isSafeInteger(value.intervalMs)
    || value.intervalMs < 25
    || value.intervalMs > 5_000
    || !Number.isSafeInteger(value.timeoutMs)
    || value.timeoutMs < 100
    || value.timeoutMs > 120_000
  ) invalid(code, 'Readiness probe mechanics are invalid.');
  return structuredClone(value);
}

function start(value, code) {
  if (value === null) return null;
  exactKeys(value, ['argv', 'environment', 'listener', 'readiness'], 'Harness start', code);
  exactKeys(
    value.listener,
    ['host', 'port', 'portEnvironment', 'baseUrl'],
    'Harness listener',
    code,
  );
  if (
    value.listener.host !== '127.0.0.1'
    || value.listener.port !== 'ephemeral'
    || !ENVIRONMENT_NAME.test(value.listener.portEnvironment || '')
    || value.listener.baseUrl !== 'http://{{host}}:{{port}}'
  ) invalid(code, 'Harness listener must use a Genesis-allocated loopback port.');
  const normalizedEnvironment = environment(value.environment, 'Harness start environment', code);
  if (normalizedEnvironment.set[value.listener.portEnvironment] !== '{{port}}') {
    invalid(code, 'Harness start must set its declared port environment to {{port}}.', {
      portEnvironment: value.listener.portEnvironment,
    });
  }
  return {
    argv: argv(value.argv, 'Harness start argv', code),
    environment: normalizedEnvironment,
    listener: structuredClone(value.listener),
    readiness: readiness(value.readiness, code),
  };
}

function lifecycle(value, invocationKinds, role, code) {
  exactKeys(value, ['disposable', 'start', 'setup', 'reset', 'cleanup'], 'Harness lifecycle', code);
  if (value.disposable !== true) invalid(code, 'A boundary harness must use disposable lifecycle state.');
  const normalizedStart = start(value.start, code);
  if (
    role === 'primary'
    && invocationKinds.some((kind) => ['http', 'browser'].includes(kind))
    && normalizedStart === null
  ) {
    invalid(code, 'HTTP and browser harnesses require exact process and readiness mechanics.');
  }
  if (role === 'resource' && normalizedStart !== null) {
    invalid(code, 'A resource harness cannot start the public host process.');
  }
  return {
    disposable: true,
    start: normalizedStart,
    setup: lifecycleCommands(value.setup, 'Harness setup', code),
    reset: lifecycleCommands(value.reset, 'Harness reset', code),
    cleanup: lifecycleCommands(value.cleanup, 'Harness cleanup', code),
  };
}

function inventory(value, code) {
  exactKeys(value, ['strategy', 'nativeSurfaces'], 'Harness inventory', code);
  if (typeof value.strategy !== 'string' || !/^[a-z][a-z0-9-]*@[1-9][0-9]*$/u.test(value.strategy)) {
    invalid(code, 'Harness inventory requires one versioned strategy.');
  }
  if (!Array.isArray(value.nativeSurfaces) || value.nativeSurfaces.length > 64) {
    invalid(code, 'Harness native surfaces must be a bounded array.');
  }
  const nativeSurfaces = value.nativeSurfaces.map((surface) => {
    exactKeys(surface, ['kind', 'identity'], 'Harness native surface', code);
    if (!INVOCATION_KINDS.has(surface.kind)) {
      invalid(code, 'Harness native surface kind is invalid.', { kind: surface.kind });
    }
    const identity = text(surface.identity, 'Harness native surface identity', code);
    if (surface.kind === 'http') {
      const separator = identity.indexOf(' ');
      try {
        if (
          separator < 1
          || httpRouteSurfaceIdentity(
            identity.slice(0, separator),
            identity.slice(separator + 1),
          ) !== identity
        ) throw new TypeError('non-canonical');
      } catch {
        invalid(code, 'Harness HTTP native surface identity must be canonical METHOD /template.', {
          identity,
        });
      }
    }
    return {
      kind: surface.kind,
      identity,
    };
  }).sort((left, right) => (
    left.kind.localeCompare(right.kind) || left.identity.localeCompare(right.identity)
  ));
  const duplicate = nativeSurfaces.find((surface, index) => (
    index > 0
    && surface.kind === nativeSurfaces[index - 1].kind
    && surface.identity === nativeSurfaces[index - 1].identity
  ));
  if (duplicate) invalid(code, 'Harness native surfaces repeat an identity.', duplicate);
  return { strategy: value.strategy, nativeSurfaces };
}

export function normalizeBoundaryHarnessMechanics(value, {
  expectedKind = null,
  code = 'STACK_BOUNDARY_HARNESS_INVALID',
} = {}) {
  exactKeys(
    value,
    [
      'schemaVersion',
      'adapter',
      'role',
      'invocationKinds',
      'lifecycle',
      'resources',
      'inventory',
    ],
    'Boundary harness mechanics',
    code,
  );
  if (value.schemaVersion !== 1 || !ADAPTER.test(value.adapter || '')) {
    invalid(code, 'Boundary harness mechanics require schema version one and a versioned adapter.');
  }
  if (!['primary', 'resource'].includes(value.role)) {
    invalid(code, 'Boundary harness mechanics require a primary or resource role.');
  }
  if (
    !Array.isArray(value.invocationKinds)
    || value.invocationKinds.length !== 1
    || !INVOCATION_KINDS.has(value.invocationKinds[0])
  ) invalid(code, 'Boundary harness mechanics require exactly one invocation kind.');
  const expectedInvocationKinds = expectedKind === null
    ? null
    : expectedKind === 'document'
      ? new Set(['document', 'browser'])
      : new Set([INVOCATION_KIND[expectedKind]]);
  if (expectedInvocationKinds !== null && !expectedInvocationKinds.has(value.invocationKinds[0])) {
    invalid(code, 'Boundary harness mechanics do not match their Markdown boundary kind.', {
      expectedKind,
      expectedInvocationKinds: [...expectedInvocationKinds],
      observed: value.invocationKinds,
    });
  }
  const normalized = {
    schemaVersion: 1,
    adapter: value.adapter,
    role: value.role,
    invocationKinds: [...value.invocationKinds],
    lifecycle: lifecycle(value.lifecycle, value.invocationKinds, value.role, code),
    resources: resources(value.resources, value.role, code),
    inventory: inventory(value.inventory, code),
  };
  return Object.freeze({
    ...normalized,
    mechanicsHash: sha256(stableJson(normalized)),
  });
}

export function parseBoundaryHarnessMechanics(content, options = {}) {
  if (typeof content !== 'string') {
    invalid(options.code || 'STACK_BOUNDARY_HARNESS_INVALID', 'Boundary harness content must be text.');
  }
  const matched = content.match(/^```json genesis-boundary-harness\n([\s\S]+)\n```$/u);
  if (!matched) {
    invalid(
      options.code || 'STACK_BOUNDARY_HARNESS_INVALID',
      'Boundary harness content must be exactly one `json genesis-boundary-harness` fence.',
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(matched[1]);
  } catch (error) {
    invalid(options.code || 'STACK_BOUNDARY_HARNESS_INVALID', 'Boundary harness JSON is malformed.', {
      cause: error.message,
    });
  }
  return normalizeBoundaryHarnessMechanics(parsed, options);
}

export function boundaryHarnessInheritedEnvironment(mechanics) {
  const names = new Set(mechanics.lifecycle.start?.environment.inherit || []);
  for (const phase of ['setup', 'reset', 'cleanup']) {
    for (const command of mechanics.lifecycle[phase]) {
      command.environment.inherit.forEach((name) => names.add(name));
    }
  }
  for (const resource of mechanics.resources) {
    Object.entries(resource.connection)
      .filter(([name]) => name.endsWith('Environment'))
      .forEach(([, name]) => names.add(name));
    resource.migrate.environment.inherit.forEach((name) => names.add(name));
  }
  return Object.freeze([...names].sort());
}

export function declaredStackEnvironmentNames(content) {
  if (typeof content !== 'string') return Object.freeze([]);
  const names = new Set();
  for (const match of content.matchAll(/`([A-Z][A-Z0-9_]*)`/gu)) names.add(match[1]);
  return Object.freeze([...names].sort());
}

export function assertHarnessEnvironmentAuthority(harnesses, environmentContent, {
  code = 'STACK_BOUNDARY_HARNESS_INVALID',
} = {}) {
  const declared = new Set(declaredStackEnvironmentNames(environmentContent));
  for (const harness of harnesses) {
    for (const name of boundaryHarnessInheritedEnvironment(harness.mechanics)) {
      if (!declared.has(name)) {
        invalid(code, 'A boundary harness inherits an undeclared Stack Environment input.', {
          kind: harness.kind,
          component: harness.component,
          name,
        });
      }
    }
  }
  return harnesses;
}

export function composeApplicableBoundaryHarnesses(stack, bindings) {
  const kinds = new Set(bindings.flatMap(({ invocationKinds }) => invocationKinds));
  const applicable = (stack.boundaryHarness || []).flatMap((entry) => {
    const [invocationKind] = entry.mechanics.invocationKinds;
    if (!invocationKind || !kinds.has(invocationKind)) return [];
    return [{ ...entry, invocationKind }];
  });
  const harnesses = [];
  for (const invocationKind of [...kinds].sort()) {
    const entries = applicable.filter((entry) => entry.invocationKind === invocationKind);
    if (entries.length === 0) continue;
    const canonicalEntries = [...entries].sort((left, right) => (
      (left.component || 'project').localeCompare(right.component || 'project')
      || left.mechanics.mechanicsHash.localeCompare(right.mechanics.mechanicsHash)
    ));
    const primaryEntries = canonicalEntries.filter(({ mechanics }) => mechanics.role === 'primary');
    const resourceEntries = canonicalEntries.filter(({ mechanics }) => mechanics.role === 'resource');
    if (primaryEntries.length === 0) {
      throw new GenesisError(
        'STACK_BOUNDARY_HARNESS_INVALID',
        'Applicable resource harnesses have no primary public-host harness.',
        { invocationKind, components: entries.map(({ component }) => component || 'project') },
      );
    }
    const primaryCores = primaryEntries.map(({ mechanics }) => {
      const { mechanicsHash, ...core } = mechanics;
      return core;
    });
    if (primaryCores.some((core) => stableJson(core) !== stableJson(primaryCores[0]))) {
      throw new GenesisError(
        'STACK_BOUNDARY_HARNESS_INVALID',
        'More than one incompatible primary harness applies to one public invocation kind.',
        { invocationKind, components: primaryEntries.map(({ component }) => component || 'project') },
      );
    }
    const primary = structuredClone(primaryCores[0]);
    const compatibleResourceAdapters = {
      'jskit-web@1': new Set(['jskit-mysql@1']),
    }[primary.adapter] || new Set();
    const resourceIds = new Set();
    for (const entry of resourceEntries) {
      if (!compatibleResourceAdapters.has(entry.mechanics.adapter)) {
        throw new GenesisError(
          'STACK_BOUNDARY_HARNESS_INVALID',
          'A resource harness is incompatible with the exact primary adapter.',
          {
            invocationKind,
            primaryAdapter: primary.adapter,
            resourceAdapter: entry.mechanics.adapter,
          },
        );
      }
      for (const resource of entry.mechanics.resources) {
        if (resourceIds.has(resource.id)) {
          throw new GenesisError(
            'STACK_BOUNDARY_HARNESS_INVALID',
            'Applicable resource harnesses repeat a lifecycle resource identity.',
            { invocationKind, resourceId: resource.id },
          );
        }
        resourceIds.add(resource.id);
        primary.resources.push(structuredClone(resource));
      }
      for (const phase of ['setup', 'reset', 'cleanup']) {
        primary.lifecycle[phase].push(...structuredClone(entry.mechanics.lifecycle[phase]));
      }
    }
    primary.resources.sort((left, right) => left.id.localeCompare(right.id));
    for (const phase of ['setup', 'reset', 'cleanup']) {
      primary.lifecycle[phase].sort((left, right) => stableJson(left).localeCompare(stableJson(right)));
    }
    const mechanics = normalizeBoundaryHarnessMechanics(primary, {
      code: 'STACK_BOUNDARY_HARNESS_INVALID',
    });
    const { mechanicsHash, ...contentValue } = mechanics;
    const content = `\`\`\`json genesis-boundary-harness\n${JSON.stringify(contentValue, null, 2)}\n\`\`\``;
    harnesses.push({
      id: `harness/composed/${invocationKind}/0001`,
      invocationKinds: [invocationKind],
      content,
      contentHash: sha256(content),
    });
  }
  return harnesses;
}

export function stackNativeBoundariesFromHarnesses(harnesses, stackHash) {
  const unique = new Map();
  for (const harness of harnesses) {
    const mechanics = harness.mechanics || parseBoundaryHarnessMechanics(harness.content);
    for (const surface of mechanics.inventory.nativeSurfaces) {
      const key = `${surface.kind}\0${surface.identity}`;
      if (!unique.has(key)) unique.set(key, { surface, hashes: [] });
      unique.get(key).hashes.push(harness.contentHash);
    }
  }
  return Object.freeze([...unique.values()].map(({ surface, hashes }, index) => Object.freeze({
    id: `stack-native.${surface.kind}.${String(index + 1).padStart(4, '0')}`,
    surfaceKind: surface.kind,
    identity: surface.identity,
    stackHash,
    contentHash: sha256(stableJson([...new Set(hashes)].sort())),
  })));
}

export const BOUNDARY_HARNESS_SCHEMA_VERSION = 1;
