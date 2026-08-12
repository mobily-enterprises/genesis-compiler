import path from 'node:path';

import { GenesisError } from './errors.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import { readProjectIndex } from './project-index.js';
import { executionEnvironment } from './execution-environments.js';
import {
  implicitRealization,
  pairFromRealization,
} from './realization.js';
import { normalizeFileDocumentIdentity } from './public-surface.js';
import {
  ensureNoSymlink,
  relativeInside,
} from './utils.js';
import { readTechnologyStack } from './stack.js';

function claimsFor(project, implementationPath) {
  return project.ownership.claims.get(implementationPath) || [];
}

function ownershipConflict(implementationPath, owners, expectedProgramFile = undefined) {
  const details = { path: implementationPath, owners };
  if (expectedProgramFile !== undefined) {
    details.expectedProgramFile = expectedProgramFile;
  }
  throw new GenesisError(
    'OWNERSHIP_CONFLICT',
    `Implementation file does not have one unambiguous Genesis owner: ${implementationPath}`,
    details,
  );
}

function manifestPair(projectRoot, project, programPath, { allowImplicit = true } = {}) {
  const manifest = project.ownership.manifests.get(programPath);
  if (manifest) {
    return pairFromRealization(projectRoot, programPath, manifest.value);
  }
  const implicit = allowImplicit ? implicitRealization(programPath) : null;
  if (!implicit) {
    throw new GenesisError(
      'REALIZATION_MISSING',
      `Neutral Program module has no realization binding: ${programPath}`,
      {
        programFile: programPath,
        realizationPath: `.genesis/ownership/${programPath.slice('genesis/'.length)}.json`,
        guidance: `Run \`genesis realize ${programPath}\`, review the proposal, then install it with \`genesis realize --write\`.`,
      },
    );
  }
  return pairFromRealization(projectRoot, programPath, implicit);
}

function matchingImplicitModule(project, implementationPath) {
  return project.modules.find((module) => (
    !project.ownership.manifests.has(module.programPath)
    && implicitRealization(module.programPath)?.files[0].path === implementationPath
  ));
}

function containingConventionalModules(projectRoot, project, implementationPath) {
  const matches = [];
  for (const module of project.modules) {
    let pair;
    try {
      pair = manifestPair(projectRoot, project, module.programPath);
    } catch (error) {
      if (
        error?.code === 'REALIZATION_MISSING'
        || error?.code === 'TARGET_ADAPTER_UNAVAILABLE'
      ) continue;
      throw error;
    }
    if (
      pair.auxiliaryRoot
      && implementationPath.startsWith(pair.auxiliaryRoot)
    ) {
      matches.push(module.programPath);
    }
  }
  return matches.sort();
}

