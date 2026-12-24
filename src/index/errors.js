import { STACK_PATH } from './paths.js';

export class GenesisError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'GenesisError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export function fail(code, message, details = undefined) {
  throw new GenesisError(code, message, details);
}

function diagnostic(code, message, line = undefined, details = undefined) {
  const value = { code, message };
  if (line !== undefined) value.line = line;
  if (details !== undefined) value.details = details;
  return value;
}

/**
 * A diagnostic as a person or agent needs it to repair the file: the file, the line and the text found there,
 * when Genesis knows them. Stack section parsers number lines within their section.
 */
export function diagnosticText({ message, details }) {
  const file = typeof details?.path === 'string' ? details.path : '';
  const line = Number.isSafeInteger(details?.line)
    ? ` (line ${details.line}${file === STACK_PATH ? ' of its section' : ''})`
    : '';
  const where = file && (line || !message.includes(file)) ? `${file}${line}: ` : '';
  const found = typeof details?.observed === 'string' ? ` Found: ${JSON.stringify(details.observed)}.` : '';
  return `${where}${message}${found}`;
}

/** The CLI's text for a diagnostic: a project Stack section entry it refuses is located, as session context does. */
export function cliDiagnosticText(diagnostic) {
  const { details } = diagnostic;
  return details?.path === STACK_PATH && Number.isSafeInteger(details?.line)
    ? diagnosticText(diagnostic)
    : diagnostic.message;
}

export function asDiagnostic(error) {
  if (error && typeof error === 'object' && typeof error.code === 'string') {
    return diagnostic(error.code, error.message || error.code, undefined, error.details);
  }
  return diagnostic('GENESIS_FAILED', error instanceof Error ? error.message : String(error));
}
