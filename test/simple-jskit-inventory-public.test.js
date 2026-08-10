import assert from 'node:assert/strict';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  inventoryJskitRuntimeSurfaces,
  parseFastifyRouteInventory,
} from '../src/index/simple-jskit-inventory.js';
import { readBuiltinStackPiece } from '../src/index/stack-catalog.js';
import { resolveTechnologyStackSource } from '../src/index/stack.js';

async function put(root, relative, source) {
  const absolute = path.join(root, ...relative.split('/'));
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, source);
}

async function jskitStack() {
  const [nodejs, jskit] = await Promise.all([
    readBuiltinStackPiece('nodejs'),
    readBuiltinStackPiece('jskit'),
  ]);
  return resolveTechnologyStackSource(`# Stack

## Components

- \`nodejs\` from \`builtin:nodejs\` at \`${nodejs.sourceHash}\`
- \`jskit\` from \`builtin:jskit\` at \`${jskit.sourceHash}\`; requires \`nodejs\`
`);
}

function runtimeHarnesses(stack) {
  return stack.boundaryHarness.filter(({ mechanics }) => (
    mechanics.role === 'primary'
    && mechanics.inventory.strategy === 'jskit-runtime@1'
  ));
}

function workerSuccess(options) {
  const { marker } = JSON.parse(options.input);
  return {
    stdout: Buffer.from(`${marker}{"ok":true}`),
    stderr: Buffer.alloc(0),
  };
}

const SERVER_PROCESS = `import http from 'node:http';
import { writeFile } from 'node:fs/promises';

const port = Number(process.env.PORT);
const host = process.env.HOST;
const server = http.createServer((request, response) => {
  if (request.url === '/api/health') {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"ok":true}');
    return;
  }
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end('<!doctype html><div id="app"></div>');
});
await new Promise((resolve) => server.listen(port, host, resolve));
await writeFile('started-port.txt', String(port));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
`;

const SERVER_REGISTRY = `export async function createServer() {
  return {
    async ready() {},
    printRoutes() {
      return [
        '├── /api/books (GET, HEAD, POST)',
        '│   └── /:bookId (DELETE, GET, HEAD, PATCH)',
        '├── /api/health (GET, HEAD)',
        '└── /api/bootstrap (GET, HEAD)',
      ].join('\\n');
    },
    async close() {},
  };
}
`;

const FAKE_PLAYWRIGHT = `exports.chromium = {
  async launch() {
    return {
      async newPage() {
        return {
          async goto() {},
          async waitForFunction() {},
          async evaluate() { return ['/books', '/books/:bookId', '/:pathMatch(.*)*']; },
        };
      },
      async close() {},
    };
  },
};
`;

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-jskit-inventory-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await put(root, 'package.json', `${JSON.stringify({ name: 'fake-jskit-app', type: 'module' })}\n`);
  await put(root, 'bin/server.js', SERVER_PROCESS);
  await put(root, 'server.js', SERVER_REGISTRY);
  await put(root, 'node_modules/@playwright/test/package.json', `${JSON.stringify({
    name: '@playwright/test',
    version: '1.0.0',
    main: 'index.cjs',
  })}\n`);
  await put(root, 'node_modules/@playwright/test/index.cjs', FAKE_PLAYWRIGHT);
  return root;
}

test('Fastify route tries are reconstructed and automatic HEAD is explicit registry evidence', () => {
  assert.deepEqual(parseFastifyRouteInventory([
    '└── / (GET, HEAD)',
    '    ├── api/books (GET, HEAD, POST)',
    '    │   └── /:bookId (DELETE, GET, HEAD, PATCH)',
    '    └── api/health (GET, HEAD)',
  ].join('\n')), [
    { pathTemplate: '/', methods: ['GET', 'HEAD'] },
    { pathTemplate: '/api/books', methods: ['GET', 'HEAD', 'POST'] },
    {
      pathTemplate: '/api/books/:bookId',
      methods: ['DELETE', 'GET', 'HEAD', 'PATCH'],
    },
    { pathTemplate: '/api/health', methods: ['GET', 'HEAD'] },
  ]);
});

test('an unrecognized Fastify registry shape is an adapter limitation, not candidate invalidity', () => {
  assert.throws(
    () => parseFastifyRouteInventory('GET /api/books'),
    (error) => error.code === 'REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE'
      && error.details.strategy === 'jskit-runtime@1'
      && error.details.registry === 'fastify'
      && error.details.feature === 'route-registry-shape',
  );
});

