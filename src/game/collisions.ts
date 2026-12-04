/** 2D physical obstacles (metres). Visual decoration is deliberately excluded. */
export interface ColliderCircle {
  kind?: never;
  x: number; z: number; radius: number; minY?: number; maxY?: number;
}
export interface ColliderBox {
  kind?: 'civilian' | 'police';
  x: number; z: number; yaw: number; halfWidth: number; halfDepth: number;
  minY?: number; maxY?: number;
  /** Actual world-space motion (m/s). Static obstacles omit both components. */
  velocityX?: number;
  velocityZ?: number;
  policeRam?: { pit?: boolean; unitId?: number };
}
export type WorldCollider = ColliderCircle | ColliderBox;
export interface CollisionCorrection { nx: number; nz: number; depth: number }
export function isBox(c: WorldCollider): c is ColliderBox { return 'halfWidth' in c; }

/** Rotated rectangle vs rotated rectangle separating-axis theorem (SAT). */
export function orientedBoxesOverlap(
  x: number, z: number, yaw: number, halfWidth: number, halfDepth: number,
  b: ColliderBox,
): CollisionCorrection | null {
  const ca = Math.cos(yaw), sa = Math.sin(yaw);
  const cb = Math.cos(b.yaw), sb = Math.sin(b.yaw);
  const aX: [number,number] = [ca, -sa], aZ: [number,number] = [sa,ca];
  const bX: [number,number] = [cb, -sb], bZ: [number,number] = [sb,cb];
  const dx=x-b.x, dz=z-b.z;
  let best: CollisionCorrection | null = null;
  for (const [nx,nz] of [aX,aZ,bX,bZ]) {
    const radiusA = halfWidth*Math.abs(aX[0]*nx+aX[1]*nz) + halfDepth*Math.abs(aZ[0]*nx+aZ[1]*nz);
    const radiusB = b.halfWidth*Math.abs(bX[0]*nx+bX[1]*nz) + b.halfDepth*Math.abs(bZ[0]*nx+bZ[1]*nz);
    const signedDistance = dx*nx+dz*nz;
    const overlap = radiusA+radiusB-Math.abs(signedDistance);
    if (overlap <= 0) return null;
    if (!best || overlap < best.depth) {
      const direction = signedDistance >= 0 ? 1 : -1;
      best = {nx:nx*direction,nz:nz*direction,depth:overlap};
    }
  }
  return best;
}

/** Returns the normal pointing from an obstacle toward the car, or null. */
export function getVehicleCollision(
  x:number,z:number,yaw:number,halfWidth:number,halfLength:number,collider:WorldCollider,
): CollisionCorrection | null {
  if (isBox(collider)) return orientedBoxesOverlap(x,z,yaw,halfWidth,halfLength,collider);
  // Retain circular collision detection for moving traffic, independently of building OBBs.
  const dx=x-collider.x,dz=z-collider.z;
  const d=Math.hypot(dx,dz), minimum=collider.radius+Math.min(halfWidth,halfLength)*1.15;
  return d<minimum ? {nx:d>1e-5?dx/d:Math.cos(yaw),nz:d>1e-5?dz/d:-Math.sin(yaw),depth:minimum-d} : null;
}

/** Camera clearance uses the *same* rotated footprint as the driving collision. */
export function pointInsideCollider(x:number,z:number,col:WorldCollider,padding=0): boolean {
  if (!isBox(col)) return Math.hypot(x-col.x,z-col.z) < col.radius+padding;
  const dx=x-col.x,dz=z-col.z,c=Math.cos(col.yaw),s=Math.sin(col.yaw);
  return Math.abs(dx*c-dz*s)<col.halfWidth+padding &&
    Math.abs(dx*s+dz*c)<col.halfDepth+padding;
}
