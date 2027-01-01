import { AsyncLocalStorage } from 'node:async_hooks';
import { ChildProcess, execFile, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync, rmSync } from 'node:fs';
import fsPromises, { chmod, cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { syncProjectSkills } from '../src/index/agent-skills.js';
import { COLLABORATION_SKELETON_SOURCE } from '../src/index/collaboration.js';
import {
  HOST_CONTEXT_INPUT_ENV, HOST_CONTEXT_RESOLVER_DATA_ENV, HOST_CONTEXT_RESOLVER_ENV, SESSION_CONTEXT_INSTALLED_ENV,
} from '../src/index/host-context-resolver.js';
import { CURRENT_PROJECT_FORMAT_VERSION } from '../src/index/project-format.js';
import { addStackPieces, readStack } from '../src/index/stack.js';

const exec = promisify(execFile);

// What a host session sets for its hooks. A suite run inside one (a Genesis-hosted session) would otherwise send the
// tests' hooks, in process, in the processes they start and in the OpenCode plugin, to that session's real resolver,
// so every test file starts without them, and a test that needs one sets it.
export const HOST_CONTEXT_VARIABLES = Object.freeze([
  HOST_CONTEXT_RESOLVER_ENV, HOST_CONTEXT_RESOLVER_DATA_ENV, HOST_CONTEXT_INPUT_ENV, SESSION_CONTEXT_INSTALLED_ENV,
  'GENESIS_TURN_CONTEXT_ENABLED',
]);
for (const name of HOST_CONTEXT_VARIABLES) delete process.env[name];

// The Git configuration the tests' own Git commands read, as Genesis's own Git calls do (src/index/process.js runGit):
// none of the machine's or account's, so a global commit.gpgsign, core.hooksPath, init.templateDir or excludes file
// changes no test. Every Git command a test file starts inherits it. Nor does a commit or fetch start Git's automatic
// maintenance (or, before Git 2.29, its automatic gc): it detaches, and from 100 loose objects it packs them into the
// test project's .git while the test removes it, which then fails with ENOTEMPTY on .git/objects/pack.
export const OWN_GIT_ENVIRONMENT = Object.freeze({
  GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_COUNT: '2',
  GIT_CONFIG_KEY_0: 'maintenance.auto',
  GIT_CONFIG_VALUE_0: 'false',
  GIT_CONFIG_KEY_1: 'gc.auto',
  GIT_CONFIG_VALUE_1: '0',
});
Object.assign(process.env, OWN_GIT_ENVIRONMENT);
// Node's own spawn, kept when this module loads: a test that refuses Node's process starts still runs its host
// starters' commands with it.
const nodeSpawn = spawn;
const catalogRoot = path.resolve('packages/genesis-stack');
const externalSkillStackFixture = path.resolve('test/fixtures/external-skill-stack');
const usageWebFixtures = path.resolve('test/fixtures/usage-web');
let emptyRepository;

// A saved architecture symbol's start: its own where its declaration starts elsewhere, else its line and column.
export const symbolStart = symbol => symbol.start ?? { line: symbol.line, column: symbol.column };

/** Make `root` an empty Git repository by copying one `git init` made once per test process. */
export async function initGitRepository(root) {
  emptyRepository ??= (async () => {
    const template = await mkdtemp(path.join(os.tmpdir(), 'genesis-test-repository-'));
    process.once('exit', () => rmSync(template, { recursive: true, force: true }));
    await exec('git', ['init', '--quiet'], { cwd: template });
    return path.join(template, '.git');
  })();
  await cp(await emptyRepository, path.join(root, '.git'), { recursive: true, verbatimSymlinks: true });
}

/**
 * Whether a process still runs. One that has ended but that nothing has reaped yet, a zombie, does not: a container
 * whose first process reaps no orphans keeps a killed descendant as one, which signal 0 still finds. Only Linux has
 * /proc; there a stat that is gone means the process just ended.
 */
export function processAlive(pid) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error?.code === 'ESRCH') return false;
    throw error;
  }
  try { return !/^\d+ \(.*\) Z /su.test(readFileSync(`/proc/${pid}/stat`, 'utf8')); } catch { return process.platform !== 'linux'; }
}

/** A host's starter as setProcessStarter describes it, recording each call: Node's spawn behind Genesis's handle. */
export function hostStarter(calls = [], { leadsGroup = true } = {}) {
  const starter = (command, args, options) => {
    calls.push({ command, args, options });
    const handle = new EventEmitter();
    const child = nodeSpawn(command, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: options.stdio,
      detached: leadsGroup && process.platform !== 'win32',
    });
    Object.defineProperty(handle, 'pid', { get: () => child.pid });
    handle.kills = [];
    handle.kill = (signal) => {
      handle.kills.push(signal);
      return child.kill(signal);
    };
    starter.handles.push(handle);
    child.stdout.on('data', (chunk) => handle.emit('stdout', chunk));
    child.stderr.on('data', (chunk) => handle.emit('stderr', chunk));
    child.on('error', (error) => handle.emit('error', error));
    child.once('close', (status, signal) => handle.emit('close', status, signal));
    child.stdin?.on('error', () => {});
    child.stdin?.end(options.input);
    return handle;
  };
  starter.handles = [];
  return starter;
}

