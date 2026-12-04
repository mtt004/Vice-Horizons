import data from './portoRoadData.json';
import { isPortoReplacementArea, portoToWorld, worldToPorto } from './portoPlacement';
import { sampleRoadCenterline } from './roadTopology';
import { isReplacedCityDistrict, type RoadEdgeDef, type RoadNode, type Vec2 } from './worldData';

type LocalPoint = readonly [number, number, number];
type Turn = readonly [number, number, number, number];
type Road = readonly [id: number, from: number, to: number, roadClass: 'major' | 'collector' | 'local' | 'alley',
  structure: string, name: string, width: number, layer: number, laneCount: number, surface: 'asphalt' | 'paving',
  points: readonly LocalPoint[]];
const source = data as unknown as {
  roads: readonly Road[];
  junctions: readonly (readonly [number, LocalPoint, readonly Turn[]])[];
  coast: readonly Vec2[];
  canal: readonly Vec2[];
  spawns: readonly (readonly [number, LocalPoint, number])[];
  districts: readonly (readonly [string, Vec2])[];
  footprints: readonly (readonly [string, readonly Vec2[]])[];
};
const nodeId = (id: number) => `porto-node-${id}`;
const worldXZ = ([x, z]: Vec2): Vec2 => {
  const p = portoToWorld(x, 0, z);
  return [p.x, p.z];
};

function spawnAt(id: number) {
  const [roadId, position, heading] = source.spawns.find(entry => entry[0] === id)!;
  const xzAhead = portoToWorld(position[0] + Math.sin(heading), position[1], position[2] + Math.cos(heading));
  const location = portoToWorld(...position);
  return { ...location, yaw: Math.atan2(location.x - xzAhead.x, location.z - xzAhead.z), roadId };
}

export const PORTO_PLAYER_SPAWN = spawnAt(5);
export const PORTO_LAND_OUTLINE: readonly Vec2[] = [
  worldXZ([-1000, -1000]), worldXZ([1000, -1000]),
  ...source.coast.slice().reverse().map(worldXZ),
];
export const PORTO_WATER_OUTLINE: readonly Vec2[] = [
  ...source.coast.map(worldXZ), worldXZ([1000, 1000]), worldXZ([-1000, 1000]),
];
export const PORTO_CANAL = source.canal.map(worldXZ);
export const PORTO_DISTRICT_COORDINATES = source.districts.map(([name, point]) => ({ name, point: worldXZ(point) }));
export const PORTO_PEDESTRIAN_PASSAGES = source.roads.filter(road => road[8] === 0).map(road =>
  road[10].map(([x, , z]) => worldXZ([x, z])));

export const PORTO_MAP_FOOTPRINTS = source.footprints.map(([district, points]) => {
  const polygon = points.map(worldXZ);
  const minX = Math.min(...polygon.map(point => point[0]));
  const maxX = Math.max(...polygon.map(point => point[0]));
  const minZ = Math.min(...polygon.map(point => point[1]));
  const maxZ = Math.max(...polygon.map(point => point[1]));
  return { district, polygon, minX, maxX, minZ, maxZ };
});

export function allPortoRoads(): { nodes: Record<string, RoadNode>; edges: RoadEdgeDef[] } {
  const nodes: Record<string, RoadNode> = {};
  for (const [sourceId, position, turns] of source.junctions) {
    const { x, y, z } = portoToWorld(...position);
    const id = nodeId(sourceId);
    nodes[id] = { id, x, z, bridgeDeckY: y, portoTurns: turns };
  }
  const edges: RoadEdgeDef[] = [];
  for (const [id, from, to, roadClass, structure, name, width, layer, lanes, surface, shape] of source.roads) {
    // The supplied walking adapter owns the three pedestrian-only passages.
    if (lanes < 2) continue;
    const points = shape.map(([x, y, z]) => portoToWorld(x, y, z));
    const via = points.slice(1, -1).map(({ x, z }) => [x, z] as const);
    const speedLimit = roadClass === 'major' ? 65 : roadClass === 'collector' ? 42 : roadClass === 'alley' ? 15 : 28;
    edges.push({
      id: `porto-road-${id}`, from: nodeId(from), to: nodeId(to), name, width, speedLimit,
      class: roadClass === 'major' ? 'arterial' : 'urban',
      accessRole: roadClass === 'major' ? 'primary' : roadClass === 'collector' ? 'collector' : 'lane',
      sampledCenterline: true, via, porto: { id, layer, structure, surface, elevations: points.map(point => point.y) },
      isBridge: layer > 0,
    });
  }
  return { nodes, edges };
}

/** Returns the portion of a segment within the rotated Porto footprint, if any. */
function insideInterval(a: Vec2, b: Vec2, boundary: number): readonly [number, number] | null {
  const p = worldToPorto(a[0], 0, a[1]);
  const q = worldToPorto(b[0], 0, b[1]);
  let start = 0, end = 1;
  for (const [at, delta] of [[p.x, q.x - p.x], [p.z, q.z - p.z]]) {
    if (Math.abs(delta) < 1e-9) {
      if (Math.abs(at) > boundary) return null;
      continue;
    }
    const first = (-boundary - at) / delta, last = (boundary - at) / delta;
    start = Math.max(start, Math.min(first, last));
    end = Math.min(end, Math.max(first, last));
    if (start >= end) return null;
  }
  return [start, end];
}

