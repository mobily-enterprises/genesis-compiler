import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { GenesisError } from './errors.js';
import { assertJskitGeneratedProjections } from './jskit-substrate.js';
import { boundedDiagnosticOutput, runProcess } from './process.js';
import {
  httpRouteSurfaceIdentity,
  normalizeHttpRouteMethod,
  normalizeHttpRoutePathTemplate,
} from './public-surface.js';
import {
  redactSensitiveArgv,
  redactSensitiveCommandText,
} from './sensitive-argv.js';
import { compareText, stableJson } from './utils.js';

const MAX_OUTPUT_BYTES = 1024 * 1024;
const WORKER_MARKER = '\nGENESIS_JSKIT_INVENTORY=';
const TOKEN = /\{\{(host|port|baseUrl|workspace|runId|schema)\}\}/gu;
const BASE_ENVIRONMENT_NAMES = Object.freeze([
  'HOME',
  'LANG',
  'LC_ALL',
  'NODE_OPTIONS',
  'PATH',
  'TMPDIR',
]);

const SERVER_REGISTRY_WORKER = String.raw`
import { pathToFileURL } from 'node:url';

function unsupported(message, feature) {
  const error = new Error(message);
  error.inventoryFeature = feature;
  throw error;
}

let source = '';
for await (const chunk of process.stdin) source += chunk;
const input = JSON.parse(source);
let app;
try {
  const server = await import(pathToFileURL(input.serverPath).href);
  if (typeof server.createServer !== 'function') {
    unsupported('JSKIT server.js does not expose the registered createServer() seam.', 'server-create-server');
  }
  app = await server.createServer();
  if (!app || typeof app.ready !== 'function' || typeof app.printRoutes !== 'function') {
    unsupported('JSKIT createServer() does not expose the registered Fastify inventory seam.', 'fastify-registry');
  }
  await app.ready();
  const routes = app.printRoutes({ commonPrefix: false });
  process.stdout.write(input.marker + JSON.stringify({ ok: true, routes }));
} catch (error) {
  process.stdout.write(input.marker + JSON.stringify({
    ok: false,
    error: error?.message || String(error),
    feature: error?.inventoryFeature || null,
  }));
  process.exitCode = 1;
} finally {
  await app?.close?.();
}
`;

const BROWSER_REGISTRY_WORKER = String.raw`
import { createRequire } from 'node:module';

let source = '';
for await (const chunk of process.stdin) source += chunk;
const input = JSON.parse(source);
const require = createRequire(input.packagePath);
let browser;
try {
  const { chromium } = require('@playwright/test');
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(input.baseUrl, {
    waitUntil: 'domcontentloaded',
    timeout: input.timeoutMs,
  });
  await page.waitForFunction(() => {
    const root = document.querySelector('#app');
    return typeof root?.__vue_app__?.config?.globalProperties?.$router?.getRoutes === 'function';
  }, null, { timeout: input.timeoutMs });
  const routes = await page.evaluate(() => {
    const router = document.querySelector('#app').__vue_app__.config.globalProperties.$router;
    return router.getRoutes().map((route) => route.path);
  });
  if (!Array.isArray(routes) || routes.some((route) => typeof route !== 'string')) {
    throw new Error('Vue Router returned a malformed route registry.');
  }
  process.stdout.write(input.marker + JSON.stringify({ ok: true, routes }));
} catch (error) {
  process.stdout.write(input.marker + JSON.stringify({
    ok: false,
    error: error?.message || String(error),
  }));
  process.exitCode = 1;
} finally {
  await browser?.close?.();
}
`;

const MYSQL_SCHEMA_WORKER = String.raw`
import { createRequire } from 'node:module';

let source = '';
for await (const chunk of process.stdin) source += chunk;
const input = JSON.parse(source);
const require = createRequire(input.packagePath);
let connection;
try {
  const mysql = require('mysql2/promise');
  connection = await mysql.createConnection({
    host: process.env[input.connection.hostEnvironment],
    port: Number(process.env[input.connection.portEnvironment]),
    user: process.env[input.connection.userEnvironment],
    password: process.env[input.connection.passwordEnvironment],
  });
  if (input.operation === 'drop' || input.operation === 'reset') {
    await connection.query('DROP DATABASE IF EXISTS ??', [input.schema]);
  }
  if (input.operation === 'create' || input.operation === 'reset') {
    await connection.query('CREATE DATABASE ??', [input.schema]);
  }
  process.stdout.write(input.marker + JSON.stringify({ ok: true }));
} catch (error) {
  process.stdout.write(input.marker + JSON.stringify({
    ok: false,
    error: error?.message || String(error),
  }));
  process.exitCode = 1;
} finally {
  await connection?.end?.();
}
`;

