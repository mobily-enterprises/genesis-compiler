import { randomBytes } from 'node:crypto';
import {
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';

import {
  createCandidate,
  inspectCandidateWrites,
  removeCandidate,
} from './candidate.js';
import { readInstalledAsset } from './assets.js';
import { finalArtifactDependencyConflicts } from './conversion-contract.js';
import { GenesisError, asDiagnostic, fail } from './errors.js';
import { invokeRunner } from './runner.js';
import { technologyStackContext } from './stack.js';
import {
  normalizeRelative,
  readRegularFileInside,
  sha256,
  stableJson,
  targetDetails,
} from './utils.js';

const PROPOSAL_PATH = '.genesis/conversion-proposal.json';
const PLAN_VERSION = 1;

function plainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value, expected) {
  return plainObject(value)
    && JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...expected].sort());
}

function exactPath(value, label) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value.includes('\\')
    || value.split('/').some((segment) => segment === '.' || segment === '..')
  ) {
    fail('CONVERSION_PROPOSAL_INVALID', `${label} is not an exact project path.`, {
      path: value,
    });
  }
  const canonical = normalizeRelative(value);
  if (canonical !== value) {
    fail('CONVERSION_PROPOSAL_INVALID', `${label} is not canonical: ${value}`, {
      path: value,
    });
  }
  return canonical;
}

function validatePublicSymbol(value, module) {
  if (
    !exactKeys(value, ['kind', 'name', 'reason'])
    || typeof value.name !== 'string'
    || value.name.length === 0
    || !['class', 'command', 'component', 'document', 'function', 'value'].includes(value.kind)
    || typeof value.reason !== 'string'
    || value.reason.length === 0
  ) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module has an invalid public symbol: ${module.primary}`, {
      module: module.primary,
      symbol: value,
    });
  }
  return { name: value.name, kind: value.kind, reason: value.reason };
}

function validateTestMigration(value, testPaths, module) {
  if (
    !exactKeys(value, ['path', 'reason'])
    || typeof value.reason !== 'string'
    || value.reason.length === 0
  ) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module has an invalid test migration: ${module.primary}`, {
      module: module.primary,
      migration: value,
    });
  }
  const file = exactPath(value.path, 'Test migration path');
  if (!testPaths.has(file)) {
    fail('CONVERSION_PROPOSAL_INVALID', `Proposed test migration is not a discovered test: ${file}`, {
      path: file,
      module: module.primary,
    });
  }
  return { path: file, reason: value.reason };
}

