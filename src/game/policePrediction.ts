import { clamp } from './geoMath';
import { endNode, outgoingLanes, startNode, type LaneRef, type TravelDirection } from './laneGraph';
import type { RoadNetworkData } from './roadNetwork';

interface PoliceSighting {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed?: number;
  onRoad?: boolean;
  onFoot?: boolean;
}

export interface PoliceIntercept extends LaneRef {
  s: number;
  nodeId: string;
  arrivalSeconds: number;
}

export interface PoliceRoutePrediction {
  edgeIndex: number;
  s: number;
  direction: TravelDirection;
  arrivalNode: string;
  intercept: PoliceIntercept | null;
}

const PREDICTION_SECONDS = 5.8;
const MIN_INTERCEPT_SECONDS = 3;
const MAX_DISTANCE = 165;
const MAX_JUNCTIONS = 3;

function continuingLane(net: RoadNetworkData, from: LaneRef): { lane: LaneRef; alignment: number } | null {
  const incoming = net.edges[from.edgeIndex];
  const exit = net.sampleAt(incoming, from.dir === 1 ? incoming.totalLength : 0);
  let best: { lane: LaneRef; alignment: number; score: number } | undefined;
  let runnerUp = -Infinity;
  for (const lane of outgoingLanes(net, from)) {
    // An end of the roadway does not predict an automatic U-turn for the player.
    if (lane.edgeIndex === from.edgeIndex) continue;
    const next = net.edges[lane.edgeIndex];
    const entry = net.sampleAt(next, lane.dir === 1 ? 0 : next.totalLength);
    const alignment = (exit.tx * entry.tx + exit.tz * entry.tz) * from.dir * lane.dir;
    const sameRoad = next.def.name === incoming.def.name ? 0.23 : 0;
    const score = alignment + sameRoad - (next.def.accessRole === 'track' ? 0.28 : 0);
    if (!best || score > best.score) {
      runnerUp = best?.score ?? -Infinity;
      best = { lane, alignment, score };
    } else runnerUp = Math.max(runnerUp, score);
  }
  if (!best || best.alignment < -0.4 || best.score - runnerUp < 0.12) return null;
  return best;
}

/** Forecast one probable route along shared lane links, never across a gap between roads. */
export function predictPoliceRoute(net: RoadNetworkData, target: PoliceSighting): PoliceRoutePrediction | null {
  if (target.onFoot || target.onRoad === false) return null;
  const hit = net.queryNearest(target.x, target.z, 18, target.y);
  if (!hit || hit.dist > hit.halfWidth + 1.5) return null;

  const facing = -Math.sin(target.yaw) * hit.tangentX - Math.cos(target.yaw) * hit.tangentZ;
  const speed = target.speed ?? 0;
  const direction: TravelDirection = facing * (speed < 0 ? -1 : 1) >= 0 ? 1 : -1;
  const prediction: PoliceRoutePrediction = {
    edgeIndex: hit.edgeIndex, s: hit.s, direction, arrivalNode: endNode(hit.edge, direction), intercept: null,
  };
  if (Math.abs(facing) < 0.55 || Math.abs(speed) < 6) return prediction;

  let lane: LaneRef = { edgeIndex: hit.edgeIndex, dir: direction, lane: 0 };
  let s = hit.s;
  let pace = Math.min(Math.abs(speed), 41);
  let elapsed = 0;
  let covered = 0;
  const visited = new Set<number>([lane.edgeIndex]);
  for (let junctions = 0; junctions <= MAX_JUNCTIONS; junctions++) {
    const edge = net.edges[lane.edgeIndex];
    const remaining = lane.dir === 1 ? edge.totalLength - s : s;
    const travel = Math.min((PREDICTION_SECONDS - elapsed) * pace, MAX_DISTANCE - covered);
    if (travel <= remaining) {
      const trim = Math.min(18, edge.totalLength * 0.25) + 5;
      if (trim * 2 >= edge.totalLength) break;
      const interceptS = clamp(s + travel * lane.dir, trim, edge.totalLength - trim);
      const distance = (interceptS - s) * lane.dir;
      const arrivalSeconds = elapsed + distance / pace;
      if (distance > 0 && distance <= travel && arrivalSeconds >= MIN_INTERCEPT_SECONDS
        && !net.sampleAt(edge, interceptS).isBridge) {
        prediction.intercept = { ...lane, s: interceptS, nodeId: startNode(edge, lane.dir), arrivalSeconds };
      }
      break;
    }
    if (junctions === MAX_JUNCTIONS) break;
    const continuation = continuingLane(net, lane);
    if (!continuation || visited.has(continuation.lane.edgeIndex)) break;
    const next = net.edges[continuation.lane.edgeIndex];
    elapsed += remaining / pace + (1 - continuation.alignment) * 0.65;
    if (elapsed >= PREDICTION_SECONDS) break;
    covered += remaining;
    lane = continuation.lane;
    visited.add(lane.edgeIndex);
    s = lane.dir === 1 ? 0 : next.totalLength;
    pace = Math.min(pace, Math.max(6, next.def.speedLimit / 3.6 * 1.4) * (0.78 + 0.22 * Math.max(0, continuation.alignment)));
  }
  return prediction;
}