function fail(message, details = undefined) {
  throw new GenesisError('REALIZATION_JSKIT_INVENTORY_FAILED', message, details);
}

function unavailable(message, details = undefined) {
  throw new GenesisError('REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE', message, {
    strategy: 'jskit-runtime@1',
    ...details,
  });
}

function baseEnvironment() {
  return Object.fromEntries(BASE_ENVIRONMENT_NAMES
    .filter((name) => Object.hasOwn(process.env, name))
    .map((name) => [name, process.env[name]]));
}

function substitute(value, tokens, label) {
  return value.replace(TOKEN, (match, name) => {
    if (!Object.hasOwn(tokens, name) || tokens[name] === undefined) {
      fail(`${label} references an unavailable lifecycle token.`, { token: name });
    }
    return String(tokens[name]);
  });
}

function lifecycleEnvironment(authority, tokens) {
  const environment = baseEnvironment();
  for (const name of authority.inherit) {
    if (Object.hasOwn(process.env, name)) environment[name] = process.env[name];
  }
  for (const [name, value] of Object.entries(authority.set)) {
    environment[name] = substitute(value, tokens, `Environment ${name}`);
  }
  return environment;
}

function lifecycleArgv(argv, tokens) {
  return argv.map((entry) => substitute(entry, tokens, 'Lifecycle argv'));
}

function safeLifecycleDiagnosticText(value) {
  if (typeof value !== 'string' && !Buffer.isBuffer(value)) return null;
  const source = Buffer.isBuffer(value) ? value.toString('utf8') : value;
  const sanitized = redactSensitiveCommandText(source)
    .replace(/\r\n?/gu, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/gu, ' ');
  return boundedDiagnosticOutput(Buffer.from(sanitized, 'utf8'));
}

function lifecycleFailureDetails(error, command) {
  const source = error?.details && typeof error.details === 'object'
    ? error.details
    : {};
  const argv = redactSensitiveArgv(command.argv.map((entry) => (
    safeLifecycleDiagnosticText(entry) ?? entry
  )));
  const cause = safeLifecycleDiagnosticText(error?.message || String(error));
  const details = { argv, cause };
  if (source.status === null || Number.isInteger(source.status)) {
    details.status = source.status;
  }
  if (
    source.signal === null
    || (typeof source.signal === 'string' && /^[A-Z0-9_-]{1,80}$/u.test(source.signal))
  ) details.signal = source.signal;
  for (const name of ['overflow', 'timedOut']) {
    if (typeof source[name] === 'boolean') details[name] = source[name];
  }
  if (Number.isSafeInteger(source.observedBytes) && source.observedBytes >= 0) {
    details.observedBytes = source.observedBytes;
  }
  const transcript = {};
  for (const name of ['stdout', 'stderr']) {
    const output = safeLifecycleDiagnosticText(
      source[name] ?? source.transcript?.[name],
    );
    if (output !== null) transcript[name] = output;
  }
  if (Object.keys(transcript).length > 0) details.transcript = transcript;
  return details;
}

async function allocateLoopbackPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

