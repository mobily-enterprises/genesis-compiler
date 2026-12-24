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

test('City validation rejects corrupt counts, flags and references in each part', async t => {
  const corrupt = {
    machine: {
      'unknown parent district': [city => city.districts[0].parentId = 'directory:missing', /^Machine City districts\[0\]\.parentId does not identify a district\.$/u],
      'file in an unknown district': [city => city.buildings[0].districtId = 'directory:missing', /^Machine City buildings\[0\]\.districtId does not identify a district\.$/u],
      'negative byte count': [city => city.buildings[0].bytes = -1, /^Machine City buildings\[0\]\.bytes must be a non-negative integer\.$/u],
      'missing file hash': [city => delete city.buildings[0].hash, /^Machine City buildings\[0\]\.hash must be a string\.$/u],
      'flag not a boolean': [city => city.functions[0].async = 'no', /^Machine City functions\[0\]\.async must be a boolean\.$/u],
      'diagnostic not an object': [city => city.diagnostics = ['note'], /^Machine City diagnostics\[0\] must be an object\.$/u],
    },
    program: {
      'operation in an unknown district': [city => city.buildings[0].districtId = 'subsystem:missing', /^Program City buildings\[0\]\.districtId does not identify a district\.$/u],
      'link from an unknown operation': [city => city.links[0].fromId = 'operation:missing', /^Program City links\[0\]\.fromId does not identify a Program building\.$/u],
      'link not an object': [city => city.links = ['implemented-by'], /^Program City links\[0\] must be an object\.$/u],
      'sources not strings': [city => city.buildings[0].sources = [1], /^Program City buildings\[0\]\.sources\[0\] must be a string\.$/u],
    },
  };
  for (const [kind, cases] of Object.entries(corrupt)) {
    for (const [label, [change, pattern]] of Object.entries(cases)) {
      await t.test(`${kind}: ${label}`, () => {
        const city = kind === 'machine' ? machineCity() : programCity();
        change(city);
        rejects(city, kind, pattern);
      });
    }
  }
});

// A version 3 Machine City with the smallest architecture its own validation accepts.
function machineCityV3() {
  const { buildings: [file], functions: [entry], ...city } = machineCity();
  return {
    ...city, schemaVersion: 3,
    architecture: {
      schema: 'genesis.architecture.v2', snapshotId: 'snapshot', capabilities: { symbols: 'complete', dependencies: 'complete', pages: 'unconfigured', runtimeCalls: 'unconfigured' }, diagnostics: [],
      subsystems: [{ id: 'directory:.', root: '.', fileIds: [file.id, 'file:native/Main.swift'], parentId: null }],
      files: [{ ...file, subsystemId: 'directory:.' }, { id: 'file:native/Main.swift', path: 'native/Main.swift', hash: 'swift-hash', subsystemId: 'directory:.', analysis: 'unsupported', functionIds: [] }],
      symbols: [{ id: entry.id, name: entry.name, visibility: entry.visibility, fileId: file.id, line: 1, column: 1 }],
      relations: [],
    },
  };
}

test('a version 3 Machine City checks its indexed files and skips the ones no indexer analysed', async t => {
  await t.test('valid, with a file no indexer analysed', () => {
    const city = machineCityV3();
    assert.equal(validateCityDocument(city, 'machine'), city);
  });
  await t.test('an older architecture schema', () => {
    rejects({ ...machineCityV3(), architecture: { ...machineCityV3().architecture, schema: 'genesis.architecture.v1' } }, 'machine', /^Machine City architecture\.schema must be genesis\.architecture\.v2\.$/u);
  });
  await t.test('a file naming an unknown function', () => {
    const unknown = machineCityV3();
    unknown.architecture.files[0].functionIds = ['function:missing'];
    rejects(unknown, 'machine', /^Machine City architecture\.files\[0\]\.functionIds contains an unknown function id\.$/u);
  });
  await t.test('a file with a fractional line count', () => {
    const uncounted = machineCityV3();
    uncounted.architecture.files[0].lines = 1.5;
    rejects(uncounted, 'machine', /^Machine City architecture\.files\[0\]\.lines must be a non-negative integer\.$/u);
  });
  // A version 2 City lists its indexed files as buildings, each function among the architecture's symbols.
  await t.test('version 2', () => {
    const { architecture } = machineCityV3();
    const version2 = { ...machineCity(), schemaVersion: 2, functions: undefined, architecture: { ...architecture, files: architecture.files.slice(0, 1), subsystems: [{ ...architecture.subsystems[0], fileIds: ['file:src/catalog.js'] }] } };
    assert.equal(validateCityDocument(version2, 'machine'), version2);
    version2.buildings[0].functionIds = ['function:missing'];
    rejects(version2, 'machine', /^Machine City buildings\[0\]\.functionIds contains an unknown function id\.$/u);
  });
});

test('Machine City validation includes its embedded architecture facts', () => {
  assert.throws(() => validateCityDocument({ ...machineCity(), architecture: { schema: 'genesis.architecture.v0' } }, 'machine'),
    { code: 'ARCHITECTURE_INVALID' });
});
