import type { RoadNetworkData } from './roadNetwork';

export interface JunctionVertex { x: number; y: number; z: number }
const footprintCache = new WeakMap<RoadNetworkData, Map<string, JunctionVertex[]>>();

/** Junction cutback is shared with the road ribbon builder. Roads stop at the
 * boundary of their common junction surface, rather than extending through
 * one another and hiding crossed triangles under a convex overlay.
 */
export function getJunctionTrimDistance(net: RoadNetworkData,id:string,edge:RoadNetworkData['edges'][number]):number {
  const connected=net.edges.filter(e=>e.def.from===id||e.def.to===id);
  if(connected.length<2)return 0;
  const maxWidth=Math.max(...connected.map(e=>e.def.width));
  return Math.min(edge.totalLength*.30,Math.max(4.8,maxWidth*.88));
}

/** Road-derived intersection polygon. Ring includes actual widths and approach grades. */
export function getJunctionFootprint(net: RoadNetworkData, id: string): JunctionVertex[] {
  let cache = footprintCache.get(net);
  if (!cache) { cache = new Map(); footprintCache.set(net, cache); }
  const cached = cache.get(id);
  if (cached) return cached;
  const junction = net.junctions.find((j) => j.id === id);
  if (!junction) return [];
  const approaches = net.edges.filter((edge) => edge.def.from === id || edge.def.to === id);
  if (approaches.length < 2 || approaches.every(edge => edge.def.porto || edge.def.airportPavement)) {
    cache.set(id, []);
    return [];
  }
  const points: JunctionVertex[] = [];
  for (const edge of approaches) {
    const distance = getJunctionTrimDistance(net,id,edge);
    const s = edge.def.from === id ? distance : edge.totalLength - distance;
    const sample = net.sampleAt(edge, s);
    const halfW = edge.def.width * 0.5;
    for (const sign of [-1, 1]) {
      points.push({ x: sample.x + sign * sample.rx * halfW,
        y: sample.y + 0.068,
        z: sample.z + sign * sample.rz * halfW });
    }
  }
  // Two nearly parallel approaches can have coincident trim lines on the
  // same side of the node. Keep a small turning apron around their meeting point.
  const apron = Math.min(...approaches.map((edge) => edge.def.width)) * 0.36;
  for (let corner = 0; corner < 8; corner++) {
    const angle = corner * Math.PI / 4;
    points.push({ x: junction.x + Math.cos(angle) * apron, y: junction.y + 0.068,
      z: junction.z + Math.sin(angle) * apron });
  }
  // Monotone chain convex hull in XZ plane; avoids self-intersection on acute turns.
  points.sort((a, b) => a.x - b.x || a.z - b.z);
  const cross = (o: JunctionVertex, a: JunctionVertex, b: JunctionVertex) =>
    (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
  const lower: JunctionVertex[] = [];
  for (const point of points) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
    lower.push(point);
  }
  const upper: JunctionVertex[] = [];
  for (let i = points.length - 1; i >= 0; i--) {
    const point = points[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop();
    upper.push(point);
  }
  lower.pop(); upper.pop();
  const polygon = lower.concat(upper);
  cache.set(id, polygon);
  return polygon;
}

export function makeJunctionGeometryData(net: RoadNetworkData): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  const indices: number[] = [];
  for (const junction of net.junctions) {
    const boundary = getJunctionFootprint(net, junction.id);
    if (boundary.length < 3) continue;
    const base = positions.length / 3;
    positions.push(junction.x, junction.y + 0.068, junction.z);
    for (const point of boundary) positions.push(point.x, point.y, point.z);
    for (let i = 0; i < boundary.length; i++) {
      const next = (i + 1) % boundary.length;
      // Hull is counterclockwise in XZ, which is downward-facing in Three.js.
      indices.push(base, base + 1 + next, base + 1 + i);
    }
  }
  return { positions, indices };
}

/** Barycentrically matches the visible triangle-fan intersection surface. */
export function queryJunctionSurfaceHeight(net: RoadNetworkData, x: number, z: number): number | null {
  for (const junction of net.junctions) {
    const dx = x - junction.x;
    const dz = z - junction.z;
    if (dx * dx + dz * dz > junction.radius * junction.radius) continue;
    const ring = getJunctionFootprint(net, junction.id);
    const cx = junction.x, cz = junction.z;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const v0x = a.x - cx, v0z = a.z - cz;
      const v1x = b.x - cx, v1z = b.z - cz;
      const det = v0x * v1z - v0z * v1x;
      if (Math.abs(det) < 1e-5) continue;
      const u = (dx * v1z - dz * v1x) / det;
      const v = (v0x * dz - v0z * dx) / det;
      if (u >= -1e-5 && v >= -1e-5 && u + v <= 1 + 1e-5) {
        return (1 - u - v) * (junction.y + 0.068) + u * a.y + v * b.y;
      }
    }
  }
  return null;
}
