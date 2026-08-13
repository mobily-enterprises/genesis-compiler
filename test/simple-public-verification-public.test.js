import assert from 'node:assert/strict';
import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { buildOwnershipManifest } from '../src/index/ownership.js';
import { readBuiltinStackPiece } from '../src/index/stack-catalog.js';
import { resolveTechnologyStackSource } from '../src/index/stack.js';
import {
  comparePublicSurfaceInventory,
  inventoryNodePackageSurfaces,
  verifyRealizationPublicContracts,
  verifyRealizationPublicStructure,
} from '../src/index/simple-public-verification.js';

async function put(root, relative, source, mode = null) {
  const absolute = path.join(root, ...relative.split('/'));
  await mkdir(path.dirname(absolute), { recursive: true });
  await writeFile(absolute, source);
  if (mode !== null) await chmod(absolute, mode);
}

async function project(t, files) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis-public-verification-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [relative, value] of Object.entries(files)) {
    await put(root, relative, typeof value === 'string' ? value : value.source, value.mode ?? null);
  }
  return root;
}

async function stackFor(...ids) {
  const pieces = await Promise.all(ids.map((id) => readBuiltinStackPiece(id)));
  const lines = pieces.map((piece) => (
    `- \`${piece.id}\` from \`builtin:${piece.id}\` at \`${piece.sourceHash}\`${
      piece.requires.length > 0
        ? `; requires ${piece.requires.map((id) => `\`${id}\``).join(', ')}`
        : ''
    }`
  ));
  return resolveTechnologyStackSource(`# Stack

## Components

${lines.join('\n')}
`);
}

function surface(kind, identity, provideId) {
  return { kind, identity, provideIds: [provideId] };
}

function module(programPath, surfaces) {
  return { programPath, surfaces };
}

const COMMAND_PROGRAM = `# Greeting command

## Boundary

\`command\`

## Uses

- Nothing outside this file.

## Provides

### \`greet\`

#### Parameters

No parameters.

#### What it does

It prints a greeting.

#### Returns

No direct value.
`;

const WAVE_PROGRAM = COMMAND_PROGRAM
  .replace('# Greeting command', '# Wave command')
  .replace('### `greet`', '### `wave`');

const PAGE_PROGRAM = `# Books page

## Boundary

\`component\`

## Uses

- Nothing outside this file.

## Provides

### \`BooksPage\`

The browser opens \`/books\` to view books.
`;

const DEFAULT_PAGE_PROGRAM = PAGE_PROGRAM.replace(
  'The browser opens `/books` to view books.',
  `The browser opens \`/books\` to view books.

It is a [standard list page](default:page.list@1) for [Book].`,
);

test('Node inventory exhaustively enumerates package commands and named exports', async (t) => {
  const root = await project(t, {
    'package.json': `${JSON.stringify({
      name: '@example/tools',
      type: 'module',
      bin: { greet: './bin/greet.mjs' },
      exports: {
        '.': './src/index.mjs',
        './format': { types: './src/format.d.ts', import: './src/format.mjs' },
      },
    }, null, 2)}\n`,
    'bin/greet.mjs': { source: '#!/usr/bin/env node\nconsole.log("hello");\n', mode: 0o755 },
    'src/index.mjs': 'export const greetText = "hello";\n',
    'src/format.mjs': 'export default (value) => String(value);\nexport const version = 1;\n',
  });

  const inventory = await inventoryNodePackageSurfaces({ projectRoot: root });
  assert.equal(inventory.complete, true);
  assert.deepEqual(inventory.surfaces.map(({ kind, identity }) => `${kind} ${identity}`), [
    'command greet',
    'package-export @example/tools#greetText',
    'package-export @example/tools/format#default',
    'package-export @example/tools/format#version',
  ]);
  assert.equal(Object.isFrozen(inventory), true);
  assert.equal(Object.isFrozen(inventory.surfaces[0]), true);
});