async function runWorker({
  environment,
  input,
  nodeExecutable,
  processRunner,
  projectRoot,
  registry = null,
  timeoutMs,
  worker,
}) {
  let result;
  try {
    result = await processRunner(nodeExecutable, [
      '--input-type=module',
      '--eval',
      worker,
    ], {
      cwd: projectRoot,
      env: environment,
      input: stableJson({ ...input, marker: WORKER_MARKER }),
      timeout: timeoutMs,
      maxBytes: MAX_OUTPUT_BYTES,
      code: 'REALIZATION_JSKIT_INVENTORY_FAILED',
    });
  } catch (error) {
    const output = error?.details?.stdout || '';
    const offset = output.lastIndexOf(WORKER_MARKER);
    let decoded = null;
    try {
      decoded = offset < 0 ? null : JSON.parse(output.slice(offset + WORKER_MARKER.length));
    } catch { /* retain the supported-worker failure below */ }
    if (registry && typeof decoded?.feature === 'string' && decoded.feature) {
      unavailable('The JSKIT runtime uses a valid topology outside this inventory adapter.', {
        registry,
        feature: decoded.feature,
      });
    }
    fail('A JSKIT registry worker failed.', { cause: error?.message || String(error) });
  }
  const output = result.stdout.toString('utf8');
  const offset = output.lastIndexOf(WORKER_MARKER);
  let decoded;
  try {
    decoded = offset < 0 ? null : JSON.parse(output.slice(offset + WORKER_MARKER.length));
  } catch {
    decoded = null;
  }
  if (!decoded || decoded.ok !== true) {
    fail('A JSKIT registry worker returned no complete inventory.', {
      error: decoded?.error || null,
    });
  }
  return decoded;
}

function joinedRoute(parent, segment) {
  if (!parent) return segment;
  if (parent === '/') return segment.startsWith('/') ? segment : `/${segment}`;
  if (segment.startsWith('/')) return `${parent}${segment}`;
  return `${parent}/${segment}`;
}

/** Parses Fastify's deterministic commonPrefix:false route trie. */
export function parseFastifyRouteInventory(value) {
  if (typeof value !== 'string' || !value.trim()) {
    unavailable('Fastify returned no exhaustively enumerable route registry.', {
      registry: 'fastify',
      feature: 'empty-route-registry',
    });
  }
  const ancestors = [];
  const routes = [];
  for (const rawLine of value.trimEnd().split('\n')) {
    const matched = /^(?<indent>(?:(?:│   |    ))*)(?:├── |└── )(?<entry>.+)$/u.exec(rawLine);
    if (!matched) {
      unavailable('Fastify returned a route-registry shape outside this inventory adapter.', {
        registry: 'fastify',
        feature: 'route-registry-shape',
        line: rawLine,
      });
    }
    const depth = matched.groups.indent.length / 4;
    const route = /^(?<segment>.+?) \((?<methods>[A-Z]+(?:, [A-Z]+)*)\)$/u.exec(
      matched.groups.entry,
    );
    const segment = route?.groups.segment || matched.groups.entry;
    const fullPath = joinedRoute(depth === 0 ? '' : ancestors[depth - 1], segment);
    ancestors.splice(depth);
    ancestors[depth] = fullPath;
    if (!route) continue;
    let pathTemplate;
    try {
      pathTemplate = normalizeHttpRoutePathTemplate(fullPath);
    } catch {
      unavailable('Fastify exposed route mechanics outside this inventory adapter.', {
        registry: 'fastify',
        feature: 'route-template',
        path: fullPath,
      });
    }
    const methods = route.groups.methods.split(', ').map((method) => {
      try {
        return normalizeHttpRouteMethod(method);
      } catch {
        unavailable('Fastify exposed an HTTP method outside this inventory adapter.', {
          registry: 'fastify',
          feature: 'http-method',
          method,
          path: pathTemplate,
        });
      }
    });
    routes.push({ pathTemplate, methods });
  }
  return routes;
}

function httpSurfaces(routes) {
  const byIdentity = new Map();
  for (const route of routes) {
    const methods = new Set(route.methods);
    for (const method of methods) {
      if (method === 'HEAD' && methods.has('GET')) continue;
      const identity = httpRouteSurfaceIdentity(method, route.pathTemplate);
      byIdentity.set(identity, {
        kind: 'http',
        identity,
        reachable: true,
        evidence: {
          strategy: 'jskit-runtime@1',
          registry: 'fastify',
          ...(method === 'GET' && methods.has('HEAD') ? { implicitMethods: ['HEAD'] } : {}),
        },
      });
    }
  }
  return [...byIdentity.values()];
}