function validateModule(value, sourcePaths, testPaths) {
  if (!exactKeys(value, [
    'files',
    'genesisFile',
    'implementationChanges',
    'primary',
    'publicSymbols',
    'reason',
    'testMigrations',
  ])) {
    fail('CONVERSION_PROPOSAL_INVALID', 'Conversion proposal contains a malformed module.', {
      module: value,
    });
  }
  const primary = exactPath(value.primary, 'Module primary');
  const genesisFile = exactPath(value.genesisFile, 'Genesis module path');
  if (genesisFile !== `genesis/${primary}.md` || targetDetails(genesisFile).targetFile !== primary) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      `Genesis module does not map mechanically to its primary: ${genesisFile}`,
      { genesisFile, primary },
    );
  }
  if (
    !Array.isArray(value.files)
    || !Array.isArray(value.publicSymbols)
    || !Array.isArray(value.implementationChanges)
    || !Array.isArray(value.testMigrations)
    || typeof value.reason !== 'string'
    || value.reason.length === 0
    || value.implementationChanges.some((entry) => typeof entry !== 'string')
  ) {
    fail('CONVERSION_PROPOSAL_INVALID', `Conversion module is incomplete: ${primary}`, {
      primary,
    });
  }
  const auxiliaryRoot = targetDetails(genesisFile).auxiliaryRoot;
  const files = value.files.map((entry) => {
    if (
      !exactKeys(entry, ['role', 'source', 'target'])
      || !['auxiliary', 'primary'].includes(entry.role)
    ) {
      fail('CONVERSION_PROPOSAL_INVALID', `Module file mapping is malformed: ${primary}`, {
        primary,
        file: entry,
      });
    }
    const source = exactPath(entry.source, 'Module source path');
    const target = exactPath(entry.target, 'Module target path');
    if (!sourcePaths.has(source)) {
      fail('CONVERSION_PROPOSAL_INVALID', `Module source was not discovered: ${source}`, {
        primary,
        source,
      });
    }
    if (entry.role === 'primary' && (source !== primary || target !== primary)) {
      fail('CONVERSION_PROPOSAL_INVALID', `Module primary mapping is invalid: ${primary}`, {
        primary,
        source,
        target,
      });
    }
    if (
      entry.role === 'auxiliary'
      && !target.startsWith(auxiliaryRoot)
      && source !== target
    ) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `A fixed-path auxiliary outside ${auxiliaryRoot} must remain at its discovered path: ${target}`,
        {
          primary,
          source,
          target,
          auxiliaryRoot,
          guidance: 'Keep source and target identical for a reviewed framework-fixed private auxiliary.',
        },
      );
    }
    return { source, target, role: entry.role };
  });
  const primaries = files.filter((entry) => entry.role === 'primary');
  if (primaries.length !== 1) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module must contain exactly one primary: ${primary}`, {
      primary,
    });
  }
  const publicSymbols = value.publicSymbols.map((entry) => validatePublicSymbol(entry, { primary }));
  if (publicSymbols.length === 0) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module has no public surface: ${primary}`, { primary });
  }
  const publicNames = publicSymbols.map((symbol) => symbol.name.replace(/\(\)$/u, ''));
  if (new Set(publicNames).size !== publicNames.length) {
    fail('CONVERSION_PROPOSAL_INVALID', `Module repeats a public symbol: ${primary}`, {
      primary,
      publicSymbols,
    });
  }
  return {
    genesisFile,
    primary,
    files,
    publicSymbols,
    implementationChanges: [...value.implementationChanges],
    testMigrations: value.testMigrations.map((entry) => (
      validateTestMigration(entry, testPaths, { primary })
    )),
    reason: value.reason,
  };
}

function independentBoundaryRoots(discovery, modules) {
  const roots = new Set(
    discovery.source.files
      .filter((file) => file.boundary)
      .map((file) => file.path),
  );
  const importedByProduction = new Set(
    discovery.source.edges
      .filter((edge) => !edge.test)
      .map((edge) => edge.to),
  );
  for (const module of modules) {
    if (!importedByProduction.has(module.primary)) roots.add(module.primary);
  }
  for (const classification of [
    ...discovery.inventory.completeModules,
    ...discovery.inventory.partialModules,
  ]) {
    if (classification.primary) roots.add(classification.primary);
  }
  return roots;
}

function requiresProgramBoundary(file) {
  return file.boundary
    && (
      file.exports.length > 0
      || ['command', 'component', 'document'].includes(file.boundaryKind)
    );
}

function reachableWithinBoundary(root, roots, edgesByFrom) {
  const reachable = new Set([root]);
  const pending = [root];
  while (pending.length > 0) {
    const current = pending.pop();
    for (const edge of edgesByFrom.get(current) || []) {
      if (edge.test || (roots.has(edge.to) && edge.to !== root)) continue;
      if (reachable.has(edge.to)) continue;
      reachable.add(edge.to);
      pending.push(edge.to);
    }
  }
  return reachable;
}

