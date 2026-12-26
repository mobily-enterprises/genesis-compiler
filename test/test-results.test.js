import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  FAILING_KEPT, namedResults, parseTestReport, readTestReport, resolveTestCommand, TEST_RUNNERS, testRun,
} from '../src/index/test-results.js';
import { refused } from './pass-helpers.js';

// One explicit runner table: which command is which runner, how a run writes its report, and how each report is read.
// node:test (and JSKIT's runner, which runs it) is run end to end in test/pass-findings.test.js; Vitest, Playwright and
// Jest are not dependencies of Genesis, so their readers are tested here on reports shaped exactly as each writes them.

const ROOT = '/work/project';

async function folder(t) {
  const made = await mkdtemp(path.join(os.tmpdir(), 'genesis-test-results-'));
  t.after(() => rm(made, { recursive: true, force: true }));
  return made;
}

const stackOf = (argv, testFiles = null) => ({
  verificationCommands: argv ? [{ label: 'tests', argv }] : [],
  extensions: testFiles ? [{ name: 'Test files', lines: testFiles }] : [],
});

test('the table names each runner it reads, once', () => {
  assert.deepEqual(TEST_RUNNERS.map(({ id }) => id), ['node --test', 'jskit test', 'vitest', 'playwright test', 'jest']);
});

test('a command resolves to its runner: --command split into words, else the Test files entry, else the Verification', async (t) => {
  const root = await folder(t);
  const resolve = (stack, command) => resolveTestCommand({ root, stack, command });
  const pick = async (stack, command) => {
    const { runner, words, npm } = await resolve(stack, command);
    return { runner: runner.id, words, npm };
  };
  assert.deepEqual(await pick(stackOf(['node', '--test']), null), { runner: 'node --test', words: ['node', '--test'], npm: false });
  assert.deepEqual(await pick(stackOf(['npm', 'test']), '  node   --test --test-concurrency=2 '),
    { runner: 'node --test', words: ['node', '--test', '--test-concurrency=2'], npm: false });
  // The Test files entry for the first Verification's label wins over its command; another label's entry does not.
  const entries = ['- Files of `other`: `npx` `vitest`', '- Files of `tests`, listed with `--list`: `npm` `exec` `--no` `--` `jskit` `test`'];
  assert.deepEqual(await pick(stackOf(['make', 'test'], entries), null),
    { runner: 'jskit test', words: ['npm', 'exec', '--no', '--', 'jskit', 'test'], npm: false });
  assert.equal((await pick(stackOf(['node_modules/.bin/vitest', 'run']), null)).runner, 'vitest');
  assert.equal((await pick(stackOf(['npx', 'playwright', 'test']), null)).runner, 'playwright test');
  assert.equal((await pick(stackOf(['pnpm', 'exec', 'jest', '--ci']), null)).runner, 'jest');
  assert.equal((await pick(stackOf(['yarn', 'vitest']), null)).runner, 'vitest');

  // An npm script is read as its one command; the files then go after its `--`.
  await writeFile(path.join(root, 'package.json'), JSON.stringify({
    scripts: { test: 'vitest run', 'test:e2e': 'playwright test --workers=2', both: 'node --test && vitest', glob: 'node --test test/*.test.js', mine: 'node tooling/run.js' },
  }));
  assert.deepEqual(await pick(stackOf(['npm', 'test']), null), { runner: 'vitest', words: ['npm', 'test', '--'], npm: true });
  assert.deepEqual(await pick(stackOf(['npm', 'run', '--silent', 'test:e2e', '--', '--project=chromium']), null),
    { runner: 'playwright test', words: ['npm', 'run', '--silent', 'test:e2e', '--', '--project=chromium'], npm: true });
  // A glob is the script's shell's to expand: the files named go after it, and only their tests are read.
  assert.deepEqual(await pick(stackOf(['npm', 'run', 'glob']), null), { runner: 'node --test', words: ['npm', 'run', 'glob', '--'], npm: true });
  for (const [stack, command] of [
    [stackOf(['npm', 'run', 'both']), null],
    [stackOf(['npm', 'run', 'mine']), null],
    [stackOf(['npm', 'run', 'missing']), null],
    [stackOf(['node', 'test/run.mjs']), null],
    [stackOf(['make', 'test']), null],
    [stackOf(['node', '--test']), 'node test/a.check.mjs'],
    [stackOf(['node', '--test']), 'node --test && true'],
    [stackOf(['node', '--test']), "node --test 'test/a b.js'"],
  ]) await assert.rejects(resolve(stack, command), refused('PASS_FIX_RUNNER_UNKNOWN'), JSON.stringify({ stack, command }));
  await assert.rejects(resolve(stackOf(null), null), refused('PASS_FIX_COMMAND_REQUIRED'));
  await assert.rejects(resolve(stackOf(null), ' '), refused('PASS_FIX_COMMAND_REQUIRED'));
  const unknown = await resolve(stackOf(['make', 'test']), null).catch((error) => error);
  assert.match(unknown.message, /`make test`/u, 'the refusal names the command');
});

