import { AsyncLocalStorage } from 'node:async_hooks';
import { access, chmod, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

import { GenesisError, fail } from '../errors.js';
import { runProcess } from '../process.js';

const require = createRequire(import.meta.url);
const PACKAGES = Object.freeze({
  bash: ['0.0.8', 'function example() { echo hello; }'],
  c: ['0.0.6', 'int example(void) { return 1; }'],
  cpp: ['0.0.6', 'int example() { return 1; }'],
  csharp: ['0.0.6', 'class Example { public int Run() { return 1; } }'],
  go: ['0.0.6', 'package example\nfunc Example() int { return 1 }'],
  java: ['0.0.7', 'class Example { public int run() { return 1; } }'],
  kotlin: ['0.0.7', 'fun example(): Int { return 1 }'],
  php: ['0.0.7', '<?php function example() { return 1; }'],
  python: ['0.0.6', 'def example():\n    return 1\n'],
  ruby: ['0.0.7', 'def example\n  1\nend'],
  rust: ['0.0.7', 'fn example() -> i32 { 1 }'],
});
const installations = new Map();
const cancellation = new AsyncLocalStorage();

export function parserAbortSignal() {
  return cancellation.getStore();
}

export function withParserCancellation(signal, operation) {
  return cancellation.run(signal, operation);
}

function parserDefinition(language) {
  if (language === 'javascript') return { language, package: '@ast-grep/napi', version: require('@ast-grep/napi/package.json').version, sample: 'function example() { return 1; }' };
  if (!Object.hasOwn(PACKAGES, language)) {
    fail('PARSER_UNKNOWN', `Unknown parser: ${language}. Run genesis parsers list.`);
  }
  const [version, sample] = PACKAGES[language];
  return { language, package: `@ast-grep/lang-${language}`, version, sample };
}

function parserRoot(directory, environment = process.env) {
  const root = directory || environment.GENESIS_PARSER_ROOT
    || path.join(environment.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'genesis', 'parsers');
  if (!path.isAbsolute(root)) fail('PARSER_ROOT_INVALID', 'The parser directory must be an absolute path.');
  return root;
}

export function parserEnvironment({ directory, autoInstall, environment = process.env } = {}) {
  const automatic = autoInstall === undefined ? environment.GENESIS_PARSER_AUTO_INSTALL ?? '1' : autoInstall ? '1' : '0';
  if (!['0', '1'].includes(automatic)) fail('PARSER_POLICY_INVALID', 'GENESIS_PARSER_AUTO_INSTALL must be 0 or 1.');
  return { GENESIS_PARSER_ROOT: parserRoot(directory, environment), GENESIS_PARSER_AUTO_INSTALL: automatic };
}

function parserLocation(definition, root) {
  return path.join(root, definition.language, definition.version, `${process.platform}-${process.arch}`);
}

async function installedParser(definition, directory) {
  if (definition.language === 'javascript') return { entry: '', packageRoot: null };
  try {
    await access(directory);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const packageRoot = path.join(directory, 'node_modules', definition.package);
  try {
    const manifest = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'));
    if (manifest.name !== definition.package || manifest.version !== definition.version) {
      throw new Error(`Expected ${definition.package}@${definition.version}.`);
    }
    const entry = path.join(packageRoot, 'index.js');
    await access(entry);
    return { entry, packageRoot };
  } catch (error) {
    // Only an explicit install replaces a damaged version, keeping it beside the fresh one for inspection.
    throw new GenesisError('PARSER_INSTALL_INVALID', `Parser installation is invalid at ${directory}: ${error.message} Run genesis parsers install ${definition.language} to replace it; the damaged copy is kept beside it.`, { directory });
  }
}

// Validate in a child so its native library is closed before moving the install,
// and preparing all languages never loads them into the hosting process.
async function verifyParser(definition, installation, signal) {
  const source = `
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const [core, entry, language, sample] = process.argv.slice(1);
    const { registerDynamicLanguage, parseAsync } = require(core);
    const definition = entry ? require(entry) : null;
    if (definition) registerDynamicLanguage({ [language]: definition });
    const root = (await parseAsync(definition ? language : 'JavaScript', sample)).root();
    if (root.findAll({ rule: { kind: 'ERROR' } }).length) throw new Error('Parser smoke check failed.');
    process.stdout.write(definition?.libraryPath || '');
  `;
  const result = await runProcess(process.execPath, [
    '--input-type=module', '-e', source,
    require.resolve('@ast-grep/napi'), installation.entry, definition.language, definition.sample,
  ], { signal, timeoutMs: 30_000, code: 'PARSER_VERIFY_FAILED' });
  return result.stdout.toString('utf8');
}

/**
 * Windows cannot spawn npm.cmd without a shell, so npm's JavaScript entry runs with Node and cache paths are never
 * interpreted as shell code; null elsewhere. npm_execpath names it only when npm started Genesis: under pnpm or Yarn it
 * names their entry, which would read npm's install flags its own way, so npm beside Node is used instead.
 */
export function npmCliPath(environment = process.env, platform = process.platform, execPath = process.execPath) {
  if (platform !== 'win32') return null;
  const declared = environment.npm_execpath;
  return declared && path.win32.basename(declared) === 'npm-cli.js' ? declared : path.win32.join(path.win32.dirname(execPath), 'node_modules/npm/bin/npm-cli.js');
}

// An installed version, or null when absent; a damaged one is 'damaged' when the caller may replace it.
async function currentParser(definition, destination, replaceDamaged) {
  try {
    return await installedParser(definition, destination);
  } catch (error) {
    if (replaceDamaged && error.code === 'PARSER_INSTALL_INVALID') return 'damaged';
    throw error;
  }
}

async function installParser(definition, root, { signal, onProgress, environment = process.env, replaceDamaged = false }) {
  const destination = parserLocation(definition, root);
  const existing = await currentParser(definition, destination, replaceDamaged);
  if (existing && existing !== 'damaged') return existing;
  let damaged = null;
  onProgress?.(`Preparing ${definition.language} code indexing (${definition.package}@${definition.version})…`);
  await mkdir(path.dirname(destination), { recursive: true });
  const staging = await mkdtemp(`${destination}.install-`);
  try {
    await writeFile(path.join(staging, 'package.json'), JSON.stringify({ private: true }));
    const npmCli = npmCliPath(environment);
    await runProcess(npmCli ? process.execPath : 'npm', [
      ...(npmCli ? [npmCli] : []),
      'install', '--prefix', staging, '--ignore-scripts', '--no-audit', '--no-fund',
      '--omit=dev', '--omit=optional', '--package-lock=false', '--save-exact',
      '--registry=https://registry.npmjs.org', `${definition.package}@${definition.version}`,
    ], { cwd: staging, env: environment, signal, timeoutMs: 180_000, code: 'PARSER_INSTALL_FAILED' });
    const installation = await installedParser(definition, staging);
    const libraryPath = await verifyParser(definition, installation, signal);
    // Node reports the loaded library by its resolved path, so compare resolved paths: a parser root behind a link
    // (a host's temporary folder, a linked cache) still holds this platform's binary.
    const prebuilds = path.join(await realpath(installation.packageRoot), 'prebuilds');
    const selected = await realpath(path.dirname(libraryPath));
    if (path.dirname(selected) !== prebuilds) {
      fail('PARSER_PLATFORM_UNSUPPORTED', `No packaged parser binary is available for ${process.platform}-${process.arch}.`);
    }
    // The prepared cache is for this host. Keep upstream metadata and loader,
    // but omit build sources and binaries for other operating systems.
    await rm(path.join(installation.packageRoot, 'src'), { recursive: true, force: true });
    for (const entry of await readdir(prebuilds)) {
      if (path.join(prebuilds, entry) !== selected) {
        await rm(path.join(prebuilds, entry), { recursive: true, force: true });
      }
    }
    await verifyParser(definition, installation, signal);
    // mkdtemp stages privately (0700); a shared parser root (for example one
    // prepared by root for service users) needs the mode an ordinary directory
    // beside it would have, or other users cannot load the parser.
    await chmod(staging, (await stat(path.dirname(destination))).mode & 0o7777);
    // Re-read: a concurrent install may have replaced the damaged version meanwhile.
    if (await currentParser(definition, destination, replaceDamaged) === 'damaged') {
      damaged = `${destination}.damaged-${new Date().toISOString().replace(/[:.]/gu, '-')}-${process.pid}`;
      try {
        await rename(destination, damaged);
        onProgress?.(`Replacing the damaged ${definition.language} parser; the damaged copy is kept at ${damaged}.`);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
        damaged = null;
      }
    }
    try {
      await rename(staging, destination);
    } catch (error) {
      // Concurrent processes may prepare the same immutable version. Only a
      // complete, independently verified directory can win the atomic rename.
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error;
      await installedParser(definition, destination);
    }
    return { ...await installedParser(definition, destination), damaged };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

function ensureInstalled(definition, root, options) {
  const key = parserLocation(definition, root);
  if (!installations.has(key)) {
    const pending = installParser(definition, root, options).finally(() => installations.delete(key));
    installations.set(key, pending);
  }
  return installations.get(key);
}

function selectedParsers(languages, all) {
  if (all && languages.length) fail('PARSER_SELECTION_INVALID', 'Choose parser names or --all, not both.');
  if (!all && !languages.length) fail('PARSER_SELECTION_REQUIRED', 'Name a parser or use --all.');
  return [...new Set(all ? ['javascript', ...Object.keys(PACKAGES)] : languages)].map(parserDefinition);
}

export async function listParsers({ directory, environment = process.env } = {}) {
  const root = parserRoot(directory, environment);
  const parsers = [{ language: 'javascript', status: 'built-in', package: '@ast-grep/napi' }];
  for (const language of Object.keys(PACKAGES)) {
    const definition = parserDefinition(language);
    try {
      const installed = await installedParser(definition, parserLocation(definition, root));
      parsers.push({ language, package: definition.package, version: definition.version, status: installed ? 'installed' : 'missing' });
    } catch (error) {
      parsers.push({ language, package: definition.package, version: definition.version, status: 'invalid', message: error.message });
    }
  }
  return { status: 'ready', directory: root, parsers };
}

export async function installParsers({ languages = [], all = false, directory, environment = process.env, signal, onProgress } = {}) {
  const definitions = selectedParsers(languages, all);
  const root = parserRoot(directory, environment);
  const replaced = [];
  for (const definition of definitions) {
    // The explicit command replaces a damaged version; first-use indexing only reports it.
    const installation = await ensureInstalled(definition, root, { signal, onProgress, environment, replaceDamaged: true });
    if (installation.damaged) replaced.push({ language: definition.language, damaged: installation.damaged });
    await verifyParser(definition, installation, signal);
  }
  return { status: 'ready', directory: root, languages: definitions.map(({ language }) => language), replaced };
}

export async function verifyParsers({ languages = [], all = false, directory, environment = process.env, signal } = {}) {
  const definitions = selectedParsers(languages, all);
  const root = parserRoot(directory, environment);
  for (const definition of definitions) {
    const installation = await installedParser(definition, parserLocation(definition, root));
    if (!installation) fail('PARSER_NOT_INSTALLED', `${definition.language} is not installed in ${root}. Run genesis parsers install ${definition.language}.`);
    await verifyParser(definition, installation, signal);
  }
  return { status: 'ready', directory: root, languages: definitions.map(({ language }) => language) };
}

export async function prepareCodeParsers(languages, { environment = process.env, signal = cancellation.getStore() } = {}) {
  const policy = parserEnvironment({ environment });
  const root = policy.GENESIS_PARSER_ROOT;
  const registrations = {};
  const errors = {};
  for (const language of new Set(languages)) {
    if (['JavaScript', 'TypeScript', 'Tsx'].includes(language)) continue;
    try {
      const definition = parserDefinition(language);
      let installation = await installedParser(definition, parserLocation(definition, root));
      if (!installation) {
        if (policy.GENESIS_PARSER_AUTO_INSTALL === '0') {
          fail('PARSER_NOT_INSTALLED', `${language} is not installed in ${root}; automatic parser installation is disabled.`);
        }
        installation = await ensureInstalled(definition, root, {
          signal, environment, onProgress: (message) => process.stderr.write(`[genesis] ${message}\n`),
        });
      }
      // Read the upstream loader's data without loading the native library.
      registrations[language] = { ...require(installation.entry) };
    } catch (error) {
      if (error.code === 'PROCESS_ABORTED') throw error;
      errors[language] = { code: error.code || 'PARSER_LOAD_FAILED', message: error.message };
    }
  }
  return { registrations, errors };
}