function validateIndependentSharedModules(modules, discovery) {
  const roots = independentBoundaryRoots(discovery, modules);
  const edgesByFrom = new Map();
  for (const edge of discovery.source.edges) {
    if (!edgesByFrom.has(edge.from)) edgesByFrom.set(edge.from, []);
    edgesByFrom.get(edge.from).push(edge);
  }
  const reachableByRoot = new Map(
    [...roots].sort().map((root) => [
      root,
      reachableWithinBoundary(root, roots, edgesByFrom),
    ]),
  );
  const violations = [];
  for (const module of modules) {
    if (roots.has(module.primary)) continue;
    for (const symbol of module.publicSymbols) {
      const name = symbol.name.replace(/\(\)$/u, '');
      const consumers = [];
      for (const [root, reachable] of reachableByRoot) {
        const used = discovery.source.edges.some((edge) => (
          !edge.test
          && edge.to === module.primary
          && reachable.has(edge.from)
          && (edge.names.includes(name) || edge.names.includes('*'))
        ));
        if (used) consumers.push(root);
      }
      if (consumers.length < 2) {
        violations.push({
          genesisFile: module.genesisFile,
          primary: module.primary,
          symbol: symbol.name,
          independentBoundaryConsumers: consumers,
        });
      }
    }
  }
  if (violations.length > 0) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'Proposed shared modules are not used by two independent boundary modules.',
      {
        independentBoundaryRoots: [...roots].sort(),
        violations,
        guidance: 'Merge each unjustified module and its private implementation into its sole boundary owner.',
      },
    );
  }
}

