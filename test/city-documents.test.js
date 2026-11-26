import assert from 'node:assert/strict';
import test from 'node:test';

import { CITY_SCHEMA_VERSION, MACHINE_CITY_SCHEMA, PROGRAM_CITY_SCHEMA, validateCityDocument } from '../src/index.js';

// A Machine City as Genesis saved it before version 2, its functions listed at the top level; readers still accept it.
function machineCity() {
  return {
    schema: MACHINE_CITY_SCHEMA, schemaVersion: 1, status: 'current', codeHash: 'machine-code-hash',
    stackComponents: ['nodejs'], indexers: ['javascript'], diagnostics: [],
    districts: [{ id: 'directory:.', path: '', title: 'Project', parentId: null }],
    buildings: [{
      id: 'file:src/catalog.js', path: 'src/catalog.js', title: 'catalog.js', districtId: 'directory:.', language: 'javascript',
      role: 'source', mode: 0o100644, bytes: 42, lines: 2, hash: 'catalog-hash', extractors: ['javascript'],
      functionIds: ['function:listBooks'], publicFunctionCount: 1, internalFunctionCount: 0,
    }],
    functions: [{
      id: 'function:listBooks', name: 'listBooks', qualifiedName: 'listBooks', kind: 'function', visibility: 'public', container: null,
      path: 'src/catalog.js', fileId: 'file:src/catalog.js', line: 1, column: 1, parameters: [], async: false, generator: false,
      static: false, role: 'source', language: 'javascript', extractor: 'javascript',
    }],
  };
}

function programCity() {
  return {
    schema: PROGRAM_CITY_SCHEMA, schemaVersion: CITY_SCHEMA_VERSION, status: 'current', programHash: 'program-hash', diagnostics: [],
    districts: [{ id: 'subsystem:catalog', path: 'catalog', title: 'catalog', parentId: null }],
    buildings: [{
      id: 'operation:catalog/list-books', name: 'list-books', title: 'List books', description: 'Lists the catalogue.',
      publicContract: 'Returns the current books.', implementationMap: '- `listBooks()` returns the records.',
      path: 'genesis/program/catalog/list-books.md', subsystem: 'catalog', districtId: 'subsystem:catalog',
      sources: ['src/catalog.js'], mainSource: 'src/catalog.js', sourceFileIds: ['file:src/catalog.js'],
    }],
    links: [{ kind: 'implemented-by', fromId: 'operation:catalog/list-books', toId: 'file:src/catalog.js' }],
  };
}

const rejects = (city, kind, pattern) => assert.throws(() => validateCityDocument(city, kind),
  (error) => error.code === 'CITY_INVALID' && error.details.kind === kind && pattern.test(error.message));

test('City documents validate and are returned unchanged', () => {
  const machine = machineCity();
  const program = programCity();
  assert.equal(validateCityDocument(machine, 'machine'), machine);
  assert.equal(validateCityDocument(program, 'program'), program);
  // Operations before subsystem adoption have no owner or district.
  assert.ok(validateCityDocument({ ...program, buildings: [{ ...program.buildings[0], subsystem: null, districtId: null }] }, 'program'));
});

test('City validation rejects wrong schemas, corrupt fields and broken references', () => {
  rejects({ ...machineCity(), schema: 'genesis.machine-city.v0' }, 'machine', /^Machine City schema must be genesis\.machine-city\.v1\.$/u);
  rejects({ ...machineCity(), schemaVersion: 4 }, 'machine', /schemaVersion must be 1 or 2 or 3\./u);
  assert.equal(CITY_SCHEMA_VERSION, 3);
  // Version 2 keeps each function once, among the architecture's symbols: a top-level copy is refused.
  rejects({ ...machineCity(), schemaVersion: 2 }, 'machine', /top-level functions and symbols must be absent/u);
  // Version 3 also keeps each file once, among the architecture's files: top-level buildings are refused.
  rejects({ ...machineCity(), schemaVersion: 3, functions: undefined }, 'machine', /top-level buildings, functions and symbols must be absent/u);
  rejects(programCity(), 'machine', /schema must be/u);
  const unknownFunction = machineCity();
  unknownFunction.buildings[0].functionIds = ['function:missing'];
  rejects(unknownFunction, 'machine', /unknown function id/u);
  const orphan = machineCity();
  orphan.functions[0].fileId = 'file:missing';
  rejects(orphan, 'machine', /fileId does not identify a building/u);
  const duplicate = machineCity();
  duplicate.districts.push({ ...duplicate.districts[0] });
  rejects(duplicate, 'machine', /duplicate id directory:\./u);
  const uncited = programCity();
  uncited.buildings[0].mainSource = 'src/uncited.py';
  rejects(uncited, 'program', /^Program City buildings\[0\]\.mainSource must be a cited source\.$/u);
  const link = programCity();
  link.links[0].kind = 'calls';
  rejects(link, 'program', /links\[0\]\.kind must be implemented-by/u);
  assert.throws(() => validateCityDocument(machineCity(), 'other'), { code: 'CITY_KIND_UNSUPPORTED' });
});

test('Machine City validation includes its embedded architecture facts', () => {
  assert.throws(() => validateCityDocument({ ...machineCity(), architecture: { schema: 'genesis.architecture.v0' } }, 'machine'),
    { code: 'ARCHITECTURE_INVALID' });
});
