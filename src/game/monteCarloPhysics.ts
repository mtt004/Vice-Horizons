import type { WorldCollider } from './collisions';
import { MONTE_X, MONTE_Z } from './monteCarloPlacement';

type Box = [string,number,number,number,number,number,number];
export interface MontePhysicsData {
  boxes: Box[];
  roads: [string,number[][][]][];
  names: Record<string,string>;
}
type Road = { name: string; p: number[] };
const CELL = 32;
const key = (x: number,z: number) => x*16384+z;

class Cells<T> {
  private readonly cells = new Map<number,T[]>();

  add(x0: number,z0: number,x1: number,z1: number,value: T): void {
    for (let x=Math.floor(x0/CELL);x<=Math.floor(x1/CELL);x++) {
      for (let z=Math.floor(z0/CELL);z<=Math.floor(z1/CELL);z++) {
        const id=key(x,z), list=this.cells.get(id);
        if (list) list.push(value);
        else this.cells.set(id,[value]);
      }
    }
  }

  at(x: number,z: number): readonly T[] {
    return this.cells.get(key(Math.floor(x/CELL),Math.floor(z/CELL))) ?? [];
  }
}

export class MonteCarloPhysics {
  private readonly roads = new Cells<Road>();
  private readonly obstacles = new Cells<WorldCollider>();

  constructor(data: MontePhysicsData) {
    for (const [id, parts] of data.roads) {
      for (const part of parts) for (const p of part) {
        this.roads.add(Math.min(p[0],p[3],p[6]),Math.min(p[2],p[5],p[8]),
          Math.max(p[0],p[3],p[6]),Math.max(p[2],p[5],p[8]),{name:data.names[id] ?? 'Monte Carlo',p});
      }
    }
    for (const [category,x0,y0,z0,x1,y1,z1] of data.boxes) {
      const x=(x0+x1)/2, z=(z0+z1)/2;
      const width=(x1-x0)/2,depth=(z1-z0)/2;
      // Very large proxy envelopes can bridge several streets. Keep these disabled
      // until they can be decomposed and checked against the road mesh.
      if (width>21 || depth>21) continue;
      if (category !== 'trunk_approximation' && this.roadAt(MONTE_X-x,MONTE_Z-z,y0+1)) continue;
      this.obstacles.add(x0-28,z0-28,x1+28,z1+28,{
        x:MONTE_X-x,z:MONTE_Z-z,yaw:0,halfWidth:width,halfDepth:depth,minY:y0,maxY:y1,
      });
    }
  }

  roadAt(worldX: number,worldZ: number,nearY: number) {
    const x=MONTE_X-worldX,z=MONTE_Z-worldZ;
    let best: { height: number; name: string } | undefined;
    let delta=3;
    for (const {p,name} of this.roads.at(x,z)) {
      const [ax,ay,az,bx,by,bz,cx,cy,cz]=p;
      const det=(bz-cz)*(ax-cx)+(cx-bx)*(az-cz);
      if (Math.abs(det)<1e-8) continue;
      const u=((bz-cz)*(x-cx)+(cx-bx)*(z-cz))/det;
      const v=((cz-az)*(x-cx)+(ax-cx)*(z-cz))/det;
      if (u<-.0001 || v<-.0001 || u+v>1.0001) continue;
      const height=u*ay+v*by+(1-u-v)*cy;
      const difference=Math.abs(height-nearY);
      if (difference>=delta) continue;
      best={height,name};
      delta=difference;
    }
    return best;
  }

  appendColliders(x: number,z: number,out: WorldCollider[]): void {
    for (const obstacle of this.obstacles.at(MONTE_X-x,MONTE_Z-z)) out.push(obstacle);
  }
}

