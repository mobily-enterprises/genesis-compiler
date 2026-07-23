export class ProgSyncError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'ProgSyncError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function fail(code, message, details = undefined) {
  throw new ProgSyncError(code, message, details);
}

export function diagnostic(code, message, line = undefined, details = undefined) {
  const value = { code, message };
  if (line !== undefined) value.line = line;
  if (details !== undefined) value.details = details;
  return value;
}

export function asDiagnostic(error) {
  if (error && typeof error === 'object' && typeof error.code === 'string') {
    return diagnostic(error.code, error.message || error.code, undefined, error.details);
  }
  return diagnostic('PROGSYNC_FAILED', error instanceof Error ? error.message : String(error));
}
