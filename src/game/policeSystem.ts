import * as THREE from 'three';
import { clamp } from './geoMath';
import { gameplayFrameSeconds } from './fixedStep';
import { getVehicleCollision, type WorldCollider } from './collisions';
import { endNode, lanePoint, makeTurnPath, outgoingLanes, sampleTurnPath, type LanePoint, type LaneRef, type TurnPath } from './laneGraph';
import { makePoliceModel, POLICE_SPECS, type PoliceKind } from './policeModels';
import { hasContinuousRoadSight, hasPoliceSight, makePoliceSearchArea, policeSearchJunctions, type PoliceSearchArea } from './policeSearch';
import { getRoadNetwork } from './roadNetwork';
import { RoadRoutePlanner } from './routePlanner';
import { WantedSystem } from './wantedSystem';
import { safeApproachSpeed, speedBehindVehicle, speedForUpcomingBends, TrafficRules, type PoliceRoadVehicle, type RoadVehicle } from './trafficRules';
import { createPersonModel } from './personModel';
import { canStandAt, stepWalking, type WalkPose } from './walking';
import type { VehicleState } from './vehiclePhysics';
import { findPursuitRoute, type PursuitPoint } from './policeNavigation';
import { getDriveSurfaceHeight, getRegionAt } from './terrain';
import { choosePolicePass, offsetPoliceLane, POLICE_LATERAL_RATE, policeTurnSpeed } from './policeRoadDriving';
import { predictPoliceRoute } from './policePrediction';
import { carLocalPosition, doorSweepClear, vehicleAccessFrame, type DoorSide } from './vehicleAccess';

type PoliceTarget = Pick<VehicleState, 'x' | 'y' | 'z' | 'yaw' | 'speed' | 'speedKmh' | 'onRoad'> & { onFoot?: boolean };
type Sighting = Pick<PoliceTarget, 'x' | 'y' | 'z' | 'yaw' | 'onFoot'> & Partial<Pick<PoliceTarget, 'onRoad' | 'speed'>>;

interface CrashIncident {
  scene: Sighting;
  reportedAt: number;
  arrival?: number;
  responder?: number;
  bestDistance: number;
  lastProgress: number;
  attempted: Set<number>;
}

interface PoliceUnit {
  id: number;
  kind: PoliceKind;
  model: ReturnType<typeof makePoliceModel>;
  lane: LaneRef;
  turn: TurnPath | null;
  plannedTurn: TurnPath | null;
  turnMetres: number;
  laneBias: number;
  passOffset?: number;
  nextPassCheck?: number;
  nextRoadPlan?: number;
  nextReversalPlan?: number;
  reverseApproachUntil?: number;
  containUntil?: number;
  containSpeed?: number;
  oncomingBlock?: boolean;
  engagement?: { x: number; z: number; until: number };
  reversal?: { path: TurnPath; metres: number; roadMetres: number; intercept?: boolean };
  blockedSince?: number;
  queuedSince?: number;
  velocityX?: number;
  velocityZ?: number;
  collisionArea?: { x: number; z: number; refreshAt: number; staticCount: number; colliders: WorldCollider[] };
  recovery?: { remaining: number; until: number };
  nextRecovery?: number;
  avoidTurn?: { edgeIndex: number; until: number };
  ramUntil?: number;
  ramSide?: number;
  ramStage?: 'align' | 'approach' | 'touch';
  nextRam?: number;
  bendLimit?: number;
  nextBendCheck?: number;
  s: number;
  speed: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  searchIndex: number | null;
  offRoad?: { returnTo: PursuitPoint; route: PursuitPoint[]; nextPlan: number; returning: boolean };
  nextTerrainPlan?: number;
  footApproachUntil?: number;
  nextOfficerPlan?: number;
  nextExitSide?: DoorSide;
  officer?: { model: ReturnType<typeof createPersonModel>; pose: WalkPose; route?: PursuitPoint[]; nextPlan?: number;
    exitSide: DoorSide; deployedAt: number; stand: PursuitPoint; returning?: boolean; boardUntil?: number;
    nextTargetSide?: DoorSide };
}

const responseByLevel=[0,4,5,6,7,8,9];
const POLICE_REVERSE_SPEED = 2.7;
const officerSprintPace: Record<PoliceKind, number> = { patrol: 5.65, interceptor: 6.05, response: 5.35 };

export class PoliceSystem {
  readonly group = new THREE.Group();
  readonly wanted = new WantedSystem();
  private net = getRoadNetwork();
  private routes = new RoadRoutePlanner(this.net);
  private nextUnitId = -1;
  private units: PoliceUnit[] = [];
  private time = 0;
  private nextDispatch = 0;
  private nextSightCheck = 0;
  private nextIncidentDispatch=0;
  private incident: CrashIncident | null=null;
  private lastResponse: number | null=null;
  private readonly spawnCells=new Map<string,number[]>();
  private readonly components=new Map<string,string>();
  private predicted: ReturnType<typeof predictPoliceRoute>=null;
  private readonly modelPool = new Map<PoliceKind,PoliceUnit['model'][]>();

  get diagnostics() {
    return {units:this.units.length,wanted:this.wanted.level,
      responseSeconds:this.incident?.arrival ?? this.lastResponse,
      responding:this.activeIncident!==null};
  }

  private get activeIncident(): CrashIncident | null {
    return this.incident && this.incident.arrival === undefined ? this.incident : null;
  }
  private seesPlayer = false;
  private lastSeen: Sighting | null = null;
  private lastSeenAt = -Infinity;
  private roadLeadUntil = -Infinity;
  private nextBackup = 0;
  private roadUnitCursor = 0;
  private worldColliders?: (x: number, z: number, out: WorldCollider[]) => void;
  private vehicleColliders?: (x: number, z: number, out: WorldCollider[]) => void;
  private readonly extraColliders: WorldCollider[] = [];
  private searchArea: PoliceSearchArea | null = null;
  private searchJunctions: string[] = [];
  private roadPlansLeft = 2;
  private localPlansLeft = 1;
  nearestSiren = Infinity;

  constructor(private readonly rules = new TrafficRules(getRoadNetwork())) {
    for (const [index,segment] of this.net.segments.entries()) {
      if (segment.isBridge || segment.halfWidth<2.4 || segment.edge.def.accessRole==='track') continue;
      const key=Math.floor((segment.ax+segment.bx)/384)+':'+Math.floor((segment.az+segment.bz)/384);
      const bucket=this.spawnCells.get(key);
      if (bucket) bucket.push(index);
      else this.spawnCells.set(key,[index]);
    }
    const adjacency=new Map<string,string[]>();
    for (const {def} of this.net.edges) {
      if (!adjacency.has(def.from)) adjacency.set(def.from,[]);
      if (!adjacency.has(def.to)) adjacency.set(def.to,[]);
      adjacency.get(def.from)!.push(def.to);
      adjacency.get(def.to)!.push(def.from);
    }
    for (const start of adjacency.keys()) {
      if (this.components.has(start)) continue;
      const queue=[start];
      this.components.set(start,start);
      for (let i=0;i<queue.length;i++) for (const next of adjacency.get(queue[i]) ?? []) {
        if (this.components.has(next)) continue;
        this.components.set(next,start);
        queue.push(next);
      }
    }
  }

  setWorldColliderQuery(query: (x: number, z: number, out: WorldCollider[]) => void,
    vehicles?: (x: number, z: number, out: WorldCollider[]) => void): void {
    this.worldColliders = query;
    this.vehicleColliders = vehicles;
  }

  private unitColliders(unit: PoliceUnit, player: PoliceTarget, nearby: readonly WorldCollider[]): readonly WorldCollider[] {
    const distance = Math.hypot(unit.x - player.x, unit.z - player.z);
    if (!this.worldColliders || distance < (this.vehicleColliders ? 10 : 28)) return nearby;
    const area = unit.collisionArea ??= { x: unit.x, z: unit.z, refreshAt: -Infinity, staticCount: 0, colliders: [] };
    if (this.time >= area.refreshAt || Math.hypot(unit.x - area.x, unit.z - area.z) > 7) {
      area.colliders.length = 0;
      this.worldColliders(unit.x, unit.z, area.colliders);
      area.x = unit.x;
      area.z = unit.z;
      area.refreshAt = this.time + .09 + Math.abs(unit.id % 4) * .025;
      area.staticCount = area.colliders.length;
    }
    area.colliders.length = area.staticCount;
    this.vehicleColliders?.(unit.x, unit.z, area.colliders);
    return area.colliders;
  }

  private hasRoadUnitSight(unit: PoliceUnit, player: PoliceTarget, nearby: readonly WorldCollider[],
    alert: boolean, extended: boolean): boolean {
    if (!hasPoliceSight(unit, player, nearby, alert, extended)) return false;
    const query = this.worldColliders;
    if (!query) return true;
    const gap = Math.hypot(player.x - unit.x, player.z - unit.z);
    if (gap <= 24) return true;
    // Corridor checks need overlapping queries because the airport provides
    // static obstacles only within 30 m of each queried position.
    const samples = Math.ceil(gap / 46);
    for (let i = 0; i < samples; i++) {
      const t = (i + .5) / samples;
      this.extraColliders.length = 0;
      query(unit.x + (player.x - unit.x) * t, unit.z + (player.z - unit.z) * t, this.extraColliders);
      if (!hasPoliceSight(unit, player, this.extraColliders, alert, extended)) return false;
    }
    return true;
  }

  private planRoad(unit: PoliceUnit, destination: string | LaneRef, firstHops: LaneRef[]): LaneRef | null {
    if (this.roadPlansLeft <= 0) return null;
    this.roadPlansLeft--;
    const allowed = (net: typeof this.net, from: LaneRef) => from === unit.lane ? firstHops : outgoingLanes(net, from);
    return typeof destination === 'string'
      ? this.routes.nextLane(unit.lane, destination, allowed, 240)
      : this.routes.approachLane(unit.lane, destination, 180, allowed);
  }