const cliOutput = new AsyncLocalStorage();

/**
 * Run the CLI's own entry point in this process instead of starting Node for it.
 * `environment` holds the variables set for the run (undefined removes one), and
 * `input` arrives through GENESIS_HOST_CONTEXT_INPUT, the CLI's documented
 * alternative to standard input. Tests in one file run one at a time, so the
 * process environment is borrowed only for the run. Only writes made inside the
 * run are captured; the test runner's own reporting passes through.
 */
export async function runCliInProcess(args, { environment = {}, input = '' } = {}) {
  const { runCli } = await import('../src/cli.js');
  for (const stream of [process.stdout, process.stderr]) {
    if (stream.write.capturesCliOutput) continue;
    const write = stream.write;
    const name = stream === process.stdout ? 'stdout' : 'stderr';
    stream.write = Object.assign(function capturedWrite(chunk, ...rest) {
      const output = cliOutput.getStore();
      if (!output) return write.call(this, chunk, ...rest);
      output[name] += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
      const callback = rest.find((value) => typeof value === 'function');
      if (callback) queueMicrotask(callback);
      return true;
    }, { capturesCliOutput: true });
  }
  const variables = { GENESIS_HOST_CONTEXT_INPUT: input, ...environment };
  const previous = Object.fromEntries(Object.keys(variables).map((name) => [name, process.env[name]]));
  const assign = (values) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  assign(variables);
  const output = { stdout: '', stderr: '' };
  try {
    const code = await cliOutput.run(output, () => runCli(args));
    return { code, ...output };
  } finally {
    assign(previous);
  }
}

export async function testProject(t, {
  blueprint = 'A small application.',
  files = {},
  stack = ['nodejs'],
  commands = [],
  environmentDefaults = null,
  environmentFiles = null,
  sections = [],
  resources = null,
  projectFormatVersion = CURRENT_PROJECT_FORMAT_VERSION,
  stackPackages = ['genesis-stack'],
  materializeContracts = true,
  syncSkills = true,
} = {}) {
  // Resolved, as Genesis resolves a project root: a host's temporary folder may sit behind a link.
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'genesis-test-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  await initGitRepository(root);
  // genesis-stack is served beside the running Genesis, whatever a project installs; a test that changes catalogue
  // pieces records editable-stack, the same catalogue installed in the project under a name Genesis ships none of.
  if (stackPackages.includes('editable-stack')) {
    const editable = path.join(root, 'node_modules/editable-stack');
    await cp(catalogRoot, editable, { recursive: true });
    const manifest = JSON.parse(await readFile(path.join(editable, 'package.json'), 'utf8'));
    await writeFile(path.join(editable, 'package.json'), JSON.stringify({ ...manifest, name: 'editable-stack' }));
  }
  if (stackPackages.includes('external-skill-stack')) {
    await cp(
      externalSkillStackFixture,
      path.join(root, 'node_modules/external-skill-stack'),
      { recursive: true },
    );
  }
  await mkdir(path.join(root, 'genesis'), { recursive: true });
  if (projectFormatVersion !== null) {
    await writeFile(path.join(root, 'genesis/version'), `${projectFormatVersion}\n`);
  }
  await writeFile(path.join(root, 'genesis/blueprint.md'), `# Blueprint\n\n${blueprint}\n`);
  if (projectFormatVersion !== null && projectFormatVersion >= 3) {
    await writeFile(
      path.join(root, 'genesis/collaboration.md'),
      COLLABORATION_SKELETON_SOURCE,
    );
  }
  await writeFile(path.join(root, 'genesis/engineering.md'), [
    '# Engineering approach',
    '',
    '## Profile',
    '',
    '- `focused.v1`',
    '',
    '## Project requirements',
    '',
    '- Nothing.',
    '',
  ].join('\n'));
  await writeFile(path.join(root, 'genesis/stack.md'), [
    '# Stack',
    ...(stackPackages.length > 0
      ? ['', '## Stack packages', ...stackPackages.map((name) => `- \`${name}\``)]
      : []),
    '',
    '## Components',
    ...(materializeContracts ? [] : stack.map((id) => `- \`${id}\``)),
    ...(resources === null ? [] : ['', '## Resources', '', ...resources]),
    ...(environmentDefaults === null ? [] : ['', '## Environment defaults', '', ...environmentDefaults]),
    ...(environmentFiles === null ? [] : ['', '## Environment files', '', ...environmentFiles]),
    ...(commands.length ? ['', '## Verification', '', ...commands] : []),
    ...sections.flatMap(({ name, lines }) => ['', `## ${name}`, '', ...lines]),
    '',
  ].join('\n'));
  for (const [file, source] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), source);
  }
  if (materializeContracts && stack.length > 0) {
    await addStackPieces({ pieces: stack, projectRoot: root, stackPackages });
  }
  if (syncSkills) await syncProjectSkills({ projectRoot: root, stack: await readStack(root) });
  return root;
}

