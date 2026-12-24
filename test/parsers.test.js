import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { access, chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { installParsers, listParsers, verifyParsers } from '../src/index.js';
import { npmCliPath, parserEnvironment } from '../src/index/code-indexers/parsers.js';
import { sha256 } from '../src/index/utils.js';
import { runCliInProcess } from './helpers.js';

const exec = promisify(execFile);
const cli = path.resolve('bin/genesis.js');
const sourceModules = path.resolve('node_modules');

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'genesis parsers '));
  t.after(() => rm(root, { force: true, recursive: true }));
  const bin = path.join(root, 'bin');
  await mkdir(bin);
  const calls = path.join(root, 'calls.jsonl');
  const npm = path.join(bin, 'npm');
  await writeFile(npm, `#!${process.execPath}
    const fs = require('node:fs/promises');
    const path = require('node:path');
    (async () => {
      const args = process.argv.slice(2);
      await fs.appendFile(${JSON.stringify(calls)}, JSON.stringify(args) + '\\n');
      if (process.env.PARSER_TEST_FAIL === '1') process.exit(17);
      if (process.env.PARSER_TEST_WAIT === '1') await new Promise(resolve => setTimeout(resolve, 30000));
      const prefix = args[args.indexOf('--prefix') + 1];
      const name = args.at(-1).slice(0, args.at(-1).lastIndexOf('@'));
      for (const dependency of [name, '@ast-grep/setup-lang']) {
        await fs.cp(path.join(${JSON.stringify(sourceModules)}, dependency), path.join(prefix, 'node_modules', dependency), { recursive: true });
      }
      // As a package with no prebuild for this platform, built from source instead: the parser sits outside prebuilds.
      if (process.env.PARSER_TEST_NO_PREBUILD === '1') {
        const packageRoot = path.join(prefix, 'node_modules', name);
        const platform = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }[process.platform];
        const arch = { x64: 'X64', arm64: 'ARM64' }[process.arch];
        await fs.rename(path.join(packageRoot, 'prebuilds', 'prebuild-' + platform + '-' + arch, 'parser.so'), path.join(packageRoot, 'parser.so'));
        await fs.rm(path.join(packageRoot, 'prebuilds', 'prebuild-' + platform + '-' + arch), { recursive: true });
      }
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `);
  await chmod(npm, 0o755);
  const directory = path.join(root, 'cache');
  // Only this fixture's parser settings: a host's own GENESIS_* settings, such as disabled automatic installation, stay out.
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GENESIS_')));
  const environment = { ...inherited, PATH: `${bin}${path.delimiter}${process.env.PATH}`, GENESIS_PARSER_ROOT: directory };
  return { root, directory, environment, calls };
}