  private takeLocalPlan(): boolean {
    if (this.localPlansLeft <= 0) return false;
    this.localPlansLeft--;
    return true;
  }

  private spawn(kind: PoliceKind, destination: Sighting, traffic: readonly RoadVehicle[], player: PoliceTarget,
    emergency=false, incident=false, colliders: readonly WorldCollider[]=[], patrolCoverage?: 'prefer' | 'require'): PoliceUnit | undefined {
    const minimumDistance=incident ? 54 : emergency ? 105 : patrolCoverage === 'require' ? 225 : 86;
    const targetDistance=incident ? 76 : emergency ? 160 : patrolCoverage ? 320 : 150+((this.units.length%4)*53);
    const road=this.net.queryNearest(destination.x,destination.z,135,destination.y);
    const component=road && this.components.get(road.edge.def.from);
    let selected: { lane: LaneRef; s: number; score: number } | undefined;
    const indices:number[]=[];
    for (let x=Math.floor((destination.x-430)/192);x<=Math.floor((destination.x+430)/192);x++) {
      for (let z=Math.floor((destination.z-430)/192);z<=Math.floor((destination.z+430)/192);z++) {
        for (const index of this.spawnCells.get(x+':'+z) ?? []) indices.push(index);
      }
    }
    for (const index of indices) {
      const segment=this.net.segments[index];
      if (component && this.components.get(segment.edge.def.from)!==component) continue;
      const x = (segment.ax + segment.bx) / 2;
      const z = (segment.az + segment.bz) / 2;
      const distance = Math.hypot(x - destination.x, z - destination.z);
      if (distance < minimumDistance || distance > 430 || segment.isBridge || segment.halfWidth < 2.6) continue;
      if (Math.hypot(x - player.x, z - player.z) < minimumDistance) continue;
      if (this.units.some(unit => Math.hypot(unit.x - x, unit.z - z) < 27)) continue;
      const s = (segment.edge.samples[segment.segIndex].s + segment.edge.samples[segment.segIndex + 1].s) / 2;
      const trim = Math.min(18, segment.edge.totalLength * 0.25);
      if (s < trim || s > segment.edge.totalLength - trim) continue;
      const towards = (segment.bx - segment.ax) * (destination.x - x) + (segment.bz - segment.az) * (destination.z - z);
      const proximity = road && (segment.edge.def.from === road.edge.def.from || segment.edge.def.from === road.edge.def.to ||
        segment.edge.def.to === road.edge.def.from || segment.edge.def.to === road.edge.def.to);
      let alignment=towards;
      if (incident && road && proximity && segment.edge!==road.edge) {
        alignment=segment.edge.def.to===road.edge.def.from || segment.edge.def.to===road.edge.def.to ? 1 : -1;
      }
      const lane: LaneRef = { edgeIndex: segment.edgeIndex, dir: alignment >= 0 ? 1 : -1, lane: 0 };
      const forward = -Math.sin(destination.yaw) * (x - destination.x) - Math.cos(destination.yaw) * (z - destination.z);
      const ahead = forward >= Math.max(65, distance * .4);
      if (patrolCoverage === 'require' && !ahead) continue;
      const sameRoad=segment.edge===road?.edge;
      const forwardBias=patrolCoverage ? (ahead ? 0 : 220) :
        emergency && !incident && kind==='interceptor' ? Math.max(0,-forward)*.45 : Math.max(0,forward)*.26;
      const score=Math.abs(distance-targetDistance)+Math.abs((segment.ay+segment.by)*.5-destination.y)*2
        +forwardBias-(sameRoad?incident?210:26:incident&&proximity?62:0);

      if (!selected || score < selected.score) {
        const point = lanePoint(this.net, lane, s);
        const spec=POLICE_SPECS[kind];
        const blocked = (c: WorldCollider) => (c.minY ?? -Infinity) < point.y - .8 + spec.height &&
          (c.maxY ?? Infinity) > point.y - .8 + .22 &&
          getVehicleCollision(point.x, point.z, Math.atan2(-point.tx, -point.tz), spec.width*.5, spec.length*.5, c);
        if (colliders.some(blocked)) continue;
        if (this.worldColliders && Math.hypot(point.x-player.x, point.z-player.z) > 35) {
          this.extraColliders.length = 0;
          this.worldColliders(point.x, point.z, this.extraColliders);
          if (this.extraColliders.some(blocked)) continue;
        }
        if (traffic.some(car => Math.abs(car.y - point.y + 0.8) < 2.7 && Math.hypot(car.x - point.x, car.z - point.z) < 16)) continue;
        selected = { lane, s, score };
      }
    }
    if (!selected) return;
    const point = lanePoint(this.net, selected.lane, selected.s);
    const model=this.modelPool.get(kind)?.pop() ?? makePoliceModel(kind);
    const unit: PoliceUnit={
      id: this.nextUnitId--, kind, model, lane: selected.lane, s: selected.s,
      turn: null, plannedTurn: null, turnMetres: 0, laneBias: 0, speed: 9, searchIndex: null,
      x: point.x, y: point.y - 0.8, z: point.z, yaw: Math.atan2(-point.tx, -point.tz),
    };
    this.units.push(unit);
    model.root.position.set(point.x,point.y-.8,point.z);
    model.root.rotation.y=unit.yaw;
    this.group.add(model.root);
    return unit;
  }

  private needsForwardPatrol(player: PoliceTarget): boolean {
    if (!player.onRoad || player.onFoot || player.speed < 12) return false;
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    return !this.units.some(unit => {
      const dx = unit.x - player.x, dz = unit.z - player.z;
      const distance = Math.hypot(dx, dz);
      return !unit.officer && Math.abs(unit.y - player.y) < 8 &&
        dx * fx + dz * fz > distance * .4 && distance < 420;
    });
  }

  /** Reassign a stalled response without repeatedly selecting the same stopped car. */
  private dispatchCrash(incident: CrashIncident, player: PoliceTarget, colliders: readonly WorldCollider[],
    traffic: readonly RoadVehicle[]): boolean {
    if (this.time < this.nextIncidentDispatch) return false;
    this.nextIncidentDispatch = this.time + 2.2;
    const { scene } = incident;
    const existing = this.units.find(unit => unit.id === incident.responder);
    if (existing) {
      const distance = Math.hypot(existing.x - scene.x, existing.z - scene.z);
      if (distance < incident.bestDistance - 5) {
        incident.bestDistance = distance;
        incident.lastProgress = this.time;
      }
      const timeout = Math.abs(existing.speed) < 2 ? 5.5 : 13;
      if (distance < 232 && this.time - incident.lastProgress < timeout) return false;
      incident.attempted.add(existing.id);
    }

    const road = this.net.queryNearest(scene.x, scene.z, 45, scene.y);
    const component = road && this.components.get(road.edge.def.from);
    const pursuitActive = this.wanted.level > 0;
    const closePatrol = this.units
      .map(unit => ({unit, distance: Math.hypot(unit.x - scene.x, unit.z - scene.z)}))
      .filter(({unit, distance}) => distance < 135 && !unit.officer && !unit.offRoad && !unit.reversal &&
        !incident.attempted.has(unit.id) &&
        (!pursuitActive || Math.hypot(unit.x - player.x, unit.z - player.z) >= 105) &&
        (!component || this.components.get(this.net.edges[unit.lane.edgeIndex].def.from) === component))
      .sort((a,b) => a.distance - b.distance)
      .find(({unit}) => hasPoliceSight(unit, scene, this.unitColliders(unit, player, colliders), true) ||
        road?.edgeIndex === unit.lane.edgeIndex && (road.s - unit.s) * unit.lane.dir > 0);
    const spawnAttempted = !closePatrol && this.units.length < 10;
    const responder = closePatrol?.unit ?? (spawnAttempted
      ? this.spawn('interceptor', scene, traffic, player, true, true, colliders) : undefined);
    incident.responder = responder?.id;
    incident.bestDistance = responder ? Math.hypot(responder.x - scene.x, responder.z - scene.z) : Infinity;
    incident.lastProgress = this.time;
    if (responder) {
      responder.ramUntil = responder.containUntil = undefined;
      responder.engagement = undefined;
      responder.nextRoadPlan = undefined;
    }
    return spawnAttempted;
  }

  private arriveAtCrash(incident: CrashIncident, unit: PoliceUnit, obstacles: readonly WorldCollider[]): void {
    const { scene } = incident;
    const dx = unit.x - scene.x, dz = unit.z - scene.z;
    if (dx * dx + dz * dz >= 32 ** 2 || Math.abs(unit.y - scene.y) >= 5 ||
      !hasPoliceSight({x:unit.x, y:unit.y, z:unit.z, yaw:Math.atan2(dx, dz)}, scene, obstacles, true)) return;
    incident.arrival = this.time - incident.reportedAt;
    incident.responder = undefined;
    this.lastResponse = incident.arrival;
  }