export function validateConversionProposal(value, discovery) {
  const expectedTopLevelKeys = [
    'diagnostics',
    'finalArtifacts',
    'modules',
    'schemaVersion',
    'status',
    'summary',
  ];
  if (
    !exactKeys(value, expectedTopLevelKeys)
    || value.schemaVersion !== 1
    || !['blocked', 'ready'].includes(value.status)
    || typeof value.summary !== 'string'
    || !Array.isArray(value.modules)
    || !Array.isArray(value.finalArtifacts)
    || !Array.isArray(value.diagnostics)
    || value.diagnostics.some((entry) => typeof entry !== 'string')
  ) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'Conversion proposal has a malformed top-level schema.',
      {
        expectedKeys: expectedTopLevelKeys,
        actualKeys: plainObject(value) ? Object.keys(value).sort() : null,
        expected: {
          schemaVersion: 1,
          status: ['blocked', 'ready'],
          summary: 'string',
          modules: 'array',
          finalArtifacts: 'array',
          diagnostics: 'array of strings',
        },
        actual: plainObject(value)
          ? {
            schemaVersion: value.schemaVersion,
            status: value.status,
            summary: typeof value.summary,
            modules: Array.isArray(value.modules) ? 'array' : typeof value.modules,
            finalArtifacts: Array.isArray(value.finalArtifacts)
              ? 'array'
              : typeof value.finalArtifacts,
            diagnostics: Array.isArray(value.diagnostics)
              ? `array containing ${value.diagnostics.map((entry) => typeof entry).join(', ')}`
              : typeof value.diagnostics,
          }
          : { valueType: Array.isArray(value) ? 'array' : typeof value },
      },
    );
  }
  const sourcePaths = new Set(discovery.inventory.supportedUnowned.map((entry) => entry.path));
  const scopedSourcePaths = new Set(
    discovery.inventory.supportedUnowned
      .filter((entry) => entry.inScope)
      .map((entry) => entry.path),
  );
  const testPaths = new Set(discovery.inventory.tests.map((entry) => entry.path));
  const modules = value.modules.map((entry) => validateModule(entry, sourcePaths, testPaths));
  const finalArtifacts = value.finalArtifacts.map((entry) => {
    if (
      !exactKeys(entry, ['path', 'reason'])
      || typeof entry.reason !== 'string'
      || entry.reason.length === 0
    ) {
      fail('CONVERSION_PROPOSAL_INVALID', 'Conversion proposal has a malformed final artifact.', {
        artifact: entry,
      });
    }
    const file = exactPath(entry.path, 'Final-artifact path');
    if (!sourcePaths.has(file)) {
      fail('CONVERSION_PROPOSAL_INVALID', `Final artifact was not a supported unowned source: ${file}`, {
        path: file,
      });
    }
    if (!scopedSourcePaths.has(file)) {
      fail(
        'CONVERSION_PROPOSAL_INVALID',
        `Final artifact is outside the selected conversion scope: ${file}`,
        {
          path: file,
          guidance: 'Leave unselected supported source pending for a later conversion.',
        },
      );
    }
    return { path: file, reason: entry.reason };
  });
  const accounted = new Map();
  const targetClaims = new Map();
  const account = (file, location) => {
    if (accounted.has(file)) {
      fail('CONVERSION_PROPOSAL_INVALID', `Source file is proposed more than once: ${file}`, {
        path: file,
        first: accounted.get(file),
        second: location,
      });
    }
    accounted.set(file, location);
  };
  for (const module of modules) {
    for (const file of module.files) {
      account(file.source, module.genesisFile);
      if (targetClaims.has(file.target)) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `Implementation target is claimed more than once: ${file.target}`,
          {
            path: file.target,
            first: targetClaims.get(file.target),
            second: module.genesisFile,
          },
        );
      }
      targetClaims.set(file.target, module.genesisFile);
      if (file.source !== file.target && sourcePaths.has(file.target)) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `A relocated implementation would overwrite another discovered source: ${file.target}`,
          {
            source: file.source,
            target: file.target,
            genesisFile: module.genesisFile,
          },
        );
      }
    }
  }
  for (const artifact of finalArtifacts) account(artifact.path, 'final artifact');
  const dependencyConflicts = finalArtifactDependencyConflicts({
    finalArtifacts,
    modules,
    sourceGraph: discovery.source,
  });
  if (dependencyConflicts.length > 0) {
    fail(
      'CONVERSION_PROPOSAL_INVALID',
      'Proposed final artifacts are production dependencies of planned modules.',
      {
        diagnostics: dependencyConflicts,
        guidance: 'Assign each dependency to its private owner or a justified shared Program module.',
      },
    );
  }
  const omitted = [...scopedSourcePaths].filter((file) => !accounted.has(file)).sort();
  if (value.status === 'ready' && omitted.length > 0) {
    fail('CONVERSION_PROPOSAL_INVALID', 'Conversion proposal omitted selected supported source files.', {
      omitted,
    });
  }
  const duplicateGenesis = modules.map((module) => module.genesisFile);
  if (new Set(duplicateGenesis).size !== duplicateGenesis.length) {
    fail('CONVERSION_PROPOSAL_INVALID', 'Conversion proposal repeats a Genesis module path.');
  }
  if (value.status === 'ready') {
    const requiredBoundarySymbols = new Map(
      discovery.source.files
        .filter((file) => (
          requiresProgramBoundary(file) && scopedSourcePaths.has(file.path)
        ))
        .map((file) => [
          file.path,
          file.exports
            .map((entry) => entry.name)
            .filter((name) => name !== '*'),
        ]),
    );
    for (const [file, symbols] of requiredBoundarySymbols) {
      const boundary = discovery.source.files.find((entry) => entry.path === file);
      const module = modules.find((candidate) => candidate.primary === file);
      if (!module) {
        fail('CONVERSION_PROPOSAL_INVALID', `External boundary has no proposed module: ${file}`, {
          path: file,
          boundaryKind: boundary?.boundaryKind,
          boundaryReason: boundary?.boundaryReason,
          requiredExports: symbols,
          proposedPrimaries: modules.map((candidate) => candidate.primary).sort(),
        });
      }
      const proposed = new Set(module.publicSymbols.map((entry) => entry.name));
      const missing = symbols.filter((symbol) => !proposed.has(symbol));
      if (missing.length > 0) {
        fail('CONVERSION_PROPOSAL_INVALID', `External boundary omits exported public symbols: ${file}`, {
          path: file,
          missing,
        });
      }
      if (
        ['command', 'component', 'document', 'value'].includes(boundary?.boundaryKind)
        && !module.publicSymbols.some((symbol) => symbol.kind === boundary.boundaryKind)
      ) {
        fail(
          'CONVERSION_PROPOSAL_INVALID',
          `External boundary has the wrong public symbol kind: ${file}`,
          {
            path: file,
            expectedKind: boundary.boundaryKind,
            proposedSymbols: module.publicSymbols,
          },
        );
      }
    }
    validateIndependentSharedModules(modules, discovery);
  }
  return {
    schemaVersion: 1,
    status: value.status,
    summary: value.summary,
    modules,
    finalArtifacts,
    diagnostics: [...value.diagnostics],
  };
}

