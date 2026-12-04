import { getRoadCorridorProfile } from './roadCorridor';
import type { BuiltRoadEdge, RoadNetworkData } from './roadNetwork';

export type TravelDirection = 1 | -1;
export interface LaneRef { edgeIndex: number; dir: TravelDirection; lane: number }
export interface LanePoint { x: number; y: number; z: number; tx: number; tz: number }
export interface TurnPath { from: LaneRef; to: LaneRef; nodeId: string; length: number; points: readonly (readonly [LanePoint, LanePoint, LanePoint, LanePoint])[] }

/** A lane is always on the right-hand side of its directed centreline. */
export function laneCount(edge: BuiltRoadEdge): number {
  return Math.max(1, Math.floor(getRoadCorridorProfile(edge.def).lanes / 2));
}

export function laneOffset(edge: BuiltRoadEdge, dir: TravelDirection, lane: number): number {
  const count = laneCount(edge);
  if (lane < 0 || lane >= count) throw new RangeError('Invalid lane index');
  // Single-track carriageways share one physical centreline; opposing traffic
  // must negotiate priority rather than occupy two phantom parallel lanes.
  if(getRoadCorridorProfile(edge.def).lanes===1)return 0;
  // lane 0 is nearest centreline; others are farther out.
  return dir * edge.def.width * (lane + 0.5) / (count * 2);
}

export function lanePoint(net: RoadNetworkData, ref: LaneRef, distance: number): LanePoint {
  const edge = net.edges[ref.edgeIndex];
  const sample = net.sampleAt(edge, distance);
  const off = laneOffset(edge, ref.dir, ref.lane);
  return { x: sample.x + sample.rx * off, y: sample.y + 0.8,
    z: sample.z + sample.rz * off, tx: sample.tx * ref.dir, tz: sample.tz * ref.dir };
}

export function endNode(edge: BuiltRoadEdge, dir: TravelDirection): string {
  return dir === 1 ? edge.def.to : edge.def.from;
}
export function startNode(edge: BuiltRoadEdge, dir: TravelDirection): string {
  return dir === 1 ? edge.def.from : edge.def.to;
}

const exitsByNetwork = new WeakMap<RoadNetworkData, Map<string, { edgeIndex: number; dir: TravelDirection }[]>>();

function junctionExits(net: RoadNetworkData): Map<string, { edgeIndex: number; dir: TravelDirection }[]> {
  const cached = exitsByNetwork.get(net);
  if (cached) return cached;
  const exits = new Map<string, { edgeIndex: number; dir: TravelDirection }[]>();
  net.edges.forEach(({ def }, edgeIndex) => {
    for (const [id, dir] of [[def.from, 1], [def.to, -1]] as const) {
      const links = exits.get(id);
      if (links) links.push({ edgeIndex, dir });
      else exits.set(id, [{ edgeIndex, dir }]);
    }
  });
  exitsByNetwork.set(net, exits);
  return exits;
}

export function outgoingLanes(net: RoadNetworkData, from: LaneRef): LaneRef[] {
  const source = net.edges[from.edgeIndex];
  const node = endNode(source, from.dir);
  const authoredTurns = net.nodes?.[node]?.portoTurns;
  const options: LaneRef[] = [];
  for (const { edgeIndex, dir } of junctionExits(net).get(node) ?? []) {
    // Avoid unsafe motorway U-turns except when a road has no other exit.
    if (edgeIndex === from.edgeIndex) continue;
    const candidate = net.edges[edgeIndex].def.porto;
    if (source.def.porto && candidate && authoredTurns &&
      !authoredTurns.some(([road, direction, nextRoad, nextDirection]) =>
        road === source.def.porto!.id && direction === from.dir && nextRoad === candidate.id && nextDirection === dir)) continue;
    options.push({ edgeIndex, dir, lane: Math.min(from.lane, laneCount(net.edges[edgeIndex]) - 1) });
  }
  const onlyArrival = junctionExits(net).get(node)?.length === 1;
  // At a physical dead end the only legal recovery reverses on the same street;
  // a prohibited inter-road turn never substitutes for an authored connection.
  if (options.length === 0 && (!authoredTurns || onlyArrival)) {
    return [{ edgeIndex: from.edgeIndex, dir: from.dir === 1 ? -1 : 1, lane: from.lane }];
  }
  return options;
}

/** Smooth cubic turn connector spanning both approach lanes, not a position jump at the node. */
export function makeTurnPath(net: RoadNetworkData, from: LaneRef, to: LaneRef): TurnPath {
  const fromEdge = net.edges[from.edgeIndex];
  const toEdge = net.edges[to.edgeIndex];
  const nodeId = endNode(fromEdge, from.dir);
  if (startNode(toEdge, to.dir) !== nodeId) throw new Error('Turn path edges do not share a node');
  const approach = Math.min(18, fromEdge.totalLength * 0.25);
  const departure = Math.min(18, toEdge.totalLength * 0.25);
  const fromS = from.dir === 1 ? fromEdge.totalLength - approach : approach;
  const toS = to.dir === 1 ? departure : toEdge.totalLength - departure;
  const a = lanePoint(net, from, fromS);
  const d = lanePoint(net, to, toS);
  const tangent = fromEdge.def.porto || toEdge.def.porto
    ? Math.max(approach, departure) * 1.08
    : Math.max(4, Math.min(14, Math.hypot(d.x - a.x, d.z - a.z) * 0.4));
  const b = { x: a.x + a.tx * tangent, y: a.y + (d.y - a.y) * 0.33,
    z: a.z + a.tz * tangent, tx: a.tx, tz: a.tz };
  const c = { x: d.x - d.tx * tangent, y: a.y + (d.y - a.y) * 0.67,
    z: d.z - d.tz * tangent, tx: d.tx, tz: d.tz };
  const points = [[a, b, c, d]] as const;
  let length = 0;
  let prev = a;
  for (let i = 1; i <= 16; i++) {
    const next = sampleTurnPath({ points }, i / 16);
    length += Math.hypot(next.x - prev.x, next.z - prev.z);
    prev = next;
  }
  return { from, to, nodeId, points, length: Math.max(1, length) };
}

export function sampleTurnPath(path: Pick<TurnPath, 'points'>, t: number): LanePoint {
  const [a, b, c, d] = path.points[0];
  const u = 1 - t, u2 = u*u, t2=t*t;
  const w0 = u2*u, w1 = 3*u2*t, w2 = 3*u*t2, w3 = t2*t;
  const x = a.x*w0+b.x*w1+c.x*w2+d.x*w3;
  const y = a.y*w0+b.y*w1+c.y*w2+d.y*w3;
  const z = a.z*w0+b.z*w1+c.z*w2+d.z*w3;
  const dx = 3*u2*(b.x-a.x)+6*u*t*(c.x-b.x)+3*t2*(d.x-c.x);
  const dz = 3*u2*(b.z-a.z)+6*u*t*(c.z-b.z)+3*t2*(d.z-c.z);
  const mag = Math.hypot(dx,dz)||1;
  return { x,y,z,tx:dx/mag,tz:dz/mag };
}