  private nextLane(unit: PoliceUnit, responding: boolean): LaneRef | null {
    const hadPlanBudget = this.roadPlansLeft > 0;
    const allOptions = outgoingLanes(this.net, unit.lane);
    const avoid = unit.avoidTurn;
    const alternatives = avoid && this.time < avoid.until
      ? allOptions.filter(option => option.edgeIndex !== avoid.edgeIndex) : allOptions;
    const options = alternatives.length ? alternatives : allOptions;
    const attending = this.incident?.arrival === undefined && this.incident?.responder === unit.id ? this.incident : null;
    if (!attending && this.searchJunctions.length > 0 && this.time >= this.roadLeadUntil) {
      const count = this.searchJunctions.length;
      let index = unit.searchIndex ?? this.units.indexOf(unit) % count;
      const current = endNode(this.net.edges[unit.lane.edgeIndex], unit.lane.dir);
      for (let attempt = 0; attempt < Math.min(3, count); attempt++) {
        const goal = this.searchJunctions[index];
        const route = current === goal ? null : this.planRoad(unit, goal, options);
        if (route) {
          unit.searchIndex = index;
          return route;
        }
        index = (index + 1) % count;
      }
      unit.searchIndex = index;
    }
    const sighting = attending?.scene ?? (this.wanted.level ? this.lastSeen : null);
    if (responding && sighting) {
      const hit = this.net.queryNearest(sighting.x, sighting.z, 220, sighting.y) ??
        (sighting.onRoad ? null : this.net.queryNearest(sighting.x, sighting.z, 220));
      if (hit) {
        const targetRoad = hit.edge;
        const roadIndex = this.net.edges.indexOf(targetRoad);
        const arriving = endNode(this.net.edges[unit.lane.edgeIndex], unit.lane.dir);
        const behind = (sighting.x - unit.x) * Math.sin(unit.yaw) + (sighting.z - unit.z) * Math.cos(unit.yaw) > 1;
        if (behind && roadIndex === unit.lane.edgeIndex && !targetRoad.def.isBridge && targetRoad.def.class !== 'highway' &&
          (!avoid || avoid.edgeIndex !== roadIndex || this.time >= avoid.until || !alternatives.length)) {
          return { ...unit.lane, dir: unit.lane.dir === 1 ? -1 : 1 };
        }
        const lead = !attending && (this.time < this.roadLeadUntil || this.wanted.level >= 2 && unit.kind !== 'patrol')
          ? this.predicted?.intercept : null;
        if (lead && (lead.edgeIndex !== unit.lane.edgeIndex || lead.dir !== unit.lane.dir)) {
          const predictedExit = options.find(option => option.edgeIndex === lead.edgeIndex && option.dir === lead.dir);
          if (predictedExit) return predictedExit;
          // Reaching the entry node is insufficient if its authored turns
          // only admit this cruiser to the opposite direction.
          const interceptRoute = this.planRoad(unit, lead, options);
          if (interceptRoute) return interceptRoute;
        }
        const direct = options.find(option => option.edgeIndex === roadIndex);
        if (direct) return direct;
        const forward = -Math.sin(sighting.yaw) * hit.tangentX - Math.cos(sighting.yaw) * hit.tangentZ;
        const direction = (sighting.speed ?? 0) * forward;
        const preferred = direction >= 0 ? targetRoad.def.from : targetRoad.def.to;
        const alternate = preferred === targetRoad.def.from ? targetRoad.def.to : targetRoad.def.from;
        for (const entry of [preferred, alternate]) {
          if (entry === arriving) continue;
          const route = this.planRoad(unit, entry, options);
          if (route) return route;
        }
      }
    }
    if (responding && sighting && !hadPlanBudget) return null;
    const drivable=options.filter(option=>this.net.edges[option.edgeIndex].def.accessRole!=='track');
    const choices=drivable.length?drivable:options;
    return choices.length ? choices[(Math.abs(unit.id)+Math.floor(this.time/18))%choices.length] : null;
  }

