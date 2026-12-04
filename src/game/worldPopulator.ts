import { hash2D } from './geoMath';
import { getRoadNetwork } from './roadNetwork';
import { getRoadParcelsForChunk, isParcelFootprintClear, ROAD_BUILDING_CLEARANCE, type RoadParcel } from './parcelGenerator';
import { makeMediterraneanBuilding, type MediterraneanBuildingSpec } from './architectureStyles';
import { footprintsOverlap, type BuildingFootprint } from './urbanBlocks';
import { civicGroundConflictsFootprint, isCivicGroundReserved } from './urbanPlazas';
import { CITY_PARKS, isInsideProtectedCitySpace } from './cityBlueprint';
import { isUrbanFootpathClear } from './blockInfill';
import { getTerrainHeight, getTerrainNormalApprox } from './terrain';
import {
  LAGUNA_WATER_Y,
  RESERVOIR_WATER_Y,
  classifyBiome,
  getSignedIslandDistance,
} from './terrainBase';
import { kmToWorld, getCityDistrictAt, isInsideAirportBoundary, isReplacedCityDistrict } from './worldData';
import { monteWeight } from './monteCarloPlacement';
import { isPortoReplacementArea } from './portoPlacement';

export type BuildingArchetype =
  | 'oldtown'
  | 'modern'
  | 'villa'
  | 'mansion'
  | 'resort'
  | 'warehouse'
  | 'lighthouse';

export interface PlacedBuilding {
  x: number;
  y: number;
  z: number;
  yaw: number;
  width: number;
  depth: number;
  height: number;
  archetype: BuildingArchetype;
  colorIndex: number;
  colliderRadius: number;
  architecture?: MediterraneanBuildingSpec;
  frontage?: { walkwaySpan: number; walkwayY: number };
}

export interface PlacedTree {
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
  kind: 'palm' | 'rainforest';
  tint: number;
}

export interface PlacedRock {
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
}

export interface ChunkPopulation {
  buildings: PlacedBuilding[];
  trees: PlacedTree[];
  rocks: PlacedRock[];
}

const HARBOUR_CORE_POS = kmToWorld(9.9, 5.2);
const DOWNTOWN_CBD_POS = kmToWorld(9.5, 6.2);
const MARINA_POS = kmToWorld(7.3, 5.2);
const SEAPORT_POS = kmToWorld(13.1, 5.1);
const SUNSET_CLIFFS_POS = kmToWorld(2.0, 13.7);
const ALTOS_MAR_POS = kmToWorld(13.3, 8.4);
const FARO_POS = kmToWorld(13.9, 2.0);
const AIRPORT_POS = kmToWorld(3.7, 6.0);
const AIRPORT_DEVELOPMENT_BUFFER = 225;

function determineDistrictArchetype(x: number, z: number): {
  density: number;
  archetype: Exclude<BuildingArchetype,'lighthouse'>;
  districtId: string;
} | null {
  if (monteWeight(x,z,24)>=1 || isPortoReplacementArea(x, z, 24) || isReplacedCityDistrict(x, z)) return null;
  // Preserve the open airport perimeter when nearby streets gain frontage.
  if (isInsideAirportBoundary(x, z, AIRPORT_DEVELOPMENT_BUFFER)) {
    return null;
  }

  const mappedDistrict=getCityDistrictAt(x,z);
  if (mappedDistrict) return { density:mappedDistrict.density, archetype:mappedDistrict.buildingType, districtId:mappedDistrict.id };
  // Do not fall back to old circular/elliptical city zones: those generated
  // sprawl outside the master-plan district boundaries. Only mapped urban
  // polygons above can generate the main city's buildings.
  // Sunset Cliffs & Altos del Mar hillside mansions
  if (
    Math.hypot(x - SUNSET_CLIFFS_POS[0], z - SUNSET_CLIFFS_POS[1]) < 780 ||
    Math.hypot(x - ALTOS_MAR_POS[0], z - ALTOS_MAR_POS[1]) < 820
  ) {
    return { density: 0.45, archetype: 'mansion', districtId: 'hillside' };
  }

  // Towns are represented by mapped settlement polygons in CITY_DISTRICTS.
  // No circular fallbacks: they made anonymous sprawl in agricultural regions.

  return null;
}

/**
 * Generates deterministic, road-cleared buildings, palms, rainforest trees, and rocks
 * for a given terrain chunk [minX..maxX, minZ..maxZ].
 * Enforces Rule A (no building-road overlap) and Rule B (no obstructed roads).
 */