function clipLegacyRoad(edge: RoadEdgeDef, nodes: Record<string, RoadNode>): RoadEdgeDef[] {
  const a = nodes[edge.from], b = nodes[edge.to];
  if (!a || !b) return [];
  const points = sampleRoadCenterline(edge, a, b);
  if (/^(v10-|v12-)/.test(edge.id) &&
    points.some(([x, z]) => isReplacedCityDistrict(x, z) || isPortoReplacementArea(x, z, 24))) return [];

  const spans: Vec2[][] = [];
  let current: Vec2[] = [];
  let crossed = false;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1], next = points[i];
    const inner = insideInterval(prev, next, 1009 + edge.width * 0.5);
    if (!inner) {
      if (!current.length) current.push(prev);
      current.push(next);
      continue;
    }
    crossed = true;
    const projected = (t: number): Vec2 => [prev[0] + (next[0] - prev[0]) * t, prev[1] + (next[1] - prev[1]) * t];
    if (inner[0] > 0) {
      if (!current.length) current.push(prev);
      current.push(projected(inner[0]));
    }
    if (current.length > 1) spans.push(current);
    current = inner[1] >= 1 ? [] : [projected(inner[1]), next];
  }
  if (!crossed) return [edge];
  if (current.length > 1) spans.push(current);
  const pieces: RoadEdgeDef[] = [];
  for (let i = 0; i < spans.length; i++) {
    const shape = spans[i];
    const start = shape[0], end = shape.at(-1)!;
    if (Math.hypot(end[0] - start[0], end[1] - start[1]) < 15) continue;
    const from = start === points[0] ? edge.from : `porto-cut-${edge.id}-${i}-start`;
    const to = end === points.at(-1) ? edge.to : `porto-cut-${edge.id}-${i}-end`;
    if (!nodes[from]) nodes[from] = { id: from, x: start[0], z: start[1] };
    if (!nodes[to]) nodes[to] = { id: to, x: end[0], z: end[1] };
    pieces.push({
      ...edge, id: i === 0 ? edge.id : `${edge.id}-outside-${i}`, from, to,
      via: shape.slice(1, -1), sampledCenterline: true,
    });
  }
  return pieces;
}

function crossing(a: Vec2, b: Vec2, c: Vec2, d: Vec2): Vec2 | null {
  const ax = b[0] - a[0], az = b[1] - a[1];
  const bx = d[0] - c[0], bz = d[1] - c[1];
  const det = ax * bz - az * bx;
  if (Math.abs(det) < 1e-8) return null;
  const ox = c[0] - a[0], oz = c[1] - a[1];
  const t = (ox * bz - oz * bx) / det, u = (ox * az - oz * ax) / det;
  return t > 1e-5 && t < 1 - 1e-5 && u > 1e-5 && u < 1 - 1e-5
    ? [a[0] + t * ax, a[1] + t * az] : null;
}

interface GatewayCrossing {
  node: string;
  position: Vec2;
  segment: number;
  terminal: boolean;
}

/** Split the existing streets and the approach together, before grades and lanes are built. */
function joinGateway(
  gateway: RoadEdgeDef, exterior: RoadEdgeDef[], nodes: Record<string, RoadNode>,
  joins: readonly (readonly [node: string, road: string, elevation?: number, terminal?: boolean])[],
): RoadEdgeDef[] {
  const approach = sampleRoadCenterline(gateway, nodes[gateway.from], nodes[gateway.to]);
  const marks: GatewayCrossing[] = [];
  for (const [id, road, elevation, terminal = false] of joins) {
    let found = false;
    for (const [edgeIndex, street] of exterior.entries()) {
      // Planarisation can introduce other splits upstream. Match the source
      // corridor and the actual crossing, regardless of generated suffixes.
      if (street.isBridge || !(street.id === road || street.id.startsWith(road + '-'))) continue;
      const path = sampleRoadCenterline(street, nodes[street.from], nodes[street.to]);
      for (let i = 1; i < approach.length && !found; i++) {
        for (let j = 1; j < path.length; j++) {
          const position = crossing(approach[i - 1], approach[i], path[j - 1], path[j]);
          if (!position) continue;
          nodes[id] = { id, x: position[0], z: position[1], bridgeDeckY: elevation };
          exterior.splice(edgeIndex, 1,
            { ...street, to: id, sampledCenterline: true, via: path.slice(1, j) },
            { ...street, id: `${street.id}-porto-outer`, from: id, sampledCenterline: true, via: path.slice(j, -1) },
          );
          marks.push({ node: id, position, segment: i, terminal });
          found = true;
          break;
        }
      }
      if (found) break;
    }
    if (!found) throw new Error(`Missing Porto approach crossing: ${id}`);
  }
  marks.sort((a, b) => a.segment - b.segment ||
    Math.hypot(a.position[0] - approach[a.segment - 1][0], a.position[1] - approach[a.segment - 1][1]) -
    Math.hypot(b.position[0] - approach[b.segment - 1][0], b.position[1] - approach[b.segment - 1][1]));
  const connected: RoadEdgeDef[] = [];
  let from = gateway.from, start = 1;
  for (const { node, segment, terminal } of marks) {
    const id = connected.length ? `${gateway.id}-part-${connected.length}` : gateway.id;
    connected.push({ ...gateway, id, from, to: node, sampledCenterline: true, via: approach.slice(start, segment) });
    if (terminal) return connected;
    from = node;
    start = segment;
  }
  const id = connected.length ? `${gateway.id}-part-${connected.length}` : gateway.id;
  connected.push({ ...gateway, id, from, sampledCenterline: true, via: approach.slice(start, -1) });
  return connected;
}

