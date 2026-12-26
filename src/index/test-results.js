import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { refuse } from './pass-state.js';
import { parseBacktickedArguments } from './stack-process.js';

// Which tests a run of named test files executed, and how each ended, read from the runner's own machine-readable
// report, never from its exit status: a runner that ran none of the files exits 0 like one whose tests all passed.
// One explicit table says which runners Genesis knows, how a run of each is made to write its report, and how that
// report is read. A command no runner of the table takes is refused by name, and a report that can't be read is
// refused, never guessed.

/** How many failing test names a proof keeps for each run. */
export const FAILING_KEPT = 20;

// A command line's runner words after any package-manager prefix: `npx vitest`, `npm exec --no -- jskit test`,
// `pnpm exec playwright test` and `yarn jest` all run their runner's own command.
function runnerWords(words) {
  let rest = [...words];
  const skipOptions = () => {
    while (rest[0]?.startsWith('-') && rest[0] !== '--') rest.shift();
    if (rest[0] === '--') rest.shift();
  };
  if (rest[0] === 'npx') { rest.shift(); skipOptions(); } else if (['npm', 'pnpm'].includes(rest[0]) && rest[1] === 'exec') {
    rest = rest.slice(2);
    skipOptions();
  } else if (rest[0] === 'yarn' && rest[1] !== undefined && !rest[1].startsWith('-')) rest = rest.slice(rest[1] === 'run' || rest[1] === 'exec' ? 2 : 1);
  return rest;
}

const executable = (word = '') => path.posix.basename(word.replaceAll('\\', '/'));

