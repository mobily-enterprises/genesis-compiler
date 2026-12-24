import path from 'node:path';
import { compareText } from './utils.js';

function presentationRegionForPath(filePath, regions) {
  return regions.find((region) => (
    !region.fallback
    && (filePath === region.pathPrefix || filePath.startsWith(`${region.pathPrefix}/`))
  )) || regions.find(({ fallback }) => fallback) || null;
}

function parentDirectory(filePath) {
  const parent = path.posix.dirname(filePath);
  return parent === '.' ? '' : parent;
}

function presentationCampusPath(filePath, region, { file = false } = {}) {
  const ownershipPath = file ? parentDirectory(filePath) : filePath;
  if (!region || region.fallback) {
    return ownershipPath.split('/').filter(Boolean)[0] || '';
  }
  if (ownershipPath === region.pathPrefix) return region.pathPrefix;
  const relative = ownershipPath.slice(region.pathPrefix.length + 1);
  const child = relative.split('/').filter(Boolean)[0];
  return child ? `${region.pathPrefix}/${child}` : region.pathPrefix;
}

function campusId(regionId, campusPath) {
  return `presentation-campus:${regionId}:${campusPath || '.'}`;
}

/** Resolves Stack-declared City regions and campus roots into Machine City facts. */
export function buildCityPresentation({ districts = [], files = [], regions = [] } = {}) {
  if (regions.length === 0) {
    return {
      campuses: [],
      placementForPath: () => ({ presentationCampusId: null, presentationRegionId: null }),
      regions: [],
    };
  }
  const districtsByPath = new Map(districts.map((district) => [district.path, district]));
  const placements = new Map();
  const mutableCampuses = new Map();
  const mutableRegions = new Map(regions.map((region) => [region.id, {
    ...region,
    buildingCount: 0,
  }]));

  function resolvePlacement(filePath = '', { file = false } = {}) {
    if (placements.has(filePath)) return placements.get(filePath);
    const region = presentationRegionForPath(filePath, regions);
    const campusPath = presentationCampusPath(filePath, region, { file });
    const placement = {
      presentationCampusId: campusId(region.id, campusPath),
      presentationRegionId: region.id,
    };
    placements.set(filePath, placement);
    if (!mutableCampuses.has(placement.presentationCampusId)) {
      mutableCampuses.set(placement.presentationCampusId, {
        id: placement.presentationCampusId,
        regionId: region.id,
        path: campusPath,
        title: campusPath ? path.posix.basename(campusPath) : 'Project root',
        districtId: districtsByPath.get(campusPath)?.id || null,
        buildingCount: 0,
      });
    }
    return placement;
  }

  for (const file of files) {
    const placement = resolvePlacement(file.path, { file: true });
    mutableRegions.get(placement.presentationRegionId).buildingCount += 1;
    mutableCampuses.get(placement.presentationCampusId).buildingCount += 1;
  }
  for (const district of districts) resolvePlacement(district.path);

  return {
    campuses: [...mutableCampuses.values()]
      .filter(({ buildingCount }) => buildingCount > 0)
      .sort((left, right) => compareText(left.id, right.id)),
    placementForPath: (filePath = '') => placements.get(filePath) || resolvePlacement(filePath),
    regions: [...mutableRegions.values()],
  };
}
