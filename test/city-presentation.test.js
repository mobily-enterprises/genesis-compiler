import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCityPresentation } from '../src/index/city-presentation.js';

// What a host draws of the Machine City: each region and campus with its title, its district and how many files it
// holds. The index test proves which region and campus a Stack's real files reach; this one proves the facts each carries.
const regions = [
  { id: 'source', title: 'Source', pathPrefix: 'src', fallback: false },
  { id: 'rest', title: 'Everything else', pathPrefix: null, fallback: true },
];

const built = () => buildCityPresentation({
  regions,
  files: ['src/a.js', 'src/lib/b.js', 'src/lib/deep/c.js', 'srcfoo/x.js', 'docs/guide.md', 'README.md'].map((file) => ({ path: file })),
  districts: [{ path: '', id: 'directory:.' }, { path: 'src/lib', id: 'directory:src/lib' }, { path: 'empty', id: 'directory:empty' }],
});

test('Machine City regions carry how many files each holds', () => {
  assert.deepEqual(built().regions, [
    { ...regions[0], buildingCount: 3 },
    { ...regions[1], buildingCount: 3 },
  ]);
});

test('Machine City campuses carry their title, district and file count, and place each path', () => {
  const presentation = built();
  // A folder that only shares the region's prefix (`srcfoo`) is not the region's; a campus is the region's child
  // folder, however deep the file; a district with no file has no campus.
  assert.deepEqual(presentation.campuses, [
    { id: 'presentation-campus:rest:.', regionId: 'rest', path: '', title: 'Project root', districtId: 'directory:.', buildingCount: 1 },
    { id: 'presentation-campus:rest:docs', regionId: 'rest', path: 'docs', title: 'docs', districtId: null, buildingCount: 1 },
    { id: 'presentation-campus:rest:srcfoo', regionId: 'rest', path: 'srcfoo', title: 'srcfoo', districtId: null, buildingCount: 1 },
    { id: 'presentation-campus:source:src', regionId: 'source', path: 'src', title: 'src', districtId: null, buildingCount: 1 },
    { id: 'presentation-campus:source:src/lib', regionId: 'source', path: 'src/lib', title: 'lib', districtId: 'directory:src/lib', buildingCount: 2 },
  ]);
  assert.deepEqual(presentation.placementForPath('src/lib/deep/c.js'),
    { presentationCampusId: 'presentation-campus:source:src/lib', presentationRegionId: 'source' });
  assert.deepEqual(presentation.placementForPath('empty'),
    { presentationCampusId: 'presentation-campus:rest:empty', presentationRegionId: 'rest' });
  // A path the build never saw is placed as a folder.
  assert.deepEqual(presentation.placementForPath('src/new'),
    { presentationCampusId: 'presentation-campus:source:src/new', presentationRegionId: 'source' });
});

test('a Stack with no City regions places nothing', () => {
  const presentation = buildCityPresentation({ files: [{ path: 'src/a.js' }], districts: [{ path: 'src', id: 'directory:src' }] });
  assert.deepEqual(presentation.regions, []);
  assert.deepEqual(presentation.campuses, []);
  assert.deepEqual(presentation.placementForPath('src/a.js'), { presentationCampusId: null, presentationRegionId: null });
});