async function readProposal(workspaceRoot) {
  let source;
  try {
    source = (
      await readRegularFileInside(
        workspaceRoot,
        PROPOSAL_PATH,
        'CONVERSION_PROPOSAL_INVALID',
        4 * 1024 * 1024,
      )
    ).toString('utf8');
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      throw new GenesisError(
        'CONVERSION_PROPOSAL_MISSING',
        'Conversion planner did not write its required proposal.',
      );
    }
    throw error;
  }
  try {
    return JSON.parse(source);
  } catch (error) {
    throw new GenesisError('CONVERSION_PROPOSAL_INVALID', 'Conversion proposal is malformed JSON.', {
      cause: error.message,
    });
  }
}

function plannerCandidateDirectory(context, discovery) {
  const identity = discovery.inputHash
    .slice('sha256:'.length, 'sha256:'.length + 24);
  return path.join(privateConversionDirectory(context), 'planner', identity);
}

async function readPlannerState(directory) {
  try {
    const value = JSON.parse(
      await readFile(path.join(directory, 'planner.json'), 'utf8'),
    );
    if (
      !plainObject(value)
      || !Number.isSafeInteger(value.attempt)
      || value.attempt < 0
      || !Array.isArray(value.diagnostics)
      || !value.diagnostics.every((entry) => (
        plainObject(entry)
        && typeof entry.code === 'string'
        && typeof entry.message === 'string'
      ))
      || (value.sessionId !== null && typeof value.sessionId !== 'string')
    ) {
      fail(
        'CONVERSION_PLANNER_STATE_INVALID',
        'The preserved conversion planner state is malformed.',
        { candidateDirectory: directory },
      );
    }
    return value;
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') {
      return { attempt: 0, diagnostics: [], sessionId: null };
    }
    throw error;
  }
}

function writePlannerState(directory, state) {
  return atomicPrivateWrite(
    path.join(directory, 'planner.json'),
    stableJson(state),
  );
}