test('Node command structure requires a single-token exact bin key and never treats scripts as surfaces', async (t) => {
  const root = await project(t, {
    'package.json': `${JSON.stringify({
      name: 'fixture-package',
      type: 'module',
      scripts: { start: 'node index.js' },
    }, null, 2)}\n`,
    'index.js': 'console.log("Hello from Genesis!");\n',
  });
  const stack = await stackFor('nodejs');
  const unsupported = {
    modules: [module('genesis/greeting.md', [
      surface('command', 'npm start', '@/greeting.md#npm-start'),
    ])],
  };

  await assert.rejects(
    verifyRealizationPublicStructure({ projectRoot: root, stack, manifest: unsupported }),
    (error) => error.code === 'REALIZATION_PUBLIC_CONTRACT_FAILED'
      && /npm start/u.test(error.message)
      && /single-token/u.test(error.message)
      && /scripts entries do not register/u.test(error.message),
  );

  const manifest = {
    modules: [{
      ...module('genesis/greeting.md', [
        surface('command', 'greet', '@/greeting.md#greet'),
      ]),
      primary: 'index.js',
      auxiliaries: ['package.json'],
    }],
  };
  await assert.rejects(
    verifyRealizationPublicStructure({ projectRoot: root, stack, manifest }),
    (error) => error.code === 'REALIZATION_PUBLIC_CONTRACT_FAILED'
      && /greet/u.test(error.message)
      && /package\.json#bin/u.test(error.message)
      && /scripts entries do not register/u.test(error.message),
  );

  await put(root, 'package.json', `${JSON.stringify({
    name: 'fixture-package',
    type: 'module',
    bin: { greet: './index.js' },
    scripts: { start: 'node index.js' },
  }, null, 2)}\n`);
  assert.deepEqual(
    await verifyRealizationPublicStructure({ projectRoot: root, stack, manifest }),
    {
      schemaVersion: 1,
      status: 'passed',
      commands: [{
        identity: 'greet',
        owner: 'genesis/greeting.md',
        path: 'index.js',
      }],
    },
  );

  await put(root, 'package.json', `${JSON.stringify({
    name: 'fixture-package',
    type: 'module',
    bin: { greet: './other.js' },
  }, null, 2)}\n`);
  await put(root, 'other.js', 'console.log("wrong owner");\n');
  await assert.rejects(
    verifyRealizationPublicStructure({ projectRoot: root, stack, manifest }),
    (error) => error.code === 'REALIZATION_PUBLIC_CONTRACT_FAILED'
      && error.details.identity === 'greet'
      && error.details.path === 'other.js'
      && /not owned/u.test(error.message),
  );
});

test('Node inventory reports valid export patterns as unsupported adapter coverage', async (t) => {
  const root = await project(t, {
    'package.json': `${JSON.stringify({
      name: 'wildcard-package',
      type: 'module',
      exports: { './*': './src/*.mjs' },
    })}\n`,
  });
  await assert.rejects(
    inventoryNodePackageSurfaces({ projectRoot: root }),
    (error) => error.code === 'REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE'
      && error.details.strategy === 'node-package@1'
      && error.details.feature === 'export-pattern',
  );
});

test('Node inventory reports export arrays and require-only conditions as unsupported', async (t) => {
  for (const [name, exports, feature] of [
    ['array-package', ['./src/index.mjs'], 'export-target-array'],
    ['require-package', { require: './src/index.cjs' }, 'conditional-export'],
  ]) {
    const root = await project(t, {
      'package.json': `${JSON.stringify({ name, exports })}\n`,
    });
    await assert.rejects(
      inventoryNodePackageSurfaces({ projectRoot: root }),
      (error) => error.code === 'REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE'
        && error.details.strategy === 'node-package@1'
        && error.details.feature === feature,
    );
  }
});

