import { type WorldCollider, isBox } from './collisions';
import type { RoadNetworkData, RoadQueryHit } from './roadNetwork';
import { outgoingLanes, type LaneRef } from './laneGraph';

interface SightTarget { x: number; y: number; z: number; onFoot?: boolean }
interface Observer extends SightTarget { yaw: number }
export interface PoliceSearchArea { x: number; z: number; radius: number }

/** Check the actual wall interval along the view ray, including its elevation. */
function blocksSight(observer: SightTarget, eye: number, dx: number, dy: number, dz: number,
  collider: WorldCollider): boolean {
  const ox = observer.x - collider.x;
  const oz = observer.z - collider.z;
  let start = 0.02;
  let end = 0.98;
  const minY = collider.minY ?? -Infinity;
  const maxY = collider.maxY ?? Infinity;
  if (Math.abs(dy) < 1e-8) {
    if (eye < minY || eye > maxY) return false;
  } else {
    const a = (minY - eye) / dy, b = (maxY - eye) / dy;
    start = Math.max(start, Math.min(a, b));
    end = Math.min(end, Math.max(a, b));
    if (start >= end) return false;
  }
  if (isBox(collider)) {
    const c = Math.cos(collider.yaw), s = Math.sin(collider.yaw);
    const x = ox * c - oz * s, z = ox * s + oz * c;
    const vx = dx * c - dz * s, vz = dx * s + dz * c;
    if (Math.abs(vx) < 1e-8) {
      if (Math.abs(x) > collider.halfWidth) return false;
    } else {
      const a = (-collider.halfWidth - x) / vx, b = (collider.halfWidth - x) / vx;
      start = Math.max(start, Math.min(a, b));
      end = Math.min(end, Math.max(a, b));
    }
    if (Math.abs(vz) < 1e-8) return Math.abs(z) <= collider.halfDepth && start < end;
    const a = (-collider.halfDepth - z) / vz, b = (collider.halfDepth - z) / vz;
    return Math.max(start, Math.min(a, b)) < Math.min(end, Math.max(a, b));
  }
  const lengthSquared = dx * dx + dz * dz;
  const closest = lengthSquared > 0 ? Math.max(start, Math.min(end, -(ox * dx + oz * dz) / lengthSquared)) : start;
  return (ox + dx * closest) ** 2 + (oz + dz * closest) ** 2 < collider.radius ** 2;
}

export function hasPoliceSight(observer: Observer, target: SightTarget, obstacles: readonly WorldCollider[],
  alert: boolean, clearRoad = false): boolean {
  const dx = target.x - observer.x, dz = target.z - observer.z;
  const distance = Math.hypot(dx, dz);
  const reach = observer.onFoot ? 56 : clearRoad ? 230 : alert ? 75 : 57;
  if (distance > reach || Math.abs(target.y - observer.y) > (clearRoad ? 32 : 6)) return false;
  const forward = -dx * Math.sin(observer.yaw) - dz * Math.cos(observer.yaw);
  if (distance > (alert ? 9 : 6) && forward < distance * (alert ? -0.22 : 0.50)) return false;
  const eye = observer.y + (observer.onFoot ? 1.65 : 1.19);
  const dy = target.y + (target.onFoot ? 1.39 : 1.04) - eye;
  return !obstacles.some(collider => !collider.kind && blocksSight(observer, eye, dx, dy, dz, collider));
}

/**
 * Extend observation only along a paved corridor with a clear, continuous
 * driver eye line. A corner, blind crest, stacked deck or disconnected road
 * keeps the ordinary short detection range.
 */
export function hasContinuousRoadSight(net: RoadNetworkData, from: LaneRef, s: number,
  observer: Observer, target: SightTarget, road: RoadQueryHit): boolean {
  const dx = target.x - observer.x, dz = target.z - observer.z;
  const distance = Math.hypot(dx, dz);
  if (distance <= 75 || distance > 230 || road.dist > road.halfWidth + .4 ||
    -Math.sin(observer.yaw) * dx - Math.cos(observer.yaw) * dz < distance * .85) return false;
  const incoming = net.edges[from.edgeIndex];
  const to = from.edgeIndex === road.edgeIndex ? from : outgoingLanes(net, from).find(lane =>
    lane.edgeIndex === road.edgeIndex && road.edge.def.name === incoming.def.name);
  if (!to) return false;
  const exit = from.dir === 1 ? incoming.totalLength : 0;
  const first = (from.edgeIndex === to.edgeIndex ? road.s - s : exit - s) * from.dir;
  const entry = to.dir === 1 ? 0 : road.edge.totalLength;
  const second = from.edgeIndex === to.edgeIndex ? 0 : (road.s - entry) * to.dir;
  const travelled = first + second;
  if (first < 0 || second < 0 || travelled > distance * 1.12) return false;
  for (const t of [.17,.33,.5,.67,.83]) {
    const along = t * travelled;
    const point = along <= first ? net.sampleAt(incoming, s + along * from.dir)
      : net.sampleAt(road.edge, entry + (along - first) * to.dir);
    const x = observer.x + dx * t, z = observer.z + dz * t;
    const eye = observer.y + 1.19 + (target.y + 1.04 - observer.y - 1.19) * t;
    if (Math.hypot(x - point.x, z - point.z) > Math.min(incoming.def.width, road.edge.def.width) * .53 ||
      point.y > eye - .24) return false;
  }
  return true;
}

export function makePoliceSearchArea(origin: Pick<SightTarget, 'x' | 'z'>, level: number): PoliceSearchArea {
  return { x: origin.x, z: origin.z, radius: 108 + Math.max(0, level - 1) * 29 };
}

export function policeSearchJunctions(net: RoadNetworkData, area: PoliceSearchArea, elevation: number): string[] {
  const candidates = net.junctions
    .map(node => ({ node, distance: Math.hypot(node.x - area.x, node.z - area.z) }))
    .filter(({ node, distance }) => distance <= area.radius && Math.abs(node.y - elevation) < 12)
    .sort((a, b) => a.distance - b.distance || a.node.id.localeCompare(b.node.id));
  const selected: (typeof net.junctions)[number][] = [];
  for (const { node } of candidates) {
    if (selected.every(other => Math.hypot(node.x - other.x, node.z - other.z) >= 36)) selected.push(node);
    if (selected.length === 10) break;
  }
  return selected.map(node => node.id);
}