  private move(unit: PoliceUnit, dt: number, player: PoliceTarget, traffic: readonly RoadVehicle[],
    wetness: number, emergency: boolean, colliders: readonly WorldCollider[] = []): void {
    const attending = this.incident?.arrival === undefined && this.incident?.responder === unit.id ? this.incident : null;
    const responding = this.wanted.level > 0 || attending!==null;
    const spec = POLICE_SPECS[unit.kind];
    const edge = this.net.edges[unit.lane.edgeIndex];
    const trim = Math.min(18, edge.totalLength * 0.25);
    const remaining = Math.max(0, unit.lane.dir === 1 ? edge.totalLength - trim - unit.s : unit.s - trim);
    const point = unit.turn ? sampleTurnPath(unit.turn, unit.turnMetres / unit.turn.length) : lanePoint(this.net, unit.lane, unit.s);
    const speedLimit = edge.def.speedLimit / 3.6;
    const contact = emergency && !attending && this.time < (unit.ramUntil ?? 0) && !unit.turn && !player.onFoot;
    const destination = attending?.scene ?? (this.wanted.level ? this.lastSeen : null);
    let pursuitSpeed = speedLimit*1.48+7;
    if (!attending && this.wanted.level && emergency && destination && this.time-this.lastSeenAt<6) {
      pursuitSpeed=Math.max(pursuitSpeed,Math.abs(destination.speed ?? 0)+6.5);
    }
    if (emergency && !contact && destination?.onRoad && !unit.turn && this.time - this.lastSeenAt < 1) {
      const dx = destination.x - unit.x, dz = destination.z - unit.z;
      const ahead = dx * point.tx + dz * point.tz;
      const across = Math.abs(dx * point.tz - dz * point.tx);
      const aligned = -Math.sin(destination.yaw) * point.tx - Math.cos(destination.yaw) * point.tz;
      const pace = destination.speed ?? 0;
      // Close the gap quickly, then match the suspect's movement even from a parallel lane.
      if (pace > 3 && ahead > -24 && ahead < 80 && across < edge.def.width * .55 && aligned > .82 &&
        this.predicted?.edgeIndex === unit.lane.edgeIndex) {
        pursuitSpeed = Math.min(pursuitSpeed, pace + clamp((ahead - 8) * .34, -4.5, 18));
      }
    }
    let target = Math.min(spec.speed, emergency ? pursuitSpeed : speedLimit * 0.80);
    const braking = (emergency ? 6.5 : 5.0) * (1 - wetness * 0.36);
    if (!unit.turn) {
      if (this.time >= (unit.nextBendCheck ?? 0)) {
        unit.bendLimit = speedForUpcomingBends(this.net, edge, unit.s, unit.lane.dir, spec.speed,
          (emergency ? 5.8 : 4.0) * (1 - wetness * 0.42), braking);
        unit.nextBendCheck = this.time + 0.16 + Math.abs(unit.id % 6) * 0.012;
      }
      target = Math.min(target, unit.bendLimit ?? Infinity);
    }
    target *= 1 - wetness * .19;
    if (attending && !unit.turn) {
      const gap=Math.hypot(unit.x-attending.scene.x,unit.z-attending.scene.z);
      if (gap < 40) target = Math.min(target, safeApproachSpeed(gap - 9, 5));
    }
    const hold = !attending && unit.engagement && this.time < unit.engagement.until ? unit.engagement : undefined;
    if (emergency && hold && !unit.turn) {
      const forwardGap = (hold.x - unit.x) * point.tx + (hold.z - unit.z) * point.tz;
      target = Math.min(target, safeApproachSpeed(forwardGap - 6, 5.8));
    }
    if (emergency && !unit.turn && this.time < (unit.reverseApproachUntil ?? 0)) target = Math.min(target, 4.1);
    if (unit.oncomingBlock) {
      const dx = player.x - unit.x, dz = player.z - unit.z;
      const ahead = dx * point.tx + dz * point.tz;
      const across = Math.abs(dx * point.tz - dz * point.tx);
      if (!emergency || !player.onRoad || player.onFoot || ahead > 5 ||
        across > spec.width + 1.1 || this.time >= (unit.containUntil ?? 0)) {
        unit.oncomingBlock = undefined;
        unit.containUntil = undefined;
      }
    }
    if (emergency && !unit.turn && this.time < (unit.containUntil ?? 0)) {
      target = Math.min(target, unit.containSpeed ?? 0);
    }
    if (responding && !unit.turn && destination && (destination.onFoot || destination.onRoad === false)) {
      const dx = destination.x - unit.x, dz = destination.z - unit.z;
      const gap = Math.hypot(dx, dz);
      const heightGap = Math.abs(unit.y - destination.y);
      if (gap < 30 && heightGap < 4) {
        target = Math.min(target, safeApproachSpeed(gap - 9, 4.1));
        if (this.time < (unit.footApproachUntil ?? 0)) target = 0;
      }
      if (this.wanted.level > 0 && this.time - this.lastSeenAt < 4 && destination.onRoad === false && heightGap < 8) {
        const ahead = dx * point.tx + dz * point.tz;
        const across = Math.abs(dx * point.tz - dz * point.tx);
        if (ahead > -31 && ahead < 115 && across > edge.def.width * .45 && across < 57) {
          // Brake before the nearest exit opportunity so a fast cruiser can hand
          // off to terrain pursuit while the target is still in reach.
          const approach = ahead - Math.min(18, across * .45);
          target = Math.min(target, Math.hypot(4.5, safeApproachSpeed(approach, braking)));
        }
      }
    }
    if (!unit.turn && remaining < Math.max(54, unit.speed * unit.speed / (2 * braking) + 16) &&
      (!unit.plannedTurn || responding) && this.time >= (unit.nextRoadPlan ?? 0)) {
      unit.nextRoadPlan = this.time + (this.roadPlansLeft ? .54 : .18) + Math.abs(unit.id % 6) * .055;
      const next = this.nextLane(unit, responding);
      if (next) {
        const previous = unit.plannedTurn?.to;
        if (previous?.edgeIndex !== next.edgeIndex || previous.dir !== next.dir || previous.lane !== next.lane) {
          unit.plannedTurn = makeTurnPath(this.net, unit.lane, next);
        }
      } else if (this.roadPlansLeft > 0) unit.plannedTurn = null;
    }
    const junction = unit.turn ?? unit.plannedTurn;
    const turnSpeed = junction ? Math.min(speedLimit * (emergency ? 1.48 : .8) + (emergency ? 7 : 0),
      policeTurnSpeed(junction, wetness), this.net.edges[junction.to.edgeIndex].def.speedLimit / 3.6 * (emergency ? 1.48 : .8)) : 0;
    target = Math.min(target, unit.turn ? turnSpeed : Math.hypot(turnSpeed, safeApproachSpeed(remaining, braking)));
    if (unit.plannedTurn && !this.rules.canEnterTurn(unit.plannedTurn, unit.id, this.time, player, emergency)) {
      target = Math.min(target, safeApproachSpeed(remaining, braking));
    }
    const observer: RoadVehicle = { x: unit.x, y: unit.y, z: unit.z, speed: unit.speed,
      yaw: Math.atan2(-point.tx, -point.tz), width: spec.width, length: spec.length };
    let trafficLimit = Infinity;
    for (const car of traffic) trafficLimit = Math.min(trafficLimit, speedBehindVehicle(observer, car, wetness));
    for (const other of this.units) {
      if (other !== unit) trafficLimit = Math.min(trafficLimit, speedBehindVehicle(observer,
        { ...other, width: POLICE_SPECS[other.kind].width, length: POLICE_SPECS[other.kind].length }, wetness));
    }

    let bias = 0;
    if (!unit.turn && (unit.passOffset || Math.abs(unit.laneBias) > .1 || (emergency && trafficLimit < target - 2))) {
      if (this.time >= (unit.nextPassCheck ?? 0)) {
        unit.nextPassCheck = this.time + .18 + Math.abs(unit.id % 4) * .025;
        const nearby = traffic.filter(car => (car.x - unit.x) ** 2 + (car.z - unit.z) ** 2 < 205 ** 2);
        if (!contact && Math.hypot(player.x - unit.x, player.z - unit.z) < 110) {
          nearby.push({ ...player, width: player.onFoot ? .68 : 2, length: player.onFoot ? .68 : 4.7 });
        }
        for (const other of this.units) {
          if (other === unit || (other.x - unit.x) ** 2 + (other.z - unit.z) ** 2 > 130 ** 2) continue;
          const { width, length } = POLICE_SPECS[other.kind];
          const { x, y, z, speed, yaw } = other;
          nearby.push({ x, y, z, speed, yaw, width, length });
        }
        unit.passOffset = choosePolicePass(this.net, unit.lane, unit.s, unit.laneBias, unit.passOffset ?? 0, {
          point, observer, remaining, pace: target, traffic: nearby, allowPass: emergency,
          blockedAt: pose => this.roadPoseBlocked(unit, pose, colliders),
        }, wetness);
      }
      bias = unit.passOffset ?? 0;
    } else unit.passOffset = undefined;

    if (contact && !bias) {
      const centre = this.net.sampleAt(edge, unit.s);
      const centreOffset = (centre.x - point.x) * point.tz - (centre.z - point.z) * point.tx;
      const envelope = edge.def.width * .5 - spec.width * .5 - .22;
      const playerOffset = (player.x - point.x) * point.tz - (player.z - point.z) * point.tx;
      const playerAhead = (player.x - unit.x)*point.tx + (player.z - unit.z)*point.tz;
      const clearance = (spec.width + 2) * .5 + .34;
      const motorway = edge.def.class === 'highway';
      const usable = (side: number) => {
        const offset = playerOffset + side * clearance;
        if (Math.abs(offset - centreOffset) > envelope) return false;
        if (motorway && (offset - centreOffset) * (playerOffset - centreOffset) <= 0) return false;
        const beside = offsetPoliceLane(point, offset);
        if (this.roadPoseBlocked(unit, beside, colliders)) return false;
        return !traffic.some(car => {
          if (Math.abs(car.y-unit.y) >= 2.3) return false;
          const dx = car.x - beside.x, dz = car.z - beside.z;
          const forward = dx*point.tx + dz*point.tz;
          const across = dx*point.tz - dz*point.tx;
          const opposing = Math.cos(car.yaw-unit.yaw) < -.35;
          return Math.abs(across) < (car.width+spec.width)*.5+.36 && forward > -8 &&
            forward < (opposing ? Math.max(50, (unit.speed + car.speed)*2.4) : 16);
        });
      };
      if (!unit.ramSide) unit.ramSide = [1,-1].find(usable);
      if (unit.ramSide && (unit.ramStage === 'touch' || usable(unit.ramSide))) {
        bias = playerOffset + unit.ramSide * clearance;
        if (unit.ramStage === 'align' && Math.abs(unit.laneBias - bias) < .28) unit.ramStage = 'approach';
        if (unit.ramStage === 'approach' && playerAhead < 2.5) unit.ramStage = 'touch';
        if (unit.ramStage === 'touch') {
          bias = playerOffset + unit.ramSide * (clearance - .89);
          if (playerAhead < -.35 || playerAhead > 5 || this.roadPoseBlocked(unit, offsetPoliceLane(point,bias),colliders)) {
            unit.ramUntil = undefined;
            bias = 0;
          }
        }
        if (unit.ramStage === 'align') target = Math.min(target, Math.max(0, player.speed - .3));
        if (unit.ramStage === 'touch') target = Math.min(target, player.speed + 1);
      } else unit.ramUntil = undefined;
    }
    const lateralRate = POLICE_LATERAL_RATE * (1 - wetness * .25);
    const shift = clamp(bias - unit.laneBias, -lateralRate * dt, lateralRate * dt);
    const nextBias = unit.laneBias + shift;
    if (!unit.turn && Math.abs(unit.laneBias) > .3 && remaining < 26) {
      // Finish merging before the shared turn connector starts at the lane centre.
      target = Math.min(target, safeApproachSpeed(remaining, braking));
    }
    if (contact && this.time < (unit.ramUntil ?? 0) && unit.ramSide) {
      target = Math.min(target, Math.abs(player.speed) + 4.2);
    } else {
      const playerLimit = speedBehindVehicle(observer,
        { ...player, width: player.onFoot ? 0.68 : 2, length: player.onFoot ? 0.68 : 4.7 }, wetness);
      const followingSuspect = emergency && this.wanted.level>=2 && this.seesPlayer && player.onRoad &&
        !player.onFoot && !unit.turn && player.speed>5 && Math.cos(player.yaw-unit.yaw)>.94 &&
        Math.hypot(player.x-unit.x,player.z-unit.z)>12;
      target = Math.min(target, playerLimit + (followingSuspect ? 3.2*(1-wetness) : 0));
    }
    target = Math.min(target, trafficLimit);
    unit.speed += clamp(target - unit.speed, -braking * dt, spec.acceleration * dt);
    if (unit.officer) unit.speed = 0;
    const travelled = unit.speed * dt;
    let pose;
    if (unit.turn) {
      const turn = unit.turn;
      const metres = Math.min(turn.length, unit.turnMetres + travelled);
      pose = sampleTurnPath(turn, metres / turn.length);
      if (this.roadPoseBlocked(unit, pose, colliders)) return this.waitForClearance(unit, emergency);
      unit.turnMetres = metres;
      if (unit.turnMetres >= turn.length) {
        this.rules.release(turn.nodeId, unit.id);
        unit.lane = turn.to;
        const arrival = this.net.edges[unit.lane.edgeIndex];
        const departure = Math.min(18, arrival.totalLength * 0.25);
        unit.s = unit.lane.dir === 1 ? departure : arrival.totalLength - departure;
        unit.turn = null;
      }
    } else {
      const nextS = unit.s + Math.min(travelled, remaining) * unit.lane.dir;
      const nextPoint = lanePoint(this.net, unit.lane, nextS);
      pose = offsetPoliceLane(nextPoint, nextBias);
      if (this.roadPoseBlocked(unit, pose, colliders)) {
        const straight = offsetPoliceLane(nextPoint, unit.laneBias);
        const lateralOnly = offsetPoliceLane(point, nextBias);
        if (Math.abs(shift) > 0 && !this.roadPoseBlocked(unit, straight, colliders)) {
          pose = straight;
        } else if (Math.abs(shift) > 0 && !this.roadPoseBlocked(unit, lateralOnly, colliders)) {
          unit.speed = 0;
          unit.laneBias = nextBias;
          this.applyRoadPose(unit, lateralOnly, emergency, 0);
          return;
        } else return this.waitForClearance(unit, emergency);
      } else unit.laneBias = nextBias;
      unit.s = nextS;
      if (remaining <= travelled && Math.abs(unit.laneBias) <= .3 && unit.plannedTurn &&
        this.rules.reserveTurn(unit.plannedTurn, unit.id, this.time, player, emergency)) {
        unit.turn = unit.plannedTurn;
        unit.passOffset = undefined;
        unit.laneBias = 0;
        unit.plannedTurn = null;
        unit.turnMetres = 0;
      }
    }
    const stalled = emergency && responding && unit.speed < .65 && travelled < .06 &&
      !unit.officer && !hold && this.time >= (unit.containUntil ?? 0) &&
      (attending ? Math.hypot(unit.x - attending.scene.x, unit.z - attending.scene.z) > 20 :
        Math.hypot(unit.x - player.x, unit.z - player.z) > 20 || player.speedKmh > 12);
    if (stalled) {
      unit.queuedSince ??= this.time;
      if (this.time - unit.queuedSince > 4.8 && this.time >= (unit.nextRecovery ?? 0)) {
        unit.blockedSince = this.time - 1;
        unit.queuedSince = undefined;
        this.waitForClearance(unit, emergency);
        return;
      }
    } else unit.queuedSince = undefined;
    unit.blockedSince = undefined;
    this.applyRoadPose(unit, pose, emergency, travelled);
  }

  private vehicleBlocked(unit: PoliceUnit, x: number, y: number, z: number, yaw: number,
    colliders: readonly WorldCollider[]): boolean {
    const spec = POLICE_SPECS[unit.kind];
    return colliders.some(obstacle =>
      (obstacle.minY ?? -Infinity) < y + spec.height && (obstacle.maxY ?? Infinity) > y + 0.22 &&
      getVehicleCollision(x, z, yaw, spec.width * 0.5, spec.length * 0.5, obstacle));
  }

  private roadPoseBlocked(unit: PoliceUnit, pose: LanePoint, colliders: readonly WorldCollider[]): boolean {
    return this.vehicleBlocked(unit, pose.x, pose.y - 0.8, pose.z, Math.atan2(-pose.tx, -pose.tz), colliders);
  }

  private applyRoadPose(unit: PoliceUnit, pose: LanePoint, emergency: boolean, metres: number): void {
    unit.x = pose.x;
    unit.y = pose.y - 0.8;
    unit.z = pose.z;
    unit.yaw = Math.atan2(-pose.tx, -pose.tz);
    unit.model.root.position.set(unit.x, unit.y, unit.z);
    unit.model.root.rotation.y = unit.yaw;
    unit.model.update(this.time, emergency, metres);
  }

