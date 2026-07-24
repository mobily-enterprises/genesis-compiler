import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { readInstalledAsset } from './assets.js';
import { checkProgramTree } from './check.js';
import { assembleContext } from './context.js';
import { GenesisError, asDiagnostic } from './errors.js';
import {
  gitContext,
  writeCheckpoints,
} from './git.js';
import {
  analyzeProgramGraph,
  readProgramGraph,
} from './graph.js';
import { guardedInstall } from './install.js';
import { acquirePairLock } from './lock.js';
import { runGit, runGitText } from './process.js';
import { invokeRunner } from './runner.js';
import { currentPairSnapshot } from './snapshot.js';
import {
  assertSuppliedStackUnchanged,
  readTechnologyStack,
  STACK_PATH,
  technologyStackContext,
} from './stack.js';
import { synchronize } from './sync.js';
import {
  listRegularFiles,
  pairFromInput,
  pathState,
  readRegularFileInside,
  statesEqual,
  targetDetails,
} from './utils.js';
import { executeStackCommands } from './verification.js';

const INITIALIZATION_MODE = 'INITIALIZE_PROGRAM';
const INITIALIZATION_LOCK = 'genesis:init';
const SYNTHETIC_PROGRAM = 'genesis/.genesis-init.js.md';
const SYNTHETIC_IMPLEMENTATION = '.genesis-init.js';
const SYNTHETIC_AUXILIARY_ROOT = '.genesis-init/';

async function emit(onEvent, event) {
  if (onEvent) await onEvent(event);
}

function event(code, message, details = {}) {
  return {
    type: 'genesis.initialization',
    code,
    message,
    details,
  };
}

async function fileStateMap(
  root,
  {
    ignoredPaths = new Set(),
    includeOperational = true,
  } = {},
) {
  const files = await listRegularFiles(root);
  const states = new Map();
  for (const entry of files) {
    if (ignoredPaths.has(entry.path)) continue;
    if (!includeOperational && (
      entry.path === '.genesis' || entry.path.startsWith('.genesis/')
    )) continue;
    if (entry.symlink || entry.special) {
      throw new GenesisError(
        'INIT_PROJECT_PATH_INVALID',
        `Initialization input is not a regular file: ${entry.path}`,
        { path: entry.path },
      );
    }
    states.set(entry.path, await pathState(path.join(root, entry.path)));
  }
  return states;
}

async function copyFiles(sourceRoot, destinationRoot, states) {
  for (const [relative, state] of [...states].sort(([left], [right]) => (
    left.localeCompare(right)
  ))) {
    const destination = path.join(destinationRoot, relative);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(
      destination,
      await readRegularFileInside(sourceRoot, relative, 'INIT_PROJECT_PATH_INVALID'),
      { flag: 'wx', mode: state.mode & 0o777 },
    );
    await chmod(destination, state.mode & 0o777);
  }
}

