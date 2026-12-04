import { lerp, smoothstep } from './geoMath';
import { getRoadSurfaceClass, type RoadSurfaceClass } from './roadCorridor';
import { getRoadNetwork } from './roadNetwork';
import { queryJunctionSurfaceHeight } from './junctionBuilder';
import { getNaturalHeight } from './terrainBase';
import { REGIONS, isInsideAirportBoundary, type RegionInfo } from './worldData';
import { AIRPORT_V27_ORIGIN } from './airportV27Placement';
import { isPortoReplacementArea, worldToPorto } from './portoPlacement';

import { MONTE_X, monteWeight } from './monteCarloPlacement';
import type { MonteCarloPhysics } from './monteCarloPhysics';

let montePhysics: MonteCarloPhysics | undefined;
export function setMontePhysics(physics?: MonteCarloPhysics): void { montePhysics=physics; }

export type PortoSurfaceQuery = (x: number, z: number, y: number) => {
  height: number;
  roadId: number | null;
  material: string;
  structure?: string;
  layer?: number | string;
  water?: boolean;
};
let portoSurface: PortoSurfaceQuery | undefined;
let portoRoadNames: Map<number, string> | undefined;

export function setPortoSurfaceQuery(query?: PortoSurfaceQuery): void {
  portoSurface = query;
}

/**
 * Graded terrain height (in meters) used for terrain chunk meshes and ground queries.
 * Smoothly grades cut/fill shoulders under non-bridge roads so roads never float or get buried.
 */
export function getTerrainHeight(x: number, z: number): number {
  const natY = getNaturalHeight(x, z);
  if ((MONTE_X-x < 1500 && monteWeight(x,z)>=1) || isPortoReplacementArea(x, z) ||
    (Math.abs(x - AIRPORT_V27_ORIGIN.x) < 1550 && Math.abs(z - AIRPORT_V27_ORIGIN.z) < 700 &&
      isInsideAirportBoundary(x, z, -25))) return natY;
  const net = getRoadNetwork();
  const hit = net.queryNearest(x, z, 68);
  if (hit && !hit.isBridge) {
    const junctionY = queryJunctionSurfaceHeight(net, x, z);
    if (junctionY !== null) return junctionY - 0.075;
  }
  if (!hit || hit.isBridge) {
    return natY;
  }

  const roadBedHalf = hit.halfWidth + 3.0;
  const blendOuter = hit.halfWidth + 52.0;
  if (hit.dist >= blendOuter) {
    return natY;
  }

  // Keep roadbed slightly (-0.04m) below road ribbon surface so terrain never pokes through asphalt
  const roadBedY = hit.projY - 0.04;
  if (hit.dist <= roadBedHalf) {
    return roadBedY;
  }

  const t = smoothstep(roadBedHalf, blendOuter, hit.dist);
  return lerp(roadBedY, natY, t);
}

/**
 * Unified drivable surface height used by vehicle physics and wheel contact (Rule F).
 * Matches both road deck meshes and graded terrain meshes identically.
 */