  private waitForClearance(unit: PoliceUnit, emergency: boolean): void {
    unit.speed = 0;
    unit.model.update(this.time, emergency, 0);
    if (this.time < (unit.nextRecovery ?? 0)) return;
    unit.blockedSince ??= this.time;
    if (this.time - unit.blockedSince < 0.85) return;
    // A connector cannot be replanned until the cruiser backs all the way out
    // and releases its reservation. A fixed retreat only repeats the same turn.
    const progress = unit.reversal?.metres ?? (unit.turn ? unit.turnMetres : 0);
    const remaining = Math.max(6.5, progress + .15);
    const until = this.time + Math.max(3, remaining / POLICE_REVERSE_SPEED + .5);
    const blockedTurn = unit.turn ?? unit.plannedTurn;
    if (blockedTurn) unit.avoidTurn = { edgeIndex: blockedTurn.to.edgeIndex, until: until + 8 };
    if (unit.reversal) unit.nextReversalPlan = until + 1.4;
    unit.recovery = { remaining, until };
    unit.ramUntil = undefined;
    unit.containUntil = undefined;
    unit.blockedSince = undefined;
  }

  private backUp(unit: PoliceUnit, dt: number, colliders: readonly WorldCollider[], emergency: boolean): boolean {
    const recovery = unit.recovery;
    if (!recovery) return false;
    if (this.time >= recovery.until || recovery.remaining < 0.08) {
      unit.recovery = undefined;
      unit.nextRecovery = this.time + 1.4;
      unit.speed = 0;
      unit.plannedTurn = null;
      if (unit.offRoad) unit.offRoad.nextPlan = this.time;
      return false;
    }
    const step = Math.min(recovery.remaining, POLICE_REVERSE_SPEED * dt);
    let metres = step;
    let pose: LanePoint;
    if (unit.offRoad) {
      const tx = -Math.sin(unit.yaw), tz = -Math.cos(unit.yaw);
      const x = unit.x - tx * step, z = unit.z - tz * step;
      const ground = getDriveSurfaceHeight(x, z, unit.y);
      if (ground.height < -0.10 || Math.abs(ground.height - unit.y) > 0.31) { recovery.until = this.time; return true; }
      pose = { x, y: ground.height + 0.8, z, tx, tz };
    } else if (unit.reversal ?? unit.turn) {
      const path = unit.reversal?.path ?? unit.turn!;
      const current = unit.reversal?.metres ?? unit.turnMetres;
      const previous = Math.max(0, current - step);
      metres = current - previous;
      pose = sampleTurnPath(path, previous / path.length);
      if (this.roadPoseBlocked(unit, pose, colliders)) { recovery.until = this.time; return true; }
      if (unit.reversal) {
        unit.reversal.metres = previous;
        if (!previous) unit.reversal = undefined;
      } else {
        unit.turnMetres = previous;
        if (!previous) {
          this.rules.release(path.nodeId, unit.id);
          unit.turn = null;
          unit.plannedTurn = null;
        }
      }
    } else {
      const s = clamp(unit.s - step * unit.lane.dir, 0, this.net.edges[unit.lane.edgeIndex].totalLength);
      pose = offsetPoliceLane(lanePoint(this.net, unit.lane, s), unit.laneBias);
      metres = Math.abs(s - unit.s);
      if (this.roadPoseBlocked(unit, pose, colliders)) { recovery.until = this.time; return true; }
      unit.s = s;
    }
    if (unit.offRoad && this.roadPoseBlocked(unit, pose, colliders)) { recovery.until = this.time; return true; }
    if (!metres && !unit.turn && !unit.reversal) recovery.remaining = Math.min(recovery.remaining, 0.07);
    else recovery.remaining -= metres;
    unit.speed = metres ? -POLICE_REVERSE_SPEED : 0;
    this.applyRoadPose(unit, pose, emergency, -metres);
    return true;
  }

  private moveAcrossTerrain(unit: PoliceUnit, dt: number, obstacles: readonly WorldCollider[],
    emergency: boolean, wetness: number): boolean {
    const sighting = this.wanted.level ? this.lastSeen : null;
    const goal = sighting && sighting.onRoad === false ? sighting : null;
    const spec = POLICE_SPECS[unit.kind];
    if (!unit.offRoad) {
      if (!goal || unit.turn || unit.officer || this.time < (unit.nextTerrainPlan ?? 0)) return false;
      const gap = Math.hypot(unit.x - goal.x, unit.z - goal.z);
      const speed = Math.abs(unit.speed);
      if (gap < 7 || gap > 61 || speed > 13 || Math.abs(unit.y - goal.y) > 8) return false;
      const forward = (unit.x - goal.x) * Math.sin(unit.yaw) + (unit.z - goal.z) * Math.cos(unit.yaw);
      if (forward < gap * .12 && (speed > 7 || forward < -31)) return false;
      if (!this.takeLocalPlan()) return false;
      unit.nextTerrainPlan = this.time + 1.4;
      const lane = lanePoint(this.net, unit.lane, unit.s);
      const stop = { x: goal.x + (unit.x - goal.x) * 6 / gap, z: goal.z + (unit.z - goal.z) * 6 / gap, y: goal.y };
      const route = findPursuitRoute(unit, stop, obstacles, spec);
      if (!route.length) {
        // A gate, parked car, or wall can stop the cruiser while still leaving a foot route.
        if (gap < 29) unit.footApproachUntil = this.time + 2.2;
        return false;
      }
      unit.plannedTurn = null;
      unit.laneBias = 0;
      unit.passOffset = undefined;
      unit.footApproachUntil = undefined;
      unit.offRoad = { returnTo: { x: lane.x, z: lane.z, y: lane.y - 0.8 }, route, nextPlan: this.time + 1.3, returning: false };
    }
    const offRoad = unit.offRoad;
    if (!offRoad) return false;
    if (!unit.officer && this.time >= offRoad.nextPlan && this.takeLocalPlan()) {
      const gap = goal ? Math.hypot(unit.x - goal.x, unit.z - goal.z) : Infinity;
      offRoad.returning = !goal || gap > 64;
      if (offRoad.returning && Math.hypot(unit.x - offRoad.returnTo.x, unit.z - offRoad.returnTo.z) < 1.2) {
        unit.offRoad = undefined;
        return false;
      }
      if (offRoad.returning) offRoad.route = findPursuitRoute(unit, offRoad.returnTo, obstacles, spec);
      else if (goal && gap > 8) {
        const stop = { x: goal.x + (unit.x - goal.x) * 6 / gap,
          z: goal.z + (unit.z - goal.z) * 6 / gap, y: goal.y };
        offRoad.route = findPursuitRoute(unit, stop, obstacles, spec);
      }
      offRoad.nextPlan = this.time + 1.35;
    }
    while (offRoad.route.length && Math.hypot(unit.x - offRoad.route[0].x, unit.z - offRoad.route[0].z) < 1.15) {
      offRoad.route.shift();
    }
    const next = offRoad.route[0];
    let travel = 0;
    if (next && !unit.officer) {
      const heading = Math.atan2(unit.x - next.x, unit.z - next.z);
      const turn = Math.atan2(Math.sin(heading - unit.yaw), Math.cos(heading - unit.yaw));
      const yaw = unit.yaw + clamp(turn, -1.65 * dt, 1.65 * dt);
      const speed = Math.abs(turn) > 0.6 ? 2.6 : Math.min(8 * (1 - wetness * 0.35),
        safeApproachSpeed(Math.hypot(unit.x - next.x, unit.z - next.z), 3.8));
      unit.speed += clamp(speed - unit.speed, -7 * dt, spec.acceleration * dt);
      const x = unit.x - Math.sin(yaw) * unit.speed * dt;
      const z = unit.z - Math.cos(yaw) * unit.speed * dt;
      const surface = getDriveSurfaceHeight(x, z, unit.y);
      if (surface.height >= -0.1 && Math.abs(surface.height - unit.y) <= 0.32 &&
        !this.vehicleBlocked(unit, x, surface.height, z, yaw, obstacles)) {
        travel = Math.hypot(x - unit.x, z - unit.z);
        unit.x = x;
        unit.y = surface.height;
        unit.z = z;
        unit.yaw = yaw;
        unit.blockedSince = undefined;
      } else {
        this.waitForClearance(unit, emergency);
        return true;
      }
    } else unit.speed = 0;
    unit.model.root.position.set(unit.x, unit.y, unit.z);
    unit.model.root.rotation.y = unit.yaw;
    unit.model.update(this.time, emergency, travel);
    return true;
  }

