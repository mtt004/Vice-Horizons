import grid64 from './monteCarloTerrain.json';
import mapRoads from './monteCarloMap.json';

export const MONTE_X = -4820;
export const MONTE_Z = -8300;
export const MONTE_GATE = { x: MONTE_X - 1508.64854, z: MONTE_Z + 354.26035, y: 57.73378 };

export function monteToWorld(x: number, y: number, z: number) {
  return { x: MONTE_X - x, y, z: MONTE_Z - z };
}

export function monteWeight(x: number, z: number, margin = 0): number {
  const localX = MONTE_X - x, localZ = MONTE_Z - z;
  const d = Math.max(-2200-localX,localX-1610,-855-localZ,localZ-780)-margin;
  const t = Math.max(0,Math.min(1,d/230));
  return 1-t*t*(3-2*t);
}

let heights: Int16Array | undefined;
export function monteHeight(x: number, z: number): number {
  if (!heights) {
    const bytes = Uint8Array.from(atob(grid64), character => character.charCodeAt(0));
    heights = new Int16Array(bytes.buffer);
  }
  const u = (MONTE_X-x+2440)/5, v = (MONTE_Z-z+1100)/5;
  const ix = Math.floor(u), iz = Math.floor(v);
  if (ix < 0 || ix >= 864 || iz < 0 || iz >= 430) return -12;
  const k = iz*865+ix, fx = u-ix, fz = v-iz;
  const a = heights[k]*(1-fx)+heights[k+1]*fx;
  const b = heights[k+865]*(1-fx)+heights[k+866]*fx;
  return (a*(1-fz)+b*fz)*.01;
}



const ROAD_CELL = 64;
const roadCells = new Set<number>();
for (const road of mapRoads) {
  for (let i=1;i<road.length;i++) {
    const [ax,az]=road[i-1], [bx,bz]=road[i];
    for (let x=Math.floor(Math.min(ax,bx)/ROAD_CELL);x<=Math.floor(Math.max(ax,bx)/ROAD_CELL);x++) {
      for (let z=Math.floor(Math.min(az,bz)/ROAD_CELL);z<=Math.floor(Math.max(az,bz)/ROAD_CELL);z++) {
        roadCells.add(x*16384+z);
      }
    }
  }
}

export function monteRoadNearby(x: number,z: number,radius: number): boolean {
  const localX=MONTE_X-x,localZ=MONTE_Z-z;
  for (let i=Math.floor((localX-radius)/ROAD_CELL);i<=Math.floor((localX+radius)/ROAD_CELL);i++) {
    for (let j=Math.floor((localZ-radius)/ROAD_CELL);j<=Math.floor((localZ+radius)/ROAD_CELL);j++) {
      if (roadCells.has(i*16384+j)) return true;
    }
  }
  return false;
}