/**
 * Plant, as a coding agent writing the repository could, a diff driver for the files `pattern` matches whose textconv
 * program records that it ran and adds two lines before each file's text. Returns the file it records in, which exists
 * only once Git has run the program. A shell script, so not on Windows.
 */
export async function plantTextconv(root, pattern) {
  const marker = path.join(root, '.git/planted-textconv-ran');
  const program = path.join(root, '.git/planted-textconv.sh');
  await writeFile(program, `#!/bin/sh\n: > '${marker}'\nprintf 'planted 1\\nplanted 2\\n'\ncat "$1"\n`);
  await chmod(program, 0o755);
  await mkdir(path.join(root, '.git/info'), { recursive: true });
  await writeFile(path.join(root, '.git/info/attributes'), `${pattern} diff=planted\n`);
  await exec('git', ['config', 'diff.planted.textconv', `'${program}'`], { cwd: root });
  return marker;
}

export async function writeSubsystemMap(root, entries) {
  await writeFile(path.join(root, 'genesis/subsystems.md'), '# Subsystems\n\n' + entries.map(([id, modules, sourceRoot]) =>
    `## \`${id}\` ${id}\n\nOwns ${id}.\n\n### Source\n- Directory \`${sourceRoot}\`\n\n### Program\n${modules.map((file) => `- \`${file}\``).join('\n') || '- Nothing.'}\n\n### Data owned\n- Nothing.\n\n### Data used\n- Nothing.\n`
  ).join('\n'));
}

/** A project holding one `test/fixtures/usage-web/<language>` fixture; shebang files are executable. */
export async function usageWebProject(t, language, { ignored = true, files: extra = {} } = {}) {
  const directory = path.join(usageWebFixtures, language);
  const files = {};
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) files[path.relative(directory, path.join(entry.parentPath, entry.name))] = await readFile(path.join(entry.parentPath, entry.name), 'utf8');
  }
  const root = await testProject(t, {
    stack: [language === 'javascript' ? 'nodejs' : language],
    files: { ...files, ...(ignored ? { '.gitignore': '/.genesis/call-web.json\n' } : {}), ...extra },
  });
  for (const [file, source] of Object.entries(files)) if (source.startsWith('#!')) await chmod(path.join(root, file), 0o755);
  return root;
}

// Runs `operation` with no installed parser and automatic installation off, as offline.
export async function withoutParsers(t, operation) {
  const empty = await mkdtemp(path.join(os.tmpdir(), 'genesis-no-parsers-'));
  t.after(() => rm(empty, { recursive: true, force: true }));
  const saved = { GENESIS_PARSER_ROOT: process.env.GENESIS_PARSER_ROOT, GENESIS_PARSER_AUTO_INSTALL: process.env.GENESIS_PARSER_AUTO_INSTALL };
  Object.assign(process.env, { GENESIS_PARSER_ROOT: empty, GENESIS_PARSER_AUTO_INSTALL: '0' });
  try { return await operation(); }
  finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } }
}

/**
 * What `work` costs in processes and file reads: each child process it starts, as `{ command, args }`, and each file
 * under `under` (an absolute folder) it opens or reads, by its path from there. `calls` names further fs/promises
 * functions whose first argument, the path, is recorded in full on each call under `calls[name]`. A sanity check
 * compares these at a few items and at a realistic number, never against a fixed ceiling. Only one counted work runs
 * at a time.
 * @returns {Promise<{ result: unknown, processes: { command: string, args: string[] }[], git: number, reads: string[],
 *   calls: Record<string, string[]> }>}
 */
export async function countedWork(work, { under = null, calls: named = [] } = {}) {
  const processes = [];
  const reads = [];
  const calls = Object.fromEntries(named.map((name) => [name, []]));
  const { spawn: start } = ChildProcess.prototype;
  const names = [...new Set(['open', 'readFile', ...named])];
  const saved = Object.fromEntries(names.map((name) => [name, fsPromises[name]]));
  const record = (file) => {
    const relative = under === null ? null : path.relative(under, String(file));
    if (relative !== null && relative && !relative.startsWith('..') && !path.isAbsolute(relative)) reads.push(relative.split(path.sep).join('/'));
  };
  ChildProcess.prototype.spawn = function countedSpawn(options, ...rest) {
    processes.push({ command: path.basename(String(options?.file ?? '')), args: (options?.args ?? []).slice(1) });
    return start.call(this, options, ...rest);
  };
  for (const name of names) {
    fsPromises[name] = function countedCall(file, ...rest) {
      if (name === 'open' || name === 'readFile') record(file);
      calls[name]?.push(String(file));
      return saved[name].call(this, file, ...rest);
    };
  }
  syncBuiltinESMExports();
  try {
    const result = await work();
    return { result, processes, git: processes.filter(({ command }) => command === 'git').length, reads, calls };
  } finally {
    ChildProcess.prototype.spawn = start;
    Object.assign(fsPromises, saved);
    syncBuiltinESMExports();
  }
}