// Continuous overview routes link the three gateways into Porto's arterial grid.
const atlasCityRoute = new Set([
  75, 74, 61, 62, 63,
  95, 96, 97, 46, 47, 48,
  198, 36,
]);
const atlasIslandRoute = new Set([
  'urb-city-market-axis-part-1', 'urb-downtown-ave-w-outside-1-porto-outer',
  'urb-cross-town-west-porto-outer', 'urb-waterfront-west-part-1', 'urb-waterfront-west',
  'urb-cross-town-east',
]);

/** Gateways follow Porto's outer streets out through unused perimeter land into island avenues. */
export function assemblePortoRoadGraph(legacyNodes: Record<string, RoadNode>, legacyEdges: readonly RoadEdgeDef[]) {
  const nodes = { ...legacyNodes };
  const exterior = legacyEdges.flatMap(edge => clipLegacyRoad(edge, nodes));
  const imported = allPortoRoads();
  Object.assign(nodes, imported.nodes);
  const connections: RoadEdgeDef[] = [
    { id: 'porto-gateway-north', name: 'Porto Ventura North Approach', class: 'arterial', width: 8.4, speedLimit: 48,
      from: nodeId(67), to: 'N_CITY_C', via: ([[-370, -985], [-320, -1100], [-150, -1220]] as const).map(worldXZ) },
    { id: 'porto-gateway-west', name: 'Porto Ventura Marina Approach', class: 'arterial', width: 8.4, speedLimit: 48,
      from: nodeId(75), to: 'N_CIUDAD_W', via: ([[-1004, -38], [-1200, -49], [-1460, -61]] as const).map(worldXZ) },
    { id: 'porto-gateway-east', name: 'Porto Ventura Seaport Approach', class: 'arterial', width: 8.4, speedLimit: 48,
      from: nodeId(119), to: 'N_CITY_SE', via: ([[962, 701], [1020, 711], [1170, 711], [1330, 686]] as const).map(worldXZ) },
  ];
  // Hold the north junctions to one buildable hill profile. Independent
  // terrain fits place the first two too low to meet Porto's existing grade.
  const north = joinGateway(connections[0], exterior, nodes, [
    ['porto-north-historic-junction', 'urb-historic-cross', 56],
    ['porto-north-gran-via-junction', 'urb-downtown-ave-w', 51.8],
    ['porto-north-ring-junction', 'urb-cross-town-west', 34.4],
    ['porto-north-island-junction', 'urb-city-market-axis', undefined, true],
  ]);
  const west = joinGateway(connections[1], exterior, nodes, [
    ['porto-west-waterfront-junction', 'urb-historic-waterfront'],
  ]);
  const candidates = [...exterior, ...imported.edges, ...north, ...west, connections[2]].map(edge =>
    (edge.porto && atlasCityRoute.has(edge.porto.id)) || atlasIslandRoute.has(edge.id)
      ? { ...edge, atlasConnector: true } : edge);
  const links = new Map<string, string[]>();
  for (const { from, to } of candidates) {
    const forward = links.get(from) ?? [];
    const reverse = links.get(to) ?? [];
    forward.push(to);
    reverse.push(from);
    links.set(from, forward);
    links.set(to, reverse);
  }
  // Clipping a procedural branch can leave its outer tail without an entrance.
  // Keep the connected island graph and discard precisely those orphaned fragments.
  const connected = new Set<string>(['N_CITY_C']);
  const pending = ['N_CITY_C'];
  for (let i = 0; i < pending.length; i++) {
    for (const next of links.get(pending[i]) ?? []) {
      if (connected.has(next)) continue;
      connected.add(next);
      pending.push(next);
    }
  }
  const edges = candidates.filter(edge => connected.has(edge.from) && connected.has(edge.to));
  const used = new Set(edges.flatMap(edge => [edge.from, edge.to]));
  for (const id of Object.keys(nodes)) if (!used.has(id)) delete nodes[id];
  return { nodes, edges };
}
