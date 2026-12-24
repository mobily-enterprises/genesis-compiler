#!/usr/bin/env node
// The suite's one command, `npm test`: the test files named, or else every test file of both packages in one parallel
// pool, as many files at once as the machine's test budget allows, each test bounded, ending with the slowest tests.
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

// Where the tests are, said once: here, not in the package script, so `npm test -- <file>` runs only that file.
export const TEST_FILES = Object.freeze(['test/*.test.js', 'packages/genesis-stack/test/*.test.js']);

// Each test's limit. The slowest tests take up to about 12 s on an idle test machine and were seen at 52 s on a loaded
// one (24 Dec 2026, the Test pass's focused runs); a hang ends here, not at the whole run's bound.
export const TEST_TIMEOUT_MS = 60_000;

const reporter = fileURLToPath(new URL('./slowest-reporter.js', import.meta.url));

// The machine's test budget: the host's V64_TEST_CONCURRENCY when it sets one, otherwise half the CPUs this process
// may use, at least 1.
export function testBudget(environment = process.env, cpus = availableParallelism()) {
  const set = Number.parseInt(environment.V64_TEST_CONCURRENCY ?? '', 10);
  return set > 0 ? set : Math.max(1, Math.floor(cpus / 2));
}

export function testArguments(given, environment = process.env, cpus = availableParallelism()) {
  const files = given.some((argument) => !argument.startsWith('-')) ? [] : TEST_FILES;
  return [
    '--test', `--test-concurrency=${testBudget(environment, cpus)}`, `--test-timeout=${TEST_TIMEOUT_MS}`,
    '--test-reporter=spec', '--test-reporter-destination=stdout',
    `--test-reporter=${reporter}`, '--test-reporter-destination=stdout',
    ...given, ...files,
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const child = spawn(process.execPath, testArguments(process.argv.slice(2)), { stdio: 'inherit' });
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
}