test('each runner is told to write its report: node:test JUnit and spec, Vitest and Jest JSON files, Playwright by environment', async (t) => {
  const root = await folder(t);
  const run = async (argv, files) => testRun(await resolveTestCommand({ root, stack: stackOf(argv) }), files, '/tmp/out');
  assert.deepEqual(await run(['node', '--test'], ['test/a.test.js']), {
    argv: ['node', '--test', '--test-reporter=junit', '--test-reporter-destination=/tmp/out', '--test-reporter=spec',
      '--test-reporter-destination=stderr', 'test/a.test.js'],
    env: {},
  });
  assert.deepEqual((await run(['jskit', 'test'], ['a.test.js'])).argv.slice(2, 4), ['--test-reporter=junit', '--test-reporter-destination=/tmp/out']);
  assert.deepEqual(await run(['vitest', 'run'], ['a.test.ts']), { argv: ['vitest', 'run', '--reporter=json', '--outputFile=/tmp/out', 'a.test.ts'], env: {} });
  assert.deepEqual(await run(['playwright', 'test'], ['e2e/a.spec.ts']),
    { argv: ['playwright', 'test', '--reporter=json', 'e2e/a.spec.ts'], env: { PLAYWRIGHT_JSON_OUTPUT_NAME: '/tmp/out' } });
  assert.deepEqual(await run(['jest'], ['a.test.js']), { argv: ['jest', '--json', '--outputFile=/tmp/out', 'a.test.js'], env: {} });
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ scripts: { test: 'jest --ci' } }));
  assert.deepEqual((await run(['npm', 'test'], ['a.test.js'])).argv, ['npm', 'test', '--', '--json', '--outputFile=/tmp/out', 'a.test.js']);
});

// node 26's JUnit report, as `node --test --test-reporter=junit` wrote it for a file with a passing, a failing, a
// skipped and a todo test and a describe block, beside an empty file and one that failed to load.
const JUNIT = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
	<testcase name="passes" time="0.002012" classname="test" file="${ROOT}/test/a.test.mjs"/>
	<testcase name="fails &lt;x> &amp; &quot;y&quot;" time="0.001690" classname="test" file="${ROOT}/test/a.test.mjs">
		<failure type="testCodeFailure" message="1 == 2">