function browserSurfaces(routes) {
  const unique = [...new Set(routes)].sort(compareText);
  if (unique.some((route) => (
    typeof route !== 'string'
    || !route
    || route !== route.trim()
    || /[\u0000-\u001f\u007f]/u.test(route)
  ))) fail('Vue Router exposed a malformed public route.');
  return unique.map((identity) => ({
    kind: 'browser',
    identity,
    reachable: true,
    evidence: { strategy: 'jskit-runtime@1', registry: 'vue-router' },
  }));
}

function exactStartHarness(harnesses) {
  if (!Array.isArray(harnesses) || harnesses.length === 0) {
    unavailable('JSKIT inventory requires one registered primary harness.', {
      feature: 'primary-harness',
    });
  }
  const starts = new Map();
  for (const harness of harnesses) {
    const mechanics = harness?.mechanics;
    if (
      mechanics?.role !== 'primary'
      || mechanics.adapter !== 'jskit-web@1'
      || mechanics.inventory.strategy !== 'jskit-runtime@1'
      || mechanics.lifecycle.start === null
    ) unavailable('A selected harness is outside the registered JSKIT runtime adapter.', {
      feature: 'primary-harness',
    });
    starts.set(stableJson(mechanics.lifecycle.start), mechanics.lifecycle.start);
  }
  if (starts.size !== 1) {
    unavailable('Selected JSKIT harnesses do not expose one inventory lifecycle.', {
      feature: 'host-lifecycle',
    });
  }
  return [...starts.values()][0];
}

function uniqueLifecycleCommands(harnesses, phase) {
  const commands = new Map();
  for (const harness of harnesses) {
    for (const command of harness.mechanics.lifecycle[phase]) {
      commands.set(stableJson(command), command);
    }
  }
  return [...commands.values()];
}

function uniqueResources(resourceHarnesses) {
  const resources = new Map();
  for (const harness of resourceHarnesses || []) {
    if (harness?.mechanics?.role !== 'resource') {
      fail('JSKIT resource lifecycle contains a non-resource harness.');
    }
    for (const resource of harness.mechanics.resources) {
      if (resource.strategy !== 'mysql-schema@1') {
        unavailable('JSKIT inventory has no direct adapter for a selected resource.', {
          resourceStrategy: resource.strategy,
          feature: 'resource-strategy',
        });
      }
      resources.set(`${resource.strategy}\0${resource.id}`, resource);
    }
  }
  return [...resources.values()];
}

function requiredResourceEnvironment(resource) {
  const names = [
    resource.connection.hostEnvironment,
    resource.connection.portEnvironment,
    resource.connection.userEnvironment,
    resource.connection.passwordEnvironment,
  ];
  const missing = names.filter((name) => !Object.hasOwn(process.env, name));
  if (missing.length > 0) {
    unavailable('JSKIT inventory lacks required resource environment inputs.', {
      feature: 'resource-environment',
      missing: missing.sort(),
    });
  }
  return Object.fromEntries(names.map((name) => [name, process.env[name]]));
}

async function runLifecycleCommand({
  command,
  nodeExecutable,
  processRunner,
  projectRoot,
  timeoutMs,
  tokens,
}) {
  const argv = lifecycleArgv(command.argv, tokens);
  const executable = argv[0] === 'node' ? nodeExecutable : argv[0];
  try {
    await processRunner(executable, argv.slice(1), {
      cwd: projectRoot,
      env: lifecycleEnvironment(command.environment, tokens),
      timeout: timeoutMs,
      maxBytes: MAX_OUTPUT_BYTES,
      code: 'REALIZATION_JSKIT_INVENTORY_FAILED',
    });
  } catch (error) {
    fail('A JSKIT lifecycle command failed.', lifecycleFailureDetails(error, command));
  }
}

async function mysqlSchemaOperation({
  environment,
  nodeExecutable,
  operation,
  processRunner,
  projectRoot,
  resource,
  schema,
  timeoutMs,
}) {
  await runWorker({
    environment,
    input: {
      operation,
      schema,
      connection: resource.connection,
      packagePath: path.join(projectRoot, 'package.json'),
    },
    nodeExecutable,
    processRunner,
    projectRoot,
    timeoutMs,
    worker: MYSQL_SCHEMA_WORKER,
  });
}

