const HTTP_ROUTE_METHODS = Object.freeze([
  'DELETE',
  'GET',
  'HEAD',
  'OPTIONS',
  'PATCH',
  'POST',
  'PUT',
]);
const HTTP_ROUTE_METHOD_SET = new Set(HTTP_ROUTE_METHODS);
const PARAMETER_SEGMENT = /^:[A-Za-z_][A-Za-z0-9_]*$/u;
const STATIC_SEGMENT = /^[A-Za-z0-9._~-]+$/u;
const NODE_PACKAGE_COMMAND = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

export function normalizeFileDocumentIdentity(value) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value.length > 1_024
    || value !== value.trim()
    || value.startsWith('/')
    || value.includes('\\')
    || value.includes('\0')
    || /[\u0000-\u001f\u007f]/u.test(value)
  ) {
    throw new TypeError('File-document identity must be one exact project-relative path.');
  }
  const segments = value.split('/');
  if (
    segments.some((segment) => !segment || segment === '.' || segment === '..')
    || [
      '.git',
      '.genesis',
      '.genesis-builder',
      '.genesis-proposal',
      'genesis',
      'node_modules',
    ].includes(segments[0])
    || !/\.md$/u.test(value)
  ) {
    throw new TypeError('File-document identity must name one safe Markdown project file.');
  }
  return value;
}

export function normalizeNodePackageCommandIdentity(value) {
  if (
    typeof value !== 'string'
    || !NODE_PACKAGE_COMMAND.test(value)
  ) {
    throw new TypeError(
      'Node package command identity must be one bounded single-token executable name.',
    );
  }
  return value;
}

export function normalizeHttpRouteMethod(value) {
  if (typeof value !== 'string' || !HTTP_ROUTE_METHOD_SET.has(value)) {
    throw new TypeError('HTTP route method must be one supported uppercase method.');
  }
  return value;
}

export function normalizeHttpRoutePathTemplate(value) {
  if (
    typeof value !== 'string'
    || value.length === 0
    || value.length > 2_048
    || value !== value.trim()
    || !value.startsWith('/')
    || value.includes('\\')
    || value.includes('\0')
    || value.includes('?')
    || value.includes('#')
    || /\s/u.test(value)
    || value.includes('//')
    || (value.length > 1 && value.endsWith('/'))
  ) {
    throw new TypeError('HTTP route path template must be one normalized absolute path.');
  }
  if (value === '/') return value;
  const parameterNames = new Set();
  for (const segment of value.slice(1).split('/')) {
    if (
      segment === '.'
      || segment === '..'
      || (!PARAMETER_SEGMENT.test(segment) && !STATIC_SEGMENT.test(segment))
    ) {
      throw new TypeError('HTTP route path template contains an unsupported segment.');
    }
    if (PARAMETER_SEGMENT.test(segment)) {
      if (parameterNames.has(segment)) {
        throw new TypeError('HTTP route path template repeats a parameter name.');
      }
      parameterNames.add(segment);
    }
  }
  return value;
}

export function httpRouteTemplateIsInFamily(pathTemplate, basePath) {
  const normalizedPath = normalizeHttpRoutePathTemplate(pathTemplate);
  const normalizedBase = normalizeHttpRoutePathTemplate(basePath);
  if (normalizedBase === '/') return true;
  return normalizedPath === normalizedBase || normalizedPath.startsWith(`${normalizedBase}/`);
}

export function httpRouteSurfaceIdentity(method, pathTemplate) {
  return `${normalizeHttpRouteMethod(method)} ${normalizeHttpRoutePathTemplate(pathTemplate)}`;
}

export { HTTP_ROUTE_METHODS };
