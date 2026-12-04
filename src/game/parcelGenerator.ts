import { hash2D } from './geoMath';
import { getCityDistrictAt } from './worldData';
import { getDistrictFrontageSpacing } from './urbanBlocks';
import { getRoadNetwork } from './roadNetwork';
import { getRoadCorridorProfile } from './roadCorridor';
import { getBlockInfillForChunk } from './blockInfill';

/** Deterministic road-frontage candidates; assigned by WORLD coordinates, not chunk-local grids. */
export interface RoadParcel {
  id: string;
  x: number;
  z: number;
  yaw: number;
  roadX: number;
  roadZ: number;
  roadId: string;
  /** Direction away from roadway toward the parcel (unit vector). */
  nx: number;
  nz: number;
  /** Distance of the front edge of the building from the road centre. */
  frontageOffset: number;
  /** Building edge to the near edge of the public sidewalk, with a small seam overlap. */
  walkwaySpan?: number;
  walkwayY?: number;
  noise: number;
}

const PARCEL_CHUNK = 1000;
export const ROAD_BUILDING_CLEARANCE = 2.25;
let parcelChunks: Map<string, RoadParcel[]> | null = null;

export function getRoadParcelsForChunk(cx: number, cz: number): readonly RoadParcel[] {
  if (!parcelChunks) {
    parcelChunks = new Map();
    const net = getRoadNetwork();
    for (let ei = 0; ei < net.edges.length; ei++) {
      const edge = net.edges[ei];
      const profile = getRoadCorridorProfile(edge.def);
      // Elevated bridges and high-speed motorways should not have roadside building plots.
      if (edge.def.class === 'bridge' || edge.def.class === 'highway') continue;
      // Intervals follow the prevailing district; this gives closely spaced
      // historic terrace frontages but avoids oversampling rural mountain roads.
      for (let distance = 25, i = 0; distance < edge.totalLength - 25; i++) {
        const sample = net.sampleAt(edge, distance);
        const districtId = getCityDistrictAt(sample.x, sample.z)?.id ?? null;
        const spacing = getDistrictFrontageSpacing(districtId, edge.def.class);
        if (!Number.isFinite(spacing)) break;
        distance += spacing;
        if (sample.isBridge) continue;
        for (const side of [-1, 1]) {
          const nx = sample.rx * side;
          const nz = sample.rz * side;
          // Keep the full facade behind the corridor even where the road turns
          // toward one end of the building. Small district setbacks otherwise
          // yield lots whose straight-road position already fails clearance.
          const setback = Math.max(profile.frontageSetback, ROAD_BUILDING_CLEARANCE + 0.7);
          const offset = edge.def.width * 0.5 + profile.protectedExtra + setback;
          const x = sample.x + nx * offset;
          const z = sample.z + nz * offset;
          const chunkX = Math.floor(x / PARCEL_CHUNK);
          const chunkZ = Math.floor(z / PARCEL_CHUNK);
          const key = `${chunkX},${chunkZ}`;
          const parcel: RoadParcel = {
            id: `${edge.def.id}:${i}:${side}`, x, z,
            yaw: Math.atan2(-nx, -nz), roadX: sample.x, roadZ: sample.z,
            roadId: edge.def.id, nx, nz, frontageOffset: offset,
            walkwaySpan: profile.sidewalk >= 1.5 ? offset - edge.def.width * 0.5 - profile.sidewalk + 0.08 : undefined,
            walkwayY: profile.sidewalk >= 1.5 ? sample.y + 0.047 : undefined,
            noise: hash2D(ei * 771 + i, side + 4, 7463),
          };
          const list = parcelChunks.get(key) || [];
          list.push(parcel);
          parcelChunks.set(key, list);
        }
      }
    }
  }
  return [...(parcelChunks.get(`${cx},${cz}`) || []), ...getBlockInfillForChunk(cx,cz)];
}

/** Reject a road or junction anywhere within the building footprint. */
export function isParcelFootprintClear(
  x: number, z: number, yaw: number, width: number, depth: number,
  clearance = 1,
): boolean {
  return !getRoadNetwork().intersectsRoadCorridor(x, z, yaw, width, depth, clearance);
}