// node:test's JUnit report: each <testcase>, named under the <testsuite>s (describe blocks, parent tests) around it,
// with its file. A testcase named for its own file is the file itself, which node:test reports when the file ran no
// test of its own (an empty file, or every test filtered out); only its failure, a file that could not load, counts.
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/giu, (whole, entity) => {
  if (entity[0] !== '#') return ENTITIES[entity] ?? whole;
  return String.fromCodePoint(entity[1] === 'x' || entity[1] === 'X' ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1)));
});
const attributes = (text) => Object.fromEntries([...text.matchAll(/([\w:-]+)="([^"]*)"/gu)].map(([, name, value]) => [name, decode(value)]));

function readJunit(text, { root }) {
  if (!/<testsuites\b/u.test(text)) throw new Error('no <testsuites> element');
  const tests = [];
  const suites = [];
  // An attribute's value may hold a raw `>` (node writes `&lt;x>`), so a tag's attributes are read quote by quote.
  const tags = /<testsuite\b((?:[^>"]|"[^"]*")*?)(\/?)>|<\/testsuite>|<testcase\b((?:[^>"]|"[^"]*")*?)(?:\/>|>([\s\S]*?)<\/testcase>)/gu;
  for (const match of text.matchAll(tags)) {
    if (match[0] === '</testsuite>') { suites.pop(); continue; }
    if (match[0].startsWith('<testsuite')) {
      if (match[2] !== '/') suites.push(attributes(match[1]).name ?? '');
      continue;
    }
    const { name = '', file } = attributes(match[3]);
    if (!file) throw new Error(`testcase "${name}" names no file`);
    const body = match[4] ?? '';
    const status = /<(failure|error)\b/u.test(body) ? 'failed' : /<skipped\b/u.test(body) ? 'skipped' : 'passed';
    const relative = projectFile(root, file);
    if (path.resolve(root, name) === path.resolve(root, file)) {
      if (status === 'failed') tests.push({ file: relative, name: relative, status, fileLevel: true });
      continue;
    }
    tests.push({ file: relative, name: [...suites, name].join(' > '), status });
  }
  return tests;
}

// A file a report names, relative to the project with `/`: an absolute one from the root the run ran in.
function projectFile(root, file) {
  const relative = path.isAbsolute(file) ? path.relative(root, file) : file;
  return relative.split(path.sep).join('/');
}

// Jest's JSON report, which Vitest's mirrors: testResults[] by file (`name`, absolute), each with assertionResults[]
// (`fullName`, `status`). A file that failed before any test ran is its own failure.
function readJestShaped(text, { root }) {
  const report = JSON.parse(text);
  if (!Array.isArray(report?.testResults)) throw new Error('no testResults array');
  const status = (value) => (value === 'passed' ? 'passed' : value === 'failed' ? 'failed' : 'skipped');
  return report.testResults.flatMap((result) => {
    const file = projectFile(root, String(result.name ?? ''));
    const assertions = Array.isArray(result.assertionResults) ? result.assertionResults : [];
    if (assertions.length === 0) return result.status === 'failed' ? [{ file, name: file, status: 'failed', fileLevel: true }] : [];
    return assertions.map((assertion) => ({
      file, name: String(assertion.fullName ?? [...(assertion.ancestorTitles ?? []), assertion.title].join(' ')), status: status(assertion.status),
    }));
  });
}

// Playwright's JSON report: suites[] (a file's suite has `file`, relative to config.rootDir) holding specs[] and
// nested suites[]; each spec's tests[] (one per project) ends as its last result's status. A file that failed to load is
// in errors[] by its location.
function readPlaywright(text, { root }) {
  const report = JSON.parse(text);
  if (!Array.isArray(report?.suites)) throw new Error('no suites array');
  const rootDir = report.config?.rootDir;
  const fileOf = (file) => projectFile(root, rootDir && !path.isAbsolute(file) ? path.join(rootDir, file) : file);
  const tests = [];
  const walk = (suite, file, titles) => {
    const own = suite.file ? fileOf(suite.file) : file;
    const named = suite.title && suite.title !== suite.file ? [...titles, suite.title] : titles;
    for (const spec of suite.specs ?? []) {
      for (const run of spec.tests ?? []) {
        const last = (run.results ?? []).at(-1)?.status;
        const status = last === 'passed' ? 'passed' : last === 'skipped' || last === undefined ? 'skipped' : 'failed';
        const project = run.projectName ? [`[${run.projectName}]`] : [];
        tests.push({ file: spec.file ? fileOf(spec.file) : own, name: [...project, ...named, spec.title].join(' > '), status });
      }
    }
    for (const child of suite.suites ?? []) walk(child, own, named);
  };
  for (const suite of report.suites) walk(suite, null, []);
  for (const error of report.errors ?? []) {
    const file = error?.location?.file;
    if (file) tests.push({ file: fileOf(file), name: fileOf(file), status: 'failed', fileLevel: true });
  }
  return tests;
}

const NODE_REPORT = (out) => [
  '--test-reporter=junit', `--test-reporter-destination=${out}`, '--test-reporter=spec', '--test-reporter-destination=stderr',
];

/**
 * The runners Genesis reads, in one table: `takes(words)` says whether a command's runner words (after any npx or
 * package-manager exec prefix) are this runner's; `report(out)` gives the options and environment that make one run
 * write its machine-readable report to `out`; `read(text, { root })` turns that report into its tests, each
 * `{ file, name, status }` with `status` passed, failed or skipped.
 */
export const TEST_RUNNERS = Object.freeze([
  {
    id: 'node --test',
    takes: (words) => executable(words[0]) === 'node' && words.includes('--test'),
    report: (out) => ({ args: NODE_REPORT(out), env: {} }),
    read: readJunit,
  },
  {
    // JSKIT's runner takes node's options and runs node:test.
    id: 'jskit test',
    takes: (words) => executable(words[0]) === 'jskit' && words[1] === 'test',
    report: (out) => ({ args: NODE_REPORT(out), env: {} }),
    read: readJunit,
  },
  {
    id: 'vitest',
    takes: (words) => executable(words[0]) === 'vitest',
    report: (out) => ({ args: ['--reporter=json', `--outputFile=${out}`], env: {} }),
    read: readJestShaped,
  },
  {
    id: 'playwright test',
    takes: (words) => executable(words[0]) === 'playwright' && words[1] === 'test',
    report: (out) => ({ args: ['--reporter=json'], env: { PLAYWRIGHT_JSON_OUTPUT_NAME: out } }),
    read: readPlaywright,
  },
  {
    id: 'jest',
    takes: (words) => executable(words[0]) === 'jest',
    report: (out) => ({ args: ['--json', `--outputFile=${out}`], env: {} }),
    read: readJestShaped,
  },
]);

/** The table's runner by id. */
export const testRunner = (id) => TEST_RUNNERS.find((runner) => runner.id === id);

// The runner of a command's words, or a refusal naming the command.
function runnerOf(words, shown) {
  const runner = TEST_RUNNERS.find(({ takes }) => takes(runnerWords(words)));
  if (!runner) {
    refuse('PASS_FIX_RUNNER_UNKNOWN', `No test runner Genesis reads takes \`${shown}\`; it reads ${TEST_RUNNERS.map(({ id }) => id).join(', ')}, `
      + 'so it can tell which tests ran.', { command: shown });
  }
  return runner;
}

// An npm script command: `npm test`, `npm t`, `npm run <script>` or `npm run-script <script>`, with any npm options
// before it and nothing after it but its own `--` arguments. Null for any other command.
function npmScript(words) {
  if (words[0] !== 'npm') return null;
  let index = 1;
  while (words[index]?.startsWith('-') && words[index] !== '--') index += 1;
  const action = words[index];
  let script;
  if (action === 'test' || action === 't') { script = 'test'; index += 1; } else if (['run', 'run-script'].includes(action)) {
    let at = index + 1;
    while (words[at]?.startsWith('-') && words[at] !== '--') at += 1;
    script = words[at];
    index = at + 1;
    if (!script || script === '--') return null;
  } else return null;
  const rest = words.slice(index);
  if (rest.length > 0 && rest[0] !== '--') return null;
  return { script, prefix: words.slice(0, index), extra: rest.slice(1) };
}

// What only a shell reads: several commands, pipes, redirections, quotes, escapes and variables. A glob is left as it
// is: a script's shell expands it, and node --test, the runner that takes globs on its own, reads it itself.
const SHELL = /[|&;<>()$`"'\\\n]/u;

// The one command an npm script runs, as words; refused when the script is missing or is shell (several commands,
// pipes, quotes or variables).
async function scriptWords(root, script, shown) {
  let scripts;
  try { scripts = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).scripts; } catch { scripts = null; }
  const text = scripts?.[script];
  if (typeof text !== 'string' || text.trim() === '') {
    refuse('PASS_FIX_RUNNER_UNKNOWN', `\`${shown}\` runs the npm script ${script}, which package.json does not declare.`, { command: shown });
  }
  if (SHELL.test(text)) {
    refuse('PASS_FIX_RUNNER_UNKNOWN', `\`${shown}\` runs the npm script ${script}, \`${text}\`, which is not one plain command (no &&, pipes, `
      + 'quotes or variables), so Genesis cannot tell which runner it is.', { command: shown });
  }
  return text.trim().split(/\s+/u);
}

// The command the Stack's `## Test files` section gives a Verification label: `- Files of \`label\`: \`cmd\` ...`,
// optionally `, listed with \`--option\`...` before its colon. Null when the section or its entry is absent.
function testFilesCommand(stack, label) {
  const section = stack.extensions?.find(({ name }) => name === 'Test files');
  for (const line of section?.lines ?? []) {
    const entry = /^- Files of `([^`\r\n]+)`(?:, listed with(?: `[^`\r\n]+`)+)?:[ \t]+(.+)$/u.exec(line.trim());
    if (entry && entry[1] === label) return parseBacktickedArguments(entry[2].trim());
  }
  return null;
}