export function getDriveSurfaceHeight(x: number, z: number, currentCarY?: number): {
  height: number;
  onRoad: boolean;
  onBridge: boolean;
  roadName: string | null;
  roadSurface: RoadSurfaceClass | null;
} {
  const net = getRoadNetwork();
  if (isPortoReplacementArea(x, z)) {
    const ground = getNaturalHeight(x, z);
    const local = worldToPorto(x, currentCarY ?? ground, z);
    const surface = portoSurface?.(local.x, local.z, local.y);
    if (surface?.roadId != null) {
      portoRoadNames ??= new Map(net.edges.filter(edge => edge.def.id.startsWith('porto-road-'))
        .map(edge => [Number(edge.def.id.slice('porto-road-'.length)), edge.def.name]));
      return {
        height: surface.height, onRoad: true,
        onBridge: Number(surface.layer ?? 0) > 0 || surface.structure === 'viaduct',
        roadName: portoRoadNames.get(surface.roadId) ?? 'Porto Ventura',
        roadSurface: surface.material === 'paving' ? 'stone' : 'asphalt',
      };
    }
    // The seam connectors belong to Vice Horizons' graph, while the supplied
    // adapter knows the surface, tunnel and bridge layers of Porto Ventura.
    const nearGateway = Math.max(Math.abs(local.x), Math.abs(local.z)) > 805;
    const match = !surface || nearGateway ? net.queryNearest(x, z, 18, currentCarY ?? ground) : null;
    if (match && match.dist <= match.halfWidth + 0.75 && (!surface || match.edge.def.id.startsWith('porto-gateway-'))) {
      return {
        height: match.edge.def.id.startsWith('porto-gateway-') && !match.isBridge
          ? queryJunctionSurfaceHeight(net, x, z) ?? match.projY : match.projY,
        onRoad: true, onBridge: match.isBridge,
        roadName: match.edge.def.name, roadSurface: getRoadSurfaceClass(match.edge.def),
      };
    }
    const height = surface?.water ? Math.min(surface.height, -0.35) : surface?.height ?? ground;
    return { height, onRoad: false, onBridge: false, roadName: null, roadSurface: null };
  }
  if (montePhysics && monteWeight(x,z)>0) {
    const surface=montePhysics.roadAt(x,z,currentCarY ?? getNaturalHeight(x,z));
    if (surface) return {height:surface.height,onRoad:true,onBridge:false,roadName:surface.name,roadSurface:'asphalt'};
  }
  const bridgeHit = net.queryBridgeDeck(x, z, 0.9);
  if (bridgeHit && (currentCarY === undefined || currentCarY >= bridgeHit.projY - 2.8)) {
    return {
      height: bridgeHit.projY,
      onRoad: true,
      onBridge: true,
      roadName: bridgeHit.edge.def.name,
      roadSurface: 'asphalt',
    };
  }

  const hit = net.queryNearest(x, z, 36);
  const junctionY = queryJunctionSurfaceHeight(net, x, z);
  if (junctionY !== null && (!hit || !hit.isBridge)) {
    return { height: junctionY, onRoad: true, onBridge: false,
      roadName: hit ? hit.edge.def.name : 'Intersection', roadSurface: 'asphalt' };
  }
  const terrainY = getTerrainHeight(x, z);
  if (hit && !hit.isBridge && hit.dist <= hit.halfWidth + 1.2) {
    return {
      height: Math.max(terrainY, hit.projY),
      onRoad: true,
      onBridge: false,
      roadName: hit.edge.def.name,
      roadSurface: getRoadSurfaceClass(hit.edge.def),
    };
  }

  return {
    height: terrainY,
    onRoad: false,
    onBridge: false,
    roadName: null,
    roadSurface: null,
  };
}

export function getTerrainNormalApprox(x: number, z: number, sampleStep = 2.5): {
  nx: number;
  ny: number;
  nz: number;
  slope: number;
} {
  const hL = getTerrainHeight(x - sampleStep, z);
  const hR = getTerrainHeight(x + sampleStep, z);
  const hD = getTerrainHeight(x, z - sampleStep);
  const hU = getTerrainHeight(x, z + sampleStep);

  const dx = (hR - hL) / (2 * sampleStep);
  const dz = (hU - hD) / (2 * sampleStep);
  const nx = -dx;
  const ny = 1;
  const nz = -dz;
  const len = Math.hypot(nx, ny, nz) || 1;
  const slope = Math.hypot(dx, dz);
  return {
    nx: nx / len,
    ny: ny / len,
    nz: nz / len,
    slope,
  };
}

export function getRegionAt(x: number, z: number): RegionInfo {
  let best = REGIONS[0];
  let bestScore = Infinity;
  for (let i = 0; i < REGIONS.length; i++) {
    const r = REGIONS[i];
    const d = Math.hypot(x - r.x, z - r.z) / r.radius;
    if (d < bestScore) {
      bestScore = d;
      best = r;
    }
  }
  return best;
}