test('surface comparison requires one owner, every expected surface, and no unrequested surface', () => {
  const manifest = {
    modules: [module('genesis/page.md', [
      surface('document', '/books', '@/page.md#bookspage'),
    ])],
  };
  const inventory = {
    strategy: 'fixture-runtime@1',
    complete: true,
    surfaces: [
      { kind: 'browser', identity: '/books', reachable: true },
      { kind: 'browser', identity: '/:pathMatch(.*)*', reachable: true },
    ],
  };
  const result = comparePublicSurfaceInventory({
    manifest,
    inventories: [inventory],
    stackNativeSurfaces: [{ kind: 'browser', identity: '/:pathMatch(.*)*' }],
  });
  assert.equal(result.status, 'passed');
  assert.equal(result.owned[0].kind, 'document');

  assert.throws(
    () => comparePublicSurfaceInventory({
      manifest: {
        modules: [
          ...manifest.modules,
          module('genesis/other.md', [
            surface('browser', '/books', '@/other.md#otherpage'),
          ]),
        ],
      },
      inventories: [inventory],
      stackNativeSurfaces: [],
    }),
    (error) => error.code === 'REALIZATION_PUBLIC_SURFACE_AMBIGUOUS',
  );
  assert.throws(
    () => comparePublicSurfaceInventory({
      manifest,
      inventories: [{ ...inventory, surfaces: [] }],
    }),
    (error) => (
      error.code === 'REALIZATION_PUBLIC_SURFACE_MISSING'
      && error.message.includes('browser /books owned by genesis/page.md')
    ),
  );
  assert.throws(
    () => comparePublicSurfaceInventory({
      manifest,
      inventories: [{
        ...inventory,
        surfaces: [
          inventory.surfaces[0],
          { kind: 'browser', identity: '/sample', reachable: true },
        ],
      }],
    }),
    (error) => (
      error.code === 'REALIZATION_PUBLIC_SURFACE_UNREQUESTED'
      && error.message.includes('browser /sample observed by fixture-runtime@1')
      && error.message.includes('Resume the retained realization')
      && error.message.includes('update Blueprint and review Program')
    ),
  );
});

test('the direct Node inventory proves command registration without executing the command', async (t) => {
  const root = await project(t, {
    'package.json': `${JSON.stringify({
      name: 'fixture-package',
      type: 'module',
      bin: { greet: './bin/greet.mjs' },
      exports: './src/index.mjs',
    }, null, 2)}\n`,
    'bin/greet.mjs': { source: 'throw new Error("public verification must not execute commands");\n', mode: 0o755 },
    'src/index.mjs': 'export const greeting = "hello";\n',
  });
  const stack = await stackFor('nodejs');
  const manifest = {
    modules: [
      module('genesis/greeting.md', [
        surface('command', 'greet', '@/greeting.md#greet'),
      ]),
      module('genesis/library.md', [
        surface('package-export', 'fixture-package#greeting', '@/library.md#greeting'),
      ]),
    ],
  };
  const result = await verifyRealizationPublicContracts({
    projectRoot: root,
    stack,
    manifest,
    programFiles: [{ path: 'genesis/greeting.md', source: COMMAND_PROGRAM }],
  });
  assert.equal(result.status, 'passed');
  assert.equal(result.inventories.length, 1);
  assert.equal(result.inventories[0].strategy, 'node-package@1');
  assert.ok(result.inventories[0].surfaces.some(({ kind, identity }) => (
    kind === 'command' && identity === 'greet'
  )));
  assert.deepEqual(result.contracts.map(({ kind }) => kind), [
    'surface-reachable',
    'surface-reachable',
    'public-surface-closure',
  ]);
  assert.deepEqual(result.contracts.find(({ kind }) => kind === 'public-surface-closure'), {
    kind: 'public-surface-closure',
    status: 'passed',
    unexpectedCount: 0,
  });
});