async function startHost({
  environment,
  nodeExecutable,
  projectRoot,
  spawnProcess,
  start,
  timeoutMs,
  tokens,
}) {
  const argv = lifecycleArgv(start.argv, tokens);
  const executable = argv[0] === 'node' ? nodeExecutable : argv[0];
  const stdout = [];
  const stderr = [];
  let outputBytes = 0;
  let overflow = false;
  const child = spawnProcess(executable, argv.slice(1), {
    cwd: projectRoot,
    env: environment,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const collect = (target) => (chunk) => {
    outputBytes += chunk.length;
    if (outputBytes <= MAX_OUTPUT_BYTES) target.push(chunk);
    else overflow = true;
  };
  child.stdout?.on('data', collect(stdout));
  child.stderr?.on('data', collect(stderr));
  let settled = false;
  const exited = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (status, signal) => {
      settled = true;
      resolve({ status, signal });
    });
  });
  const host = {
    child,
    exited,
    get settled() { return settled; },
    transcript() {
      return {
        stdout: Buffer.concat(stdout).toString('utf8').slice(-16_384),
        stderr: Buffer.concat(stderr).toString('utf8').slice(-16_384),
        overflow,
      };
    },
  };
  const deadline = Date.now() + Math.min(timeoutMs, start.readiness.timeoutMs);
  let lastProbe = null;
  while (Date.now() < deadline && !host.settled && !overflow) {
    try {
      const response = await fetch(new URL(start.readiness.path, tokens.baseUrl), {
        method: start.readiness.method,
        redirect: 'manual',
        signal: AbortSignal.timeout(Math.max(100, start.readiness.intervalMs)),
      });
      lastProbe = { kind: 'status', status: response.status };
      await response.body?.cancel().catch(() => {});
      if (start.readiness.statuses.includes(response.status)) return host;
    } catch (error) {
      lastProbe = {
        kind: 'error',
        name: typeof error?.name === 'string' ? error.name.slice(0, 80) : 'Error',
        ...(typeof error?.code === 'string' && /^[A-Z0-9_]+$/u.test(error.code)
          ? { code: error.code.slice(0, 80) }
          : {}),
      };
    }
    await delay(start.readiness.intervalMs);
  }
  const reason = overflow
    ? 'output-overflow'
    : host.settled
      ? 'host-exited'
      : 'readiness-timeout';
  const exit = host.settled ? await host.exited : null;
  await stopHost(host);
  const observation = exit
    ? `host exited with status ${String(exit.status)}${exit.signal ? ` and signal ${exit.signal}` : ''}`
    : lastProbe?.kind === 'status'
      ? `${reason}; last HTTP status ${String(lastProbe.status)}`
      : lastProbe?.kind === 'error'
        ? `${reason}; last probe error ${lastProbe.name}${lastProbe.code ? ` (${lastProbe.code})` : ''}`
        : reason;
  fail(`The JSKIT host did not satisfy its registered readiness probe (${observation}).`, {
    readiness: start.readiness,
    transcript: host.transcript(),
    reason,
    lastProbe,
    exit,
  });
}

async function stopHost(host) {
  if (!host || host.settled) return;
  host.child.kill('SIGTERM');
  const stopped = await Promise.race([
    host.exited.then(() => true),
    delay(2_000).then(() => false),
  ]);
  if (!stopped) {
    host.child.kill('SIGKILL');
    await host.exited;
  }
}

/**
 * Direct, same-user JSKIT inventory. It starts only the stack-declared host,
 * reads Fastify and Vue Router registries, and tears down known lifecycle state
 * in finally. It deliberately has no sandbox, guardian, cgroup, or receipts.
 */