export async function requestConversionProposal({
  context,
  projectRoot,
  discovery,
  technologyStack,
  runner,
  onEvent,
}) {
  const plannerPrompt = await readInstalledAsset('conversionPlanner');
  const plannerContext = {
    contextVersion: 1,
    task: 'convert-existing-codebase',
    technologyStack: technologyStackContext(technologyStack),
    selectedScopes: discovery.scopes,
    inventory: discovery.inventory,
    sourceGraph: discovery.source,
    requiredExternalBoundaries: discovery.source.files
      .filter((file) => (
        requiresProgramBoundary(file)
        && discovery.inventory.supportedUnowned.some((entry) => (
          entry.inScope && entry.path === file.path
        ))
      ))
      .map((file) => ({
        path: file.path,
        kind: file.boundaryKind,
        reason: file.boundaryReason,
        requiredExports: file.exports
          .map((entry) => entry.name)
          .filter((name) => name !== '*'),
      })),
    deterministicActions: discovery.deterministicActions,
  };
  const candidate = await createCandidate(
    projectRoot,
    plannerContext,
    discovery.inspectedPaths,
    {
      persistentDirectory: plannerCandidateDirectory(context, discovery),
    },
  );
  const plannerState = await readPlannerState(candidate.persistentDirectory);
  const diagnostics = [...plannerState.diagnostics];
  let sessionId = plannerState.sessionId;
  for (let localAttempt = 1; localAttempt <= 3; localAttempt += 1) {
    const attempt = plannerState.attempt + localAttempt;
    const repair = diagnostics.length === 0
      ? ''
      : `\n\nREPAIR THE PROPOSAL IN PLACE.\nRe-audit the complete inventory and proposal, not only the first reported mismatch.\nDiagnostics:\n${stableJson(diagnostics)}\n`;
    const prompt = `${plannerPrompt}\n\nThe deterministic discovery hash is ${discovery.inputHash}.\n${repair}\n\nBEGIN UNTRUSTED CONVERSION CONTEXT\n${JSON.stringify(plannerContext, null, 2)}\nEND UNTRUSTED CONVERSION CONTEXT\n`;
    let report;
    try {
      report = await invokeRunner(runner, {
        workspaceRoot: candidate.workspaceRoot,
        prompt,
        mode: 'CONVERT_PROJECT',
        allowedPaths: [PROPOSAL_PATH],
        allowedPathPrefixes: [],
        persistent: true,
        sessionId,
        onEvent,
      });
      sessionId = report.runner?.sessionId || sessionId;
      await writePlannerState(candidate.persistentDirectory, {
        attempt,
        diagnostics,
        sessionId,
      });
    } catch (error) {
      sessionId = error?.details?.sessionId || sessionId;
      diagnostics.push(asDiagnostic(error));
      await writePlannerState(candidate.persistentDirectory, {
        attempt,
        diagnostics,
        sessionId,
      });
      error.details = {
        ...(error.details || {}),
        candidateDirectory: candidate.persistentDirectory,
      };
      throw error;
    }
    try {
        const writes = await inspectCandidateWrites(candidate, [PROPOSAL_PATH], []);
        if (report.status === 'blocked') {
          if (writes.changed.length > 0) {
            const proposal = validateConversionProposal(
              await readProposal(candidate.workspaceRoot),
              discovery,
            );
            if (proposal.status !== 'blocked') {
              fail(
                'CONVERSION_PROPOSAL_INVALID',
                'Blocked planner report contains a ready proposal.',
              );
            }
            await removeCandidate(candidate);
            return { proposal, report };
          }
          await removeCandidate(candidate);
          return {
            proposal: {
              schemaVersion: 1,
              status: 'blocked',
              summary: report.summary,
              modules: [],
              finalArtifacts: [],
              diagnostics: [...report.diagnostics],
            },
            report,
          };
        }
        if (report.status !== 'updated' || !writes.changed.includes(PROPOSAL_PATH)) {
          fail(
            'CONVERSION_PROPOSAL_INVALID',
            'Conversion planner did not report and write a complete proposal.',
            { status: report.status, changedFiles: writes.changed },
          );
        }
        const proposal = validateConversionProposal(
          await readProposal(candidate.workspaceRoot),
          discovery,
        );
        if (proposal.status !== 'ready') {
          fail('CONVERSION_PROPOSAL_INVALID', 'Updated planner report contains a blocked proposal.');
        }
        await removeCandidate(candidate);
        return { proposal, report };
    } catch (error) {
      const repairable = [
        'CONVERSION_PROPOSAL_INVALID',
        'CONVERSION_PROPOSAL_MISSING',
        'INVALID_IMPLEMENTATION',
      ].includes(error?.code);
      diagnostics.push(asDiagnostic(error));
      await writePlannerState(candidate.persistentDirectory, {
        attempt,
        diagnostics,
        sessionId,
      });
      if (!repairable || localAttempt === 3) {
        error.details = {
          ...(error.details || {}),
          candidateDirectory: candidate.persistentDirectory,
        };
        throw error;
      }
      if (onEvent) {
        await onEvent({
          type: 'genesis.conversion',
          code: 'CONVERSION_PLAN_REPAIR',
          message: 'Repairing a rejected semantic conversion proposal.',
          details: {
            attempt: attempt + 1,
            diagnostic: asDiagnostic(error),
          },
        });
      }
    }
  }
  throw new GenesisError(
    'CONVERSION_PROPOSAL_INVALID',
    'Conversion planner exhausted its proposal repair attempts.',
    {
      diagnostics,
      candidateDirectory: candidate.persistentDirectory,
    },
  );
}