test('listing and importing Genesis do not install or map any native parser', async (t) => {
  const f = await fixture(t);
  const listed = await listParsers({ directory: f.directory });
  assert.equal(listed.parsers.length, 12);
  assert.equal(listed.parsers[0].status, 'built-in');
  assert.ok(listed.parsers.slice(1).every(parser => parser.status === 'missing'));
  await assert.rejects(access(f.directory), { code: 'ENOENT' });
  await assert.rejects(access(f.calls), { code: 'ENOENT' });
  if (process.platform === 'linux') {
    const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', `
      await import(${JSON.stringify(path.resolve('src/index.js'))});
      const fs = await import('node:fs/promises');
      console.log((await fs.readFile('/proc/self/maps', 'utf8')).includes('/@ast-grep/'));
    `]);
    assert.equal(stdout.trim(), 'false');
  }
});

test('install verifies the pinned parser, trims it to this platform, and reuses it offline', async (t) => {
  const f = await fixture(t);
  const options = { directory: f.directory, languages: ['python'], environment: f.environment };
  await Promise.all([installParsers(options), installParsers(options)]);
  const calls = (await readFile(f.calls, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].at(-1), '@ast-grep/lang-python@0.0.6');
  assert.ok(calls[0].includes('--ignore-scripts'));
  const packageRoot = path.join(f.directory, 'python/0.0.6', `${process.platform}-${process.arch}`, 'node_modules/@ast-grep/lang-python');
  assert.equal((await readdir(path.join(packageRoot, 'prebuilds'))).length, 1);
  const installed = path.join(f.directory, 'python/0.0.6', `${process.platform}-${process.arch}`);
  if (process.platform !== 'win32') {
    assert.equal((await stat(installed)).mode & 0o777, (await stat(path.dirname(installed))).mode & 0o777,
      'the installed parser is as readable as its version directory, not private to the installer');
  }
  await assert.rejects(access(path.join(packageRoot, 'src')), { code: 'ENOENT' });
  await installParsers({ ...options, environment: { ...f.environment, PARSER_TEST_FAIL: '1' } });
  await verifyParsers(options);
  assert.equal((await readFile(f.calls, 'utf8')).trim().split('\n').length, 1);
  assert.equal((await listParsers(options)).parsers.find(parser => parser.language === 'python').status, 'installed');
});

test('failed installation preserves existing parsers and leaves no partial installation', async (t) => {
  const f = await fixture(t);
  await installParsers({ directory: f.directory, languages: ['python'], environment: f.environment });
  await assert.rejects(installParsers({
    directory: f.directory, languages: ['ruby'], environment: { ...f.environment, PARSER_TEST_FAIL: '1' },
  }), { code: 'PARSER_INSTALL_FAILED' });
  assert.deepEqual(await readdir(path.join(f.directory, 'ruby/0.0.7')), []);
  await verifyParsers({ directory: f.directory, languages: ['python'] });
});

test('first-use indexing installs only a selected language with matching files and reports disabled installation', async (t) => {
  const f = await fixture(t);
  const loader = path.resolve('src/index/code-indexers/ast-grep.js');
  const source = 'def hello():\n  return 1\n';
  await writeFile(path.join(f.root, 'example.py'), source);
  const { extractCodeIndexes } = await import('../src/index/code-indexers/ast-grep.js');
  await extractCodeIndexes({ indexers: ['python'], files: [], projectRoot: f.root });
  await extractCodeIndexes({ indexers: ['javascript'], files: [{ path: 'example.py' }], projectRoot: f.root });
  await assert.rejects(access(f.calls), { code: 'ENOENT' });
  const script = `
    const { extractCodeIndexes } = await import(${JSON.stringify(loader)});
    const indexed = await extractCodeIndexes({ indexers: ['python'], files: [{ path: 'example.py', hash: ${JSON.stringify(sha256(source))} }], projectRoot: ${JSON.stringify(f.root)} });
    if (indexed.diagnostics.length) throw new Error(JSON.stringify(indexed.diagnostics));
    console.log(indexed.contributions[0].files[0].functions.length);
  `;
  const result = await exec(process.execPath, ['--input-type=module', '-e', script], { env: f.environment });
  assert.equal(result.stdout.trim(), '1');
  assert.match(result.stderr, /Preparing python code indexing/u);
  assert.deepEqual(await readdir(f.directory), ['python']);
  await exec(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...f.environment, GENESIS_PARSER_AUTO_INSTALL: '0', PARSER_TEST_FAIL: '1' },
  });
  await assert.rejects(exec(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...f.environment, GENESIS_PARSER_ROOT: path.join(f.root, 'empty'), GENESIS_PARSER_AUTO_INSTALL: '0' },
  }), error => /PARSER_NOT_INSTALLED/u.test(error.stderr));
});

test('CLI parser management works outside a project and verifies a relocated installation', async (t) => {
  const f = await fixture(t);
  const options = { cwd: f.root, env: f.environment };
  const installed = await exec(process.execPath, [cli, 'parsers', 'install', 'python', '--json'], options);
  assert.deepEqual(JSON.parse(installed.stdout).languages, ['python']);
  const { rename } = await import('node:fs/promises');
  const relocated = path.join(f.root, 'relocated');
  await rename(f.directory, relocated);
  const checked = await exec(process.execPath, [cli, 'parsers', 'verify', 'python', '--directory', relocated, '--json'], options);
  assert.equal(JSON.parse(checked.stdout).status, 'ready');
  // As text: the directory, then what was verified, or each parser and its status.
  const verifiedText = await runCliInProcess(['parsers', 'verify', 'python', '--directory', relocated]);
  assert.equal(verifiedText.stdout, `Parser directory: ${relocated}\nParsers verified: python\n`, verifiedText.stderr);
  const languages = (await listParsers({ directory: relocated })).parsers.map(({ language }) => language);
  const status = { javascript: 'built-in', python: 'installed' };
  assert.equal((await runCliInProcess(['parsers', 'list', '--directory', relocated])).stdout,
    [`Parser directory: ${relocated}`, ...languages.map((language) => `${language}: ${status[language] ?? 'missing'}`), ''].join('\n'));
  await assert.rejects(exec(process.execPath, [cli, 'parsers', 'verify', '--all', '--directory', relocated], options), /PARSER_NOT_INSTALLED/u);
  await assert.rejects(exec(process.execPath, [cli, 'parsers', 'install', 'python', '--all'], options), /PARSER_SELECTION_INVALID/u);
  await assert.rejects(installParsers({ directory: f.directory, environment: f.environment }), { code: 'PARSER_SELECTION_REQUIRED', message: 'Name a parser or use --all.' });
  await assert.rejects(exec(process.execPath, [cli, 'parsers', 'install', 'unknown'], options), /PARSER_UNKNOWN/u);
});

test('CLI cancellation stops preparation and removes only its staging directory', async (t) => {
  const f = await fixture(t);
  const child = spawn(process.execPath, [cli, 'parsers', 'install', 'python'], {
    cwd: f.root, env: { ...f.environment, PARSER_TEST_WAIT: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => { if (child.exitCode === null) child.kill('SIGKILL'); });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const closed = new Promise(resolve => child.once('close', resolve));
  for (let attempt = 0; ; attempt += 1) {
    try { await access(f.calls); break; } catch (error) {
      if (attempt > 200) throw error;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
  }
  child.kill('SIGINT');
  assert.equal(await closed, 1);
  assert.match(stderr, /PROCESS_ABORTED/u);
  assert.deepEqual(await readdir(path.join(f.directory, 'python/0.0.6')), []);
});

test('independent CLI installers can atomically prepare the same parser', async (t) => {
  const f = await fixture(t);
  const args = [cli, 'parsers', 'install', 'python', '--json'];
  const options = { cwd: f.root, env: f.environment };
  const results = await Promise.all([exec(process.execPath, args, options), exec(process.execPath, args, options)]);
  assert.ok(results.every(result => JSON.parse(result.stdout).status === 'ready'));
  assert.deepEqual(await readdir(path.join(f.directory, 'python/0.0.6')), [`${process.platform}-${process.arch}`]);
  await verifyParsers({ languages: ['python'], directory: f.directory });
});

test('on Windows, parsers install with npm itself even when pnpm or Yarn started Genesis', () => {
  const node = 'C:\\node\\node.exe';
  const bundled = 'C:\\node\\node_modules\\npm\\bin\\npm-cli.js';
  assert.equal(npmCliPath({ npm_execpath: 'C:\\npm\\bin\\npm-cli.js' }, 'win32', node), 'C:\\npm\\bin\\npm-cli.js');
  for (const other of ['C:\\pnpm\\bin\\pnpm.cjs', 'C:\\yarn\\bin\\yarn.js', undefined]) assert.equal(npmCliPath({ npm_execpath: other }, 'win32', node), bundled, other);
  assert.equal(npmCliPath({ npm_execpath: 'C:\\pnpm\\bin\\pnpm.cjs' }, 'linux', '/usr/bin/node'), null);
});

// 24 Dec 2026: a damaged installation could only be removed by hand. An explicit install now replaces it with a fresh,
// verified copy and keeps the damaged one beside it; verification and first-use indexing still only report it.
test('an explicit install replaces a damaged installation and keeps it aside; automatic installs refuse it', async (t) => {
  const f = await fixture(t);
  const options = { directory: f.directory, languages: ['python'], environment: f.environment };
  await installParsers(options);
  const installed = path.join(f.directory, 'python/0.0.6', `${process.platform}-${process.arch}`);
  await rm(path.join(installed, 'node_modules/@ast-grep/lang-python/index.js'));
  const fix = 'Run genesis parsers install python to replace it; the damaged copy is kept beside it.';
  await assert.rejects(verifyParsers(options), error => error.code === 'PARSER_INSTALL_INVALID' && error.message.endsWith(fix));
  // The listing names it invalid, with the same instruction, instead of failing the whole list.
  const damagedEntry = (await listParsers(options)).parsers.find(parser => parser.language === 'python');
  assert.equal(damagedEntry.status, 'invalid');
  assert.ok(damagedEntry.message.endsWith(fix), damagedEntry.message);
  const damagedList = (await runCliInProcess(['parsers', 'list', '--directory', f.directory])).stdout;
  assert.ok(damagedList.split('\n').includes(`python: invalid — ${damagedEntry.message}`), damagedList);
  const { prepareCodeParsers } = await import('../src/index/code-indexers/parsers.js');
  const automatic = await prepareCodeParsers(['python'], { environment: f.environment });
  assert.equal(automatic.errors.python.code, 'PARSER_INSTALL_INVALID');
  assert.equal((await readFile(f.calls, 'utf8')).trim().split('\n').length, 1, 'an automatic install does not replace it');
  const progress = [];
  const result = await installParsers({ ...options, onProgress: message => progress.push(message) });
  assert.equal(result.replaced.length, 1);
  const aside = result.replaced[0].damaged;
  assert.equal(path.dirname(aside), path.dirname(installed));
  assert.ok(path.basename(aside).startsWith(`${path.basename(installed)}.damaged-`), aside);
  await assert.rejects(access(path.join(aside, 'node_modules/@ast-grep/lang-python/index.js')), { code: 'ENOENT' });
  assert.ok(progress.some(message => message.includes(aside)), progress.join('\n'));
  await verifyParsers(options);
  assert.equal((await listParsers(options)).parsers.find(parser => parser.language === 'python').status, 'installed');

  // The command line names the replaced installation and where the damaged one is kept.
  await rm(path.join(installed, 'node_modules/@ast-grep/lang-python/index.js'));
  const replaced = await runCliInProcess(['parsers', 'install', 'python', '--directory', f.directory], { environment: { PATH: f.environment.PATH } });
  assert.equal(replaced.code, 0, replaced.stderr);
  const kept = (await readdir(path.dirname(installed))).filter(name => name.startsWith(`${path.basename(installed)}.damaged-`))
    .map(name => path.join(path.dirname(installed), name)).filter(name => name !== aside);
  assert.equal(kept.length, 1, kept.join('\n'));
  assert.equal(replaced.stdout, `Parser directory: ${f.directory}\nParsers verified: python\npython: replaced a damaged installation, kept at ${kept[0]}\n`);
});

test('an extensionless executable whose shebang is not a shell prepares no shell parser', async (t) => {
  const f = await fixture(t);
  const loader = path.resolve('src/index/code-indexers/ast-grep.js');
  const files = { 'tools/tool': '#!/usr/bin/env node\nconsole.log(1);\n', 'tools/run': '#!/bin/sh\nmain() { echo 1; }\n' };
  await mkdir(path.join(f.root, 'tools'));
  for (const [file, source] of Object.entries(files)) await writeFile(path.join(f.root, file), source, { mode: 0o755 });
  const extract = names => `
    const { extractCodeIndexes } = await import(${JSON.stringify(loader)});
    const files = ${JSON.stringify(names.map(name => ({ path: name, hash: sha256(files[name]), mode: 0o100755 })))};
    const indexed = await extractCodeIndexes({ indexers: ['shell'], files, projectRoot: ${JSON.stringify(f.root)} });
    console.log(JSON.stringify(indexed.contributions[0].files.map(file => file.path)));
  `;
  const node = await exec(process.execPath, ['--input-type=module', '-e', extract(['tools/tool'])], { env: f.environment });
  assert.equal(node.stdout.trim(), '[]');
  await assert.rejects(access(f.calls), { code: 'ENOENT' }, 'no parser installation was attempted');
  // A shell shebang still prepares the parser (this fixture's installer has only Python to give).
  await exec(process.execPath, ['--input-type=module', '-e', extract(['tools/tool', 'tools/run'])], { env: f.environment });
  assert.deepEqual((await readFile(f.calls, 'utf8')).trim().split('\n').map(line => JSON.parse(line).at(-1)), ['@ast-grep/lang-bash@0.0.8']);
});

test('the parser environment is one absolute directory and an automatic installation of 0 or 1', () => {
  const environment = { XDG_CACHE_HOME: path.resolve('/cache-home') };
  assert.deepEqual(parserEnvironment({ environment }), { GENESIS_PARSER_ROOT: path.join(environment.XDG_CACHE_HOME, 'genesis', 'parsers'), GENESIS_PARSER_AUTO_INSTALL: '1' });
  const declared = { GENESIS_PARSER_ROOT: path.resolve('/declared'), GENESIS_PARSER_AUTO_INSTALL: '0' };
  assert.deepEqual(parserEnvironment({ environment: declared }), declared);
  // Options win over the environment, and a yes or no becomes 1 or 0.
  assert.deepEqual(parserEnvironment({ directory: path.resolve('/chosen'), autoInstall: true, environment: declared }), { GENESIS_PARSER_ROOT: path.resolve('/chosen'), GENESIS_PARSER_AUTO_INSTALL: '1' });
  assert.equal(parserEnvironment({ autoInstall: false, environment }).GENESIS_PARSER_AUTO_INSTALL, '0');
  assert.throws(() => parserEnvironment({ environment: { ...declared, GENESIS_PARSER_AUTO_INSTALL: 'yes' } }), { code: 'PARSER_POLICY_INVALID' });
  assert.throws(() => parserEnvironment({ directory: 'relative/parsers', environment }), { code: 'PARSER_ROOT_INVALID' });
  assert.throws(() => parserEnvironment({ environment: { GENESIS_PARSER_ROOT: 'relative/parsers' } }), { code: 'PARSER_ROOT_INVALID' });
});

test('a parser with no packaged binary for this platform is refused and nothing is installed', async (t) => {
  const f = await fixture(t);
  await assert.rejects(installParsers({ directory: f.directory, languages: ['python'], environment: { ...f.environment, PARSER_TEST_NO_PREBUILD: '1' } }),
    { code: 'PARSER_PLATFORM_UNSUPPORTED' });
  assert.deepEqual(await readdir(path.join(f.directory, 'python/0.0.6')), []);
  assert.equal((await listParsers({ directory: f.directory })).parsers.find(parser => parser.language === 'python').status, 'missing');
});