/**
 * The command a fix check runs a finding's tests with, resolved to a runner of the table: `command`, a string split
 * into words and never given to a shell, else the Stack's `## Test files` entry for its first Verification's label,
 * else that Verification's own command. An npm script (`npm test`, `npm run <x>`) is read as its one command in
 * package.json, the files then going after its `--`. Answers `{ runner, words, shown, npm }`; refused
 * PASS_FIX_COMMAND_REQUIRED with no command at all, PASS_FIX_RUNNER_UNKNOWN for one no runner takes.
 */
export async function resolveTestCommand({ root, stack, command = null }) {
  let words;
  if (command !== null && command !== undefined) {
    if (typeof command !== 'string' || command.trim() === '') refuse('PASS_FIX_COMMAND_REQUIRED', '--command is the command that runs the finding\'s tests.');
    words = command.trim().split(/\s+/u);
  } else {
    const verification = stack.verificationCommands?.[0];
    if (!verification) refuse('PASS_FIX_COMMAND_REQUIRED', 'The Stack declares no Verification command; give the one that runs the finding\'s tests with --command.');
    words = testFilesCommand(stack, verification.label) ?? verification.argv;
  }
  const shown = words.join(' ');
  if (command !== null && command !== undefined && SHELL.test(command)) {
    refuse('PASS_FIX_RUNNER_UNKNOWN', `--command \`${shown}\` is split into words and run without a shell, so it takes no quotes, `
      + 'pipes or variables; give the test runner\'s own command.', { command: shown });
  }
  const npm = npmScript(words);
  if (npm) {
    const script = await scriptWords(root, npm.script, shown);
    return { runner: runnerOf([...script, ...npm.extra], shown), words: [...npm.prefix, '--', ...npm.extra], shown, npm: true };
  }
  return { runner: runnerOf(words, shown), words, shown, npm: false };
}