export async function resolveRealizationInput({
  allowImport = false,
  ignoredPaths = new Set(),
  inputPath,
  project = null,
  projectRoot,
  stack: suppliedStack = null,
}) {
  const root = path.resolve(projectRoot);
  const selectedPath = relativeInside(root, inputPath);
  await ensureNoSymlink(root, selectedPath);
  const selectedProgram = selectedPath.startsWith('genesis/')
    && selectedPath.endsWith('.md');
  if (selectedProgram && !isOrdinaryProgramModulePath(selectedPath)) {
    throw new GenesisError(
      'UNSUPPORTED_INPUT_PATH',
      `Path is reserved and is not a realizable Program module: ${selectedPath}`,
      { inputPath: selectedPath },
    );
  }
  let selectedFileDocument = false;
  if (!selectedProgram && selectedPath.endsWith('.md')) {
    try {
      selectedFileDocument = normalizeFileDocumentIdentity(selectedPath) === selectedPath;
    } catch {
      selectedFileDocument = false;
    }
  }
  if (
    !selectedProgram
    && selectedPath.endsWith('.md')
    && (
      selectedPath === 'program'
      || selectedPath.startsWith('program/')
      || !selectedFileDocument
    )
  ) {
    throw new GenesisError(
      'UNSUPPORTED_INPUT_PATH',
      `Path is not a supported Program or implementation file: ${selectedPath}`,
      { inputPath: selectedPath },
    );
  }
  const projectIndex = project || await readProjectIndex(root, { ignoredPaths });
  let stack = suppliedStack;
  const finish = async (result) => {
    stack ||= await readTechnologyStack(root);
    const environment = executionEnvironment(stack, result.pair.environment);
    if (!environment) {
      throw new GenesisError(
        'REALIZATION_ENVIRONMENT_MISSING',
        `Realization refers to an undeclared execution environment: ${result.pair.environment}`,
        {
          environment: result.pair.environment,
          programFile: result.pair.programPath,
          realizationPath: result.pair.realizationPath,
        },
      );
    }
    return {
      ...result,
      environment,
    };
  };

  if (selectedProgram) {
    const pair = manifestPair(root, projectIndex, selectedPath);
    const claims = claimsFor(projectIndex, pair.implementationPath);
    if (
      claims.length > 1
      || (
        claims.length === 1
        && (
          claims[0].genesisFile !== pair.programPath
          || claims[0].role !== 'primary'
        )
      )
    ) {
      ownershipConflict(pair.implementationPath, claims, pair.programPath);
    }
    return finish({
      pair,
      project: projectIndex,
      role: 'program',
      selectedPath,
      manifest: projectIndex.ownership.manifests.get(pair.programPath) || null,
      implicit: !projectIndex.ownership.manifests.has(pair.programPath),
    });
  }

  const claims = claimsFor(projectIndex, selectedPath);
  if (claims.length > 1) ownershipConflict(selectedPath, claims);
  if (claims.length === 1) {
    const [claim] = claims;
    return finish({
      pair: manifestPair(root, projectIndex, claim.genesisFile, {
        allowImplicit: false,
      }),
      project: projectIndex,
      role: claim.role,
      selectedPath,
      manifest: projectIndex.ownership.manifests.get(claim.genesisFile),
      implicit: false,
    });
  }

  const existingModule = matchingImplicitModule(projectIndex, selectedPath);
  if (existingModule) {
    return finish({
      pair: manifestPair(root, projectIndex, existingModule.programPath),
      project: projectIndex,
      role: 'primary',
      selectedPath,
      manifest: null,
      implicit: true,
    });
  }

  const possibleOwners = containingConventionalModules(root, projectIndex, selectedPath);
  if (possibleOwners.length > 0) {
    throw new GenesisError(
      'SINGLE_FILE_CONVERSION_REQUIRED',
      `Unowned implementation lies within an existing module's private auxiliary root: ${selectedPath}`,
      {
        inputPath: selectedPath,
        possibleOwners,
        guidance: 'Synchronize the owning module or use genesis convert to review ownership.',
      },
    );
  }

  if (!allowImport) {
    throw new GenesisError(
      'UNOWNED_IMPLEMENTATION',
      `Implementation has no established Genesis module: ${selectedPath}`,
      {
        inputPath: selectedPath,
        mechanicalProgramPath: `genesis/${selectedPath}.md`,
        guidance: `Run genesis convert ${selectedPath} so one reviewed plan can update the complete Blueprint, Program, and Machine.`,
      },
    );
  }

  const programPath = `genesis/${selectedPath}.md`;
  const implicit = implicitRealization(programPath);
  if (!implicit) {
    throw new GenesisError(
      'TARGET_ADAPTER_UNAVAILABLE',
      `No installed target adapter recognizes the implementation selected for import: ${selectedPath}`,
      { targetPath: selectedPath },
    );
  }
  return finish({
    pair: pairFromRealization(root, programPath, implicit),
    project: projectIndex,
    role: 'unowned',
    selectedPath,
    manifest: null,
    implicit: true,
  });
}