  private reverseForPursuit(unit: PoliceUnit, dt: number, target: PoliceTarget,
    colliders: readonly WorldCollider[], traffic: readonly RoadVehicle[], emergency: boolean, wetness: number): boolean {
    const spec = POLICE_SPECS[unit.kind];
    if (!unit.reversal) {
      const report = this.lastSeen;
      const edge = this.net.edges[unit.lane.edgeIndex];
      if (!emergency || !report?.onRoad || report.onFoot || this.time - this.lastSeenAt > 2.8 ||
        unit.turn || unit.offRoad || this.time < (unit.containUntil ?? 0) ||
        edge.def.width < 7 || edge.def.isBridge || edge.def.class === 'highway' ||
        unit.s < 18 || unit.s > edge.totalLength - 18) return false;
      const gap = Math.hypot(report.x - unit.x, report.z - unit.z);
      const ahead = -(report.x - unit.x) * Math.sin(unit.yaw) - (report.z - unit.z) * Math.cos(unit.yaw);
      const alignment = Math.cos(report.yaw - unit.yaw);
      const pace = report.speed ?? 0;
      const intercept = ahead > 0 && gap <= 92 && alignment < -.82 && pace >= 4.5;
      if (!intercept && (edge.def.width < 9 || gap > 59 || ahead > -3 || pace > 3 && alignment > .72)) return false;
      const road = this.net.queryNearest(report.x, report.z, 12, report.y);
      if (!road || road.edge !== edge || road.isBridge) return false;
      const to: LaneRef = { ...unit.lane, dir: unit.lane.dir === 1 ? -1 : 1 };
      if (intercept) {
        const brakeTime = Math.max(0, unit.speed - 8) / (6.5 * (1 - wetness * .36));
        const approach = pace * (3.5 + brakeTime) + (unit.speed + 8) * .5 * brakeTime + 8;
        const opposite = lanePoint(this.net, to, road.s);
        if (this.time - this.lastSeenAt > .22 || Math.hypot(opposite.x - report.x, opposite.z - report.z) > 2 ||
          ahead < approach) return false;
        if (unit.speed > 8) {
          unit.reverseApproachUntil = this.time + .28;
          return false;
        }
      } else unit.reverseApproachUntil = this.lastSeenAt + 2.8;
      if (unit.speed > 8) return false;
      if (this.time < (unit.nextReversalPlan ?? 0)) return false;
      if (!this.takeLocalPlan()) return false;
      unit.nextReversalPlan = this.time + 0.55;
      if (intercept && !this.hasRoadUnitSight(unit, target, colliders, true,
        hasContinuousRoadSight(this.net, unit.lane, unit.s, unit, target, road))) return false;
      const start = { ...lanePoint(this.net, unit.lane, unit.s), x: unit.x, y: unit.y + 0.8, z: unit.z };
      const end = lanePoint(this.net, to, unit.s);
      const handle = Math.max(5.7, Math.hypot(end.x - start.x, end.z - start.z) * 1.10);
      const points = [[start, { ...start, x: start.x + start.tx * handle, z: start.z + start.tz * handle },
        { ...end, x: end.x - end.tx * handle, z: end.z - end.tz * handle }, end]] as const;
      const vehicles: RoadVehicle[] = [...traffic, {
        ...target, width: target.onFoot ? 0.68 : 2, length: target.onFoot ? 0.68 : 4.7,
      }];
      for (const other of this.units) {
        if (other !== unit) vehicles.push({ ...other, ...POLICE_SPECS[other.kind] });
      }
      let previous = start;
      let length = 0;
      for (let sample = 1; sample <= 12; sample++) {
        const pose = sampleTurnPath({ points }, sample / 12);
        const surface = this.net.queryNearest(pose.x, pose.z, 14, pose.y - .8);
        if (!surface || surface.edge !== edge || surface.isBridge || surface.dist > surface.halfWidth - spec.width / 2) return false;
        if (intercept) {
          const tangent = Math.abs(pose.tx * surface.tangentX + pose.tz * surface.tangentZ);
          const across = Math.abs(pose.tx * surface.tangentZ - pose.tz * surface.tangentX);
          if (surface.dist + (spec.width * tangent + spec.length * across) * .5 > surface.halfWidth) return false;
        }
        if (vehicles.some(vehicle => {
          if (Math.abs(vehicle.y - pose.y + 0.8) >= 2.5) return false;
          const dx = pose.x - vehicle.x, dz = pose.z - vehicle.z;
          const distance = Math.hypot(dx, dz);
          const closing = -vehicle.speed * (dx * Math.sin(vehicle.yaw) + dz * Math.cos(vehicle.yaw)) / Math.max(1, distance);
          return distance < 4.5 + Math.max(0, closing) * (intercept ? 3.1 : 1.3);
        })) return false;
        const yaw = Math.atan2(-pose.tx, -pose.tz);
        if (colliders.some(obstacle => (obstacle.minY ?? -Infinity) < pose.y - 0.8 + spec.height &&
          (obstacle.maxY ?? Infinity) > pose.y - 0.62 &&
          getVehicleCollision(pose.x, pose.z, yaw, spec.width * 0.5, spec.length * 0.5, obstacle))) return false;
        length += Math.hypot(pose.x - previous.x, pose.z - previous.z);
        previous = pose;
      }
      if (intercept && ahead < pace * (length / 4.1 + .75) + 8) return false;
      unit.reversal = { metres: 0, roadMetres: unit.s, path: { from: unit.lane, to, nodeId: '', points, length }, intercept };
      unit.reverseApproachUntil = undefined;
      unit.plannedTurn = null;
      unit.laneBias = 0;
      unit.passOffset = undefined;
    }
    const reversal = unit.reversal;
    unit.speed += clamp(4.1 - unit.speed, -9 * dt, spec.acceleration * dt);
    const travelled = Math.min(reversal.path.length - reversal.metres, unit.speed * dt);
    const nextMetres = reversal.metres + travelled;
    const pose = sampleTurnPath(reversal.path, nextMetres / reversal.path.length);
    if (this.roadPoseBlocked(unit, pose, colliders)) {
      this.waitForClearance(unit, emergency);
      return true;
    }
    reversal.metres = nextMetres;
    unit.blockedSince = undefined;
    unit.x = pose.x;
    unit.y = pose.y - 0.8;
    unit.z = pose.z;
    unit.yaw = Math.atan2(-pose.tx, -pose.tz);
    if (reversal.metres >= reversal.path.length) {
      unit.lane = reversal.path.to;
      unit.s = reversal.roadMetres;
      unit.reversal = undefined;
      if (reversal.intercept && emergency) {
        const gap = Math.hypot(target.x - unit.x, target.z - unit.z);
        unit.oncomingBlock = true;
        unit.containUntil = this.time + clamp(gap / Math.max(5, target.speed) + .85, 2.5, 5.2);
        unit.containSpeed = 0;
      }
    }
    unit.model.root.position.set(unit.x, unit.y, unit.z);
    unit.model.root.rotation.y = unit.yaw;
    unit.model.update(this.time, emergency, travelled);
    return true;
  }

  private officerGoal(stand: PursuitPoint, target: Sighting, side?: DoorSide): PursuitPoint {
    if (target.onFoot) return target;
    const lateral = (stand.x - target.x) * Math.cos(target.yaw) - (stand.z - target.z) * Math.sin(target.yaw);
    return carLocalPosition(target, (side ?? (lateral < 0 ? -1 : 1)) * 1.55, 0, -.43);
  }

  private updateOfficer(unit: PoliceUnit, target: Sighting | null, dt: number,
    colliders: readonly WorldCollider[], player: PoliceTarget): void {
    const canDeploy = !!target && this.wanted.level > 0 &&
      (target.onFoot || (Math.abs(target.speed ?? 0) <= 3 &&
        (target.onRoad === false || (unit.engagement && this.time < unit.engagement.until)))) &&
      !unit.turn && !unit.reversal && !unit.recovery &&
      Math.hypot(unit.x - target.x, unit.z - target.z) < 31 && Math.abs(unit.y - target.y) < 4 &&
      Math.abs(unit.speed) < 3.4 && this.time >= (unit.nextOfficerPlan ?? 0);
    if (!unit.officer && !canDeploy) return;

    const { width, length, height } = POLICE_SPECS[unit.kind];
    const accessObstacles: readonly WorldCollider[] = player.onFoot ? colliders : [...colliders, {
      x: player.x, z: player.z, yaw: player.yaw, halfWidth: 1, halfDepth: 2.35,
      minY: player.y, maxY: player.y + 1.4,
    }];
    const obstacles: WorldCollider[] = [...accessObstacles, {
      x: unit.x, z: unit.z, yaw: unit.yaw, halfWidth: width * .5, halfDepth: length * .5,
      minY: unit.y, maxY: unit.y + height,
    }];

    if (!unit.officer && canDeploy && target) {
      unit.nextOfficerPlan = this.time + .75;
      const first = unit.nextExitSide ?? -1;
      for (const side of [first, first === -1 ? 1 : -1] as const) {
        if (!doorSweepClear(unit, side, accessObstacles)) continue;
        const { x, z } = carLocalPosition(unit, side * (width * .5 + .62), 0, -length * .12);
        const y = canStandAt(x, z, unit.y, obstacles);
        if (y === null) continue;
        const stand = { x, y, z };
        const needsRoute = Math.hypot(x - target.x, z - target.z) > 1.85;
        if (needsRoute && !this.takeLocalPlan()) {
          unit.nextExitSide = side;
          unit.nextOfficerPlan = this.time + .12;
          break;
        }
        const route = needsRoute ? findPursuitRoute(stand, this.officerGoal(stand, target), obstacles) : [];
        if (needsRoute && !route.length) continue;
        const model = createPersonModel(unit.kind);
        this.group.add(model.root);
        unit.speed = 0;
        unit.nextExitSide = undefined;
        unit.officer = { model, pose: { ...stand, yaw: unit.yaw, speed: 0 }, route, stand,
          exitSide: side, deployedAt: this.time + .84, nextPlan: this.time + 1.24 };
        break;
      }
    }
    const officer = unit.officer;
    if (!officer) return;
    const { pose, model } = officer;
    if (officer.boardUntil !== undefined && this.time >= officer.boardUntil) {
      this.removeOfficer(unit);
      unit.nextOfficerPlan = this.time + .5;
      return;
    }
    const animationEnd = officer.boardUntil ?? officer.deployedAt;
    if (this.time < animationEnd) {
      const frame = vehicleAccessFrame(1 - (animationEnd - this.time) / .84,
        officer.boardUntil === undefined ? 'exit' : 'enter');
      unit.model.setDoor(officer.exitSide, frame.door);
      const seat = carLocalPosition(unit, officer.exitSide * .42, .36, -length * .12);
      model.root.visible = frame.boarding < .85;
      model.updateAccess({ x: THREE.MathUtils.lerp(pose.x, seat.x, frame.boarding),
        y: THREE.MathUtils.lerp(pose.y, seat.y, frame.boarding),
        z: THREE.MathUtils.lerp(pose.z, seat.z, frame.boarding),
        yaw: unit.yaw + officer.exitSide * Math.PI * .5, speed: 0 }, frame.boarding, frame.door);
      return;
    }
    unit.model.setDoor(officer.exitSide, 0);
    model.root.visible = true;
    const toTarget = target ? Math.hypot(pose.x - target.x, pose.z - target.z) : Infinity;
    const sprint = officerSprintPace[unit.kind];
    if (!officer.returning && (!target || !this.wanted.level || toTarget > 48 ||
      (!target.onFoot && Math.abs(target.speed ?? 0) > sprint + 1 && toTarget > 7))) {
      officer.returning = true;
      officer.nextPlan = this.time;
      officer.route = [];
    }
    const returning = officer.returning;
    const toStand = Math.hypot(pose.x - officer.stand.x, pose.z - officer.stand.z);
    if (returning && toStand < .48 && doorSweepClear(unit, officer.exitSide, accessObstacles)) {
      officer.boardUntil = this.time + .84;
      return;
    }
    if (this.time >= (officer.nextPlan ?? 0) && this.takeLocalPlan()) {
      const goal = returning ? officer.stand : target && toTarget > 1.65
        ? this.officerGoal(pose, target, officer.nextTargetSide) : null;
      officer.route = goal ? findPursuitRoute(pose, goal, obstacles) : [];
      if (!returning && goal && target && !target.onFoot) {
        const lateral = (goal.x - target.x) * Math.cos(target.yaw) - (goal.z - target.z) * Math.sin(target.yaw);
        officer.nextTargetSide = officer.route.length ? undefined : lateral < 0 ? 1 : -1;
      }
      officer.nextPlan = this.time + .85;
    }
    while (officer.route?.length && Math.hypot(pose.x - officer.route[0].x, pose.z - officer.route[0].z)
      < (officer.route.length === 1 ? .25 : .72)) officer.route.shift();
    const next = officer.route?.[0];
    const heading = next ? Math.atan2(pose.x - next.x, pose.z - next.z) : pose.yaw;
    const travelled = stepWalking(pose, { forward: next && (returning || toTarget > 1.65) ? 1 : 0,
      sideways: 0, sprint: (returning ? toStand : toTarget) > 6 }, heading, dt, obstacles, sprint);
    model.update(pose, travelled, dt);
  }

