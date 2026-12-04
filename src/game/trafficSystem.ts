import * as THREE from 'three';
import { BMW_PAINT, chooseFleetModel, DEFAULT_FLEET_WEIGHTS, trafficTarget, TRAFFIC_CAPACITY, VIRTUAL_CAPACITY, type FleetWeights, type FleetModel } from './trafficPopulation';
import { getRegionAt } from './terrain';
import { getCityDistrictAt } from './worldData';
import { clamp } from './geoMath';
import { getRoadNetwork, type RoadNetworkData } from './roadNetwork';
import { getRoadCorridorProfile } from './roadCorridor';
import { endNode, laneCount, laneOffset, lanePoint, makeTurnPath, outgoingLanes, sampleTurnPath,
  type LanePoint, type LaneRef, type TurnPath } from './laneGraph';
import { TrafficRules, followingSpeed, safeApproachSpeed, isEligibleThroughTrafficRoad, speedBehindVehicle,
  speedForUpcomingBends, type PoliceRoadVehicle, type RoadVehicle } from './trafficRules';
import type { StreetCrosswalk } from './crosswalks';
import { RoadRoutePlanner } from './routePlanner';
import { TrafficModels, TRAFFIC_VEHICLE_SPECS, type TrafficVehicleKind } from './trafficModels';
import type { BoardableTrafficKind } from './vehicleStyles';
import type { WorldCollider } from './collisions';
import type { QualityPreset } from './chunkStreamer';

const CELL = 200;
const STREET_PAINT = [0xb6bec1, 0xe1ded2, 0x4c5355, 0x223b50, 0x5f6f65, 0x783438, 0x9a8268, 0x285354];
type DriverStyle = 'cautious' | 'normal' | 'assertive';
interface TrafficAgent {
  id: number;
  ref: LaneRef;
  s: number;
  speed: number;
  cruise: number;
  visualLane: number;
  laneCooldown: number;
  turn: TurnPath | null;
  turnDistance: number;
  plannedExit: LaneRef | null;
  x: number; y: number; z: number; yaw: number;
  kind: TrafficVehicleKind;
  model: FleetModel;
  nextStep: number;
  lastStep: number;
  plannedTurn: TurnPath | null;
  driverStyle: DriverStyle;
  destinationNode: string;
  length: number; width: number; height: number;
  color: THREE.Color;
  braking: boolean;
  indicating: -1 | 0 | 1;
  indicatorTimer: number;
  yieldOffset: number;
  pitch: number;
  steer: number;
  roll: number;
  bendLimit?: number;
  nextBendCheck?: number;
}

export interface BoardableTrafficVehicle {
  id: number;
  kind: BoardableTrafficKind;
  model?: FleetModel;
  x: number; y: number; z: number; yaw: number;
  paint: THREE.Color;
}

function isBoardable(agent: TrafficAgent): agent is TrafficAgent & { kind: BoardableTrafficKind } {
  return agent.kind !== 'bus' && agent.model !== 'truck' && agent.speed <= 0.72 && !agent.turn;
}

function groundHeight(agent: TrafficAgent): number {
  return agent.y - 0.8 - (agent.height - 1.5) * 0.35;
}

/** Drivers use road-derived lanes, timed signals, reserved junction paths and local following behaviour. */
export class TrafficSystem {
  readonly group = new THREE.Group();
  private net: RoadNetworkData = getRoadNetwork();
  private routes = new RoadRoutePlanner(this.net);
  private agents: TrafficAgent[] = [];
  private nextTrafficId = 1;
  private boardingIndex = -1;
  private readonly models = new TrafficModels(TRAFFIC_CAPACITY + VIRTUAL_CAPACITY);
  private readonly signalHousingGeometry = new THREE.BoxGeometry(1, 1, 1);
  private signalPoleMat = new THREE.MeshStandardMaterial({ color: 0x343f43, roughness: 0.8 });
  private signalLensMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  private signalPoles: THREE.InstancedMesh;
  private signalHousings: THREE.InstancedMesh;
  private signalLensGeometry = new THREE.CylinderGeometry(0.11, 0.11, 0.045, 12).rotateX(Math.PI / 2);
  private signalColors = [new THREE.Color(0xc72b20), new THREE.Color(0xe7a628), new THREE.Color(0x36bb60)];
  private signalOffColor = new THREE.Color(0x171b1d);
  private nextSignalUpdate = 0;
  private signalLenses: THREE.InstancedMesh;
  private signalApproaches: { nodeId: string; ref: LaneRef }[] = [];
  private dummy = new THREE.Object3D();
  private desiredCount = 0;
  private activeCount = 0;
  private quality: QualityPreset;
  private nearbySegments: number[] = [];
  private localSegments: number[] = [];
  private streetSegments: number[] = [];
  private readonly streetsEnteringFocus = new Map<number, { dir: 1 | -1; destination: string }>();
  private streetPopulation = 0;
  private streetRefreshKey = '';
  private arrivalsOnFocus = 0;
  private searchX = Infinity;
  private searchZ = Infinity;
  private rngState = 20261121;
  private simTime = 0;
  private readonly segmentCells = new Map<string,number[]>();
  private readonly roadAgents = new Map<number,TrafficAgent[]>();
  private readonly nodeAgents = new Map<string,TrafficAgent[]>();
  private readonly nodeComponent = new Map<string,string[]>();
  private readonly exits = new Map<string,LaneRef[]>();
  private readonly routesByDestination = new Map<string,LaneRef | null>();
  private readonly pool: TrafficAgent[] = [];
  private readonly cullPoint = new THREE.Vector3();
  private readonly spawnSphere = new THREE.Sphere(this.cullPoint,5);
  private readonly renderBefore = new WeakMap<TrafficAgent,{ x:number; y:number; z:number; yaw:number; span:number }>();
  private focusX=0;
  private focusZ=0;
  private focusRoad=-1;
  private laneMetres=0;
  private nextSpawn=0;
  private spawnFailures=0;
  private trafficSpawned=0;
  private passengerSpawned=0;
  private bmwSpawned=0;
  private frameTime=.016;
  private budget=1;
  private moving=0;
  private virtual=0;
  private rendered=0;
  private readonly fleetWeights: Readonly<FleetWeights>;

  get diagnostics() {
    return { active:this.activeCount-this.virtual, moving:this.moving, virtual:this.virtual,
      rendered:this.rendered,target:this.desiredCount, failures:this.spawnFailures, spawned:this.trafficSpawned,
      street:this.streetPopulation, approachingStreet:this.arrivalsOnFocus,
      bmwShare:this.passengerSpawned ? this.bmwSpawned/this.passengerSpawned : 0 };
  }