export function buildConversionPlan({
  context,
  discovery,
  proposal,
  plannerReport = null,
}) {
  const outsideScopeWrites = [];
  const inScope = new Set(
    discovery.inventory.supportedUnowned
      .filter((file) => file.inScope)
      .map((file) => file.path),
  );
  for (const module of proposal?.modules || []) {
    for (const file of module.files) {
      if (!inScope.has(file.source)) {
        outsideScopeWrites.push({
          path: file.source,
          reason: `source reorganized into ${module.genesisFile}`,
        });
      }
    }
    for (const migration of module.testMigrations) {
      const test = discovery.inventory.tests.find((entry) => entry.path === migration.path);
      if (test && !test.inScope) {
        outsideScopeWrites.push({ path: migration.path, reason: migration.reason });
      }
    }
  }
  outsideScopeWrites.sort((left, right) => left.path.localeCompare(right.path));
  const status = discovery.blocked || proposal?.status === 'blocked'
    ? 'blocked'
    : discovery.deterministicActions.length === 0
      && !discovery.semanticPlanningRequired
      ? 'converged'
      : 'planned';
  const core = {
    schemaVersion: PLAN_VERSION,
    status,
    base: {
      branch: context.branch,
      head: context.head,
      subtree: context.subtree,
    },
    inputHash: discovery.inputHash,
    inputStates: discovery.inputStates,
    scopes: discovery.scopes,
    inventory: discovery.inventory,
    sourceGraph: discovery.source,
    deterministicActions: discovery.deterministicActions,
    semanticProposal: proposal,
    outsideScopeWrites,
    planner: plannerReport
      ? {
        mode: plannerReport.mode,
        status: plannerReport.status,
        summary: plannerReport.summary,
      }
      : null,
  };
  return {
    ...core,
    planId: sha256(stableJson(core)),
  };
}

export function privateConversionDirectory(context) {
  return path.join(context.gitDirectory, 'genesis', 'convert');
}

export function conversionPlanPath(context) {
  return path.join(privateConversionDirectory(context), 'plan.json');
}

async function atomicPrivateWrite(file, source) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp-${process.pid}-${randomBytes(12).toString('hex')}`;
  try {
    await writeFile(temporary, source, { flag: 'wx', mode: 0o600 });
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

export function persistConversionPlan(context, plan) {
  return atomicPrivateWrite(conversionPlanPath(context), stableJson(plan));
}

export async function loadConversionPlan(context) {
  const file = conversionPlanPath(context);
  let source;
  try {
    source = await readRegularFileInside(
      path.dirname(file),
      path.basename(file),
      'CONVERSION_PLAN_INVALID',
      32 * 1024 * 1024,
    );
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
    throw error;
  }
  let value;
  try {
    value = JSON.parse(source.toString('utf8'));
  } catch (error) {
    fail('CONVERSION_PLAN_INVALID', 'Saved conversion plan is malformed JSON.', {
      cause: error.message,
    });
  }
  if (
    !plainObject(value)
    || value.schemaVersion !== PLAN_VERSION
    || typeof value.planId !== 'string'
  ) {
    fail('CONVERSION_PLAN_INVALID', 'Saved conversion plan has an unsupported schema.');
  }
  const { planId, ...core } = value;
  if (planId !== sha256(stableJson(core))) {
    fail('CONVERSION_PLAN_INVALID', 'Saved conversion plan has been modified or corrupted.');
  }
  return value;
}

export function assertCompatiblePlan(plan, context, discovery) {
  if (!plan) {
    fail(
      'CONVERSION_PLAN_REQUIRED',
      'No reviewed conversion plan exists. Run genesis convert without --write first.',
    );
  }
  const actual = {
    branch: context.branch,
    head: context.head,
    subtree: context.subtree,
    inputHash: discovery.inputHash,
    scopes: discovery.scopes,
  };
  const expected = {
    ...plan.base,
    inputHash: plan.inputHash,
    scopes: plan.scopes,
  };
  if (stableJson(actual) !== stableJson(expected)) {
    fail(
      'CONVERSION_PLAN_STALE',
      'The branch, base, selected scope, or reviewed conversion input has changed.',
      { expected, actual, planId: plan.planId },
    );
  }
  return plan;
}

export { PLAN_VERSION, PROPOSAL_PATH };