  private recordSighting(target: Sighting): void {
    const { x, y, z, yaw, onFoot, onRoad, speed } = target;
    this.lastSeen = { x, y, z, yaw, onFoot, onRoad, speed };
    this.lastSeenAt = this.time;
  }

  private assignIntercept(player: PoliceTarget): void {
    if (!this.seesPlayer || !player.onRoad || player.onFoot || player.speedKmh < 16) return;
    const road = this.net.queryNearest(player.x, player.z, 14, player.y);
    if (!road || road.isBridge) return;
    const motorway = road.edge.def.class === 'highway';
    const responder = this.activeIncident?.responder;
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    const forwardGap = (unit: PoliceUnit) => (unit.x - player.x) * fx + (unit.z - player.z) * fz;
    const aligned = (unit: PoliceUnit) => -Math.sin(unit.yaw) * fx - Math.cos(unit.yaw) * fz > 0.7;
    const onSameRoad = (unit: PoliceUnit) => unit.id !== responder && !unit.turn && !unit.offRoad && !unit.reversal && !unit.officer &&
      this.net.edges[unit.lane.edgeIndex] === road.edge && Math.abs(unit.y - player.y) < 3 && aligned(unit);
    const trailing = this.units.some(unit => onSameRoad(unit) && forwardGap(unit) > -58 && forwardGap(unit) < -6);
    if (!trailing) return;
    let interceptor: PoliceUnit | undefined;
    let nearest = Infinity;
    for (const unit of this.units) {
      if (unit.kind === 'patrol' || unit.oncomingBlock || !onSameRoad(unit)) continue;
      const gap = forwardGap(unit);
      const lateral = Math.abs((unit.x - player.x) * fz - (unit.z - player.z) * fx);
      const edge = this.net.edges[unit.lane.edgeIndex];
      const junctionDistance = unit.lane.dir === 1 ? edge.totalLength - unit.s : unit.s;
      if (gap < 17 || gap > 52 || gap >= nearest || lateral > 2.3 || junctionDistance < 32) continue;
      interceptor = unit;
      nearest = gap;
    }
    if (interceptor) {
      interceptor.containUntil = this.time + (motorway ? 3.4 : 2.4);
      interceptor.containSpeed = motorway ? Math.max(11, player.speed - 6) : 0;
    }
  }

  private assignRam(player: PoliceTarget): void {
    const contactCeiling = this.wanted.level >= 3 ? 37 : 28;
    const road = this.seesPlayer && player.onRoad && !player.onFoot && player.speed >= 5 && player.speed <= contactCeiling
      ? this.net.queryNearest(player.x, player.z, 12, player.y) : null;
    if (!road || road.isBridge || this.units.some(unit => this.time < (unit.ramUntil ?? 0))) return;
    const responder = this.activeIncident?.responder;
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    for (const unit of this.units) {
      if (unit.id === responder || unit.turn || unit.reversal || unit.recovery || unit.officer || unit.offRoad ||
        this.time < (unit.containUntil ?? 0) || this.time < (unit.nextRam ?? 0) ||
        road.edge !== this.net.edges[unit.lane.edgeIndex] || Math.abs(unit.y - player.y) > 2.1) continue;
      const along = (player.x - unit.x) * fx + (player.z - unit.z) * fz;
      const across = Math.abs((player.x - unit.x) * fz - (player.z - unit.z) * fx);
      const aligned = -Math.sin(unit.yaw) * fx - Math.cos(unit.yaw) * fz;
      const junction = unit.lane.dir === 1 ? road.edge.totalLength - unit.s : unit.s;
      if (along < 5.3 || along > 15 || across > 2.8 || aligned < 0.94 || junction < 39 || unit.speed < player.speed - 2) continue;
      unit.ramUntil = this.time + 4.8;
      unit.ramStage = 'align';
      unit.ramSide = undefined;
      unit.nextRam = this.time + 9;
      return;
    }
  }

  private setSearchArea(area: PoliceSearchArea | null): void {
    if (area === this.searchArea) return;
    this.searchArea = area;
    this.searchJunctions = area && this.lastSeen ? policeSearchJunctions(this.net, area, this.lastSeen.y) : [];
    for (const unit of this.units) {
      unit.searchIndex = null;
      if (!unit.turn) unit.plannedTurn = null;
    }
  }

  getSearchArea(): Readonly<PoliceSearchArea> | null {
    return this.searchArea;
  }

  private removeOfficer(unit: PoliceUnit): void {
    if (!unit.officer) return;
    unit.model.setDoor(unit.officer.exitSide, 0);
    this.group.remove(unit.officer.model.root);
    unit.officer.model.dispose();
    unit.officer = undefined;
  }

  private remove(index: number): void {
    const [unit] = this.units.splice(index, 1);
    this.rules.releaseAll(unit.id);
    this.removeOfficer(unit);
    this.group.remove(unit.model.root);
    const pool=this.modelPool.get(unit.kind) ?? [];
    if (pool.length<3) {
      pool.push(unit.model);
      this.modelPool.set(unit.kind,pool);
    } else unit.model.dispose();
  }

  updateFrame(frameSeconds: number, player: PoliceTarget, colliders: readonly WorldCollider[], wetness: number,
    traffic: readonly RoadVehicle[] = []): boolean {
    const seconds = gameplayFrameSeconds(frameSeconds);
    if (seconds <= .05) return this.update(seconds, player, colliders, wetness, traffic);
    const step = seconds * .5;
    return this.update(step, player, colliders, wetness, traffic) ||
      this.update(step, player, colliders, wetness, traffic, true);
  }

