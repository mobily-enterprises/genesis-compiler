import { readBlueprint } from './blueprint.js';
import { materializeDefaultCollaboration } from './collaboration.js';
import { readEngineering } from './engineering.js';
import { asDiagnostic, GenesisError } from './errors.js';
import { inspectionRoot } from './git.js';
import { initializeProject } from './init.js';
import { inspectProgram } from './program.js';
import {
  CURRENT_PROJECT_FORMAT_VERSION,
  inspectProjectFormatAtRoot,
  projectFormatDiagnostic,
  writeProjectFormatVersion,
} from './project-format.js';
import { convertPassRecord } from './pass-record.js';
import { PROJECT_VERSION_PATH } from './paths.js';
import {
  materializeProjectStackContracts,
  readLegacyStack,
} from './stack.js';
import { uniqueSorted } from './utils.js';

async function validateLegacyProject({ projectRoot, stackPackages }) {
  try {
    await readBlueprint(projectRoot, { required: true });
    await readEngineering(projectRoot);
    await readLegacyStack(projectRoot, { stackPackages });
    try {
      await inspectProgram(projectRoot);
    } catch (error) {
      if (error?.code !== 'PROGRAM_SOURCE_MISSING') throw error;
    }
  } catch (error) {
    throw new GenesisError(
      'PROJECT_FORMAT_MIGRATION_UNAVAILABLE',
      `Genesis cannot automatically migrate these legacy project files: ${error.message}`,
      { cause: asDiagnostic(error) },
    );
  }
}

async function materializeProjectContracts({ projectRoot, stackPackages }) {
  return materializeProjectStackContracts({ projectRoot, stackPackages });
}

const MIGRATIONS = new Map([
  [0, validateLegacyProject],
  [1, materializeProjectContracts],
  [2, materializeDefaultCollaboration],
]);

export async function migrateProject({ projectRoot, stackPackages = [], rootMode = 'repository' } = {}) {
  const root = await inspectionRoot({ projectRoot, rootMode, subject: 'Migration' });
  const initial = await inspectProjectFormatAtRoot(root);
  if (initial.status === 'uninitialized') {
    throw new GenesisError(
      'PROJECT_INITIALIZATION_REQUIRED',
      'No Genesis project files exist. Run `genesis init` first.',
    );
  }
  if (['invalid', 'newer'].includes(initial.status)) {
    const diagnostic = projectFormatDiagnostic(initial);
    throw new GenesisError(diagnostic.code, diagnostic.message, diagnostic.details);
  }

  let version = initial.status === 'unversioned' ? 0 : initial.projectVersion;
  const migratedFiles = [];
  while (version < CURRENT_PROJECT_FORMAT_VERSION) {
    const migration = MIGRATIONS.get(version);
    if (!migration) {
      throw new GenesisError(
        'PROJECT_FORMAT_MIGRATION_UNAVAILABLE',
        `No migration from project format ${version} is installed.`,
        { projectVersion: version, supportedVersion: CURRENT_PROJECT_FORMAT_VERSION },
      );
    }
    const result = await migration({ projectRoot: root, stackPackages });
    migratedFiles.push(...(result?.changedFiles || []));
    version += 1;
    await writeProjectFormatVersion(root, version);
    migratedFiles.push(PROJECT_VERSION_PATH);
  }

  // The pass record as Genesis before 1.12.0 wrote it, converted once.
  migratedFiles.push(...(await convertPassRecord(root)).changedFiles);

  // Like selection, migration completes and reports competing Stack sections
  // as project decisions; ordinary reads report them as pending until authored.
  const initialized = await initializeProject({
    reportSectionDecisions: true,
    projectRoot: root,
    rootMode: 'directory',
    stackPackages,
  });
  const changedFiles = uniqueSorted([...migratedFiles, ...initialized.changedFiles]);
  const migrated = initial.status !== 'current';
  return {
    status: changedFiles.length > 0 ? 'updated' : 'unchanged',
    summary: migrated
      ? `Migrated Genesis project format from ${initial.status === 'unversioned' ? 'unversioned' : initial.projectVersion} to ${CURRENT_PROJECT_FORMAT_VERSION}.`
      : `Genesis project format ${CURRENT_PROJECT_FORMAT_VERSION} is current.`,
    fromVersion: initial.projectVersion,
    toVersion: CURRENT_PROJECT_FORMAT_VERSION,
    projectFormat: await inspectProjectFormatAtRoot(root),
    changedFiles,
    diagnostics: initialized.diagnostics,
    ...(initialized.prompt ? { prompt: initialized.prompt } : {}),
  };
}
