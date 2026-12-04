import data from './airportV27RoadData.json';
import { airportToWorld } from './airportV27Placement';
import type { RoadNode, RoadEdgeDef, Vec2 } from './worldData';

type Point = readonly [number, number, number];
const points = new Map((data.points as unknown as readonly (readonly [string, Point])[]).map(([id, p]) => [id, airportToWorld(...p)]));
const airportNode = (id: string) => id === 'R22' ? 'N_AIR_TERMINAL' : 'airport-v27-' + id;
const edgeKey = (a: string, b: string) => a < b ? a + ':' + b : b + ':' + a;
const portals = new Set(['R21', 'R22', 'R78']);
const trunk = new Set([...Array.from({ length: 11 }, (_, i) => 'R' + i), 'R21', 'R22']);
const pos = ({ x, z }: { x: number; z: number }): Vec2 => [x, z];

// Intermediate navigation samples keep both lanes clear of the authored parking posts,
// garage columns and curb fixtures without changing the paved forecourt or graph nodes.
const clearanceSamples: Readonly<Record<string, readonly Vec2[]>> = {
  'R3:R11': [[-357.5,227.6],[-345.8,237.85],[-335.6,246.15],[-321,255.8]],
  'R7:R8': [[294,161.7],[325,172.4],[343,178.6],[362,185.5],[390,196.6]],
  'R24:R23': [[-310,245],[-310,237],[-310,230]],
  'R26:R25': [[310,245],[310,237],[310,230]],
};

function airportRoadVia(path: readonly string[]): Vec2[] {
  const via: Vec2[] = [];
  for (let i=1;i<path.length;i++) {
    const forward = clearanceSamples[path[i-1]+':'+path[i]];
    const backward = clearanceSamples[path[i]+':'+path[i-1]];
    const samples = forward ?? (backward ? [...backward].reverse() : []);
    for (const [x,z] of samples) via.push(pos(airportToWorld(x,0,z)));
    if (i<path.length-1) via.push(pos(points.get(path[i])!));
  }
  return via;
}

/** Public V27 routes are rendered by the GLB. Keep intermediate positions
 * as samples, not 2.6-metre intersections around the authored roundabout. */
export function addAirportRoads(baseNodes: Record<string, RoadNode>, baseEdges: readonly RoadEdgeDef[]) {
  const nodes = { ...baseNodes };
  const edges = [...baseEdges];
  const adjacent = new Map<string, string[]>();
  for (const [a, b] of data.links) {
    const first = adjacent.get(a) ?? [];
    const second = adjacent.get(b) ?? [];
    first.push(b);
    second.push(a);
    adjacent.set(a, first);
    adjacent.set(b, second);
  }
  const junctions = [...adjacent.keys()].filter(id => adjacent.get(id)!.length !== 2 || portals.has(id));
  const seen = new Set<string>();
  for (const id of junctions) {
    const point = points.get(id)!;
    const key = airportNode(id);
    nodes[key] = { id: key, x: point.x, z: point.z, bridgeDeckY: point.y };
    for (const neighbour of adjacent.get(id)!) {
      if (seen.has(edgeKey(id, neighbour))) continue;
      const path = [id];
      let previous = id, next = neighbour;
      while (true) {
        seen.add(edgeKey(previous, next));
        path.push(next);
        const neighbours = adjacent.get(next)!;
        if (neighbours.length !== 2 || portals.has(next)) break;
        const onward = neighbours.find(candidate => candidate !== previous)!;
        previous = next;
        next = onward;
      }
      const isTrunk = path.every(pointId => trunk.has(pointId));
      const south = path.includes('R78');
      const isRoundabout = path.includes('R20') && path.includes('R43');
      const name = south ? 'Airport South Entrance' : isRoundabout ? 'Airport Entrance Roundabout'
        : isTrunk ? 'Airport Terminal Avenue' : 'Airport Forecourt';
      edges.push({
        id: `airport-v27-road-${id}-${neighbour}-to-${next}`,
        name, class: 'urban', speedLimit: isTrunk ? 40 : 24,
        width: south ? 14 : isTrunk ? 12 : 8, airportPavement: true, atlasConnector: isTrunk || south || isRoundabout,
        from: airportNode(id), to: airportNode(next),
        via: airportRoadVia(path), sampledCenterline: true,
      });
    }
  }
  edges.push(
    { id: 'airport-v27-link-west', name: 'Airport West Entrance', from: airportNode('R21'), to: 'N_AIRPORT_V27_WEST_JOIN',
      class: 'arterial', width: 12, speedLimit: 35, via: [[-7758, 3472]] },
    { id: 'airport-v27-link-south', name: 'Airport South Entrance', from: airportNode('R78'), to: 'N_AIRPORT_S',
      class: 'arterial', width: 14, speedLimit: 45, via: [[-6450, 3932], [-6420, 3971], [-6140, 3990], [-5700, 4180], [-5350, 4470]] },
  );
  return { nodes, edges };
}
