import path from 'node:path';

import { asDiagnostic } from './errors.js';
import {
  bindingProvenance,
  expectedProgramRevisionAtRoot,
} from './machine-provenance.js';
import { machineDeslopPolicyIdentity } from './machine-quality-policy.js';
import { isOrdinaryProgramModulePath } from './program-paths.js';
import { pathState } from './utils.js';

const EXPECTED_ABSENCE_DIAGNOSTICS = new Set([
  'OWNERSHIP_MANIFEST_MISSING',
  'REALIZATION_MISSING',
]);

const REPAIRABLE_FILE_DIAGNOSTICS = new Set([
  'OWNERSHIP_FILE_MISSING',
]);

export async function inspectMachineBindings({
  analysis,
  modules,
  ownershipDiagnosticsByProgram,
  projectRoot,
  stack,
}) {
  const bindings = [];
  for (const module of modules) {
    if (!isOrdinaryProgramModulePath(module.programPath)) continue;
    const dependencies = [...new Set(module.parsed.uses
      .map((use) => analysis.providers.get(use.provider)?.module?.programPath)
      .filter((programPath) => (
        typeof programPath === 'string'
        && programPath !== module.programPath
        && isOrdinaryProgramModulePath(programPath)
      )))].sort((left, right) => left.localeCompare(right));
    const base = {
      programPath: module.programPath,
      bindingPath: module.ownershipPath,
      dependencies,
    };
    const ownershipDiagnostics = ownershipDiagnosticsByProgram?.get(
      module.programPath,
    ) || [];
    const invalidDiagnostics = ownershipDiagnostics.filter((diagnostic) => (
      !EXPECTED_ABSENCE_DIAGNOSTICS.has(diagnostic.code)
      && !REPAIRABLE_FILE_DIAGNOSTICS.has(diagnostic.code)
    ));
    if (invalidDiagnostics.length > 0) {
      bindings.push({
        ...base,
        status: 'invalid',
        diagnostics: invalidDiagnostics,
      });
      continue;
    }
    if (!module.ownership) {
      bindings.push({ ...base, status: 'unbound' });
      continue;
    }
    let provenance;
    try {
      provenance = bindingProvenance(module.ownership);
    } catch (error) {
      bindings.push({
        ...base,
        status: 'invalid',
        diagnostic: asDiagnostic(error),
      });
      continue;
    }
    if (provenance.status !== 'proven') {
      bindings.push({
        ...base,
        status: 'unproven',
        schemaVersion: module.ownership.schemaVersion,
      });
      continue;
    }
    let expectedRevision;
    let expectedPolicy;
    try {
      [expectedRevision, expectedPolicy] = await Promise.all([
        expectedProgramRevisionAtRoot({
          analysis,
          environment: module.environment,
          modules,
          programPath: module.programPath,
          projectRoot,
          stack,
        }),
        machineDeslopPolicyIdentity({
          environments: [module.environment],
          stack,
        }),
      ]);
    } catch (error) {
      bindings.push({
        ...base,
        status: 'invalid',
        schemaVersion: module.ownership.schemaVersion,
        diagnostic: asDiagnostic(error),
      });
      continue;
    }
    const files = [];
    let filesCurrent = true;
    for (const file of provenance.files) {
      const observed = await pathState(path.join(projectRoot, file.path), false);
      const current = (
        observed.exists
        && !observed.symlink
        && !observed.special
        && observed.hash === file.contentHash
        && observed.mode === file.mode
      );
      if (!current) filesCurrent = false;
      files.push({
        path: file.path,
        role: file.role,
        status: current ? 'current' : 'modified',
      });
    }
    const programCurrent = provenance.programRevision === expectedRevision;
    const qualityStatus = provenance.qualityPolicyHash === null
      ? 'unproven'
      : provenance.qualityPolicyHash === expectedPolicy.policyHash
        ? 'current'
        : 'outdated';
    bindings.push({
      ...base,
      status: !filesCurrent
        ? 'modified'
        : !programCurrent || qualityStatus === 'outdated'
          ? 'outdated'
          : qualityStatus === 'unproven'
            ? 'unproven'
            : 'current',
      schemaVersion: module.ownership.schemaVersion,
      files,
      inputStatus: programCurrent ? 'current' : 'outdated',
      outputStatus: filesCurrent ? 'current' : 'modified',
      programCurrent,
      qualityStatus,
    });
  }
  return bindings.sort((left, right) => (
    left.programPath.localeCompare(right.programPath)
  ));
}