/** The argv and environment of one run of `files` with `resolved`, its report written to `out`. */
export function testRun(resolved, files, out) {
  const { args, env } = resolved.runner.report(out);
  return { argv: [...resolved.words, ...args, ...files], env };
}

/**
 * The tests a run's report at `out` names, read by `runnerId`'s reader; refused PASS_FIX_RESULTS_UNREADABLE when the
 * run wrote none or one that can't be read: then nobody can tell which tests ran.
 */
export async function readTestReport(runnerId, out, { root }) {
  let text;
  try { text = await readFile(out, 'utf8'); } catch { text = null; }
  if (text === null || text.trim() === '') {
    refuse('PASS_FIX_RESULTS_UNREADABLE', `${runnerId} wrote no report, so Genesis can't tell which tests ran.`, { runner: runnerId });
  }
  return parseTestReport(runnerId, text, { root });
}

/** A report's text as its tests, by `runnerId`'s reader; refused PASS_FIX_RESULTS_UNREADABLE when it can't be read. */
export function parseTestReport(runnerId, text, { root }) {
  try {
    return testRunner(runnerId).read(text, { root });
  } catch (error) {
    return refuse('PASS_FIX_RESULTS_UNREADABLE', `${runnerId}'s report could not be read (${error.message}), so Genesis can't tell which tests ran.`, { runner: runnerId });
  }
}

/**
 * The run's results for the named `files` only: counts of passed, failed and skipped tests, the failing names (at most
 * FAILING_KEPT), each test's name and status, and the named files of which no test executed.
 */
export function namedResults(tests, files) {
  const named = tests.filter(({ file }) => files.includes(file));
  const count = (status) => named.filter((test) => test.status === status).length;
  const executed = new Set(named.filter(({ status }) => status !== 'skipped').map(({ file }) => file));
  return {
    passed: count('passed'),
    failed: count('failed'),
    skipped: count('skipped'),
    failing: named.filter(({ status }) => status === 'failed').map(({ name }) => name).slice(0, FAILING_KEPT),
    tests: named.map(({ file, name, status }) => ({ file, name, status })),
    unran: files.filter((file) => !executed.has(file)),
  };
}