export function populateChunk(
  chunkX: number,
  chunkZ: number,
  chunkSize: number,
): ChunkPopulation {
  const minX = chunkX * chunkSize;
  const minZ = chunkZ * chunkSize;
  const net = getRoadNetwork();

  const buildings: PlacedBuilding[] = [];
  const trees: PlacedTree[] = [];
  const rocks: PlacedRock[] = [];

  // Special landmark: Isla del Faro Lighthouse
  if (
    FARO_POS[0] >= minX &&
    FARO_POS[0] < minX + chunkSize &&
    FARO_POS[1] >= minZ &&
    FARO_POS[1] < minZ + chunkSize
  ) {
    const lx = FARO_POS[0] + 120;
    const lz = FARO_POS[1] - 40;
    const ly = getTerrainHeight(lx, lz);
    if (ly > 5 && !net.isInsideRoadCorridor(lx, lz, 18)) {
      buildings.push({
        x: lx,
        y: ly,
        z: lz,
        yaw: 0,
        width: 14,
        depth: 14,
        height: 44,
        archetype: 'lighthouse',
        colorIndex: 0,
        colliderRadius: 9,
      });
    }
  }

  // 1. Street wall houses: stable plots along the shared road splines. The
  // geometric footprint of each candidate, including neighbouring chunks,
  // is resolved before loading any decorative meshes.
  const parcels = getRoadParcelsForChunk(chunkX, chunkZ);
  const nearby: RoadParcel[] = [];
  for (let dx=-1; dx<=1; dx++) for (let dz=-1; dz<=1; dz++) {
    nearby.push(...getRoadParcelsForChunk(chunkX+dx, chunkZ+dz));
  }
  const blockSize = 60;
  const buckets = new Map<string, RoadParcel[]>();
  for (const other of nearby) {
    const key = `${Math.floor(other.x/blockSize)},${Math.floor(other.z/blockSize)}`;
    const bucket = buckets.get(key) ?? [];
    bucket.push(other);
    buckets.set(key,bucket);
  }
  const footprintCache = new Map<string, BuildingFootprint | null>();
  const candidateFootprint = (parcel: RoadParcel): BuildingFootprint | null => {
    const existing = footprintCache.get(parcel.id);
    if (existing !== undefined) return existing;
    const district = determineDistrictArchetype(parcel.x,parcel.z);
    if (!district || parcel.noise > district.density) {
      footprintCache.set(parcel.id,null);
      return null;
    }
    const arch = makeMediterraneanBuilding(parcel.id,district.districtId,district.archetype);
    const footprint: BuildingFootprint = {
      x: parcel.x + parcel.nx * (arch.depth/2),
      z: parcel.z + parcel.nz * (arch.depth/2),
      yaw: parcel.yaw, width: arch.width, depth: arch.depth,
    };
    footprintCache.set(parcel.id,footprint);
    return footprint;
  };

  for (const parcel of parcels) {
    const district = determineDistrictArchetype(parcel.x,parcel.z);
    if (!district || parcel.noise > district.density) continue;
    const arch = makeMediterraneanBuilding(parcel.id,district.districtId,district.archetype);
    const { width, depth, height } = arch;
    const bx = parcel.x + parcel.nx * (depth * 0.5);
    const bz = parcel.z + parcel.nz * (depth * 0.5);
    if (monteWeight(bx,bz,Math.hypot(width,depth)/2)>=1 || isPortoReplacementArea(bx, bz, Math.hypot(width, depth) / 2) || isReplacedCityDistrict(bx, bz)) continue;
    if (getSignedIslandDistance(bx,bz) < 28) continue;
    const by = getTerrainHeight(bx,bz);
    if (by < 3.2 || by > 380) continue;
    if (Math.hypot(bx-kmToWorld(12.2,13.8)[0], bz-kmToWorld(12.2,13.8)[1]) < 900 && by < RESERVOIR_WATER_Y + 6) continue;
    if (Math.hypot(bx-kmToWorld(5.4,9.8)[0], bz-kmToWorld(5.4,9.8)[1]) < 620 && by < LAGUNA_WATER_Y + 4) continue;
    if (getTerrainNormalApprox(bx,bz,3).slope > 0.34) continue;
    // More than 2m clearance includes roof eaves, shutters and balconies.
    if (!isParcelFootprintClear(bx,bz,parcel.yaw,width,depth,ROAD_BUILDING_CLEARANCE)) continue;
    if (!isUrbanFootpathClear(bx,bz,parcel.yaw,width,depth,0.6)) continue;
    if (civicGroundConflictsFootprint({x:bx,z:bz,yaw:parcel.yaw,width,depth})) continue;
    if (CITY_PARKS.some(p=>footprintsOverlap({x:bx,z:bz,yaw:parcel.yaw,width,depth}, {x:p.x,z:p.z,yaw:0,width:p.width,depth:p.depth},2.0))) continue;

    let blocked = false;
    const cellX = Math.floor(parcel.x/blockSize);
    const cellZ = Math.floor(parcel.z/blockSize);
    const thisFootprint: BuildingFootprint = { x:bx,z:bz,yaw:parcel.yaw,width,depth };
    for (let dx=-1;dx<=1 && !blocked;dx++) for (let dz=-1;dz<=1 && !blocked;dz++) {
      const bucket = buckets.get(`${cellX+dx},${cellZ+dz}`);
      if (!bucket) continue;
      for (const other of bucket) {
        if (other.id >= parcel.id) continue;
        const otherFootprint = candidateFootprint(other);
        if (!otherFootprint) continue;
        if (footprintsOverlap(thisFootprint,otherFootprint,0.8)) {
          blocked = true;
          break;
        }
      }
    }
    if (blocked) continue;
    buildings.push({
      x:bx,y:by,z:bz,yaw:parcel.yaw,width,depth,height,
      archetype: district.archetype,
      colorIndex: arch.facadeColor,
      colliderRadius: Math.hypot(width,depth)*0.5,
      architecture: arch,
      frontage: parcel.walkwaySpan !== undefined && parcel.walkwayY !== undefined
        ? { walkwaySpan: parcel.walkwaySpan, walkwayY: parcel.walkwayY } : undefined,
    });
  }

  // 2. Place vegetation (palms along coast/towns, rainforest/pine inland & mountains)
  const tCell = 46;
  const tCount = Math.floor(chunkSize / tCell);
  for (let gz = 0; gz < tCount; gz++) {
    for (let gx = 0; gx < tCount; gx++) {
      const ix = chunkX * tCount + gx;
      const iz = chunkZ * tCount + gz;
      const r1 = hash2D(ix, iz, 9101);
      const r2 = hash2D(ix, iz, 9202);
      const r3 = hash2D(ix, iz, 9303);

      const tx = minX + (gx + 0.15 + r1 * 0.7) * tCell;
      const tz = minZ + (gz + 0.15 + r2 * 0.7) * tCell;

      if (monteWeight(tx,tz,6)>=1 || isPortoReplacementArea(tx, tz, 6)) continue;
      const coastDist = getSignedIslandDistance(tx, tz);
      if (coastDist < 18) continue;

      // Keep runway, apron, terminal, taxiways and access roads clear.
      if (isInsideAirportBoundary(tx,tz,24)) {
        continue;
      }

      const ty = getTerrainHeight(tx, tz);
      if (ty < 1.8 || ty > 1280) continue;

      // Strict Rule B check: never place trees on or encroaching on drivable roads
      if (net.isInsideRoadCorridor(tx, tz, 5.2)) continue;
      if (isCivicGroundReserved(tx,tz,7) || isInsideProtectedCitySpace(tx,tz,6)) continue;

      // Check building clearance
      let hitsBuilding = false;
      for (let k = 0; k < buildings.length; k++) {
        const b = buildings[k];
        if (Math.hypot(tx - b.x, tz - b.z) < b.colliderRadius + 4.5) {
          hitsBuilding = true;
          break;
        }
      }
      if (hitsBuilding) continue;

      const norm = getTerrainNormalApprox(tx, tz, 3.0);
      if (norm.slope > 0.78) continue;

      const biome = classifyBiome(tx, tz, ty, norm.slope);
      const isPalmZone = ty < 55 && (coastDist < 280 || biome === 'urban' || biome === 'sand');
      const spawnChance =
        biome === 'forest'
          ? 0.72
          : isPalmZone
            ? 0.42
            : biome === 'grass'
              ? 0.36
              : biome === 'farmland'
                ? 0.14
                : 0.16;

      if (r3 > spawnChance) continue;

      trees.push({
        x: tx,
        y: ty,
        z: tz,
        scale: 0.85 + hash2D(ix, iz, 9404) * 0.45,
        yaw: hash2D(ix, iz, 9505) * Math.PI * 2,
        kind: isPalmZone ? 'palm' : 'rainforest',
        tint: hash2D(ix, iz, 9606),
      });
    }
  }

  // 3. Place coastal & mountain rocks (strictly clear of roads)
  const rCell = 92;
  const rCount = Math.floor(chunkSize / rCell);
  for (let gz = 0; gz < rCount; gz++) {
    for (let gx = 0; gx < rCount; gx++) {
      const ix = chunkX * rCount + gx;
      const iz = chunkZ * rCount + gz;
      if (hash2D(ix, iz, 1201) > 0.32) continue;

      const rx = minX + (gx + 0.2 + hash2D(ix, iz, 1202) * 0.6) * rCell;
      const rz = minZ + (gz + 0.2 + hash2D(ix, iz, 1203) * 0.6) * rCell;
      if (monteWeight(rx,rz,9)>=1 || isPortoReplacementArea(rx, rz, 9)) continue;
      const coastDist = getSignedIslandDistance(rx, rz);
      if (coastDist < -12) continue;

      const ry = getTerrainHeight(rx, rz);
      const norm = getTerrainNormalApprox(rx, rz, 3.5);
      const isRockySpot = norm.slope > 0.48 || (coastDist < 45 && ry < 14) || ry > 750;
      if (!isRockySpot) continue;
      if (net.isInsideRoadCorridor(rx, rz, 6.0)) continue;

      rocks.push({
        x: rx,
        y: ry - 0.3,
        z: rz,
        scale: 1.5 + hash2D(ix, iz, 1204) * 3.8,
        yaw: hash2D(ix, iz, 1205) * Math.PI * 2,
      });
    }
  }

  return { buildings, trees, rocks };
}
