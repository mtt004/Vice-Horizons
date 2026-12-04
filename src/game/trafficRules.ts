import type { BuiltRoadEdge, RoadNetworkData } from './roadNetwork';
import type { RoadEdgeDef } from './worldData';
import type { LaneRef } from './laneGraph';
import { endNode, lanePoint, sampleTurnPath, type TurnPath } from './laneGraph';

export type SignalState = 'green' | 'amber' | 'red' | 'priority';

export interface RoadVehicle {
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  width: number;
  length: number;
}

export interface PoliceRoadVehicle extends RoadVehicle {
  lane: LaneRef;
  s: number;
  turning: boolean;
  emergency: boolean;
}
/** Tracks are private/local access only: not shortcuts for circulating AI traffic. */
export function isEligibleThroughTrafficRoad(def:Pick<RoadEdgeDef,'accessRole'|'width'>):boolean {
  return def.accessRole!=='track' && def.width>=4.5;
}
const GREEN_SECONDS = 23;
const AMBER_SECONDS = 3;
const ALL_RED_SECONDS = 2;
const PHASE_SECONDS = GREEN_SECONDS + AMBER_SECONDS + ALL_RED_SECONDS;
const CYCLE_SECONDS = PHASE_SECONDS * 2;
const BEND_LOOKAHEADS = [9, 20, 33, 46];

/** Treat opposing approaches on the same main axis as the same signal phase. */
export class TrafficRules {
  private net: RoadNetworkData;
  private signalNodes = new Set<string>();
  private reservations = new Map<string, number>(); // Legacy exclusive reservation API
  private turnReservations = new Map<string, Map<number, TurnPath>>();
  constructor(net: RoadNetworkData) {
    this.net = net;
    for (const junction of net.junctions) {
      const connected = net.edges.filter((edge) => edge.def.from === junction.id || edge.def.to === junction.id);
      // The supplied airport forecourt uses priority and roundabouts. Its
      // junctions still reserve crossing paths, but have no signal phases.
      if (connected.some(edge => edge.def.airportPavement)) continue;
      if (connected.length >= 3 && connected.some((edge) => edge.def.class === 'urban' || edge.def.class === 'arterial')) {
        this.signalNodes.add(junction.id);
      }
    }
  }
  get signalIds(): readonly string[] { return [...this.signalNodes]; }
  isSignalized(id: string): boolean { return this.signalNodes.has(id); }
  /** Deterministic phase; opposite approaches using the same axis share a green. */
  signal(nodeId: string, from: LaneRef, seconds: number): SignalState {
    if (!this.signalNodes.has(nodeId)) return 'priority';
    const edge = this.net.edges[from.edgeIndex];
    const approach = lanePoint(this.net, from, from.dir === 1 ? edge.totalLength : 0);
    const axis = Math.abs(approach.tx) >= Math.abs(approach.tz) ? 0 : 1;
    const phase = (seconds % CYCLE_SECONDS + CYCLE_SECONDS) % CYCLE_SECONDS;
    const shifted = (phase + (axis === 0 ? 0 : PHASE_SECONDS)) % CYCLE_SECONDS;
    if (shifted < GREEN_SECONDS) return 'green';
    if (shifted < GREEN_SECONDS + AMBER_SECONDS) return 'amber';
    return 'red';
  }
  canEnter(nodeId: string, from: LaneRef, agentId: number, seconds: number, emergency = false): boolean {
    const holder = this.reservations.get(nodeId);
    if (holder !== undefined && holder !== agentId) return false;
    if (emergency) return true;
    const signal = this.signal(nodeId, from, seconds);
    return signal === 'green' || signal === 'priority';
  }
  reserve(nodeId: string, agentId: number): boolean {
    const holder = this.reservations.get(nodeId);
    if (holder !== undefined && holder !== agentId) return false;
    this.reservations.set(nodeId, agentId);
    return true;
  }
  release(nodeId: string, agentId: number): void {
    if (this.reservations.get(nodeId) === agentId) this.reservations.delete(nodeId);
    const turns=this.turnReservations.get(nodeId);
    turns?.delete(agentId);
    if (turns && !turns.size) this.turnReservations.delete(nodeId);
  }
  /** A path-based reservation permits simultaneous traffic when centre paths are genuinely clear. */
  canEnterTurn(path: TurnPath, agentId:number, seconds:number, player?: {x:number;y?:number;z:number}, emergency = false): boolean {
    if (!this.canEnter(path.nodeId,path.from,agentId,seconds,emergency)) return false;
    for (const [otherAgent,otherPath] of this.turnReservations.get(path.nodeId) ?? []) {
      if (otherAgent !== agentId && turnPathsConflict(path,otherPath)) return false;
    }
    // Treat a player actually occupying the intersection as a temporary obstacle.
    const node = player ? this.net.junctions.find(j=>j.id===path.nodeId) : undefined;
    if (node && player && Math.hypot(player.x-node.x,player.z-node.z)<22) {
      for (let i=0;i<=12;i++) {
        const point=sampleTurnPath(path,i/12);
        if (Math.abs(point.y - (player.y ?? point.y)) < 2.7 &&
          Math.hypot(point.x-player.x,point.z-player.z)<3.6) return false;
      }
    }
    return true;
  }
  reserveTurn(path:TurnPath,agentId:number,seconds:number,player?: {x:number;y?:number;z:number}, emergency = false): boolean {
    if (!this.canEnterTurn(path,agentId,seconds,player,emergency)) return false;
    let turnMap=this.turnReservations.get(path.nodeId);
    if (!turnMap) { turnMap=new Map();this.turnReservations.set(path.nodeId,turnMap); }
    turnMap.set(agentId,path);
    return true;
  }
  releaseAll(agentId: number): void {
    for (const [node, holder] of this.reservations) if (holder === agentId) this.reservations.delete(node);
    for (const [node, turns] of this.turnReservations) { turns.delete(agentId); if (!turns.size) this.turnReservations.delete(node); }
  }
  nodeFor(ref: LaneRef): string { return endNode(this.net.edges[ref.edgeIndex], ref.dir); }
}