export async function inventoryJskitRuntimeSurfaces({
  harnesses,
  nodeExecutable = process.execPath,
  processRunner = runProcess,
  projectRoot,
  resourceHarnesses = [],
  spawnProcess = spawn,
  timeoutMs = 30_000,
} = {}) {
  if (typeof projectRoot !== 'string' || !projectRoot) {
    throw new TypeError('JSKIT runtime inventory requires projectRoot.');
  }
  const root = path.resolve(projectRoot);
  // Stack Prepare/Verify runs before public inventory. Validate generated
  // projections here, after their native producer has had a chance to run,
  // rather than during the earlier source/substrate transition.
  await assertJskitGeneratedProjections({ projectRoot: root });
  const start = exactStartHarness(harnesses);
  const resources = uniqueResources(resourceHarnesses);
  const runId = randomBytes(12).toString('hex');
  const prepared = [];
  let host = null;
  try {
    for (const resource of resources) {
      const schema = resource.schemaName.replace('{{runId}}', runId);
      const environment = { ...baseEnvironment(), ...requiredResourceEnvironment(resource) };
      await mysqlSchemaOperation({
        environment,
        nodeExecutable,
        operation: 'create',
        processRunner,
        projectRoot: root,
        resource,
        schema,
        timeoutMs,
      });
      prepared.push({ resource, schema, environment });
      await runLifecycleCommand({
        command: resource.migrate,
        nodeExecutable,
        processRunner,
        projectRoot: root,
        timeoutMs,
        tokens: { runId, schema, workspace: root },
      });
    }
    for (const command of uniqueLifecycleCommands(harnesses, 'setup')) {
      await runLifecycleCommand({
        command,
        nodeExecutable,
        processRunner,
        projectRoot: root,
        timeoutMs,
        tokens: { runId, workspace: root },
      });
    }
    const launch = async () => {
      const port = await allocateLoopbackPort();
      const tokens = {
        host: '127.0.0.1',
        port,
        baseUrl: `http://127.0.0.1:${port}`,
        workspace: root,
        runId,
        schema: prepared[0]?.schema,
      };
      const environment = lifecycleEnvironment(start.environment, tokens);
      for (const { resource, schema } of prepared) {
        Object.assign(environment, requiredResourceEnvironment(resource));
        environment[resource.connection.databaseEnvironment] = schema;
      }
      const launched = await startHost({
        environment,
        nodeExecutable,
        projectRoot: root,
        spawnProcess,
        start,
        timeoutMs,
        tokens,
      });
      return { environment, host: launched, tokens };
    };
    const live = await launch();
    host = live.host;
    const [server, browser] = await Promise.all([
      runWorker({
        environment: live.environment,
        input: { serverPath: path.join(root, 'server.js') },
        nodeExecutable,
        processRunner,
        projectRoot: root,
        registry: 'fastify',
        timeoutMs,
        worker: SERVER_REGISTRY_WORKER,
      }),
      runWorker({
        environment: baseEnvironment(),
        input: {
          baseUrl: live.tokens.baseUrl,
          packagePath: path.join(root, 'package.json'),
          timeoutMs,
        },
        nodeExecutable,
        processRunner,
        projectRoot: root,
        registry: 'vue-router',
        timeoutMs,
        worker: BROWSER_REGISTRY_WORKER,
      }),
    ]);
    if (typeof server.routes !== 'string' || !Array.isArray(browser.routes)) {
      fail('JSKIT registry workers returned malformed inventories.');
    }
    const surfaces = [
      ...browserSurfaces(browser.routes),
      ...httpSurfaces(parseFastifyRouteInventory(server.routes)),
    ].sort((left, right) => (
      compareText(left.kind, right.kind) || compareText(left.identity, right.identity)
    ));
    const result = Object.freeze({
      schemaVersion: 1,
      strategy: 'jskit-runtime@1',
      complete: true,
      surfaces: Object.freeze(surfaces.map(Object.freeze)),
    });
    return result;
  } finally {
    let cleanupError = null;
    await stopHost(host).catch((error) => { cleanupError ||= error; });
    for (const command of [...uniqueLifecycleCommands(harnesses || [], 'cleanup')].reverse()) {
      await runLifecycleCommand({
        command,
        nodeExecutable,
        processRunner,
        projectRoot: root,
        timeoutMs,
        tokens: { runId, workspace: root },
      }).catch((error) => { cleanupError ||= error; });
    }
    for (const { resource, schema, environment } of [...prepared].reverse()) {
      await mysqlSchemaOperation({
        environment,
        nodeExecutable,
        operation: 'drop',
        processRunner,
        projectRoot: root,
        resource,
        schema,
        timeoutMs,
      }).catch((error) => { cleanupError ||= error; });
    }
    if (cleanupError) {
      fail('JSKIT inventory could not establish cleanup of its live attempt.', {
        cause: cleanupError?.message || String(cleanupError),
      });
    }
  }
}