  update(dt: number, player: PoliceTarget, colliders: readonly WorldCollider[], wetness: number,
    traffic: readonly RoadVehicle[] = [], reusePlanBudget = false): boolean {
    this.time += dt;
    if (!reusePlanBudget) {
      this.roadPlansLeft = 2;
      this.localPlansLeft = 1;
    }
    const level = this.wanted.level;
    const destination = level > 0 ? this.lastSeen : null;
    const phaseBefore = this.wanted.status().phase;
    const followingRoadLead = level > 0 && this.time < this.roadLeadUntil;
    const emergency = phaseBefore === 'pursuit' || phaseBefore === 'search' && followingRoadLead;
    const previousIncident = this.incident;
    if (previousIncident && this.time - previousIncident.reportedAt > (previousIncident.arrival === undefined ? 60 : previousIncident.arrival + 15)) {
      this.incident = null;
    }
    const incident = this.activeIncident;
    for (let i = this.units.length - 1; i >= 0; i--) {
      const unit = this.units[i];
      if (Math.hypot(unit.x - player.x, unit.z - player.z) > 550 &&
        (!destination || Math.hypot(unit.x - destination.x, unit.z - destination.z) > 550) &&
        unit.id !== incident?.responder) this.remove(i);
    }
    const areaType=getRegionAt(player.x,player.z).category;
    const ambient=areaType==='city'||areaType==='harbour'?6:areaType==='town'||areaType==='resort'?4:3;
    const dispatched = incident && this.dispatchCrash(incident, player, colliders, traffic);
    if (!dispatched && this.time>=this.nextDispatch) {
      this.nextDispatch=this.time+(level?1.4:1.8);
      const count=Math.max(ambient,responseByLevel[level]);
      const needsPatrol = !level && !incident && this.needsForwardPatrol(player);
      if (this.units.length>count && !followingRoadLead) {
        const far=this.units.findIndex(unit=>Math.hypot(unit.x-player.x,unit.z-player.z)>310 &&
          unit.id!==incident?.responder);
        if (far>=0) this.remove(far);
      }
      if (followingRoadLead && this.units.length >= count && this.time >= this.nextBackup && this.predicted?.intercept) {
        const behind = (unit: PoliceUnit) =>
          (unit.x-player.x) * -Math.sin(player.yaw) + (unit.z-player.z) * -Math.cos(player.yaw);
        const distance = (unit: PoliceUnit) => Math.hypot(unit.x-player.x, unit.z-player.z);
        const closeSupport = this.units.some(unit => !unit.officer && distance(unit) < 150 && behind(unit) > -110);
        const tail = this.units.findIndex(unit => !unit.officer && unit.id !== incident?.responder &&
          distance(unit) > 350 && behind(unit) < -285);
        if (!closeSupport && (tail >= 0 || this.units.length === count)) {
          const aim = lanePoint(this.net, this.predicted.intercept, this.predicted.intercept.s);
          const backup = this.spawn('interceptor', {x:aim.x, y:aim.y-.8, z:aim.z, yaw:Math.atan2(-aim.tx,-aim.tz)},
            traffic, player, true, false, colliders);
          if (backup && tail >= 0) this.remove(tail);
          this.nextBackup = this.time + 8;
        }
      }
      if (this.units.length<count) {
        const kind: PoliceKind=level>0 && this.units.length%3!==0 ? 'interceptor'
          : this.units.length%5===4 ? 'response' : 'patrol';
        this.spawn(kind,destination ?? player,traffic,player,level>0,false,colliders,
          needsPatrol ? 'prefer' : undefined);
      } else if (needsPatrol) {
        const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
        const behind = this.units.findIndex(unit => !unit.officer &&
          (unit.x - player.x) * fx + (unit.z - player.z) * fz < -210);
        if (behind >= 0 && this.spawn('patrol', player, traffic, player, false, false, colliders, 'require')) {
          this.remove(behind);
        }
      }
    }
    let distance = Infinity;
    let officerClose = false;
    const checkSight = this.time >= this.nextSightCheck;
    if (checkSight) {
      this.nextSightCheck = this.time + 0.15;
      this.seesPlayer = false;
    }
    const roadTarget = checkSight && level > 0 && player.onRoad && !player.onFoot
      ? this.net.queryNearest(player.x, player.z, 18, player.y) : null;
    for (const unit of this.units) {
      const extended = !!roadTarget && !unit.turn && !unit.offRoad && !unit.reversal &&
        hasContinuousRoadSight(this.net, unit.lane, unit.s, unit, player, roadTarget);
      if (!unit.officer && checkSight && this.hasRoadUnitSight(unit, player, colliders, level > 0, extended)) {
        this.seesPlayer = true;
        this.recordSighting(player);
        const gap = Math.hypot(unit.x - player.x, unit.z - player.z);
        if (level && !(incident?.arrival === undefined && incident?.responder === unit.id) &&
          !unit.turn && !unit.reversal && player.onRoad && !player.onFoot &&
          player.speedKmh <= 10 && gap < 31 && Math.abs(unit.y - player.y) < 2.5) {
          unit.engagement = { x: player.x, z: player.z, until: this.time + 1.6 };
        } else unit.engagement = undefined;
      }
    }
    if (checkSight) {
      if (level > 0 && this.seesPlayer) {
        this.predicted = predictPoliceRoute(this.net, player);
        this.roadLeadUntil = this.predicted?.intercept && player.speed > 12
          ? this.time + Math.min(11, 6 + level) : -Infinity;
      } else if (!level || this.time >= this.roadLeadUntil) this.predicted = null;
      if (level>=2) {
        this.assignIntercept(player);
        this.assignRam(player);
      }
    }
    const startUnit = this.roadUnitCursor++ % Math.max(1, this.units.length);
    for (let index = 0; index < this.units.length; index++) {
      const unit = this.units[(startUnit + index) % this.units.length];
      const attending = incident?.responder === unit.id ? incident : null;
      const chasing = emergency && !attending;
      const urgent = chasing || attending !== null;
      const oldX = unit.x, oldZ = unit.z;
      const obstacles = this.unitColliders(unit, player, colliders);
      if (unit.officer) unit.model.update(this.time,urgent,0);
      else if (!this.backUp(unit,dt,obstacles,urgent) &&
        !this.reverseForPursuit(unit,dt,player,obstacles,traffic,chasing,wetness) &&
        !this.moveAcrossTerrain(unit,dt,obstacles,chasing,wetness)) this.move(unit,dt,player,traffic,wetness,urgent,obstacles);
      // Capture the actual movement accepted by collision detection, including merging and reversing.
      unit.velocityX = dt > 0 ? (unit.x - oldX) / dt : 0;
      unit.velocityZ = dt > 0 ? (unit.z - oldZ) / dt : 0;
      if (attending) this.arriveAtCrash(attending, unit, obstacles);
      distance = Math.min(distance, Math.hypot(unit.x - player.x, unit.z - player.z));
    }
    for (const unit of this.units) {
      this.updateOfficer(unit, incident?.responder === unit.id ? null : this.lastSeen, dt, this.unitColliders(unit, player, colliders), player);
      if (unit.officer && (this.time < unit.officer.deployedAt || unit.officer.boardUntil !== undefined)) continue;
      const pose = unit.officer?.pose;
      if (!pose) continue;
      const close = Math.abs(pose.y - player.y) < 1.25 && Math.hypot(pose.x - player.x, pose.z - player.z) < 2.05;
      if ((checkSight || close) && hasPoliceSight({ ...pose, onFoot: true }, player, colliders, true)) {
        this.seesPlayer = true;
        officerClose ||= close && !unit.officer?.returning;
        this.recordSighting(player);
      }
    }
    const road = this.seesPlayer ? this.net.queryNearest(player.x, player.z, 32) : null;
    const reckless = !!road && player.onRoad && player.speedKmh > road.edge.def.speedLimit + 30;
    const anchor = this.lastSeen;
    const area = this.searchArea ?? (anchor && level > 0 ? makePoliceSearchArea(anchor, level) : null);
    const outsideSearch = !!area && Math.hypot(player.x - area.x, player.z - area.z) > area.radius;
    const release = this.wanted.update(dt, this.seesPlayer, officerClose, player.speedKmh, reckless, outsideSearch, followingRoadLead);
    const phase = this.wanted.status().phase;
    this.setSearchArea(phase === 'search' ? area : null);
    this.nearestSiren=phase==='pursuit' || phase==='search' && followingRoadLead ? distance : Infinity;
    if (incident?.responder!==undefined) {
      const responder=this.units.find(unit=>unit.id===incident.responder);
      if (responder) this.nearestSiren=Math.min(this.nearestSiren,Math.hypot(responder.x-player.x,responder.z-player.z));
    }
    return release;
  }

  appendOfficerPoses(out: WalkPose[]): void {
    for (const { officer } of this.units) {
      if (officer && this.time >= officer.deployedAt && officer.boardUntil === undefined) out.push(officer.pose);
    }
  }

  appendRoadVehicles(out: PoliceRoadVehicle[]): void {
    const phase = this.wanted.status().phase;
    const emergency = phase === 'pursuit' || phase === 'search' && this.time < this.roadLeadUntil;
    const responder = this.activeIncident?.responder;
    for (const unit of this.units) {
      const { x, y, z, yaw, speed, lane, s } = unit;
      const { width, length } = POLICE_SPECS[unit.kind];
      out.push({ x, y, z, yaw, speed, lane, s, width, length, turning: !!unit.turn || !!unit.offRoad || !!unit.reversal, emergency:emergency || unit.id===responder });
    }
  }

  reportImpact(type: WorldCollider['kind'], speed: number, player: VehicleState): void {
    const incident=this.incident;
    const newScene=!incident || Math.hypot(player.x-incident.scene.x,player.z-incident.scene.z)>60;
    if (newScene && speed>= (type==='civilian'?6:type==='police'?4:8)) {
      const {x,y,z,yaw,onRoad}=player;
      this.incident={scene:{x,y,z,yaw,onRoad,speed:0},reportedAt:this.time,
        attempted:new Set(),bestDistance:Infinity,lastProgress:this.time};
      this.lastResponse=null;
      this.nextIncidentDispatch=this.time;
      this.nextDispatch=Math.min(this.nextDispatch,this.time);
    }
    if ((type === 'civilian' && speed >= 6) || (type === 'police' && speed >= 4)) {
      if (this.wanted.report(type === 'police' ? 'police collision' : 'traffic collision')) {
        this.recordSighting(player);
        this.setSearchArea(null);
      }
    }
  }

  reportVehicleTheft(player: VehicleState): void {
    if (this.wanted.report('vehicle theft')) {
      this.recordSighting(player);
      this.setSearchArea(null);
    }
  }

  finishContact(unitId: number): void {
    const cruiser=this.units.find(unit=>unit.id===unitId);
    if (cruiser) cruiser.ramUntil=undefined;
  }

  appendColliders(player: Pick<PoliceTarget, 'x' | 'z'>, out: WorldCollider[]): void {
    for (const unit of this.units) {
      if (Math.hypot(unit.x - player.x, unit.z - player.z) > 22) continue;
      const spec = POLICE_SPECS[unit.kind];
      const policeRam = this.wanted.level >= 2 && this.wanted.status().phase === 'pursuit' &&
        this.time < (unit.ramUntil ?? 0) && unit.ramStage === 'touch' && !unit.offRoad && !unit.turn && !unit.reversal
        ? { pit:true, unitId:unit.id } : undefined;
      out.push({ x: unit.x, z: unit.z, yaw: unit.yaw, kind: 'police',
        halfWidth: spec.width / 2, halfDepth: spec.length / 2, minY: unit.y, maxY: unit.y + spec.height, policeRam,
        velocityX: unit.velocityX, velocityZ: unit.velocityZ });
    }
  }

  reset(): void {
    this.wanted.reset();
    this.lastSeen = null;
    this.lastSeenAt = this.roadLeadUntil = -Infinity;
    this.nextBackup = this.time;
    this.roadUnitCursor = 0;
    this.setSearchArea(null);
    this.seesPlayer = false;
    this.nearestSiren = Infinity;
    while (this.units.length) this.remove(this.units.length - 1);
    this.nextDispatch=this.time;
    this.incident=null;
    this.lastResponse=null;
    this.predicted=null;
  }

  dispose(): void {
    this.reset();
    for (const models of this.modelPool.values()) for (const model of models) model.dispose();
    this.modelPool.clear();
  }
}
