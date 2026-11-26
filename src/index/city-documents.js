import { GenesisError } from './errors.js';
import { ARCHITECTURE_SCHEMA, validateArchitectureFacts } from './architecture.js';

// The Machine and Program City document formats are produced here
// (code-index.js), so their shape and validation are owned here too. A host
// reading a saved City calls validateCityDocument instead of keeping a copy.
export const MACHINE_CITY_SCHEMA = 'genesis.machine-city.v1';
export const PROGRAM_CITY_SCHEMA = 'genesis.program-city.v1';
// Version 2 keeps each function and declaration once, in Machine City's architecture symbols, where version 1 also
// listed them in top-level functions and symbols. Version 3 keeps each file once, in the architecture's files, where
// earlier versions also listed the indexed ones as buildings, and saves each symbol without what its file or its own
// fields already say (architecture schema v2). Readers accept every version; Genesis writes the current one.
export const CITY_SCHEMA_VERSION = 3;
const READABLE_CITY_SCHEMA_VERSIONS = Object.freeze([1, 2, CITY_SCHEMA_VERSION]);

const CITY_KINDS = Object.freeze({
  machine: Object.freeze({ schema: MACHINE_CITY_SCHEMA, title: 'Machine City' }),
  program: Object.freeze({ schema: PROGRAM_CITY_SCHEMA, title: 'Program City' }),
});

function checker(kind) {
  const title = CITY_KINDS[kind].title;
  const check = (condition, message) => {
    if (!condition) throw new GenesisError('CITY_INVALID', `${title} ${message}`, { kind });
  };
  const record = (value, label) => check(value !== null && typeof value === 'object' && !Array.isArray(value), `${label} must be an object.`);
  const array = (value, label) => check(Array.isArray(value), `${label} must be an array.`);
  const string = (value, label) => check(typeof value === 'string', `${label} must be a string.`);
  const optionalString = (value, label) => check(value === null || typeof value === 'string', `${label} must be a string or null.`);
  const boolean = (value, label) => check(typeof value === 'boolean', `${label} must be a boolean.`);
  const count = (value, label) => check(Number.isInteger(value) && value >= 0, `${label} must be a non-negative integer.`);
  const strings = (value, label) => {
    array(value, label);
    value.forEach((entry, index) => string(entry, `${label}[${index}]`));
  };
  const diagnostics = (value) => {
    array(value, 'diagnostics');
    value.forEach((entry, index) => record(entry, `diagnostics[${index}]`));
  };
  const uniqueIds = (records, label) => {
    const seen = new Set();
    records.forEach((entry, index) => {
      record(entry, `${label}[${index}]`);
      string(entry.id, `${label}[${index}].id`);
      check(!seen.has(entry.id), `${label} contains duplicate id ${entry.id}.`);
      seen.add(entry.id);
    });
    return seen;
  };
  const districts = (value) => {
    array(value, 'districts');
    const ids = uniqueIds(value, 'districts');
    value.forEach((district, index) => {
      const label = `districts[${index}]`;
      string(district.path, `${label}.path`);
      string(district.title, `${label}.title`);
      optionalString(district.parentId, `${label}.parentId`);
      if (district.parentId !== null) check(ids.has(district.parentId), `${label}.parentId does not identify a district.`);
    });
    return ids;
  };
  return { array, boolean, check, count, diagnostics, districts, optionalString, record, string, strings, uniqueIds };
}