test('direct JSKIT inventory starts the exact host, reads both registries, and stops it', async (t) => {
  const root = await fixture(t);
  const stack = await jskitStack();
  const inventory = await inventoryJskitRuntimeSurfaces({
    harnesses: runtimeHarnesses(stack),
    projectRoot: root,
    timeoutMs: 10_000,
  });
  assert.equal(inventory.complete, true);
  assert.deepEqual(inventory.surfaces.map(({ kind, identity }) => `${kind} ${identity}`), [
    'browser /:pathMatch(.*)*',
    'browser /books',
    'browser /books/:bookId',
    'http DELETE /api/books/:bookId',
    'http GET /api/books',
    'http GET /api/books/:bookId',
    'http GET /api/bootstrap',
    'http GET /api/health',
    'http PATCH /api/books/:bookId',
    'http POST /api/books',
  ]);
  assert.deepEqual(
    inventory.surfaces.find(({ identity }) => identity === 'GET /api/books').evidence,
    {
      strategy: 'jskit-runtime@1',
      registry: 'fastify',
      implicitMethods: ['HEAD'],
    },
  );
  const port = Number(await readFile(path.join(root, 'started-port.txt'), 'utf8'));
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`, {
    signal: AbortSignal.timeout(500),
  }));
});

test('a JSKIT MySQL migration receives the stack-owned mysql2 dialect without ambient aliases', async (t) => {
  const environmentNames = [
    'DATABASE_URL',
    'DB_CLIENT',
    'DB_HOST',
    'DB_PASSWORD',
    'DB_PORT',
    'DB_USER',
  ];
  const previousEnvironment = Object.fromEntries(environmentNames.map((name) => [
    name,
    Object.hasOwn(process.env, name) ? process.env[name] : undefined,
  ]));
  t.after(() => {
    for (const [name, value] of Object.entries(previousEnvironment)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  Object.assign(process.env, {
    DB_HOST: '127.0.0.1',
    DB_PASSWORD: 'fixture-password',
    DB_PORT: '3306',
    DB_USER: 'fixture-user',
  });
  delete process.env.DB_CLIENT;
  delete process.env.DATABASE_URL;

  const [jskit, mysql] = await Promise.all([
    readBuiltinStackPiece('jskit'),
    readBuiltinStackPiece('jskit-mysql'),
  ]);
  const observed = [];
  const processRunner = async (command, args, options) => {
    if (command === 'npm' && args.join('\0') === 'run\0db:migrate') {
      observed.push(options.env);
      throw new Error('stop after observing migration environment');
    }
    return workerSuccess(options);
  };

  await assert.rejects(
    inventoryJskitRuntimeSurfaces({
      harnesses: runtimeHarnesses(jskit),
      processRunner,
      projectRoot: process.cwd(),
      resourceHarnesses: mysql.boundaryHarness.filter(({ kind }) => kind === 'service'),
    }),
    (error) => error.code === 'REALIZATION_JSKIT_INVENTORY_FAILED',
  );
  assert.equal(observed.length, 1);
  assert.equal(observed[0].DB_CLIENT, 'mysql2');
  assert.equal(Object.hasOwn(observed[0], 'DATABASE_URL'), false);
  assert.match(observed[0].DB_NAME, /^genesis_[0-9a-f]{24}$/u);
});

test('a failed JSKIT lifecycle command retains only bounded redacted process evidence', async (t) => {
  const root = await fixture(t);
  const stack = await jskitStack();
  const harnesses = structuredClone(runtimeHarnesses(stack));
  const source = [
    "const secret = ['never', 'print', 'this'].join('-');",
    "process.stdout.write('stdout-start\\n' + 'x'.repeat(20_000) + '\\nstdout-end\\n');",
    "process.stderr.write('DB_PASSWORD=' + secret + '\\n' + String.fromCharCode(1) + 'schema exploded\\n');",
    'process.exitCode = 19;',
  ].join('\n');
  harnesses[0].mechanics.lifecycle.setup.push({
    argv: ['node', '--eval', source, 'API_TOKEN=argv-never-print-this'],
    environment: { inherit: [], set: {} },
  });
  let failure;
  await assert.rejects(
    inventoryJskitRuntimeSurfaces({
      harnesses,
      projectRoot: root,
      timeoutMs: 10_000,
    }),
    (error) => {
      failure = error;
      return error.code === 'REALIZATION_JSKIT_INVENTORY_FAILED';
    },
  );

  assert.equal(failure.details.status, 19);
  assert.equal(failure.details.signal, null);
  assert.equal(failure.details.overflow, false);
  assert.equal(failure.details.timedOut, false);
  assert.ok(failure.details.observedBytes > 20_000);
  assert.equal(
    failure.details.argv.at(-1),
    'API_TOKEN=<redacted:sensitive-argument>',
  );
  assert.ok(failure.details.transcript.stdout.length <= 16_384);
  assert.match(failure.details.transcript.stdout, /^stdout-start/u);
  assert.match(failure.details.transcript.stdout, /diagnostic output omitted/u);
  assert.match(failure.details.transcript.stdout, /stdout-end\n$/u);
  assert.match(
    failure.details.transcript.stderr,
    /^DB_PASSWORD=<redacted:sensitive-argument>\n schema exploded\n$/u,
  );
  assert.doesNotMatch(JSON.stringify(failure.details), /never-print-this/u);
  assert.doesNotMatch(JSON.stringify(failure.details), /argv-never-print-this/u);
});

test('registry failure still stops the known same-user JSKIT child', async (t) => {
  const root = await fixture(t);
  await put(root, 'server.js', 'throw new Error("registry failed");\n');
  const stack = await jskitStack();
  await assert.rejects(
    inventoryJskitRuntimeSurfaces({
      harnesses: runtimeHarnesses(stack),
      projectRoot: root,
      timeoutMs: 10_000,
    }),
    (error) => error.code === 'REALIZATION_JSKIT_INVENTORY_FAILED',
  );
  const port = Number(await readFile(path.join(root, 'started-port.txt'), 'utf8'));
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`, {
    signal: AbortSignal.timeout(500),
  }));
});