/** Comfortable longitudinal speed required to stop within an available distance. */
export function safeApproachSpeed(distance: number, deceleration = 4.8): number {
  return Math.sqrt(2 * Math.max(0, deceleration) * Math.max(0, distance));
}

/** Slow before a curve based on its radius and the driver's available lateral grip. */
export function speedForUpcomingBends(net: RoadNetworkData, edge: BuiltRoadEdge, distance: number,
  direction: -1 | 1, cruise: number, lateralAcceleration: number, braking: number): number {
  let limit = cruise;
  let previous = net.sampleAt(edge, distance);
  for (const ahead of BEND_LOOKAHEADS) {
    const next = net.sampleAt(edge, distance + ahead * direction);
    const arc = Math.abs(next.s - previous.s);
    if (arc < 1) break;
    const radians = Math.abs(Math.atan2(previous.tx * next.tz - previous.tz * next.tx,
      previous.tx * next.tx + previous.tz * next.tz));
    if (radians > 0.035) {
      const cornerSpeed = Math.max(3, Math.sqrt(lateralAcceleration * arc / radians));
      const available = Math.max(0, Math.abs(previous.s - distance) - 2);
      limit = Math.min(limit, Math.hypot(cornerSpeed, safeApproachSpeed(available, braking)));
    }
    previous = next;
  }
  return limit;
}

/** Simple time-headway car-following cap, avoids instantaneous velocity changes. */
export function followingSpeed(gap: number, leaderSpeed: number, desiredHeadway = 1.6): number {
  const remaining = Math.max(0, gap - 5.5);
  return Math.max(0, Math.min(leaderSpeed + safeApproachSpeed(remaining, 3.6), remaining / desiredHeadway));
}

/** Cap speed behind a vehicle only when its projected footprint overlaps our travel corridor. */
export function speedBehindVehicle(observer: RoadVehicle, leader: RoadVehicle, wetness: number): number {
  if (Math.abs(observer.y - leader.y) > 2.7) return Infinity;
  const cos = Math.cos(observer.yaw), sin = Math.sin(observer.yaw);
  const dx = leader.x - observer.x, dz = leader.z - observer.z;
  const along = -dx * sin - dz * cos;
  if (along <= 0 || along > 90) return Infinity;
  const sideways = dx * cos - dz * sin;
  const alignment = leader.yaw - observer.yaw;
  const parallel = Math.abs(Math.cos(alignment));
  const cross = Math.abs(Math.sin(alignment));
  const sideClearance = 0.16 + (observer.width + leader.width * parallel + leader.length * cross) * 0.5;
  if (Math.abs(sideways) > sideClearance) return Infinity;
  const bumperGap = along - (observer.length + leader.length * parallel + leader.width * cross) * 0.5;
  const leaderPace = Math.max(0, leader.speed * Math.cos(alignment));
  const available = Math.max(0, bumperGap - 2.2);
  const braking = safeApproachSpeed(available, 4.8 * (1 - 0.38 * wetness));
  return Math.min(Math.hypot(leaderPace, braking), leaderPace + available / (1.25 + wetness * 0.75));
}

/** Path-to-path swept clearance check. Pure, deterministic and independent of FPS. */
export function turnPathsConflict(a:TurnPath,b:TurnPath,clearance=3.7): boolean {
  // Sample Bezier centre lines densely enough to detect lane crossings and merges.
  for(let i=0;i<=20;i++) {
    const p=sampleTurnPath(a,i/20);
    for(let j=0;j<=20;j++) {
      const q=sampleTurnPath(b,j/20);
      if(Math.abs(p.y-q.y)<2.7 && Math.hypot(p.x-q.x,p.z-q.z)<clearance) return true;
    }
  }
  return false;
}
