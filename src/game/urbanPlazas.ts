import { kmToWorld } from './worldData';
import { footprintsOverlap, type BuildingFootprint } from './urbanBlocks';

/** Hand-sited civic space from the historic-city portion of the supplied master map.
 * Only small pedestrian ground pieces are added; no car roadway is hidden or bypassed.
 */
export interface CivicPlaza {
  id: string;
  label: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  pathEndX: number;
  pathEndZ: number;
}
const [plazaX, plazaZ] = kmToWorld(9.70,5.37);
const [pathEndX, pathEndZ] = kmToWorld(9.70,5.28);
export const CIVIC_PLAZAS: readonly CivicPlaza[] = [
  { id:'plaza-los-naranjos', label:'Plaza de los Naranjos', x:plazaX,z:plazaZ,
    width:48,depth:40,pathEndX,pathEndZ },
];

function distanceToSegment(x:number,z:number,ax:number,az:number,bx:number,bz:number):number {
  const dx=bx-ax,dz=bz-az;
  const t=Math.max(0,Math.min(1,((x-ax)*dx+(z-az)*dz)/(dx*dx+dz*dz||1)));
  return Math.hypot(x-ax-t*dx,z-az-t*dz);
}

export function isCivicGroundReserved(x:number,z:number,margin=0):boolean {
  for(const p of CIVIC_PLAZAS){
    if (Math.abs(x-p.x)<=p.width/2+margin && Math.abs(z-p.z)<=p.depth/2+margin) return true;
    if (distanceToSegment(x,z,p.x,p.z,p.pathEndX,p.pathEndZ)<3+margin) return true;
  }
  return false;
}

export function civicGroundConflictsFootprint(fp: BuildingFootprint): boolean {
  for(const p of CIVIC_PLAZAS) {
    if (footprintsOverlap(fp,{x:p.x,z:p.z,yaw:0,width:p.width,depth:p.depth},2.0)) return true;
    // Protect the access walkway using an expanded distance prefilter.
    const r=Math.hypot(fp.width,fp.depth)*0.5+4.0;
    if (distanceToSegment(fp.x,fp.z,p.x,p.z,p.pathEndX,p.pathEndZ)<r) return true;
  }
  return false;
}