test('an extra package command is an unrequested reachable surface', async (t) => {
  const root = await project(t, {
    'package.json': `${JSON.stringify({
      name: 'extra-command-fixture',
      type: 'module',
      bin: { debug: './debug.mjs', greet: './greet.mjs' },
    })}\n`,
    'debug.mjs': 'console.log("debug");\n',
    'greet.mjs': 'console.log("hello");\n',
  });
  const stack = await stackFor('nodejs');
  await assert.rejects(
    verifyRealizationPublicContracts({
      projectRoot: root,
      stack,
      manifest: {
        modules: [module('genesis/greeting.md', [
          surface('command', 'greet', '@/greeting.md#greet'),
        ])],
      },
      programFiles: [{ path: 'genesis/greeting.md', source: COMMAND_PROGRAM }],
    }),
    (error) => error.code === 'REALIZATION_PUBLIC_SURFACE_UNREQUESTED'
      && error.details.surfaces[0].identity === 'debug',
  );
});

test('whole-project inventory merges durable surfaces from unselected ownership', async (t) => {
  const root = await project(t, {
    'package.json': `${JSON.stringify({
      name: 'incremental-command-fixture',
      type: 'module',
      bin: { greet: './greet.mjs', wave: './wave.mjs' },
    })}\n`,
    'greet.mjs': 'console.log("hello");\n',
    'wave.mjs': 'console.log("wave");\n',
  });
  const existing = buildOwnershipManifest('genesis/greeting.md', [], {
    environment: 'command-line',
    primaryPath: 'greet.mjs',
    publicSurfaces: [{
      kind: 'command',
      identity: 'greet',
      provideIds: ['@/greeting.md#greet'],
    }],
  });
  const request = {
    projectRoot: root,
    stack: await stackFor('nodejs'),
    manifest: {
      modules: [module('genesis/wave.md', [
        surface('command', 'wave', '@/wave.md#wave'),
      ])],
    },
    programFiles: [
      { path: 'genesis/greeting.md', source: COMMAND_PROGRAM },
      { path: 'genesis/wave.md', source: WAVE_PROGRAM },
    ],
  };
  const result = await verifyRealizationPublicContracts({
    ...request,
    existingOwnership: [{
      programPath: 'genesis/greeting.md',
      value: existing,
    }],
  });
  assert.deepEqual(result.surfaces.owned.map(({ identity }) => identity), ['greet', 'wave']);
  assert.deepEqual(result.contracts.find(({ kind }) => kind === 'public-surface-closure'), {
    kind: 'public-surface-closure',
    status: 'passed',
    unexpectedCount: 0,
  });

  await assert.rejects(
    verifyRealizationPublicContracts({
      ...request,
      existingOwnership: [{
        programPath: 'genesis/greeting.md',
        value: buildOwnershipManifest('genesis/greeting.md', [], {
          environment: 'command-line',
          primaryPath: 'greet.mjs',
        }),
      }],
    }),
    (error) => error.code === 'REALIZATION_PUBLIC_SURFACE_LEDGER_REQUIRED',
  );
});

