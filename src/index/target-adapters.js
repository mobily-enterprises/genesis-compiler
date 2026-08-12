import path from 'node:path';

import { fail } from './errors.js';

const definitions = [
  {
    id: 'javascript',
    extensions: ['.mjs', '.js'],
    promptAsset: 'javascript',
    validation: 'javascript',
    commandEntrypoint: {
      defaultShebang: '#!/usr/bin/env node',
    },
    operations: {
      targetRecognition: 'extension',
      programToImplementation: 'atomic-agent',
      implementationToProgram: 'atomic-agent',
      reconciliation: 'atomic-agent',
      syntaxValidation: 'javascript',
      publicSurfaceExtraction: 'javascript',
      linkageValidation: 'javascript',
      candidateDiagnostics: 'structural',
      pathReferenceRewrite: 'quoted-local-specifiers',
    },
    capabilities: {
      programToImplementation: true,
      implementationToProgram: true,
      reconciliation: true,
      syntaxValidation: true,
      publicSurfaceExtraction: true,
      linkageValidation: true,
      pathReferenceRewrite: true,
    },
  },
  {
    id: 'python',
    extensions: ['.py'],
    promptAsset: 'python',
    validation: 'python',
    commandEntrypoint: {
      defaultShebang: '#!/usr/bin/env python3',
    },
    operations: {
      targetRecognition: 'extension',
      programToImplementation: 'atomic-agent',
      implementationToProgram: 'atomic-agent',
      reconciliation: 'atomic-agent',
      syntaxValidation: 'python',
      publicSurfaceExtraction: 'python',
      linkageValidation: 'python-imports',
      candidateDiagnostics: 'structural',
      pathReferenceRewrite: null,
    },
    capabilities: {
      programToImplementation: true,
      implementationToProgram: true,
      reconciliation: true,
      syntaxValidation: true,
      publicSurfaceExtraction: true,
      linkageValidation: true,
      pathReferenceRewrite: false,
    },
  },
  {
    id: 'vue',
    extensions: ['.vue'],
    promptAsset: 'vue',
    validation: 'vue',
    operations: {
      targetRecognition: 'extension',
      programToImplementation: 'atomic-agent',
      implementationToProgram: 'atomic-agent',
      reconciliation: 'atomic-agent',
      syntaxValidation: 'vue',
      publicSurfaceExtraction: 'vue',
      linkageValidation: 'embedded-javascript',
      candidateDiagnostics: 'structural',
      pathReferenceRewrite: 'quoted-local-specifiers',
    },
    capabilities: {
      programToImplementation: true,
      implementationToProgram: true,
      reconciliation: true,
      syntaxValidation: true,
      publicSurfaceExtraction: true,
      linkageValidation: true,
      pathReferenceRewrite: true,
    },
  },
  {
    id: 'html',
    extensions: ['.html'],
    promptAsset: 'html',
    validation: 'html',
    operations: {
      targetRecognition: 'extension',
      programToImplementation: 'atomic-agent',
      implementationToProgram: 'atomic-agent',
      reconciliation: 'atomic-agent',
      syntaxValidation: 'html',
      publicSurfaceExtraction: 'html',
      linkageValidation: 'embedded-javascript',
      candidateDiagnostics: 'structural',
      pathReferenceRewrite: 'quoted-local-specifiers',
    },
    capabilities: {
      programToImplementation: true,
      implementationToProgram: true,
      reconciliation: true,
      syntaxValidation: true,
      publicSurfaceExtraction: true,
      linkageValidation: true,
      pathReferenceRewrite: true,
    },
  },
  {
    id: 'document',
    extensions: ['.md'],
    promptAsset: 'document',
    validation: 'document',
    operations: {
      targetRecognition: 'extension',
      programToImplementation: 'atomic-agent',
      implementationToProgram: 'atomic-agent',
      reconciliation: 'atomic-agent',
      syntaxValidation: 'document',
      publicSurfaceExtraction: 'document',
      linkageValidation: 'document-references',
      candidateDiagnostics: 'structural',
      pathReferenceRewrite: null,
    },
    capabilities: {
      programToImplementation: true,
      implementationToProgram: true,
      reconciliation: true,
      syntaxValidation: true,
      publicSurfaceExtraction: true,
      linkageValidation: true,
      pathReferenceRewrite: false,
    },
  },
];

function freezeAdapter(value) {
  Object.freeze(value.capabilities);
  Object.freeze(value.operations);
  Object.freeze(value.extensions);
  if (value.commandEntrypoint) Object.freeze(value.commandEntrypoint);
  return Object.freeze(value);
}

const adapters = Object.freeze(definitions.map(freezeAdapter));
const byId = new Map(adapters.map((adapter) => [adapter.id, adapter]));
const byExtension = new Map(
  adapters.flatMap((adapter) => (
    adapter.extensions.map((extension) => [extension, adapter])
  )),
);

export const INSTALLED_TARGET_EXTENSIONS = Object.freeze(
  [...byExtension.keys()].sort((left, right) => (
    right.length - left.length || left.localeCompare(right)
  )),
);

export function installedTargetAdapters() {
  return adapters;
}

export function targetAdapterById(id, { required = false, targetPath = null } = {}) {
  const adapter = byId.get(id) || null;
  if (!adapter && required) {
    fail(
      'TARGET_ADAPTER_UNAVAILABLE',
      `The realization requires an unavailable target adapter: ${id}`,
      { adapter: id, targetPath },
    );
  }
  return adapter;
}

export function targetAdapterOperation(adapterOrId, operation) {
  const adapter = typeof adapterOrId === 'string'
    ? targetAdapterById(adapterOrId, { required: true })
    : adapterOrId;
  const selected = adapter?.operations?.[operation];
  if (!selected) {
    fail(
      'TARGET_ADAPTER_CAPABILITY_UNAVAILABLE',
      `Installed target adapter ${adapter?.id || '<unknown>'} does not implement ${operation}.`,
      { adapter: adapter?.id || null, operation },
    );
  }
  return selected;
}

export function targetAdapterCommandEntrypoint(adapterOrId) {
  const adapter = typeof adapterOrId === 'string'
    ? targetAdapterById(adapterOrId, { required: true })
    : adapterOrId;
  return adapter?.commandEntrypoint || null;
}

export function targetAdapterForPath(targetPath, { required = false } = {}) {
  const extension = INSTALLED_TARGET_EXTENSIONS.find((candidate) => (
    targetPath.endsWith(candidate)
  )) || path.posix.extname(targetPath);
  const adapter = byExtension.get(extension) || null;
  if (!adapter && required) {
    fail(
      'TARGET_ADAPTER_UNAVAILABLE',
      `No installed target adapter recognizes the bound primary: ${targetPath}`,
      { extension: extension || null, targetPath },
    );
  }
  return adapter;
}

export function targetDescriptor(targetPath, { required = false } = {}) {
  const adapter = targetAdapterForPath(targetPath, { required });
  if (!adapter) return null;
  const extension = adapter.extensions.find((candidate) => targetPath.endsWith(candidate));
  return Object.freeze({
    adapter: adapter.id,
    extension,
    kind: adapter.id,
    prompt: adapter.promptAsset,
    validation: adapter.validation,
  });
}

export function conventionalAuxiliaryRoot(targetPath) {
  const extension = path.posix.extname(targetPath);
  return extension
    ? `${targetPath.slice(0, -extension.length)}/`
    : `${targetPath}/`;
}