[Error [ERR_TEST_FAILURE]: 1 == 2] {
  code: 'ERR_TEST_FAILURE',
  failureType: 'testCodeFailure',
  cause: AssertionError [ERR_ASSERTION]: 1 == 2
      at TestContext.&lt;anonymous> (file://${ROOT}/test/a.test.mjs:4:40)
}
		</failure>
	</testcase>
	<testcase name="skipped" time="0.000192" classname="test" file="${ROOT}/test/a.test.mjs">
		<skipped type="skipped" message="true"/>
	</testcase>
	<testcase name="todo one" time="0.000186" classname="test" file="${ROOT}/test/a.test.mjs">
		<skipped type="todo" message="true"/>
	</testcase>
	<testsuite name="suite" time="0.000796" disabled="0" errors="0" tests="1" failures="0" skipped="0" timestamp="2026-12-26T20:41:08.645Z" hostname="host">
		<testcase name="inner" time="0.000225" classname="suite" file="${ROOT}/test/a.test.mjs"/>
	</testsuite>
	<testcase name="test/empty.test.mjs" time="0.138380" classname="test" file="${ROOT}/test/empty.test.mjs"/>
	<testcase name="${ROOT}/test/bad.test.mjs" time="0.117123" classname="test" file="${ROOT}/test/bad.test.mjs">
		<failure type="testCodeFailure" message="test failed">
[Error: test failed] { code: 'ERR_TEST_FAILURE', failureType: 'testCodeFailure', cause: 'test failed', exitCode: 1, signal: null }
		</failure>
	</testcase>
	<!-- tests 7 -->
	<!-- suites 1 -->
	<!-- pass 4 -->
	<!-- fail 2 -->
	<!-- cancelled 0 -->
	<!-- skipped 1 -->
	<!-- todo 1 -->
	<!-- duration_ms 225.079454 -->
</testsuites>
`;

test('node:test JUnit: each testcase by file and suite path; a file\'s own entry counts only when it failed to load', () => {
  const tests = parseTestReport('node --test', JUNIT, { root: ROOT });
  assert.deepEqual(tests, [
    { file: 'test/a.test.mjs', name: 'passes', status: 'passed' },
    { file: 'test/a.test.mjs', name: 'fails <x> & "y"', status: 'failed' },
    { file: 'test/a.test.mjs', name: 'skipped', status: 'skipped' },
    { file: 'test/a.test.mjs', name: 'todo one', status: 'skipped' },
    { file: 'test/a.test.mjs', name: 'suite > inner', status: 'passed' },
    { file: 'test/bad.test.mjs', name: 'test/bad.test.mjs', status: 'failed', fileLevel: true },
  ]);
  assert.deepEqual(parseTestReport('jskit test', JUNIT, { root: ROOT }), tests);
  const named = namedResults(tests, ['test/a.test.mjs', 'test/empty.test.mjs']);
  assert.deepEqual({ ...named, tests: named.tests.length }, {
    passed: 2, failed: 1, skipped: 2, failing: ['fails <x> & "y"'], tests: 5, unran: ['test/empty.test.mjs'],
  });
  assert.deepEqual(namedResults(tests, ['test/other.test.mjs']).unran, ['test/other.test.mjs']);
});

// Vitest's JSON reporter, as `vitest run --reporter=json --outputFile=<f>` writes it, with a file that failed to load.
const VITEST = JSON.stringify({
  numTotalTestSuites: 3, numPassedTestSuites: 1, numFailedTestSuites: 2, numPendingTestSuites: 0, numTotalTests: 4,
  numPassedTests: 1, numFailedTests: 1, numPendingTests: 1, numTodoTests: 1, snapshot: { added: 0, failure: false, filesAdded: 0 },
  startTime: 1766700000000, success: false,
  testResults: [
    {
      assertionResults: [
        { ancestorTitles: ['sum'], fullName: 'sum adds', status: 'passed', title: 'adds', duration: 1.2, failureMessages: [], meta: {} },
        { ancestorTitles: ['sum'], fullName: 'sum subtracts', status: 'failed', title: 'subtracts', duration: 2.1, failureMessages: ['AssertionError: expected 1 to be 2'], meta: {} },
        { ancestorTitles: [], fullName: 'later', status: 'skipped', title: 'later', failureMessages: [], meta: {} },
        { ancestorTitles: [], fullName: 'some day', status: 'todo', title: 'some day', failureMessages: [], meta: {} },
      ],
      startTime: 1766700000100, endTime: 1766700000200, status: 'failed', message: '', name: `${ROOT}/src/sum.test.ts`,
    },
    { assertionResults: [], startTime: 1766700000100, endTime: 1766700000150, status: 'failed', message: 'Failed to load url ../src/new.ts', name: `${ROOT}/src/new.test.ts` },
  ],
});

// Jest's, as `jest --json --outputFile=<f>` writes it.
const JEST = JSON.stringify({
  numFailedTestSuites: 0, numFailedTests: 0, numPassedTestSuites: 1, numPassedTests: 1, numPendingTestSuites: 0, numPendingTests: 1,
  numRuntimeErrorTestSuites: 0, numTodoTests: 0, numTotalTestSuites: 1, numTotalTests: 2, startTime: 1766700000000, success: true,
  testResults: [{
    assertionResults: [
      { ancestorTitles: ['cart'], duration: 3, failureDetails: [], failureMessages: [], fullName: 'cart totals', invocations: 1, location: null, numPassingAsserts: 1, retryReasons: [], status: 'passed', title: 'totals' },
      { ancestorTitles: ['cart'], duration: null, failureDetails: [], failureMessages: [], fullName: 'cart later', invocations: 0, location: null, numPassingAsserts: 0, retryReasons: [], status: 'pending', title: 'later' },
    ],
    endTime: 1766700000300, message: '', name: `${ROOT}/test/cart.test.js`, startTime: 1766700000100, status: 'passed', summary: '',
  }],
  wasInterrupted: false,
});

// Playwright's, as `playwright test --reporter=json` writes it to PLAYWRIGHT_JSON_OUTPUT_NAME: files relative to rootDir.
const PLAYWRIGHT = JSON.stringify({
  config: { configFile: `${ROOT}/playwright.config.ts`, rootDir: `${ROOT}/e2e`, projects: [{ id: 'chromium', name: 'chromium' }], version: '1.57.0', workers: 2 },
  suites: [{
    title: 'login.spec.ts', file: 'login.spec.ts', column: 0, line: 0,
    specs: [{
      title: 'signs in', ok: true, tags: [], id: 'a1', file: 'login.spec.ts', line: 3, column: 5,
      tests: [{ timeout: 30000, annotations: [], expectedStatus: 'passed', projectId: 'chromium', projectName: 'chromium',
        results: [{ workerIndex: 0, parallelIndex: 0, status: 'failed', duration: 90, errors: [{ message: 'timeout' }], retry: 0 },
          { workerIndex: 1, parallelIndex: 0, status: 'passed', duration: 80, errors: [], retry: 1 }], status: 'flaky' }],
    }],
    suites: [{
      title: 'admin', file: 'login.spec.ts', line: 10, column: 6,
      specs: [
        { title: 'sees users', ok: false, tags: [], id: 'a2', file: 'login.spec.ts', line: 11, column: 7,
          tests: [{ timeout: 30000, annotations: [], expectedStatus: 'passed', projectId: 'chromium', projectName: 'chromium',
            results: [{ workerIndex: 0, parallelIndex: 1, status: 'timedOut', duration: 30000, errors: [{ message: 'Test timeout' }], retry: 0 }], status: 'unexpected' }] },
        { title: 'later', ok: true, tags: [], id: 'a3', file: 'login.spec.ts', line: 15, column: 7,
          tests: [{ timeout: 30000, annotations: [{ type: 'skip' }], expectedStatus: 'skipped', projectId: 'chromium', projectName: 'chromium',
            results: [{ workerIndex: -1, parallelIndex: -1, status: 'skipped', duration: 0, errors: [], retry: 0 }], status: 'skipped' }] },
      ],
    }],
  }],
  errors: [{ message: 'Error: Cannot find module', location: { file: `${ROOT}/e2e/broken.spec.ts`, line: 1, column: 1 } }],
  stats: { startTime: '2026-12-26T00:00:00.000Z', duration: 31000, expected: 0, skipped: 1, unexpected: 1, flaky: 1 },
});

test('Vitest, Jest and Playwright JSON reports read as each file\'s tests and outcomes', () => {
  assert.deepEqual(parseTestReport('vitest', VITEST, { root: ROOT }), [
    { file: 'src/sum.test.ts', name: 'sum adds', status: 'passed' },
    { file: 'src/sum.test.ts', name: 'sum subtracts', status: 'failed' },
    { file: 'src/sum.test.ts', name: 'later', status: 'skipped' },
    { file: 'src/sum.test.ts', name: 'some day', status: 'skipped' },
    { file: 'src/new.test.ts', name: 'src/new.test.ts', status: 'failed', fileLevel: true },
  ]);
  assert.deepEqual(parseTestReport('jest', JEST, { root: ROOT }), [
    { file: 'test/cart.test.js', name: 'cart totals', status: 'passed' },
    { file: 'test/cart.test.js', name: 'cart later', status: 'skipped' },
  ]);
  assert.deepEqual(parseTestReport('playwright test', PLAYWRIGHT, { root: ROOT }), [
    { file: 'e2e/login.spec.ts', name: '[chromium] > signs in', status: 'passed' },
    { file: 'e2e/login.spec.ts', name: '[chromium] > admin > sees users', status: 'failed' },
    { file: 'e2e/login.spec.ts', name: '[chromium] > admin > later', status: 'skipped' },
    { file: 'e2e/broken.spec.ts', name: 'e2e/broken.spec.ts', status: 'failed', fileLevel: true },
  ]);
});

test('a report that is missing, empty or not the runner\'s is refused: nobody can tell which tests ran', async (t) => {
  const root = await folder(t);
  await assert.rejects(readTestReport('vitest', path.join(root, 'none.json'), { root }), refused('PASS_FIX_RESULTS_UNREADABLE'));
  await writeFile(path.join(root, 'empty.json'), '');
  await assert.rejects(readTestReport('jest', path.join(root, 'empty.json'), { root }), refused('PASS_FIX_RESULTS_UNREADABLE'));
  for (const [runner, text] of [
    ['vitest', '{"numTotalTests": 0}'], ['jest', 'not json'], ['playwright test', '{"errors": []}'],
    ['node --test', 'TAP version 13\nok 1 - a\n'], ['node --test', '<testsuites><testcase name="a"/></testsuites>'],
  ]) assert.throws(() => parseTestReport(runner, text, { root: ROOT }), refused('PASS_FIX_RESULTS_UNREADABLE'), `${runner}: ${text}`);
  // At most FAILING_KEPT failing names are kept.
  const many = Array.from({ length: FAILING_KEPT + 5 }, (_, index) => ({ file: 'a.test.js', name: `t${index}`, status: 'failed' }));
  assert.equal(namedResults(many, ['a.test.js']).failing.length, FAILING_KEPT);
  assert.equal(namedResults(many, ['a.test.js']).failed, FAILING_KEPT + 5);
});