test('JSKIT runtime inventory is one small registered strategy and permits only exact native routes', async (t) => {
  const root = await project(t, {
    'package.json': `${JSON.stringify({ name: 'jskit-fixture', type: 'module' })}\n`,
  });
  const stack = await stackFor('nodejs', 'jskit');
  const manifest = {
    modules: [module('genesis/page.md', [
      surface('browser', '/books', '@/page.md#bookspage'),
    ])],
  };
  let calls = 0;
  const inventory = async ({ harnesses, projectRoot, timeoutMs }) => {
    calls += 1;
    assert.equal(path.isAbsolute(projectRoot), true);
    assert.equal(timeoutMs, 15_000);
    assert.equal(harnesses.every(({ mechanics }) => (
      mechanics.inventory.strategy === 'jskit-runtime@1'
    )), true);
    return {
      strategy: 'jskit-runtime@1',
      complete: true,
      surfaces: [
        { kind: 'browser', identity: '/books', reachable: true },
        { kind: 'browser', identity: '/:pathMatch(.*)*', reachable: true },
        { kind: 'http', identity: 'GET /api/bootstrap', reachable: true },
        { kind: 'http', identity: 'GET /api/health', reachable: true },
      ],
    };
  };
  const result = await verifyRealizationPublicContracts({
    inventoryStrategies: { 'jskit-runtime@1': inventory },
    manifest,
    programFiles: [{ path: 'genesis/page.md', source: DEFAULT_PAGE_PROGRAM }],
    projectRoot: root,
    stack,
  });
  assert.equal(calls, 1);
  assert.equal(result.status, 'passed');
  assert.deepEqual(
    result.contracts.filter(({ kind }) => kind === 'semantic-default-surface-reachable'),
    [{
      kind: 'semantic-default-surface-reachable',
      programPath: 'genesis/page.md',
      defaultId: 'page.list@1',
      provideId: '@/page.md#bookspage',
      surfaces: [{ kind: 'browser', identity: '/books' }],
    }],
  );
  assert.deepEqual(result.contracts.find(({ kind }) => kind === 'public-surface-closure'), {
    kind: 'public-surface-closure',
    status: 'passed',
    unexpectedCount: 0,
  });

  await assert.rejects(
    verifyRealizationPublicContracts({
      inventoryStrategies: {
        'jskit-runtime@1': async (request) => {
          const observed = await inventory(request);
          return {
            ...observed,
            surfaces: [
              ...observed.surfaces,
              { kind: 'browser', identity: '/sample', reachable: true },
            ],
          };
        },
      },
      manifest,
      projectRoot: root,
      stack,
    }),
    (error) => error.code === 'REALIZATION_PUBLIC_SURFACE_UNREQUESTED'
      && error.details.surfaces[0].identity === '/sample',
  );
});

test('one default Provide may be reachable through multiple declared public surfaces', async (t) => {
  const root = await project(t, {
    'package.json': `${JSON.stringify({ name: 'jskit-alias-fixture', type: 'module' })}\n`,
  });
  const manifest = {
    modules: [module('genesis/page.md', [
      surface('document', '/library', '@/page.md#bookspage'),
      surface('browser', '/books', '@/page.md#bookspage'),
    ])],
  };
  const result = await verifyRealizationPublicContracts({
    inventoryStrategies: {
      'jskit-runtime@1': async () => ({
        strategy: 'jskit-runtime@1',
        complete: true,
        surfaces: [
          { kind: 'browser', identity: '/books', reachable: true },
          { kind: 'browser', identity: '/library', reachable: true },
          { kind: 'browser', identity: '/:pathMatch(.*)*', reachable: true },
          { kind: 'http', identity: 'GET /api/bootstrap', reachable: true },
          { kind: 'http', identity: 'GET /api/health', reachable: true },
        ],
      }),
    },
    manifest,
    programFiles: [{ path: 'genesis/page.md', source: DEFAULT_PAGE_PROGRAM }],
    projectRoot: root,
    stack: await stackFor('nodejs', 'jskit'),
  });
  assert.deepEqual(
    result.contracts.find(({ kind }) => kind === 'semantic-default-surface-reachable').surfaces,
    [
      { kind: 'browser', identity: '/books' },
      { kind: 'document', identity: '/library' },
    ],
  );
});

test('a selected JSKIT surface fails closed until its direct inventory adapter is registered', async (t) => {
  const root = await project(t, {
    'package.json': `${JSON.stringify({ name: 'jskit-fixture', type: 'module' })}\n`,
  });
  await assert.rejects(
    verifyRealizationPublicContracts({
      inventoryStrategies: {},
      projectRoot: root,
      stack: await stackFor('nodejs', 'jskit'),
      manifest: {
        modules: [module('genesis/page.md', [
          surface('browser', '/books', '@/page.md#bookspage'),
        ])],
      },
    }),
    (error) => error.code === 'REALIZATION_PUBLIC_INVENTORY_UNAVAILABLE'
      && error.details.strategy === 'jskit-runtime@1',
  );
});
