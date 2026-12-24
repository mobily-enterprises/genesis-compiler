import assert from 'node:assert/strict';
import test from 'node:test';

import {
  isCanonicalProjectWorkdir,
  isSafeProcessExecutable,
  parseBacktickedArguments,
} from '../src/index/stack-process.js';

test('a Stack command line is backticked values separated by single spaces, and nothing else', () => {
  const parsed = Object.fromEntries([
    '`npm` `test`',
    '`node` `--test` `a b.js`',
    '`npm`',
    '`npm` `test` extra',
    'npm `test`',
    '`npm`  `test`',
    '`npm``test`',
    '``',
    '`npm` ``',
    '',
    '`npm\ntest`',
  ].map((source) => [source, parseBacktickedArguments(source)]));
  assert.deepEqual(parsed, {
    '`npm` `test`': ['npm', 'test'],
    '`node` `--test` `a b.js`': ['node', '--test', 'a b.js'],
    '`npm`': ['npm'],
    '`npm` `test` extra': null,
    'npm `test`': null,
    '`npm`  `test`': null,
    '`npm``test`': null,
    '``': null,
    '`npm` ``': null,
    '': null,
    '`npm\ntest`': null,
  });
});

test('a process executable is a PATH name or a project path without traversal, spaces or placeholders', () => {
  const judged = Object.fromEntries([
    'npm', 'bin/check', './bin/check', 'tools\\check', 'bin/..check',
    '', '/usr/bin/npm', '../check', 'bin/../../check', 'bin\\..\\check', 'npm run', 'np\tm', 'np\0m', '{tool}', 'bin/{tool}',
  ].map((command) => [command, isSafeProcessExecutable(command)]));
  assert.deepEqual(judged, {
    npm: true,
    'bin/check': true,
    './bin/check': true,
    'tools\\check': true,
    'bin/..check': true,
    '': false,
    '/usr/bin/npm': false,
    '../check': false,
    'bin/../../check': false,
    'bin\\..\\check': false,
    'npm run': false,
    'np\tm': false,
    'np\0m': false,
    '{tool}': false,
    'bin/{tool}': false,
  });
  // A placeholder is allowed only where the caller fills it in before running it.
  assert.equal(isSafeProcessExecutable('{tool}', { allowPlaceholders: true }), true);
  assert.equal(isSafeProcessExecutable('../{tool}', { allowPlaceholders: true }), false);
  for (const value of [undefined, null, 7, ['npm']]) assert.equal(isSafeProcessExecutable(value), false, String(value));
});

test('a project workdir is a canonical relative POSIX path inside the project', () => {
  const judged = Object.fromEntries([
    '.', 'app', 'apps/web', '.env.local', 'a..b',
    '', '/app', '../app', 'apps/../web', './app', 'apps/./web', 'apps//web', 'apps/', 'apps\\web', 'app\nweb', 'app\0',
  ].map((value) => [value, isCanonicalProjectWorkdir(value)]));
  assert.deepEqual(judged, {
    '.': true,
    app: true,
    'apps/web': true,
    '.env.local': true,
    'a..b': true,
    '': false,
    '/app': false,
    '../app': false,
    'apps/../web': false,
    './app': false,
    'apps/./web': false,
    'apps//web': false,
    'apps/': false,
    'apps\\web': false,
    'app\nweb': false,
    'app\0': false,
  });
  for (const value of [undefined, null, 7]) assert.equal(isCanonicalProjectWorkdir(value), false, String(value));
});
