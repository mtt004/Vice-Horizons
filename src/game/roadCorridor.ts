import type { RoadEdgeDef } from './worldData';

/** One authority for the roadway footprint, shoulders, pedestrian space and buildable setbacks. */
export interface RoadCorridorProfile {
  lanes: number;
  shoulder: number;
  sidewalk: number;
  verge: number;
  /** Additional distance beyond paved road that infrastructure must remain free of scenery. */
  protectedExtra: number;
  /** Distance from outer protected corridor to a building frontage. */
  frontageSetback: number;
  speedLimit: number;
}

export function getRoadCorridorProfile(def: RoadEdgeDef): RoadCorridorProfile {
  // Medieval access streets are often single-track and need smaller front setbacks.
  // Width, markings and pedestrian space follow their travel function, not the
  // old uniform modern street preset.
  if(def.class === 'urban' && def.accessRole === 'track') return {lanes:1,shoulder:0.1,sidewalk:0,verge:0.2,protectedExtra:1.1,frontageSetback:1.5,speedLimit:def.speedLimit};
  if(def.class === 'urban' && def.accessRole === 'lane') return {lanes:2,shoulder:0.15,sidewalk:0.8,verge:0,protectedExtra:1.7,frontageSetback:1.8,speedLimit:def.speedLimit};
  if(def.class === 'urban' && def.accessRole === 'collector') return {lanes:2,shoulder:0.4,sidewalk:1.5,verge:0.5,protectedExtra:2.7,frontageSetback:2.1,speedLimit:def.speedLimit};
  if(def.class === 'urban' && def.accessRole === 'primary') return {lanes:2,shoulder:0.7,sidewalk:2,verge:0.8,protectedExtra:3.5,frontageSetback:2.7,speedLimit:def.speedLimit};
  switch (def.class) {
    case 'highway': return { lanes: 4, shoulder: 2.5, sidewalk: 0, verge: 3.5, protectedExtra: 6, frontageSetback: 9, speedLimit: def.speedLimit };
    case 'arterial': return { lanes: 2, shoulder: 1.3, sidewalk: 2.2, verge: 1.5, protectedExtra: 5, frontageSetback: 4, speedLimit: def.speedLimit };
    case 'urban': return { lanes: 2, shoulder: 0.5, sidewalk: 2.6, verge: 1.0, protectedExtra: 4.1, frontageSetback: 2.5, speedLimit: def.speedLimit };
    case 'mountain': return { lanes: 2, shoulder: 1.7, sidewalk: 0, verge: 2.5, protectedExtra: 4.2, frontageSetback: 8, speedLimit: def.speedLimit };
    case 'bridge': return { lanes: 2, shoulder: 1.2, sidewalk: 0, verge: 0, protectedExtra: 1.5, frontageSetback: 30, speedLimit: def.speedLimit };
    case 'rural': return { lanes: 2, shoulder: 1.2, sidewalk: 0.8, verge: 2.3, protectedExtra: 4.3, frontageSetback: 7, speedLimit: def.speedLimit };
  }
}

export function getProtectedHalfWidth(def: RoadEdgeDef, extraClearance = 0): number {
  return def.width * 0.5 + getRoadCorridorProfile(def).protectedExtra + extraClearance;
}

export function hasPavedSidewalk(def: RoadEdgeDef): boolean {
  return getRoadCorridorProfile(def).sidewalk >= 1.5
    || (def.class === 'urban' && def.accessRole === 'lane');
}

/** Rendering treatment follows a street's function rather than a global asphalt material. */
export type RoadSurfaceClass = 'asphalt' | 'stone' | 'dirt';

export function getRoadSurfaceClass(def: RoadEdgeDef): RoadSurfaceClass {
  if (def.porto) return def.porto.surface === 'paving' ? 'stone' : 'asphalt';
  if(def.accessRole==='track')return 'dirt';
  if(def.accessRole==='primary'||def.accessRole==='collector'||def.accessRole==='lane')return 'stone';
  return 'asphalt';
}
