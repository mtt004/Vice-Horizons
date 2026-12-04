import type { RoadClass } from './worldData';

/** Denser street-wall rhythm in historic districts. Values in metres. */
export function getDistrictFrontageSpacing(districtId: string | null, roadClass: RoadClass): number {
  if (roadClass === 'highway' || roadClass === 'bridge') return Infinity;
  if (roadClass === 'urban') {
    if (districtId === 'ciudad-vieja' || districtId === 'las-brisas') return 16.5;
    if (districtId === 'downtown') return 22.5;
    if (districtId === 'eastern-city' || districtId === 'marina') return 22.8;
    if (districtId === 'valle-verde-town') return 23.5;
    return 35;
  }
  if (roadClass === 'arterial') return districtId === 'downtown' || districtId === 'ciudad-vieja' ? 28 : 62;
  return districtId === 'ciudad-vieja' ? 19.5 : roadClass === 'rural' ? 75 : 55;
}

export interface BuildingFootprint {
  x: number;
  z: number;
  yaw: number;
  width: number;
  depth: number;
}

/** Exact OBB SAT in the X/Z plane; unlike bounding circles this permits tight terrace rows. */
export function footprintsOverlap(a: BuildingFootprint, b: BuildingFootprint, clearance = 0.4): boolean {
  const ac = Math.cos(a.yaw), as = Math.sin(a.yaw);
  const bc = Math.cos(b.yaw), bs = Math.sin(b.yaw);
  const aAxes: readonly [number,number][] = [[ac,-as],[as,ac]];
  const bAxes: readonly [number,number][] = [[bc,-bs],[bs,bc]];
  const dx = b.x - a.x, dz = b.z - a.z;
  const axes = [...aAxes,...bAxes];
  for (const axis of axes) {
    const halfA = Math.abs(axis[0]*aAxes[0][0] + axis[1]*aAxes[0][1])*a.width/2 +
      Math.abs(axis[0]*aAxes[1][0] + axis[1]*aAxes[1][1])*a.depth/2;
    const halfB = Math.abs(axis[0]*bAxes[0][0] + axis[1]*bAxes[0][1])*b.width/2 +
      Math.abs(axis[0]*bAxes[1][0] + axis[1]*bAxes[1][1])*b.depth/2;
    if (Math.abs(axis[0]*dx + axis[1]*dz) >= halfA + halfB + clearance) return false;
  }
  return true;
}