test('readiness failure reports the last supported HTTP status and stops the host', async (t) => {
  const root = await fixture(t);
  await put(root, 'bin/server.js', SERVER_PROCESS.replace(
    "response.writeHead(200, { 'content-type': 'application/json' });",
    "response.writeHead(404, { 'content-type': 'application/json' });",
  ));
  const stack = await jskitStack();
  await assert.rejects(
    inventoryJskitRuntimeSurfaces({
      harnesses: runtimeHarnesses(stack),
      projectRoot: root,
      timeoutMs: 500,
    }),
    (error) => error.code === 'REALIZATION_JSKIT_INVENTORY_FAILED'
      && /readiness-timeout; last HTTP status 404/u.test(error.message)
      && error.details.reason === 'readiness-timeout'
      && error.details.lastProbe?.status === 404,
  );
  const port = Number(await readFile(path.join(root, 'started-port.txt'), 'utf8'));
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`, {
    signal: AbortSignal.timeout(500),
  }));
});

test('readiness failure reports an early host exit status', async (t) => {
  const root = await fixture(t);
  await put(root, 'bin/server.js', 'process.exit(7);\n');
  const stack = await jskitStack();
  await assert.rejects(
    inventoryJskitRuntimeSurfaces({
      harnesses: runtimeHarnesses(stack),
      projectRoot: root,
      timeoutMs: 2_000,
    }),
    (error) => error.code === 'REALIZATION_JSKIT_INVENTORY_FAILED'
      && /host exited with status 7/u.test(error.message)
      && error.details.reason === 'host-exited'
      && error.details.exit?.status === 7,
  );
});

test('a JSKIT server outside the registered Fastify seam is reported as unavailable', async (t) => {
  const root = await fixture(t);
  await put(root, 'server.js', 'export const server = {};\n');
  const stack = await jskitStack();
  await assert.rejects(
    inventoryJskitRuntimeSurfaces({
      harnesses: runtimeHarnesses(stack),
      projectRoot: root,
      timeoutMs: 10_000,
    }),
    (error) => error.code === 'REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE'
      && error.details.strategy === 'jskit-runtime@1'
      && error.details.registry === 'fastify'
      && error.details.feature === 'server-create-server',
  );
  const port = Number(await readFile(path.join(root, 'started-port.txt'), 'utf8'));
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`, {
    signal: AbortSignal.timeout(500),
  }));
});

test('cleanup failure is reported even when inventory already failed', async (t) => {
  const root = await fixture(t);
  await put(root, 'server.js', 'throw new Error("registry failed");\n');
  const stack = await jskitStack();
  const harnesses = structuredClone(runtimeHarnesses(stack));
  harnesses[0].mechanics.lifecycle.cleanup.push({
    argv: ['node', '--eval', 'process.exit(1)'],
    environment: { inherit: [], set: {} },
  });
  await assert.rejects(
    inventoryJskitRuntimeSurfaces({
      harnesses,
      projectRoot: root,
      timeoutMs: 10_000,
    }),
    (error) => (
      error.code === 'REALIZATION_JSKIT_INVENTORY_FAILED'
      && /could not establish cleanup/u.test(error.message)
    ),
  );
});