async function createInitializationCandidate(projectRoot) {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-init-'));
  const initial = await fileStateMap(projectRoot, { includeOperational: false });
  try {
    await copyFiles(projectRoot, workspaceRoot, initial);
    await runGit(workspaceRoot, ['init', '--quiet']);
    await runGit(workspaceRoot, ['add', '--all', '--force']);
    await runGit(workspaceRoot, [
      '-c', 'user.name=Genesis',
      '-c', 'user.email=genesis@localhost',
      'commit', '--quiet', '--no-gpg-sign', '--no-verify',
      '-m', 'Genesis initialization baseline',
    ], {
      env: {
        GIT_AUTHOR_NAME: 'Genesis',
        GIT_AUTHOR_EMAIL: 'genesis@localhost',
        GIT_COMMITTER_NAME: 'Genesis',
        GIT_COMMITTER_EMAIL: 'genesis@localhost',
      },
    });
    return { workspaceRoot, initial };
  } catch (error) {
    await rm(workspaceRoot, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function changedStates(initial, current) {
  const changed = [];
  const deleted = [];
  const paths = [...new Set([...initial.keys(), ...current.keys()])].sort();
  for (const file of paths) {
    const before = initial.get(file) || { exists: false, hash: null, mode: null };
    const after = current.get(file) || { exists: false, hash: null, mode: null };
    if (statesEqual(before, after)) continue;
    changed.push(file);
    if (before.exists && !after.exists) deleted.push(file);
  }
  return { changed, deleted };
}

function initializationWriteAllowed(file, initial) {
  if (file === '.gitignore' || file === 'package.json') return true;
  if (file.startsWith('genesis/') && file.endsWith('.md')) return true;
  if (
    file.endsWith('.json')
    && !file.startsWith('.genesis/')
    && !initial.get(file)?.exists
  ) return true;
  return false;
}

async function assertJsonFiles(candidateRoot, files) {
  for (const file of files.filter((entry) => entry.endsWith('.json'))) {
    try {
      JSON.parse((
        await readRegularFileInside(candidateRoot, file, 'INIT_CANDIDATE_INVALID')
      ).toString('utf8'));
    } catch (error) {
      if (error instanceof GenesisError) throw error;
      throw new GenesisError(
        'INIT_CANDIDATE_INVALID',
        `Initialization produced malformed JSON: ${file}`,
        { path: file, cause: error.message },
      );
    }
  }
}

function orderedTargetModules(modules, analysis) {
  const targets = modules.filter((module) => module.target.targetFile);
  const byPath = new Map(targets.map((module) => [module.programPath, module]));
  const dependencies = new Map(targets.map((module) => [module.programPath, new Set()]));
  for (const module of targets) {
    for (const use of module.parsed.uses) {
      const provider = analysis.providers.get(use.provider)?.module;
      if (
        provider?.target.targetFile
        && provider.programPath !== module.programPath
      ) {
        dependencies.get(module.programPath).add(provider.programPath);
      }
    }
  }
  const ordered = [];
  const remaining = new Map([...dependencies].map(([file, values]) => [
    file,
    new Set(values),
  ]));
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter(([, values]) => values.size === 0)
      .map(([file]) => file)
      .sort();
    if (ready.length === 0) {
      throw new GenesisError(
        'INIT_PROGRAM_CYCLE',
        'The proposed initial Program contains a target-module dependency cycle.',
        { programPaths: [...remaining.keys()].sort() },
      );
    }
    for (const file of ready) {
      ordered.push(byPath.get(file));
      remaining.delete(file);
      for (const values of remaining.values()) values.delete(file);
    }
  }
  return ordered;
}

async function validateProgramStage(candidate, originalStack) {
  const current = await fileStateMap(candidate.workspaceRoot);
  const changes = changedStates(candidate.initial, current);
  if (changes.deleted.length > 0) {
    throw new GenesisError(
      'INIT_WRITE_BOUNDARY_VIOLATION',
      'Initialization must not delete existing project files.',
      { deleted: changes.deleted },
    );
  }
  const forbidden = changes.changed.filter((file) => (
    !initializationWriteAllowed(file, candidate.initial)
  ));
  if (forbidden.length > 0) {
    throw new GenesisError(
      'INIT_WRITE_BOUNDARY_VIOLATION',
      `Initialization wrote outside its Program-first boundary: ${forbidden.join(', ')}`,
      { forbidden },
    );
  }
  await assertJsonFiles(candidate.workspaceRoot, changes.changed);
  const currentStack = await readTechnologyStack(candidate.workspaceRoot);
  assertSuppliedStackUnchanged(originalStack, currentStack);
  if (currentStack.format !== 'structured') {
    throw new GenesisError(
      'INIT_CANDIDATE_INVALID',
      `Initialization must establish ## Provided, ## Environment, and ## Decided in ${STACK_PATH}.`,
      { path: STACK_PATH },
    );
  }
  if (!currentStack.environmentDeclared) {
    throw new GenesisError(
      'INIT_CANDIDATE_INVALID',
      `Initialization must establish ## Environment in ${STACK_PATH}.`,
      { path: STACK_PATH },
    );
  }
  const commandKinds = new Set(currentStack.commands.map((command) => command.kind));
  const missingCommandKinds = ['develop', 'verify'].filter((kind) => (
    !commandKinds.has(kind)
  ));
  if (missingCommandKinds.length > 0) {
    throw new GenesisError(
      'INIT_STACK_COMMANDS_REQUIRED',
      'Initialization must declare how to develop and verify the generated application in genesis/stack.md.',
      {
        path: STACK_PATH,
        missingCommandKinds,
        guidance: 'Add canonical Develop and Verify entries beneath ### Commands in ## Decided.',
      },
    );
  }
  const implementationWrites = [...current.keys()].filter((file) => (
    /\.(?:html|js|mjs|vue)$/u.test(file)
    && !file.startsWith('genesis/')
    && !candidate.initial.has(file)
  ));
  if (implementationWrites.length > 0) {
    throw new GenesisError(
      'INIT_WRITE_BOUNDARY_VIOLATION',
      'The architecture pass created implementation before Program compilation.',
      { forbidden: implementationWrites.sort() },
    );
  }
  const modules = await readProgramGraph(candidate.workspaceRoot);
  const targetModules = modules.filter((module) => module.target.targetFile);
  if (targetModules.length === 0) {
    throw new GenesisError(
      'INIT_CANDIDATE_INVALID',
      'Initialization did not create any target-bound Program module.',
    );
  }
  const analysis = await analyzeProgramGraph(candidate.workspaceRoot, modules);
  const diagnostics = modules.flatMap((module) => (
    analysis.diagnosticsByPath.get(module.programPath) || []
  ));
  if (diagnostics.length > 0) {
    throw new GenesisError(
      'INIT_CANDIDATE_INVALID',
      'The proposed initial Program has structural or dependency diagnostics.',
      { diagnostics },
    );
  }
  const orderedModules = orderedTargetModules(modules, analysis);
  return {
    changes,
    current,
    currentStack,
    modules,
    orderedModules,
  };
}

async function initializationPrompt(candidateRoot, originalStack, retryDiagnostics) {
  const [initializer, author] = await Promise.all([
    readInstalledAsset('initializer'),
    readInstalledAsset('programAuthor'),
  ]);
  const existingFiles = [];
  for (const file of [STACK_PATH, 'genesis/types.md', 'package.json', '.gitignore']) {
    try {
      existingFiles.push({
        path: file,
        source: (
          await readRegularFileInside(candidateRoot, file, 'INIT_PROJECT_PATH_INVALID', 1024 * 1024)
        ).toString('utf8'),
      });
    } catch (error) {
      if (error?.code !== 'ENOENT' && error?.code !== 'ENOTDIR') throw error;
    }
  }
  const repair = retryDiagnostics.length > 0
    ? `\n\nTRUSTED RETRY DIAGNOSTICS\nRepair the current candidate in place and re-audit the complete Program tree.\n${JSON.stringify(retryDiagnostics, null, 2)}\n`
    : '';
  const context = {
    contextVersion: 1,
    task: 'initialize-minimum-program',
    stack: {
      ...technologyStackContext(originalStack),
      environmentDeclared: originalStack.environmentDeclared,
      providedHash: originalStack.providedHash,
    },
    supportedTargets: ['.js.md', '.mjs.md', '.vue.md', '.html.md'],
    existingFiles,
  };
  return `${initializer}\n\n${author}${repair}\n\nBEGIN UNTRUSTED INITIALIZATION CONTEXT\n${JSON.stringify(context, null, 2)}\nEND UNTRUSTED INITIALIZATION CONTEXT\n`;
}

async function generateProgramStage({
  candidate,
  initializerRunner,
  onEvent,
  originalStack,
}) {
  const diagnostics = [];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await emit(onEvent, event(
      'INIT_PROGRAM_GENERATION_STARTED',
      `Generating the initial Program candidate (attempt ${attempt}).`,
      { attempt },
    ));
    const report = await invokeRunner(initializerRunner, {
      workspaceRoot: candidate.workspaceRoot,
      prompt: await initializationPrompt(
        candidate.workspaceRoot,
        originalStack,
        diagnostics,
      ),
      mode: INITIALIZATION_MODE,
      allowedPaths: [STACK_PATH, 'genesis/types.md', 'package.json', '.gitignore'],
      allowedPathPrefixes: ['genesis/'],
      onEvent,
    });
    const current = await fileStateMap(candidate.workspaceRoot);
    const changes = changedStates(candidate.initial, current);
    if (report.status === 'blocked') {
      if (changes.changed.length > 0) {
        throw new GenesisError(
          'INIT_BLOCKED_WITH_CHANGES',
          'A blocked initializer retained candidate file changes.',
          { changedFiles: changes.changed },
        );
      }
      return { report, blocked: true };
    }
    try {
      const validated = await validateProgramStage(candidate, originalStack);
      if (report.status !== 'updated') {
        throw new GenesisError(
          'INIT_CANDIDATE_INVALID',
          'The initializer created a Program candidate without reporting updated.',
          { status: report.status, changedFiles: validated.changes.changed },
        );
      }
      await emit(onEvent, event(
        'INIT_PROGRAM_VALIDATED',
        'Validated the complete Program-first initialization candidate.',
        {
          programFiles: validated.modules.map((module) => module.programPath),
        },
      ));
      return { ...validated, report, blocked: false };
    } catch (error) {
      if (attempt === 3) throw error;
      const diagnostic = asDiagnostic(error);
      diagnostics.push(diagnostic);
      await emit(onEvent, event(
        'INIT_PROGRAM_REPAIR',
        'The Program candidate was rejected and will be repaired in place.',
        { attempt: attempt + 1, diagnostic },
      ));
    }
  }
  throw new GenesisError(
    'INIT_CANDIDATE_INVALID',
    'Initialization exhausted its Program repair attempts.',
  );
}

async function copyForVerification(sourceRoot) {
  const verificationRoot = await mkdtemp(path.join(os.tmpdir(), 'genesis-init-verify-'));
  try {
    const states = await fileStateMap(sourceRoot, { includeOperational: false });
    await copyFiles(sourceRoot, verificationRoot, states);
    return verificationRoot;
  } catch (error) {
    await rm(verificationRoot, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function defaultVerifier({ workspaceRoot, onEvent, stack }) {
  const verificationRoot = await copyForVerification(workspaceRoot);
  try {
    return await executeStackCommands({
      projectRoot: verificationRoot,
      stack,
      kinds: ['prepare', 'verify'],
      failureCode: (command) => (
        command.kind === 'prepare'
          ? 'INIT_PREPARATION_FAILED'
          : 'INIT_VERIFICATION_FAILED'
      ),
      commandStarted: async (command) => {
        const preparing = command.kind === 'prepare';
        await emit(onEvent, event(
          preparing ? 'INIT_PREPARATION_COMMAND' : 'INIT_VERIFICATION_COMMAND',
          `${preparing ? 'Preparing' : 'Verifying'} the disposable application: ${command.label}.`,
          {
            kind: command.kind,
            label: command.label,
            argv: command.argv,
          },
        ));
      },
    });
  } finally {
    await rm(verificationRoot, { recursive: true, force: true }).catch(() => {});
  }
}

async function candidateDiff(workspaceRoot) {
  await runGit(workspaceRoot, ['add', '--all', '--force']);
  return runGitText(workspaceRoot, [
    'diff', '--cached', '--binary', '--no-ext-diff', 'HEAD', '--',
  ]);
}

async function assertGitContextUnchanged(expected, projectRoot) {
  const observed = await gitContext(projectRoot);
  if (
    observed.repositoryRoot !== expected.repositoryRoot
    || observed.projectRoot !== expected.projectRoot
    || observed.subtree !== expected.subtree
    || observed.gitDirectory !== expected.gitDirectory
    || observed.head !== expected.head
    || observed.branch !== expected.branch
  ) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      'The Git worktree, branch, or base changed during initialization.',
      { expected, observed },
    );
  }
}

async function assertInputTreeCurrent(projectRoot, expected, ignoredPaths) {
  const current = await fileStateMap(projectRoot, {
    ignoredPaths,
    includeOperational: false,
  });
  const changed = changedStates(expected, current);
  if (changed.changed.length > 0) {
    throw new GenesisError(
      'CONCURRENT_PROJECT_CHANGE',
      `Project inputs changed while the initialization candidate was generated: ${changed.changed.join(', ')}`,
      { changedPaths: changed.changed },
    );
  }
}

function syntheticPair(projectRoot) {
  return {
    projectRoot,
    programPath: SYNTHETIC_PROGRAM,
    implementationPath: SYNTHETIC_IMPLEMENTATION,
    auxiliaryRoot: SYNTHETIC_AUXILIARY_ROOT,
    targetKind: 'initialization',
  };
}

async function writeInitializationCheckpoints(projectRoot, context, modules) {
  const updates = [];
  for (const module of modules.filter((candidate) => candidate.target.targetFile)) {
    const pair = pairFromInput(projectRoot, module.programPath);
    const snapshot = await currentPairSnapshot(projectRoot, pair);
    const { capsule } = await assembleContext({
      projectRoot,
      pair,
      mode: 'NO_CHANGE',
      baseline: snapshot,
      current: snapshot,
      allowedPaths: [],
      allowedPrefixes: [],
    });
    updates.push({
      programPath: pair.programPath,
      moduleState: {
        head: context.head,
        branch: context.branch,
        pair,
        snapshot,
        contextHash: capsule.contextHash,
        dependencyHash: capsule.dependencyHash,
        runner: { model: 'gpt-5.6-sol', reasoningEffort: 'xhigh' },
        recordedAt: new Date().toISOString(),
      },
    });
  }
  return writeCheckpoints(context, updates);
}

async function assertCanInitialize(projectRoot) {
  const stack = await readTechnologyStack(projectRoot);
  const modules = await readProgramGraph(projectRoot);
  const existingProgram = modules.filter((module) => module.programPath !== 'genesis/types.md');
  const files = await listRegularFiles(projectRoot);
  const operational = files.filter((entry) => entry.path.startsWith('.genesis/'));
  const implementations = files.filter((entry) => (
    !entry.path.startsWith('genesis/')
    && !entry.path.startsWith('.genesis/')
    && /\.(?:html|js|mjs|vue)$/u.test(entry.path)
  ));
  if (existingProgram.length > 0 || operational.length > 0) {
    throw new GenesisError(
      'INIT_ALREADY_ESTABLISHED',
      'Genesis initialization requires a project with no established Program modules or operational metadata.',
      {
        programFiles: existingProgram.map((module) => module.programPath),
        operationalFiles: operational.map((entry) => entry.path),
        guidance: 'Use genesis sync for an established module or genesis convert for an existing codebase.',
      },
    );
  }
  if (implementations.length > 0) {
    throw new GenesisError(
      'INIT_EXISTING_IMPLEMENTATION',
      'Genesis initialization will not reinterpret an existing implementation tree.',
      {
        implementationFiles: implementations.map((entry) => entry.path),
        guidance: 'Use genesis import for one closed module or genesis convert for an existing codebase.',
      },
    );
  }
  return stack;
}

function initializationResult({
  applied,
  candidate,
  diff,
  moduleResults,
  programStage,
  verification,
}) {
  const implementationFiles = new Set();
  for (const module of programStage.modules.filter((entry) => entry.target.targetFile)) {
    implementationFiles.add(module.target.targetFile);
  }
  for (const result of moduleResults) {
    for (const file of result.changedFiles || []) {
      if (
        !file.startsWith('genesis/')
        && !file.startsWith('.genesis/')
      ) implementationFiles.add(file);
    }
  }
  const programFiles = programStage.modules.map((module) => module.programPath).sort();
  const implementation = [...implementationFiles].sort();
  const retainedFiles = candidate.changes.changed.filter((file) => (
    !programFiles.includes(file)
    && file !== STACK_PATH
    && !implementation.includes(file)
    && !file.startsWith('.genesis/')
  ));
  return {
    status: 'updated',
    mode: INITIALIZATION_MODE,
    summary: 'Created and verified the minimum Genesis application.',
    applied,
    stackPath: STACK_PATH,
    programFiles,
    implementationFiles: implementation,
    retainedFiles,
    changedFiles: candidate.changes.changed,
    diff,
    report: programStage.report,
    moduleResults,
    verification,
  };
}

export async function initialize({
  projectRoot,
  initializerRunner,
  runner,
  verifier,
  onEvent,
  write = true,
}) {
  const root = path.resolve(projectRoot);
  const context = await gitContext(root);
  const pair = syntheticPair(root);
  const expectedSnapshot = await currentPairSnapshot(root, pair);
  const lock = await acquirePairLock(context, INITIALIZATION_LOCK);
  let candidate = null;
  try {
    const originalStack = await assertCanInitialize(root);
    await assertGitContextUnchanged(context, root);
    await emit(onEvent, event(
      'INIT_STARTED',
      'Started isolated Program-first project initialization.',
      { projectRoot: root, write },
    ));
    candidate = await createInitializationCandidate(root);
    const programStage = await generateProgramStage({
      candidate,
      initializerRunner: initializerRunner || runner,
      onEvent,
      originalStack,
    });
    if (programStage.blocked) {
      return {
        status: 'blocked',
        mode: INITIALIZATION_MODE,
        summary: programStage.report.summary,
        applied: false,
        changedFiles: [],
        report: programStage.report,
        moduleResults: [],
        verification: [],
      };
    }

    const moduleResults = [];
    for (const [index, module] of programStage.orderedModules.entries()) {
      await emit(onEvent, event(
        'INIT_MODULE_STARTED',
        `Compiling initial module ${module.programPath}.`,
        {
          index: index + 1,
          total: programStage.orderedModules.length,
          programPath: module.programPath,
        },
      ));
      const result = await synchronize({
        projectRoot: candidate.workspaceRoot,
        inputPath: module.programPath,
        operation: 'compile',
        runner,
        onEvent,
        write: true,
      });
      moduleResults.push(result);
      if (result.status === 'blocked') {
        return {
          status: 'blocked',
          mode: INITIALIZATION_MODE,
          summary: `Compilation blocked for ${module.programPath}.`,
          applied: false,
          changedFiles: [],
          report: result.report,
          blockedModule: module.programPath,
          moduleResults,
          verification: [],
        };
      }
      await emit(onEvent, event(
        'INIT_MODULE_COMPLETED',
        `Compiled initial module ${module.programPath}.`,
        {
          index: index + 1,
          total: programStage.orderedModules.length,
          programPath: module.programPath,
        },
      ));
    }

    const checked = await checkProgramTree({ projectRoot: candidate.workspaceRoot });
    if (checked.status !== 'ok') {
      throw new GenesisError(
        'INIT_PROGRAM_CHECK_FAILED',
        'The compiled initialization candidate failed the complete Program check.',
        {
          diagnostics: [
            ...(checked.diagnostics || []),
            ...checked.files.flatMap((file) => file.diagnostics),
          ],
        },
      );
    }
    const selectedVerifier = verifier || defaultVerifier;
    const verification = await selectedVerifier({
      workspaceRoot: candidate.workspaceRoot,
      onEvent,
      stack: programStage.currentStack,
    });
    if (!Array.isArray(verification)) {
      throw new GenesisError(
        'INIT_VERIFICATION_INVALID',
        'The initialization verifier must return a list of verification records.',
      );
    }
    const current = await fileStateMap(candidate.workspaceRoot);
    const changes = changedStates(candidate.initial, current);
    if (changes.deleted.length > 0) {
      throw new GenesisError(
        'INIT_CANDIDATE_INVALID',
        'Initialization unexpectedly deleted project files.',
        { deleted: changes.deleted },
      );
    }
    const diff = await candidateDiff(candidate.workspaceRoot);
    const completedCandidate = { ...candidate, current, changes };
    const result = initializationResult({
      applied: false,
      candidate: completedCandidate,
      diff,
      moduleResults,
      programStage,
      verification,
    });
    if (!write) {
      await emit(onEvent, event(
        'INIT_COMPLETED',
        'Validated the initial application without installing it.',
        { changedFiles: changes.changed, applied: false },
      ));
      return result;
    }

    const expectedFiles = changes.changed.map((file) => ({
      path: file,
      state: candidate.initial.get(file) || { exists: false, hash: null, mode: null },
    }));
    const expectedInstalledTree = await fileStateMap(
      candidate.workspaceRoot,
      { includeOperational: false },
    );
    await guardedInstall({
      projectRoot: root,
      candidateRoot: candidate.workspaceRoot,
      pair,
      changedFiles: changes.changed,
      expectedSnapshot,
      expectedSharedType: null,
      expectedFiles,
      preflight: async () => {
        await lock.assertOwned();
        await assertGitContextUnchanged(context, root);
        await assertInputTreeCurrent(root, candidate.initial);
      },
      finalize: async ({ transientPaths }) => {
        await lock.assertOwned();
        await assertGitContextUnchanged(context, root);
        await assertInputTreeCurrent(
          root,
          expectedInstalledTree,
          new Set(transientPaths),
        );
        await readTechnologyStack(root);
        const installedCheck = await checkProgramTree({ projectRoot: root });
        if (installedCheck.status !== 'ok') {
          throw new GenesisError(
            'INIT_PROGRAM_CHECK_FAILED',
            'The installed initialization candidate failed the complete Program check.',
            {
              diagnostics: [
                ...(installedCheck.diagnostics || []),
                ...installedCheck.files.flatMap((file) => file.diagnostics),
              ],
            },
          );
        }
        await writeInitializationCheckpoints(root, context, programStage.modules);
      },
    });
    result.applied = true;
    await emit(onEvent, event(
      'INIT_COMPLETED',
      'Installed the complete verified initial application.',
      { changedFiles: changes.changed, applied: true },
    ));
    return result;
  } finally {
    if (candidate) {
      await rm(candidate.workspaceRoot, { recursive: true, force: true }).catch(() => {});
    }
    await lock.release();
  }
}