  constructor(quality: QualityPreset, private readonly rules = new TrafficRules(getRoadNetwork()),
    fleetWeights: Partial<FleetWeights> = {}) {
    this.quality = quality;
    this.fleetWeights={...DEFAULT_FLEET_WEIGHTS,...fleetWeights};
    for (const [index,seg] of this.net.segments.entries()) {
      if (!isEligibleThroughTrafficRoad(seg.edge.def) || seg.edge.totalLength<45) continue;
      const key=this.cellKey((seg.ax+seg.bx)/2,(seg.az+seg.bz)/2);
      const cell=this.segmentCells.get(key);
      if (cell) cell.push(index);
      else this.segmentCells.set(key,[index]);
    }
    const links = new Map<string,string[]>();
    for (const {def} of this.net.edges) {
      if (!isEligibleThroughTrafficRoad(def)) continue;
      for (const [a,b] of [[def.from,def.to],[def.to,def.from]]) {
        if (!links.has(a)) links.set(a,[]);
        links.get(a)!.push(b);
      }
    }
    for (const node of links.keys()) {
      if (this.nodeComponent.has(node)) continue;
      const component=[node];
      this.nodeComponent.set(node,component);
      for (let i=0;i<component.length;i++) for (const next of links.get(component[i]) ?? []) {
        if (this.nodeComponent.has(next)) continue;
        this.nodeComponent.set(next,component);
        component.push(next);
      }
    }
    this.group.add(this.models.group);
    this.group.name = 'Live traffic with lane following and signal control';
    // Static signal mast positions and mutable signal heads, shared across all junctions.
    for (const id of this.rules.signalIds) {
      for (let i = 0; i < this.net.edges.length; i++) {
        const edge = this.net.edges[i];
        if (edge.def.from === id) this.signalApproaches.push({ nodeId: id, ref: { edgeIndex: i, dir: -1, lane: 0 } });
        else if (edge.def.to === id) this.signalApproaches.push({ nodeId: id, ref: { edgeIndex: i, dir: 1, lane: 0 } });
      }
    }
    this.signalPoles = new THREE.InstancedMesh(this.signalHousingGeometry, this.signalPoleMat, this.signalApproaches.length);
    this.signalHousings = new THREE.InstancedMesh(this.signalHousingGeometry, this.signalPoleMat, this.signalApproaches.length);
    this.signalLenses = new THREE.InstancedMesh(this.signalLensGeometry, this.signalLensMat, this.signalApproaches.length * 3);
    for (let i = 0; i < this.signalApproaches.length; i++) {
      const item = this.signalApproaches[i];
      const edge = this.net.edges[item.ref.edgeIndex];
      const s = item.ref.dir === 1 ? Math.max(0, edge.totalLength - 26) : Math.min(edge.totalLength, 26);
      const p = this.net.sampleAt(edge, s);
      // Poles sit outside the paved carriageway, on the approaching driver's right.
      const off = item.ref.dir * (edge.def.width * 0.5 + 1.7);
      const x = p.x + p.rx * off, z = p.z + p.rz * off;
      this.placeInstance(this.signalPoles, i, x, p.y + 2.4, z, 0, 0.18, 4.8, 0.18);
      const forwardX = p.tx * item.ref.dir;
      const forwardZ = p.tz * item.ref.dir;
      const yaw = Math.atan2(-forwardX, -forwardZ);
      this.placeInstance(this.signalHousings, i, x, p.y + 5, z, yaw, 0.34, 0.78, 0.28);
      for (let lens = 0; lens < 3; lens++) {
        this.placeInstance(this.signalLenses, i * 3 + lens, x - forwardX * 0.15,
          p.y + 5.23 - 0.23 * lens, z - forwardZ * 0.15, yaw, 1, 1, 1);
      }
    }
    for (const mesh of [this.signalPoles, this.signalHousings, this.signalLenses]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    this.updateSignalLenses();
    this.setQuality(quality);
  }

  private random(): number {
    this.rngState = (1664525 * this.rngState + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }
  private placeInstance(mesh: THREE.InstancedMesh, index: number, x: number, y: number, z: number,
    yaw: number, w: number, h: number, length: number): void {
    this.dummy.position.set(x,y,z);
    this.dummy.rotation.set(0,yaw,0);
    this.dummy.scale.set(w,h,length);
    this.dummy.updateMatrix();
    mesh.setMatrixAt(index, this.dummy.matrix);
  }
  setQuality(q: QualityPreset): void {
    this.quality = q;
  }

  private cellKey(x: number,z: number): string {
    return Math.floor(x/CELL)+':'+Math.floor(z/CELL);
  }

  private refreshCandidates(x: number,z: number): void {
    if (Math.hypot(x-this.searchX,z-this.searchZ)<85) return;
    this.searchX=x;
    this.searchZ=z;
    this.nearbySegments.length=0;
    this.laneMetres=0;
    this.localSegments.length=0;
    for (let ix=Math.floor((x-1450)/CELL);ix<=Math.floor((x+1450)/CELL);ix++) {
      for (let iz=Math.floor((z-1450)/CELL);iz<=Math.floor((z+1450)/CELL);iz++) {
        for (const index of this.segmentCells.get(ix+':'+iz) ?? []) {
          const seg=this.net.segments[index];
          const d=Math.hypot((seg.ax+seg.bx)*.5-x,(seg.az+seg.bz)*.5-z);
          if (d>1450) continue;
          this.nearbySegments.push(index);
          if (d<590) this.localSegments.push(index);
          this.laneMetres+=Math.hypot(seg.ax-seg.bx,seg.az-seg.bz)*2*laneCount(seg.edge);
        }
      }
    }
  }

  private refreshStreet(yaw: number, s: number): void {
    const edge = this.net.edges[this.focusRoad];
    if (!edge || !isEligibleThroughTrafficRoad(edge.def) || edge.def.class === 'highway') {
      this.streetSegments.length = 0;
      this.streetsEnteringFocus.clear();
      this.streetRefreshKey = '';
      return;
    }
    const p = this.net.sampleAt(edge, s);
    const forward = p.tx * -Math.sin(yaw) + p.tz * -Math.cos(yaw);
    const direction = forward >= 0 ? 1 : -1;
    const key = this.focusRoad + ':' + direction + ':' + this.searchX + ':' + this.searchZ;
    if (key === this.streetRefreshKey) return;
    this.streetRefreshKey = key;
    this.streetSegments.length = 0;
    this.streetsEnteringFocus.clear();
    const entrance = endNode(edge, direction);
    for (const index of this.localSegments) {
      const segment = this.net.segments[index];
      if (segment.edgeIndex === this.focusRoad) {
        this.streetSegments.push(index);
        continue;
      }
      const { from, to } = segment.edge.def;
      if (from !== entrance && to !== entrance) continue;
      const dir = to === entrance ? 1 : -1;
      const ref: LaneRef = { edgeIndex: segment.edgeIndex, dir, lane: 0 };
      const turn = this.legalExits(ref).find(lane => lane.edgeIndex === this.focusRoad);
      if (!turn) continue;
      this.streetsEnteringFocus.set(segment.edgeIndex, { dir, destination: endNode(edge, turn.dir) });
      this.streetSegments.push(index);
    }
  }

  private legalExits(ref: LaneRef): LaneRef[] {
    const key=ref.edgeIndex+':'+ref.dir+':'+ref.lane;
    let exits=this.exits.get(key);
    if (exits) return exits;
    exits=outgoingLanes(this.net,ref).filter(next=>isEligibleThroughTrafficRoad(this.net.edges[next.edgeIndex].def));
    this.exits.set(key,exits);
    return exits;
  }

  private destination(ref: LaneRef): string {
    const edge=this.net.edges[ref.edgeIndex], start=endNode(edge,ref.dir);
    const near=this.net.nodes[start];
    const component=this.nodeComponent.get(start) ?? [start];
    let best=start,bestScore=-Infinity;
    for (let i=0;i<28;i++) {
      const node=component[Math.floor(this.random()*component.length)];
      const p=this.net.nodes[node];
      if (!p || !near || node===start) continue;
      const distance=Math.hypot(p.x-near.x,p.z-near.z);
      const score=this.random()-.0006*Math.abs(distance-1150);
      if (distance>180 && distance<4500 && score>bestScore) {bestScore=score;best=node;}
    }
    return best;
  }

  private makeAgent(playerX: number, playerZ: number, yaw: number, frustum?: THREE.Frustum,
    blocked?: (x:number,y:number,z:number) => boolean,
    occluded?: (x:number,y:number,z:number) => boolean,cameraCut=false,fillLocal=false,fillStreet=false): TrafficAgent | null {
    if (!this.nearbySegments.length) return null;
    let selected: { ref: LaneRef; s: number; p: LanePoint; destination?: string } | undefined;
    let best=-Infinity;
    let occlusionChecks=0;
    const openingLane=cameraCut ? this.nearbySegments.filter(i=>this.net.segments[i].edgeIndex===this.focusRoad) : [];
    const fx=-Math.sin(yaw),fz=-Math.cos(yaw);
    const segments=fillLocal ? this.localSegments : this.nearbySegments;
    if (!segments.length) return null;
    for (let attempt=0;attempt<32;attempt++) {
      const streetAttempt=fillStreet && attempt<20 && this.streetSegments.length>0;
      const source=streetAttempt ? this.streetSegments : attempt%2===0 && openingLane.length ? openingLane : segments;
      const seg=this.net.segments[source[Math.floor(this.random()*source.length)]];
      const edge=seg.edge;
      const s=edge.samples[seg.segIndex].s+(edge.samples[seg.segIndex+1].s-edge.samples[seg.segIndex].s)*this.random();
      const margin=Math.min(24,edge.totalLength*.32);
      if (s<margin || s>edge.totalLength-margin) continue;
      const feeder=streetAttempt ? this.streetsEnteringFocus.get(seg.edgeIndex) : undefined;
      const randomDirection=this.random()<.5 ? -1 : 1;
      const ref: LaneRef={edgeIndex:seg.edgeIndex,dir:feeder?.dir ?? randomDirection,lane:Math.floor(this.random()*laneCount(edge))};
      if (!this.legalExits(ref).length) continue;
      const p=lanePoint(this.net,ref,s);
      const dx=p.x-playerX,dz=p.z-playerZ,d=Math.hypot(dx,dz);
      if (d<82 || d>(streetAttempt ? 305 : fillLocal ? 575 : 1460)) continue;
      const ahead=(dx*fx+dz*fz)/d;
      this.spawnSphere.set(this.cullPoint.set(p.x,p.y,p.z),5);
      const visible=!cameraCut && (frustum ? d<1000 && frustum.intersectsSphere(this.spawnSphere) : ahead>.66 && d<550);
      const lane=this.roadAgents.get(ref.edgeIndex) ?? [];
      if (lane.some(a=>Math.abs(a.s-s)<29 && a.ref.dir===ref.dir && a.ref.lane===ref.lane)) continue;
      if (this.agents.some(a=>Math.abs(a.y-p.y)<3 && Math.hypot(a.x-p.x,a.z-p.z)<15)) continue;
      const headingToPlayer=-(p.tx*dx+p.tz*dz)/d;
      const approaching=ahead>.30 && headingToPlayer>.35;
      const destinationBias=approaching ? .54+headingToPlayer*.45 : 0;
      const motorway=this.net.edges[this.focusRoad]?.def.class==='highway';
      const routeBias=streetAttempt ? (feeder ? 1.35 : .85) : motorway && edge.def.class==='highway'
        ? .73 : seg.edgeIndex===this.focusRoad ? .15 : 0;
      const localTraffic=lane.filter(a=>Math.abs(a.s-s)<260).length;
      const openingBias=cameraCut && ahead>.35 && d<400 && seg.edgeIndex===this.focusRoad ? 2 : 0;
      const desiredDistance=approaching && d>1000 ? 1050 : cameraCut ? 150 : 305;
      const score=this.random()*.60+Math.max(-.25,ahead)*.23+destinationBias+routeBias+openingBias
        -Math.abs(d-desiredDistance)/730-localTraffic*.16;
      if (score<=best) continue;
      if (visible && (!occluded || occlusionChecks++>=3 || !occluded(p.x,p.y,p.z))) continue;
      if (blocked?.(p.x,p.y-.8,p.z)) continue;
      best=score;
      selected={ref,s,p,destination:feeder?.destination};
    }
    if (!selected) return null;
    const {ref,s,p}=selected,edge=this.net.edges[ref.edgeIndex];
    const district=getRegionAt(p.x,p.z);
    const passenger=this.random()<.77;
    const model=chooseFleetModel(passenger?(this.passengerSpawned*.618033989+.23)%1:this.random(),this.fleetWeights,passenger,
      district.category==='harbour' || district.id.includes('airport') || edge.def.class==='highway');
    const kind: TrafficVehicleKind = model==='bmw' ? 'car' : model==='truck' ? 'van' : model;
    const spec=TRAFFIC_VEHICLE_SPECS[kind];
    const {length,width,height}=model==='truck'?{length:7.35,width:2.34,height:3.1}:spec;
    const driverRoll = this.random();
    const driverStyle: DriverStyle = driverRoll < 0.2 ? 'cautious' : driverRoll < 0.85 ? 'normal' : 'assertive';
    const driverFactor = kind === 'bus' ? 0.57 : kind === 'van' ? 0.75
      : driverStyle === 'cautious' ? 0.68 : driverStyle === 'assertive' ? 0.98 : 0.82;
    const cruise = clamp(edge.def.speedLimit * driverFactor / 3.6, 5, kind === 'bus' ? 21 : 30);
    const palette=model==='bmw'?BMW_PAINT:STREET_PAINT;
    const paint=palette[Math.floor(this.random()*palette.length)];
    const brightness = 0.84 + this.random() * 0.30;
    const wear = this.random() * 0.08;
    const color = new THREE.Color(kind==='bus'?0x397e78:paint);
    if (model!=='bmw') color.lerp(new THREE.Color(0xdad5c2),wear).multiplyScalar(brightness);
    const destinationNode=selected.destination ?? this.destination(ref);
    if (selected.destination) this.arrivalsOnFocus++;
    const record: TrafficAgent={ id:this.nextTrafficId++,ref,s,speed:cruise*.58,cruise,visualLane:ref.lane,
      laneCooldown:3,yieldOffset:0,turn:null,turnDistance:0,plannedExit:null,plannedTurn:null,
      x:p.x,y:p.y+(height-1.5)*.35,z:p.z,yaw:Math.atan2(-p.tx,-p.tz),kind,model,driverStyle,destinationNode,
      length,width,height,color,braking:false,indicating:0,indicatorTimer:0,pitch:0,steer:0,roll:0,
      nextStep:this.simTime+this.random()*.15,lastStep:this.simTime,bendLimit:undefined,nextBendCheck:undefined };
    this.trafficSpawned++;
    if (kind==='car') {
      this.passengerSpawned++;
      if (model==='bmw') this.bmwSpawned++;
    }
    return Object.assign(this.pool.pop() ?? {},record);
  }
  private chooseExit(a: TrafficAgent): LaneRef {
    const permitted=this.legalExits(a.ref);
    const options=permitted.length?permitted:[{...a.ref,dir:(a.ref.dir===1?-1:1) as 1|-1}];
    const currentNode = endNode(this.net.edges[a.ref.edgeIndex],a.ref.dir);
    if(currentNode === a.destinationNode) {
      a.destinationNode=this.destination(a.ref);
    }
    const key=a.ref.edgeIndex+':'+a.ref.dir+':'+a.ref.lane+':'+a.destinationNode;
    let destinationRoute=this.routesByDestination.get(key);
    if (destinationRoute===undefined) {
      destinationRoute=this.routes.nextLane(a.ref,a.destinationNode,(_net,from)=>this.legalExits(from),220);
      if (this.routesByDestination.size>=850) this.routesByDestination.delete(this.routesByDestination.keys().next().value!);
      this.routesByDestination.set(key,destinationRoute);
    }
    if (destinationRoute) return {...destinationRoute};
    const edge = this.net.edges[a.ref.edgeIndex];
    const p = lanePoint(this.net, a.ref, a.ref.dir === 1 ? edge.totalLength : 0);
    let best = options[0], score = -Infinity;
    for (const next of options) {
      const e = this.net.edges[next.edgeIndex];
      const n = lanePoint(this.net, next, next.dir === 1 ? 0 : e.totalLength);
      const continuity = p.tx*n.tx + p.tz*n.tz;
      const value = continuity + this.random() * 0.55;
      if (value > score) { score = value; best = next; }
    }
    return {...best};
  }
  private approachHasPriority(a:TrafficAgent,index:number,nodeId:string): boolean {
    if(this.rules.isSignalized(nodeId))return true;
    const priority=(c:string):number=>c==='highway'?6:c==='arterial'?5:c==='urban'?4:c==='coastal'?3:c==='rural'?2:1;
    const myRank=priority(this.net.edges[a.ref.edgeIndex].def.class);
    for (const other of this.nodeAgents.get(nodeId) ?? []) {
      if (other===a) continue;
      if(!other || other.turn || other.ref.edgeIndex===a.ref.edgeIndex)continue;
      const edge=this.net.edges[other.ref.edgeIndex];
      if(endNode(edge,other.ref.dir)!==nodeId)continue;
      const dist=other.ref.dir===1?edge.totalLength-other.s:other.s;
      if(dist>35 || other.speed<0.25)continue;
      const rank=priority(edge.def.class);
      // Main roads get priority; on equal roads a deterministic first-arrival
      // tie-break prevents both cars entering a conflicting junction together.
      if(rank>myRank || (rank===myRank && other.id<a.id))return false;
    }
    return true;
  }
  private changeLane(a: TrafficAgent, index: number, playerX: number, playerZ: number, wetness:number): void {
    if (a.turn || a.laneCooldown > 0 || a.yieldOffset > 0.08) return;
    const edge = this.net.edges[a.ref.edgeIndex];
    if (getRoadCorridorProfile(edge.def).lanes !== 4 || laneCount(edge) < 2) return;
    const otherLane = a.ref.lane === 0 ? 1 : 0;
    let currentGap = Infinity, otherGap = Infinity, behindGap = Infinity;
    for (const b of this.roadAgents.get(a.ref.edgeIndex) ?? []) {
      if (b===a) continue;
      if (!b || b.turn || b.ref.edgeIndex !== a.ref.edgeIndex || b.ref.dir !== a.ref.dir) continue;
      const gap = (b.s - a.s) * a.ref.dir;
      if (b.ref.lane === a.ref.lane && gap > 0) currentGap = Math.min(currentGap, gap);
      if (b.ref.lane === otherLane) {
        if (gap >= 0) otherGap = Math.min(otherGap, gap);
        else behindGap = Math.min(behindGap, -gap);
      }
    }
    // Do not cut into the player's lane, even if no other AI occupies it.
    const sample=this.net.sampleAt(edge,a.s);
    const targetOffset=a.ref.dir*edge.def.width*(otherLane+0.5)/(laneCount(edge)*2);
    const lx=sample.x+sample.rx*targetOffset,lz=sample.z+sample.rz*targetOffset;
    const playerGap=Math.hypot(playerX-lx,playerZ-lz);
    if (currentGap < 28 && otherGap > 31+wetness*8 && behindGap > 22+wetness*8 && playerGap > 23) {
      a.indicating=otherLane>a.ref.lane?1:-1;
      a.indicatorTimer=3.5;
      a.ref.lane = otherLane;
      a.plannedExit=null;
      a.plannedTurn=null;
      a.laneCooldown = 7;
    }
  }
  private hasExitSpace(path: TurnPath): boolean {
    const arrival=this.net.edges[path.to.edgeIndex];
    const departure=Math.min(18,arrival.totalLength*.25);
    return !(this.roadAgents.get(path.to.edgeIndex) ?? []).some(agent=>{
      if (agent.turn || agent.ref.dir!==path.to.dir || agent.ref.lane!==path.to.lane) return false;
      const distance=path.to.dir===1?agent.s:arrival.totalLength-agent.s;
      return distance>=departure-4 && distance<departure+Math.max(9,agent.length+3);
    });
  }

  private updateAgent(a: TrafficAgent, i: number, dt: number, playerX: number, playerZ: number,
    playerYaw:number,playerSpeed:number,wetness:number,police:readonly PoliceRoadVehicle[],
    parked: readonly RoadVehicle[] = [], crossing?: StreetCrosswalk): void {
    const edge = this.net.edges[a.ref.edgeIndex];
    a.laneCooldown = Math.max(0, a.laneCooldown - dt);
    a.indicatorTimer=Math.max(0,a.indicatorTimer-dt);
    if(a.indicatorTimer===0)a.indicating=0;
    let target = a.cruise*(1-0.29*wetness);
    const distanceToNode = a.ref.dir === 1 ? edge.totalLength - a.s : a.s;
    const turnStart = Math.min(18, edge.totalLength * 0.25);
    if (!a.turn && this.simTime >= (a.nextBendCheck ?? 0)) {
      const grip = a.kind === 'bus' ? 1.8 : a.kind === 'van' ? 2.2 : a.driverStyle === 'cautious' ? 2.4 : 3.0;
      a.bendLimit = target > 5 ? speedForUpcomingBends(this.net, edge, a.s, a.ref.dir, target,
        grip * (1 - wetness * 0.45), 3.4 * (1 - wetness * 0.35)) : target;
      a.nextBendCheck = this.simTime + 0.19;
    }
    if (!a.turn) target = Math.min(target, a.bendLimit ?? Infinity);
    if (!a.turn && crossing?.edgeIndex === a.ref.edgeIndex) {
      const ahead = (crossing.s - a.s) * a.ref.dir;
      if (ahead > a.length * 0.5 + 1.05 && ahead < 76) {
        target = Math.min(target, safeApproachSpeed(ahead - a.length * 0.5 - 2.15, 3.5 * (1 - 0.38 * wetness)));
      }
    }
    let reserveForPolice = false;
    let yieldToPolice = false;
    const observation: RoadVehicle = { x: a.x, y: groundHeight(a), z: a.z, yaw: a.yaw,
      speed: a.speed, length: a.length, width: a.width };
    for (const car of parked) target = Math.min(target, speedBehindVehicle(observation, car, wetness));
    for (const car of police) {
      if (Math.abs(car.y - observation.y) > 2.7) continue;
      target = Math.min(target, speedBehindVehicle(observation, car, wetness));
      if (!car.emergency || a.turn || car.turning || car.speed < 1.4) continue;
      const sameRoad = car.lane.edgeIndex === a.ref.edgeIndex && car.lane.dir === a.ref.dir;
      const gap = (a.s - car.s) * a.ref.dir;
      if (sameRoad && car.lane.lane === a.ref.lane && gap > -8 && gap < 64) yieldToPolice = true;
      if (!sameRoad && distanceToNode < 40) {
        const approach = this.net.edges[car.lane.edgeIndex];
        const policeDistance = car.lane.dir === 1 ? approach.totalLength - car.s : car.s;
        if (policeDistance < 43 && endNode(approach, car.lane.dir) === endNode(edge, a.ref.dir)) {
          reserveForPolice = true;
        }
      }
    }
    const roomToMove = Math.max(0, edge.def.width * 0.5 - a.width * 0.5 - 0.18
      - Math.abs(laneOffset(edge, a.ref.dir, a.ref.lane)));
    const canMoveOver = yieldToPolice && distanceToNode > turnStart + 6
      && a.ref.lane === laneCount(edge) - 1 && getRoadCorridorProfile(edge.def).lanes > 1 && roomToMove > 0.40;
    const shoulderOffset = canMoveOver ? Math.min(roomToMove, 1.7) : 0;
    a.yieldOffset += clamp(shoulderOffset - a.yieldOffset, -0.65 * dt, 1.15 * dt);
    if (a.turn) {
      target = Math.min(target, 7.5);
    } else {
      if (canMoveOver) {
        target = Math.min(target, Math.max(3.3, a.cruise * 0.46));
        if (distanceToNode > 48) {
          a.indicating = 1;
          a.indicatorTimer = 0.70;
        }
      }
      if (distanceToNode < 60 && !a.plannedExit) {
        a.plannedExit=this.chooseExit(a);
        a.plannedTurn=makeTurnPath(this.net,a.ref,a.plannedExit);
      }
      if (distanceToNode < 48 && a.plannedExit && a.indicatorTimer<=0) {
        const p=lanePoint(this.net,a.ref,a.ref.dir===1?edge.totalLength:0);
        const outEdge=this.net.edges[a.plannedExit.edgeIndex];
        const q=lanePoint(this.net,a.plannedExit,a.plannedExit.dir===1?0:outEdge.totalLength);
        const cross=p.tx*q.tz-p.tz*q.tx;
        if(Math.abs(cross)>0.22){a.indicating=cross>0?1:-1;a.indicatorTimer=4;}
      }
      if (distanceToNode < 40) target = Math.min(target, 8);
      for (const b of this.roadAgents.get(a.ref.edgeIndex) ?? []) {
        if (b===a) continue;
        if (!b || b.turn || a.ref.edgeIndex !== b.ref.edgeIndex || a.ref.dir !== b.ref.dir || a.ref.lane !== b.ref.lane) continue;
        const gap = (b.s - a.s) * a.ref.dir;
        if (gap > 0 && gap < 80) {
          const headway = (a.driverStyle === 'cautious' ? 2.2 : a.driverStyle === 'assertive' ? 1.35 : 1.7)+wetness*0.85;
          target = Math.min(target, followingSpeed(gap - Math.max(0,(a.length+b.length)*.5-4), b.speed, headway));
        }
      }
      if (Math.hypot(a.x - playerX, a.z - playerZ) < 85) {
        const forwardX = -Math.sin(a.yaw), forwardZ = -Math.cos(a.yaw);
        const dx = playerX - a.x, dz = playerZ - a.z;
        const along = dx*forwardX + dz*forwardZ;
        const lateral = Math.abs(dx*forwardZ-dz*forwardX);
        if (along > 0 && along < 70 && lateral < 3.1) {
          const playerForwardX=-Math.sin(playerYaw), playerForwardZ=-Math.cos(playerYaw);
          const playerAlong=playerSpeed*(playerForwardX*forwardX+playerForwardZ*forwardZ);
          target = Math.min(target, followingSpeed(along,Math.max(0,playerAlong),1.7+wetness*0.85));
        }
      }
      if (distanceToNode <= 42) {
        const nodeId = endNode(edge, a.ref.dir);
        const turn=a.plannedTurn ?? null;
        if (reserveForPolice || !this.approachHasPriority(a,i,nodeId) ||
          (turn && (!this.hasExitSpace(turn) || !this.rules.canEnterTurn(turn,a.id,this.simTime,{x:playerX,z:playerZ})))) {
          target = Math.min(target, safeApproachSpeed(distanceToNode - turnStart - 1.5,4.8*(1-0.35*wetness)));
        }
      }
    }
    const acceleration = a.kind === 'bus' ? 1.3 : a.kind === 'van' ? 1.9
      : a.driverStyle === 'cautious' ? 2.0 : a.driverStyle === 'assertive' ? 3.4 : 2.8;
    const deceleration = (a.kind === 'bus' ? 3.2 : 5.1)*(1-0.35*wetness);
    a.braking = target < a.speed - 0.3;
    a.speed += clamp(target - a.speed, -deceleration*dt, acceleration*dt);
    if (a.turn) {
      a.turnDistance = Math.min(a.turn.length, a.turnDistance + a.speed * dt);
      const u = a.turnDistance / a.turn.length;
      const p = sampleTurnPath(a.turn, u);
      this.positionAgent(a, p, dt);
      if (u >= 1 - 1e-6) {
        const path = a.turn;
        this.rules.release(path.nodeId, a.id);
        a.ref = path.to;
        const arrival = this.net.edges[a.ref.edgeIndex];
        const dep = Math.min(18, arrival.totalLength * 0.25);
        a.s = a.ref.dir === 1 ? dep : arrival.totalLength - dep;
        a.turn = null;
        a.turnDistance = 0;
        a.plannedExit = null;
        a.plannedTurn = null;
        a.nextBendCheck = undefined;
        a.indicating=0;a.indicatorTimer=0;
        a.visualLane = a.ref.lane;
        const limitFactor = a.kind === 'bus' ? 0.6 : a.kind === 'van' ? 0.75
          : a.driverStyle === 'cautious' ? 0.68 : a.driverStyle === 'assertive' ? 0.98 : 0.82;
        a.cruise = clamp(arrival.def.speedLimit * limitFactor / 3.6, 5, 30);
      }
      return;
    }
    const remaining = Math.max(0, distanceToNode - turnStart);
    const move = Math.min(a.speed * dt, remaining);
    a.s = clamp(a.s + a.ref.dir * move, 0, edge.totalLength);
    const newDistance = a.ref.dir === 1 ? edge.totalLength - a.s : a.s;
    if (newDistance <= turnStart + 0.001) {
      const nodeId = endNode(edge, a.ref.dir);
      const to=a.plannedExit||this.chooseExit(a);
      const path=a.plannedTurn ?? makeTurnPath(this.net,a.ref,to);
      if (!reserveForPolice && this.hasExitSpace(path) && this.approachHasPriority(a,i,nodeId) &&
          this.rules.reserveTurn(path,a.id,this.simTime,{x:playerX,z:playerZ})) {
        a.turn = path;
        a.turnDistance = 0;
        a.laneCooldown = 4;
      } else {
        a.speed = Math.min(a.speed, 0.03);
      }
    }
    // Smoothly interpolate lane position. Logical lane occupancy switches immediately,
    // physical render position transitions over ~2s rather than snapping across a lane.
    a.visualLane += clamp(a.ref.lane - a.visualLane, -dt * 0.65, dt * 0.65);
    const sample = this.net.sampleAt(edge, a.s);
    const width = laneCount(edge);
    const offset = getRoadCorridorProfile(edge.def).lanes===1?0:
      a.ref.dir * (edge.def.width * (a.visualLane + 0.5) / (width*2)
        + a.yieldOffset * Math.min(1, Math.max(0, (newDistance - turnStart) / 7)));
    this.positionAgent(a, { x: sample.x + sample.rx*offset, y: sample.y + 0.8,
      z: sample.z + sample.rz*offset, tx: sample.tx*a.ref.dir, tz: sample.tz*a.ref.dir }, dt);
  }
  private positionAgent(a: TrafficAgent, p: LanePoint, dt: number): void {
    const distance = Math.hypot(a.x - p.x, a.z - p.z);
    const newY = p.y + (a.height - 1.5) * 0.35;
    const heading = Math.atan2(-p.tx, -p.tz);
    const delta = Math.atan2(Math.sin(heading - a.yaw), Math.cos(heading - a.yaw));
    const turn = clamp(delta, -dt * 2.4, dt * 2.4);
    const updatedSteer = distance > 0.012 && distance < 3 ? clamp(turn * 2.8 / distance, -0.42, 0.42) : 0;
    a.steer += clamp(updatedSteer - a.steer, -2.5 * dt, 2.5 * dt);
    if (distance > 0.012 && distance < 3) {
      const slope = clamp(Math.atan2(newY - a.y, distance), -0.27, 0.27);
      a.pitch += clamp(slope - a.pitch, -dt * 2, dt * 2);
      a.roll = (a.roll - distance / TRAFFIC_VEHICLE_SPECS[a.kind].wheelRadius) % (Math.PI * 2);
    }
    a.x = p.x;
    a.y = newY;
    a.z = p.z;
    a.yaw += turn;
  }
  update(dt: number, playerX: number, playerZ: number, dayFraction = 0.22,
    playerYaw=0,playerSpeed=0,wetness=0,police: readonly PoliceRoadVehicle[] = [],
    parked: readonly RoadVehicle[] = [], crossing?: StreetCrosswalk,
    environment?: { weekday: number; event: number; frameSeconds: number; frustum: THREE.Frustum;
      blocked(x:number,y:number,z:number): boolean; occluded(x:number,y:number,z:number):boolean; cameraCut?:boolean }): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    dt=Math.min(dt,.06);
    this.simTime+=dt;
    this.focusX=playerX;
    this.focusZ=playerZ;
    this.refreshCandidates(playerX,playerZ);
    if (environment) this.frameTime+=(Math.min(.15,environment.frameSeconds)-this.frameTime)*dt*.45;
    const qualityCap=this.quality==='low'?110:this.quality==='medium'?128:TRAFFIC_CAPACITY;
    const desiredBudget=clamp(.037/Math.max(.02,this.frameTime),.55,1);
    this.budget+=clamp(desiredBudget-this.budget,-dt*.07,dt*.025);
    const sunAltitude=Math.sin(dayFraction*Math.PI*2);
    const virtualRange=1500;
    for (let i=this.agents.length-1;i>=0;i--) {
      if (i===this.boardingIndex) continue;
      const a=this.agents[i];
      if (Math.hypot(a.x-playerX,a.z-playerZ)>2620) this.retire(i);
    }
    this.roadAgents.clear();
    this.nodeAgents.clear();
    let active=0, near=0;
    const sleeping: {index:number; distance:number}[]=[];
    const add=(a: TrafficAgent)=>{
      const edge=a.ref.edgeIndex;
      const lane=this.roadAgents.get(edge);
      if (lane) lane.push(a);
      else this.roadAgents.set(edge,[a]);
      if (a.turn) return;
      const built=this.net.edges[edge];
      const distance=a.ref.dir===1?built.totalLength-a.s:a.s;
      if (distance>52) return;
      const node=endNode(built,a.ref.dir), approaches=this.nodeAgents.get(node);
      if (approaches) approaches.push(a);
      else this.nodeAgents.set(node,[a]);
    };
    for (const [index,a] of this.agents.entries()) {
      const distance=Math.hypot(a.x-playerX,a.z-playerZ);
      if (distance<=virtualRange) active++;
      else if (index!==this.boardingIndex) sleeping.push({index,distance});
      if (distance<=575) near++;
      add(a);
    }
    if (this.simTime>=this.nextSpawn) {
      this.nextSpawn=this.simTime+.31;
      if (sleeping.length>VIRTUAL_CAPACITY) {
        const excess=sleeping.sort((a,b)=>b.distance-a.distance).slice(0,sleeping.length-VIRTUAL_CAPACITY);
        excess.sort((a,b)=>b.index-a.index);
        for (const {index} of excess) this.retire(index);
      }
      const localRoad=this.net.queryNearest(playerX,playerZ,125);
      const road=localRoad?.edge.def.class;
      this.focusRoad=localRoad?.edgeIndex ?? -1;
      this.refreshStreet(playerYaw, localRoad?.s ?? 0);
      this.streetPopulation = 0;
      for (const car of this.agents) {
        if ((car.ref.edgeIndex === this.focusRoad || this.streetsEnteringFocus.get(car.ref.edgeIndex)?.dir === car.ref.dir) &&
          (car.x - playerX) ** 2 + (car.z - playerZ) ** 2 < 305 ** 2) this.streetPopulation++;
      }
      const district=getRegionAt(playerX,playerZ);
      const location=getCityDistrictAt(playerX,playerZ);
      const commercial=district.id==='harbour-city' || district.category==='harbour' ||
        location?.id==='downtown' || location?.id==='historic-centre';
      this.desiredCount=Math.min(Math.floor(qualityCap*this.budget),trafficTarget({laneMetres:this.laneMetres,road,
        district:district.category,commercial,residential:location?.buildingType==='villa',dayFraction,weekday:environment?.weekday ?? 2,wetness,event:environment?.event ?? 0}));
      if (active>this.desiredCount+5) {
        const i=this.agents.findIndex((a,i)=>i!==this.boardingIndex && Math.hypot(a.x-playerX,a.z-playerZ)>700 &&
          Math.hypot(a.x-playerX,a.z-playerZ)<virtualRange &&
          (!environment || !environment.frustum.containsPoint(this.cullPoint.set(a.x,a.y,a.z))));
        if (i>=0) this.retire(i);
      }
      const deficit=this.desiredCount-active;
      const focusClass=localRoad?.edge.def.class;
      const fillStreet=this.desiredCount>=22 && this.streetSegments.length>0 &&
        (focusClass==='urban' || focusClass==='arterial') && this.streetPopulation<Math.min(6, Math.ceil(this.desiredCount*.09));
      const fillLocal=this.desiredCount>=24 && near<this.desiredCount*.44;
      const relocate=(fillLocal || fillStreet) && deficit<=0 && this.simTime%1.5<.34 ? this.agents.findIndex((car,index)=>
        index!==this.boardingIndex && Math.hypot(car.x-playerX,car.z-playerZ)>740 &&
        Math.hypot(car.x-playerX,car.z-playerZ)<virtualRange &&
        (!environment || !environment.frustum.intersectsSphere(this.spawnSphere.set(this.cullPoint.set(car.x,car.y,car.z),5)))) : -1;
      const burst=this.agents.length===0 ? 5 : 3;
      let visibilityBudget=2;
      const confirmOcclusion=environment ? (x:number,y:number,z:number)=>
        visibilityBudget-- > 0 && environment.occluded(x,y,z) : undefined;
      for (let n=0;n<Math.min(burst,relocate>=0?1:deficit) && this.agents.length<TRAFFIC_CAPACITY+VIRTUAL_CAPACITY;n++) {
        const agent=this.makeAgent(playerX,playerZ,playerYaw,environment?.frustum,(x,y,z)=>{
          const occupied=(v: RoadVehicle)=>Math.abs(v.y-y)<3 && Math.hypot(v.x-x,v.z-z)<12;
          return parked.some(occupied) || police.some(occupied) || (environment?.blocked(x,y,z) ?? false);
        },confirmOcclusion,environment?.cameraCut,(fillLocal || fillStreet) && n===0,fillStreet && n===0);
        if (!agent) { this.spawnFailures++; if ((fillLocal || fillStreet) && n===0) continue; break; }
        if (relocate>=0) this.retire(relocate);
        this.agents.push(agent);
        add(agent);
      }
    }
    this.activeCount=this.agents.length;
    this.models.beginFrame(sunAltitude<.17 || wetness>.52,this.simTime);
    this.virtual=this.moving=this.rendered=0;
    for (let i=0;i<this.activeCount;i++) {
      const a=this.agents[i];
      if (i===this.boardingIndex) continue;
      const distance=Math.hypot(a.x-playerX,a.z-playerZ);
      const virtual=distance>virtualRange;
      if (virtual) this.virtual++;
      else if (a.speed>1) this.moving++;
      const cadence=distance<190 ? 0 : distance<650 ? .075 : virtual ? .29 : .16;
      if (this.simTime+dt*.001>=a.nextStep || cadence===0) {
        const step=Math.max(dt,Math.min(.32,this.simTime-a.lastStep));
        if (cadence>0) this.renderBefore.set(a,{x:a.x,y:groundHeight(a),z:a.z,yaw:a.yaw,span:cadence});
        else this.renderBefore.delete(a);
        a.lastStep=this.simTime;
        a.nextStep=this.simTime+cadence;
        if (distance<750) this.changeLane(a,i,playerX,playerZ,wetness);
        this.updateAgent(a,i,step,playerX,playerZ,playerYaw,playerSpeed,wetness,
          virtual?[]:police,virtual?[]:parked,virtual?undefined:crossing);
      }
      if (virtual || distance>970 || (environment && distance>28 &&
        !environment.frustum.intersectsSphere(this.spawnSphere.set(this.cullPoint.set(a.x,a.y,a.z),5)))) continue;
      const previous=this.renderBefore.get(a);
      const alpha=previous?clamp((this.simTime-a.lastStep)/previous.span,0,1):1;
      const y=groundHeight(a);
      this.models.draw({...a,distance,
        x:previous?previous.x+(a.x-previous.x)*alpha:a.x,
        y:previous?previous.y+(y-previous.y)*alpha:y,
        z:previous?previous.z+(a.z-previous.z)*alpha:a.z,
        yaw:previous?previous.yaw+Math.atan2(Math.sin(a.yaw-previous.yaw),Math.cos(a.yaw-previous.yaw))*alpha:a.yaw});
      this.rendered++;
    }
    this.models.endFrame();
    if (this.simTime>=this.nextSignalUpdate) this.updateSignalLenses();
  }

  private retire(index: number): void {
    const [agent]=this.agents.splice(index,1);
    this.rules.releaseAll(agent.id);
    this.renderBefore.delete(agent);
    const lane=this.roadAgents.get(agent.ref.edgeIndex);
    const approaches=this.nodeAgents.get(endNode(this.net.edges[agent.ref.edgeIndex],agent.ref.dir));
    for (const list of [lane,approaches]) {
      const at=list?.indexOf(agent) ?? -1;
      if (at>=0) list!.splice(at,1);
    }
    if (index<this.boardingIndex) this.boardingIndex--;
    this.pool.push(agent);
    this.activeCount=this.agents.length;
  }

  private updateSignalLenses(): void {
    this.nextSignalUpdate = this.simTime + 0.10;
    for (let i = 0; i < this.signalApproaches.length; i++) {
      const approach = this.signalApproaches[i];
      const signal = this.rules.signal(approach.nodeId, approach.ref, this.simTime);
      const active = signal === 'green' ? 2 : signal === 'amber' ? 1 : 0;
      for (let lens = 0; lens < 3; lens++) {
        this.signalLenses.setColorAt(i * 3 + lens, lens === active ? this.signalColors[lens] : this.signalOffColor);
      }
    }
    if (this.signalLenses.instanceColor) this.signalLenses.instanceColor.needsUpdate = true;
  }

  appendNearbyColliders(x: number, z: number, out: WorldCollider[], excludeTrafficId?: number): void {
    for (let i = 0; i < this.activeCount; i++) {
      const a = this.agents[i];
      if (!a || a.id === excludeTrafficId || Math.hypot(a.x-x,a.z-z)>18) continue;
      // Match each vehicle's physical silhouette. Circle radii caused false
      // contacts well outside passing cars, especially on narrow roads.
      const ground = groundHeight(a);
      out.push({x:a.x,z:a.z,yaw:a.yaw,kind:'civilian',halfWidth:a.width*0.5-0.03,
        halfDepth:a.length*0.5-0.06,minY:ground,maxY:ground+a.height});
    }
  }

  findBoardable(x: number, y: number, z: number, range: number): BoardableTrafficVehicle | undefined {
    let target: BoardableTrafficVehicle | undefined;
    for (let i = 0; i < this.activeCount; i++) {
      const a = this.agents[i];
      if (i === this.boardingIndex || !isBoardable(a)) continue;
      const ground = groundHeight(a);
      const distance = Math.hypot(x - a.x, z - a.z);
      if (distance < range && Math.abs(ground - y) < 0.85) {
        range = distance;
        target = { id: a.id, kind: a.kind, model:a.model, x: a.x, y: ground, z: a.z, yaw: a.yaw, paint: a.color };
      }
    }
    return target;
  }

  reserveBoarding(id: number): boolean {
    if (this.boardingIndex !== -1) return false;
    const index = this.agents.findIndex(agent => agent.id === id);
    const agent = this.agents[index];
    if (!agent || !isBoardable(agent)) return false;
    this.boardingIndex = index;
    agent.speed = 0;
    return true;
  }

  cancelBoarding(id: number): boolean {
    if (this.agents[this.boardingIndex]?.id !== id) return false;
    this.boardingIndex = -1;
    return true;
  }

  completeBoarding(id: number): boolean {
    const index = this.boardingIndex;
    const agent = this.agents[index];
    if (agent?.id !== id) return false;
    this.boardingIndex = -1;
    this.retire(index);
    return true;
  }

  appendRoadVehicles(out: RoadVehicle[]): void {
    for (let i = 0; i < this.activeCount; i++) {
      const a = this.agents[i];
      const { x, z, yaw, speed, width, length } = a;
      if (Math.hypot(x-this.focusX,z-this.focusZ)>560) continue;
      out.push({ x, y: groundHeight(a), z, yaw, speed, width, length });
    }
  }
  dispose(): void {
    for (let i = 0; i < this.activeCount; i++) this.rules.releaseAll(this.agents[i].id);
    this.group.remove(this.models.group);
    this.models.dispose();
    for (const mesh of [this.signalPoles, this.signalHousings, this.signalLenses]) {
      this.group.remove(mesh);mesh.dispose();
    }
    this.signalHousingGeometry.dispose();
    this.signalLensGeometry.dispose();
    this.signalPoleMat.dispose();
    this.signalLensMat.dispose();
    this.agents.length=0;
  }
}