function validateMachineCity(city) {
  const v = checker('machine');
  v.string(city.codeHash, 'codeHash');
  v.strings(city.stackComponents, 'stackComponents');
  v.strings(city.indexers, 'indexers');
  v.diagnostics(city.diagnostics);
  const districtIds = v.districts(city.districts);
  const indexedFile = (file, label) => {
    for (const field of ['path', 'title', 'districtId', 'language', 'role', 'hash']) v.string(file[field], `${label}.${field}`);
    v.check(districtIds.has(file.districtId), `${label}.districtId does not identify a district.`);
    for (const field of ['mode', 'bytes', 'lines']) v.count(file[field], `${label}.${field}`);
    v.strings(file.extractors, `${label}.extractors`);
    v.strings(file.functionIds, `${label}.functionIds`);
    v.count(file.publicFunctionCount, `${label}.publicFunctionCount`);
    v.count(file.internalFunctionCount, `${label}.internalFunctionCount`);
  };

  if (city.schemaVersion === CITY_SCHEMA_VERSION) {
    // Each file is saved once, among the architecture's files, and each function and declaration among its symbols;
    // the architecture's own validation checks both.
    v.check(city.buildings === undefined && city.functions === undefined && city.symbols === undefined,
      'keeps each file in architecture.files and each function and declaration in architecture.symbols: top-level buildings, functions and symbols must be absent.');
    v.record(city.architecture, 'architecture');
    v.check(city.architecture.schema === ARCHITECTURE_SCHEMA, `architecture.schema must be ${ARCHITECTURE_SCHEMA}.`);
    validateArchitectureFacts(city.architecture);
    const symbolIds = new Set(city.architecture.symbols.map(({ id }) => id));
    city.architecture.files.forEach((file, index) => {
      // Files the indexers did not analyse are listed for the architecture only.
      if (file.analysis === 'unsupported') return;
      indexedFile(file, `architecture.files[${index}]`);
      for (const functionId of file.functionIds) {
        v.check(symbolIds.has(functionId), `architecture.files[${index}].functionIds contains an unknown function id.`);
      }
    });
    return;
  }
  v.array(city.buildings, 'buildings');
  const buildingIds = v.uniqueIds(city.buildings, 'buildings');
  city.buildings.forEach((building, index) => indexedFile(building, `buildings[${index}]`));

  if (city.schemaVersion !== 1) {
    // Each function is saved once, among the architecture's symbols, which the architecture's own validation checks.
    v.check(city.functions === undefined && city.symbols === undefined, 'keeps each function and declaration once, in architecture.symbols: top-level functions and symbols must be absent.');
    v.record(city.architecture, 'architecture');
    validateArchitectureFacts(city.architecture);
    const symbolIds = new Set(city.architecture.symbols.map(({ id }) => id));
    city.buildings.forEach((building, index) => {
      for (const functionId of building.functionIds) {
        v.check(symbolIds.has(functionId), `buildings[${index}].functionIds contains an unknown function id.`);
      }
    });
    return;
  }
  v.array(city.functions, 'functions');
  const functionIds = v.uniqueIds(city.functions, 'functions');
  city.functions.forEach((entry, index) => {
    const label = `functions[${index}]`;
    for (const field of ['name', 'qualifiedName', 'kind', 'visibility', 'path', 'fileId', 'role', 'language', 'extractor']) {
      v.string(entry[field], `${label}.${field}`);
    }
    v.optionalString(entry.container, `${label}.container`);
    v.check(buildingIds.has(entry.fileId), `${label}.fileId does not identify a building.`);
    v.count(entry.line, `${label}.line`);
    v.count(entry.column, `${label}.column`);
    v.strings(entry.parameters, `${label}.parameters`);
    for (const field of ['async', 'generator', 'static']) v.boolean(entry[field], `${label}.${field}`);
  });
  city.buildings.forEach((building, index) => {
    for (const functionId of building.functionIds) {
      v.check(functionIds.has(functionId), `buildings[${index}].functionIds contains an unknown function id.`);
    }
  });
  if (city.architecture) validateArchitectureFacts(city.architecture);
}

function validateProgramCity(city) {
  const v = checker('program');
  v.string(city.programHash, 'programHash');
  v.diagnostics(city.diagnostics);
  const districtIds = v.districts(city.districts);

  v.array(city.buildings, 'buildings');
  const buildingIds = v.uniqueIds(city.buildings, 'buildings');
  city.buildings.forEach((building, index) => {
    const label = `buildings[${index}]`;
    for (const field of ['name', 'title', 'description', 'publicContract', 'implementationMap', 'path']) v.string(building[field], `${label}.${field}`);
    v.optionalString(building.subsystem, `${label}.subsystem`);
    v.optionalString(building.districtId, `${label}.districtId`);
    v.check(building.districtId === null || districtIds.has(building.districtId), `${label}.districtId does not identify a district.`);
    v.strings(building.sources, `${label}.sources`);
    if (building.mainSource !== undefined) {
      v.string(building.mainSource, `${label}.mainSource`);
      v.check(building.sources.includes(building.mainSource), `${label}.mainSource must be a cited source.`);
    }
    v.strings(building.sourceFileIds, `${label}.sourceFileIds`);
  });

  v.array(city.links, 'links');
  city.links.forEach((link, index) => {
    const label = `links[${index}]`;
    v.record(link, label);
    v.check(link.kind === 'implemented-by', `${label}.kind must be implemented-by.`);
    v.string(link.fromId, `${label}.fromId`);
    v.string(link.toId, `${label}.toId`);
    v.check(buildingIds.has(link.fromId), `${label}.fromId does not identify a Program building.`);
  });
}

// Validates a saved or freshly built City document of the given kind
// ('machine' or 'program') and returns it unchanged.
export function validateCityDocument(city, kind) {
  if (!Object.hasOwn(CITY_KINDS, kind)) throw new GenesisError('CITY_KIND_UNSUPPORTED', `City kind is not supported: ${String(kind || '')}`);
  const v = checker(kind);
  v.record(city, 'document');
  v.check(city.schema === CITY_KINDS[kind].schema, `schema must be ${CITY_KINDS[kind].schema}.`);
  v.check(READABLE_CITY_SCHEMA_VERSIONS.includes(city.schemaVersion), `schemaVersion must be ${READABLE_CITY_SCHEMA_VERSIONS.join(' or ')}.`);
  v.string(city.status, 'status');
  if (kind === 'machine') validateMachineCity(city);
  else validateProgramCity(city);
  return city;
}
