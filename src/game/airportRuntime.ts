import { AirportRenderer, type AirportQuality } from './airportRenderer';
import { AirportNavigation, type AirportPoint } from './airportNavigation';
import { AirportOperations, type AirportOperationsData, type AirportAircraftAtStand, type AirportAccessVehicle } from './airportOperations';
import type { PoliceRoadVehicle, RoadVehicle } from './trafficRules';
import { AirportCircuitTraffic } from './airportCircuitTraffic';
import { AirportAirside, type AirportGroundAssets } from './airportAirside';
import type { AirportPassengerPaths } from './airportCrowd';
import { AIRPORT_V27_ORIGIN, AIRPORT_V27_YAW, airportToWorld, worldToAirport } from './airportV27Placement';
import { createAirportAircraft, stepAirportAircraft, aircraftPoint, toggleAirportPushback, visitAirportAircraftProxies, getAirportFlightReadings,
  readAirportPilotInput, createAirportParachute, stepAirportParachute,
  type AirportAircraft, type AirportAircraftSpec, type AirportParachute } from './airportFlight';
import { advanceFixedSteps, gameplayFrameSeconds } from './fixedStep';
import { getTerrainHeight } from './terrain';
import { clamp } from './geoMath';
import { pointInsideCollider, type WorldCollider } from './collisions';
import { copyAircraftPose, interpolateAircraftPose, interpolateAngle, stepAbandonedAircraft,
  type AircraftPose, type AirportWreck } from './airportMotion';
import { AirportParachuteView, AirportWreckView } from './airportParachuteView';

export interface AirportPose { x: number; y: number; z: number; yaw: number; speed: number }
type Spec = AirportAircraftSpec & {
  name: string;
  door: AirportPoint;
  park: AirportPoint;
  floor: number;
  cockpitZ: number;
  cabinStart: number;
  cabinEnd: number;
  cabin21: { bounds: readonly [number, number]; obstacles: readonly (readonly [number, number, number, number])[] };
  cockpit16: { eye: AirportPoint };
};
type Plane = AirportAircraft & {
  s: Spec;
  stand: string;
  service: AirportPoint;
  dockYaw: number;
  paxOpen: boolean;
  cargoOpen: boolean;
};

interface AirportMetadata extends AirportOperationsData {
  aircraftV7: { models: Spec[] };
  stands: { id: string; spawn: AirportPoint; headingDegrees: number }[];
  jetBridges: { id: string; pivot: AirportPoint; dock: AirportPoint }[];
  spawn: AirportPoint;
  groundAssets: AirportGroundAssets;
}
const AIRPORT_STEP = 1 / 60;
const OPERATIONS_STEP = .05;
type DescentPose = Pick<AirportParachute, 'p' | 'heading' | 'inflate'>;
const assignment: Record<string, string> = {
  a320: 'A3', b738: 'A2', b777: 'A1', a333: 'A5', b788: 'A4', a339: 'R2',
};
const ZERO_INPUT = { throttle: 0, pitch: 0, turn: 0, brake: false };

function tuple(p: { x: number; y: number; z: number }): AirportPoint { return [p.x, p.y, p.z]; }

export class AirportRuntime {
  readonly renderer = new AirportRenderer(new URL('./airport-v27/', document.baseURI));
  readonly group = this.renderer.group;
  readonly fleet: Plane[] = [];
  metadata: AirportMetadata | null = null;
  navigation: AirportNavigation | null = null;
  operations: AirportOperations | null = null;
  airside: AirportAirside | null = null;
  circuit: AirportCircuitTraffic | null = null;
  private sceneAircraft: AirportAircraft[] = this.fleet;
  private airfieldVisible = false;
  private readonly standState: AirportAircraftAtStand[] = [];
  private operationsRemainder = 0;
  error: unknown = null;
  plane: Plane | null = null;
  mode: 'cabin' | 'pilot' | null = null;
  private cabin: [number, number, number] = [0, 0, 0];
  private chute: AirportParachute | null = null;
  private chuteView: AirportParachuteView | null = null;
  private previousChute: DescentPose | null = null;
  private renderedChute: DescentPose | null = null;
  private readonly previousAircraft = new WeakMap<AirportAircraft, AircraftPose>();
  private renderFraction = 1;
  private readonly abandoned = new Set<AirportAircraft>();
  readonly wrecks = new Map<AirportAircraft, AirportWreck & { at: number; smoke?: AirportWreckView }>();
  private crashObstacles: (x: number, z: number, out: WorldCollider[]) => void = () => {};
  private readonly localObstacles: WorldCollider[] = [];
  private readonly wreckObstacles: WorldCollider[] = [];
  private requested = false;
  private closed = false;
  private clock = 0;
  private flightClock = 0;
  private notice = '';
  private noticeUntil = 0;
  private pendingPushback = 0;

  constructor() {
    this.group.position.set(AIRPORT_V27_ORIGIN.x, AIRPORT_V27_ORIGIN.y, AIRPORT_V27_ORIGIN.z);
    this.group.rotation.y = AIRPORT_V27_YAW;
  }

  bindWorldColliders(query: (x: number, z: number, out: WorldCollider[]) => void): void {
    this.crashObstacles = query;
  }

  get parachuting(): boolean { return this.chute !== null; }
  get active(): boolean { return this.mode !== null || !!this.chute; }
  get flightSpeed(): number { return this.plane?.v ?? (this.chute ? Math.hypot(...this.chute.vel) : 0); }

  updateLoading(focus: AirportPose): void {
    const local = worldToAirport(focus.x, focus.y, focus.z);
    const distance = Math.hypot(Math.max(0, Math.abs(local.x) - 1500), Math.max(0, Math.abs(local.z) - 700));
    this.airfieldVisible = distance < 2600;
    this.group.visible = this.airfieldVisible || this.active ||
      !!this.circuit?.aircraft.some(a => Math.hypot(a.p[0]-local.x,a.p[1]-local.y,a.p[2]-local.z) < 2300) ||
      [...this.abandoned, ...this.wrecks.keys()].some(a =>
        Math.hypot(a.p[0]-local.x,a.p[1]-local.y,a.p[2]-local.z) < 2300);
    if (distance > 1150 || this.requested || this.closed) return;
    this.requested = true;
    this.renderer.loadStatic();
    const base = new URL('./airport-v27/', document.baseURI);
    const load = async <T>(file: string): Promise<T> => {
      const response = await fetch(new URL(file, base));
      if (!response.ok) throw new Error(`${file} returned ${response.status}`);
      return response.json() as Promise<T>;
    };
    void Promise.all([load<AirportMetadata>('airport/metadata.json'),
      load<AirportPassengerPaths>('navigation/passenger_paths.json')]).then(([data, paths]) => {
      if (this.closed) return;
      this.metadata = data;
      this.operations = new AirportOperations(data, paths);
      this.navigation = this.operations.navigation;
      for (const spec of data.aircraftV7.models) {
        const id = assignment[spec.id];
        const bridge = data.jetBridges.find(value => value.id === id);
        const stand = data.stands.find(value => value.id === id);
        if (!stand) throw new Error(`Missing V27 stand ${id}`);
        const p: AirportPoint = bridge ? [bridge.pivot[0] + spec.park[0], spec.park[1], spec.park[2]] : stand.spawn;
        const dockYaw = Math.PI - stand.headingDegrees * Math.PI / 180;
        this.fleet.push(Object.assign(createAirportAircraft(spec, [...p], dockYaw), {
          s: spec, stand: id, service: p, dockYaw, paxOpen: !!bridge, cargoOpen: id === 'A3',
        }));
      }
      this.circuit = new AirportCircuitTraffic(data.aircraftV7.models);
      this.sceneAircraft = [...this.fleet, ...this.circuit.aircraft];
      this.airside = new AirportAirside(this.sceneAircraft, data.groundAssets);
    }).catch(error => { this.error = error; });
  }

  private tell(message: string): void {
    this.notice = message;
    this.noticeUntil = this.clock + 5;
  }

  private ground(x: number, z: number): number {
    const world = airportToWorld(x, 0, z);
    const terrain = getTerrainHeight(world.x, world.z) - AIRPORT_V27_ORIGIN.y;
    return Math.max(this.navigation?.terrainHeight(x, z) ?? -Infinity, terrain);
  }

  private nearbyPlane(p: AirportPoint): Plane | undefined {
    return this.fleet.find(plane => {
      if (!plane.grounded || plane.damage >= 100 || Math.abs(plane.v) > .4) return false;
      const door = aircraftPoint(plane.s.door, plane);
      return Math.hypot(p[0] - door[0], p[2] - door[2]) < 7 && Math.abs(plane.p[1] - p[1]) < 2;
    });
  }

  board(stand: string): boolean {
    const plane = this.fleet.find(candidate => candidate.stand === stand && candidate.grounded && candidate.damage < 100 &&
      Math.abs(candidate.v) < .4);
    if (!plane) return false;
    this.plane = plane;
    this.mode = 'cabin';
    this.cabin = [0, plane.s.floor, Math.min(plane.s.door[2], plane.s.cockpitZ - 1.5)];
    plane.paxOpen = true;
    this.tell('WASD to walk · E near the flight deck to take controls');
    return true;
  }

  interaction(walker: AirportPose | null): { prompt: string; guidance: string } | undefined {
    if (this.mode === 'cabin' && this.plane) {
      return {
        prompt: this.pilotSeatReady() ? 'E · Take pilot seat' : '',
        guidance: this.pilotSeatReady() ? 'Flight deck' : 'Walk forward to the flight deck',
      };
    }
    if (!walker || !this.operations) return undefined;
    const p = tuple(worldToAirport(walker.x, walker.y, walker.z));
    const aircraft = this.nearbyPlane(p);
    const prompt = this.operations.prompt(p) || (aircraft ? `F · Enter ${aircraft.s.name}` : '');
    const insideTerminal = Math.abs(p[0]) <= 260 && p[2] >= -122 && p[2] <= 115 && p[1] >= -9 && p[1] <= 9;
    return prompt || insideTerminal ? { prompt, guidance: insideTerminal ? this.operations.journey : '' } : undefined;
  }

  prompt(): string {
    if (this.chute) return this.chute.opened ? 'A/D or ←/→ steer · W/S adjust glide' : 'E · Deploy parachute';
    if (this.mode === 'pilot' && this.plane) {
      if (this.pendingPushback > 0) return 'Waiting for boarding bridge to retract · U cancel';
      if (this.plane.pushRemaining > 0) return 'Pushback in progress · U stop';
      if (this.plane.parked) return 'W or U · Request pushback from the stand';
      if (this.plane.brake && this.plane.grounded) return 'W · Release parking brake and taxi';
      return this.plane.grounded ? 'W forward · S slow or back up · ←/→ steer · ↓ raise nose · Space brake'
        : 'W/S throttle · ↑ nose down / ↓ nose up · ←/→ bank · G gear · C view';
    }
    if (this.mode === 'cabin') return 'WASD · Walk cabin · F exit';
    return this.noticeUntil > this.clock ? this.notice : '';
  }

  private pilotSeatReady(): boolean {
    const spec = this.plane?.s;
    if (!spec) return false;
    // The forward boarding vestibule is also a reachable cockpit entry.
    return this.cabin[2] >= Math.min(spec.cockpitZ - 3, spec.door[2] - .5);
  }

  interact(walker: AirportPose | null): boolean {
    if (this.mode === 'cabin' && this.plane) {
      if (this.pilotSeatReady()) {
        this.mode = 'pilot';
        this.tell(`${this.plane.s.name} · U requests pushback`);
      } else this.tell('Walk forward to the flight deck');
      return true;
    }
    if (this.active) return true;
    if (!walker) return false;
    const point = tuple(worldToAirport(walker.x, walker.y, walker.z));
    const action = this.operations?.interact(point);
    if (action?.kind === 'board') return this.board(action.stand);
    if (action?.kind === 'notice') { this.tell(action.message); return true; }
    return false;
  }

  boardNearby(walker: AirportPose): boolean {
    const point = tuple(worldToAirport(walker.x, walker.y, walker.z));
    const plane = this.operations?.boardAt(point) ?? this.nearbyPlane(point);
    return !!plane && this.board(plane.stand);
  }

  key(code: string, walker: AirportPose | null): boolean {
    if (code === 'KeyK' && walker) {
      const p = tuple(worldToAirport(walker.x, walker.y, walker.z));
      const action = this.operations?.bagAction(p, walker.yaw - AIRPORT_V27_YAW - Math.PI);
      if (action?.kind === 'notice') { this.tell(action.message); return true; }
    }
    if (this.chute && code === 'KeyE') { this.chute.opened = true; return true; }
    if (this.mode !== 'pilot' || !this.plane) return false;
    const plane = this.plane;
    switch (code) {
      case 'KeyW':
        if (plane.parked && this.pendingPushback === 0 && plane.pushRemaining === 0) this.requestPushback(plane);
        else if (plane.grounded && plane.pushRemaining === 0 && plane.damage < 100) plane.brake = false;
        return false;
      case 'KeyU':
        if (this.pendingPushback > 0) {
          this.pendingPushback = 0;
          plane.paxOpen = true;
          this.operations?.commandBridge(plane.stand, true);
          this.tell('Pushback cancelled');
        }
        else if (plane.pushRemaining > 0) toggleAirportPushback(plane);
        else this.requestPushback(plane);
        return true;
      case 'KeyG': if (!plane.grounded) plane.gear = !plane.gear; return true;
      case 'KeyB': plane.brake = !plane.brake; return true;
      case 'KeyZ': plane.flaps = Math.max(0, plane.flaps - 1); return true;
      case 'KeyX': plane.flaps = Math.min(3, plane.flaps + 1); return true;
      case 'KeyV': if (plane.grounded) plane.reverse = !plane.reverse; return true;
      case 'KeyJ':
        if (plane.grounded && Math.abs(plane.v) < .5 &&
          Math.hypot(plane.p[0] - plane.service[0], plane.p[2] - plane.service[2]) < 5 &&
          Math.abs(Math.atan2(Math.sin(plane.yaw - plane.dockYaw), Math.cos(plane.yaw - plane.dockYaw))) < .15) {
          plane.parked = true; plane.brake = true; plane.throttle = 0;
          plane.paxOpen = true;
          this.operations?.commandBridge(plane.stand, true);
          this.tell(`Boarding bridge recalled at ${plane.stand}`);
        } else this.tell('Stop at your assigned stand before recalling the bridge');
        return true;
      default: return false;
    }
  }

  private requestPushback(plane: Plane): void {
    if (this.operations?.baggageInTransfer(plane.id)) { this.tell('Wait for the baggage transfer'); return; }
    if (!plane.grounded || Math.abs(plane.v) >= 2) return;
    plane.paxOpen = false;
    plane.cargoOpen = false;
    this.pendingPushback = .15;
    this.operations?.commandBridge(plane.stand, false);
  }

  exit(): AirportPose | null {
    const plane = this.plane;
    if (!plane || !this.mode) return null;
    if (!plane.grounded) {
      this.chute = createAirportParachute(plane);
      this.previousChute = this.renderedChute = this.chute;
      if (!this.chuteView) {
        this.chuteView = new AirportParachuteView();
        this.group.add(this.chuteView.group);
      }
      this.abandoned.add(plane);
      this.mode = null;
      this.plane = null;
      this.pendingPushback = 0;
      this.tell('E · Deploy parachute');
      return null;
    }
    if (Math.abs(plane.v) > .7 || this.pendingPushback > 0 || plane.pushRemaining > 0) {
      this.tell('Stop and apply the parking brake before exiting');
      return null;
    }
    const door = aircraftPoint(plane.s.door, plane);
    const docked = plane.parked && plane.paxOpen && !!this.operations?.bridgeReady(plane.stand);
    const point = docked ? [door[0] + 1.8, door[1], door[2]] as const
      : aircraftPoint([plane.s.r + 2, 0, plane.s.door[2]], plane);
    const altitude = docked ? point[1] : this.ground(point[0], point[2]);
    if (this.navigation?.blocked(point[0], point[2], altitude)) {
      this.tell('Clearance is blocked at the aircraft door');
      return null;
    }
    this.leave();
    return { ...airportToWorld(point[0], altitude, point[2]), yaw: AIRPORT_V27_YAW + plane.yaw + Math.PI, speed: 0 };
  }

  leave(): void {
    this.mode = null; this.plane = null; this.chute = null; this.pendingPushback = 0;
    this.previousChute = this.renderedChute = null;
    this.chuteView?.update(null);
  }

  playerPose(): AirportPose | null {
    if (this.chute) return { ...airportToWorld(...this.chute.p), yaw: AIRPORT_V27_YAW + this.chute.heading + Math.PI,
      speed: Math.hypot(...this.chute.vel) };
    const plane = this.plane;
    if (!plane || !this.mode) return null;
    const p = this.mode === 'cabin' ? aircraftPoint(this.cabin, plane) : plane.p;
    return { ...airportToWorld(...p), yaw: AIRPORT_V27_YAW + plane.yaw + Math.PI, speed: plane.v };
  }

  private displayedAircraft(aircraft: AirportAircraft): AircraftPose {
    const before = this.previousAircraft.get(aircraft);
    return before ? interpolateAircraftPose(before,aircraft,this.renderFraction) : aircraft;
  }

  cameraPoints(cockpit: boolean, orbit: number): { target: AirportPoint; eye: AirportPoint; attached?: boolean } | null {
    const chute = this.renderedChute ?? this.chute;
    if (chute) {
      const [x, y, z] = chute.p;
      const yaw = chute.heading-orbit;
      const distance = 8 + chute.inflate*4;
      const cx=x-distance*Math.sin(yaw), cz=z-distance*Math.cos(yaw);
      return { target: tuple(airportToWorld(x, y + 1.15 + chute.inflate*1.55, z)),
        eye: tuple(airportToWorld(cx, Math.max(y+2.6+chute.inflate*2.8,this.ground(cx,cz)+1), cz)) };
    }
    if (!this.plane || !this.mode) return null;
    const plane = this.plane;
    const pose = this.displayedAircraft(plane);
    if (this.mode === 'cabin' || cockpit) {
      const leftRight = Math.min(.75, Math.max(-.75, -orbit));
      const head: AirportPoint = this.mode === 'cabin' ? [this.cabin[0], this.cabin[1] + 1.58, this.cabin[2]] : plane.s.cockpit16.eye;
      return { attached: true, eye: tuple(airportToWorld(...aircraftPoint(head, pose))),
        target: tuple(airportToWorld(...aircraftPoint([head[0] + 5 * Math.sin(leftRight), head[1] - .25,
          head[2] + 5 * Math.cos(leftRight)], pose))) };
    }
    const angle = pose.yaw - orbit;
    const [x, y, z] = pose.p;
    const range = Math.max(35, plane.s.L * .92);
    return { eye: tuple(airportToWorld(x - range * Math.sin(angle), y + range * .35, z - range * Math.cos(angle))),
      target: tuple(airportToWorld(x + Math.sin(pose.yaw) * 8, y + 4, z + Math.cos(pose.yaw) * 8)) };
  }

  flightStatus(): string {
    if (this.chute) return this.chute.opened ? 'Parachute deployed' : 'Free fall';
    const plane = this.plane;
    if (!plane || !this.mode) return '';
    if (this.mode === 'cabin') return `${plane.s.name} cabin`;
    const r = getAirportFlightReadings(plane);
    return `${plane.s.name} · ${Math.round(r.ias)} kt · ${Math.round(r.altitude)} ft · ${Math.round(r.throttle)}% thrust · Flaps ${r.flaps} · Gear ${r.gear ? 'down' : 'up'}${r.brake ? ' · Parking brake' : ''}`;
  }

  private collisions(plane: AirportAircraft): string[] {
    const contacts: string[] = [];
    const { s } = plane;
    const points: AirportPoint[] = [[0, s.y, s.L * .43], [0,s.y,0], [0,s.y,-s.L*.41],
      [s.S*.46,s.y,-s.L*.14],[-s.S*.46,s.y,-s.L*.14]];
    visitAirportAircraftProxies(plane, ([x, y, z], radius, height) => {
      for (const box of this.navigation?.nearbyColliders(x, z, radius) ?? []) {
        const dx = Math.max(box[0] - x, 0, x - box[2]);
        const dz = Math.max(box[1] - z, 0, z - box[3]);
        if (dx * dx + dz * dz <= radius * radius && y < box[5] && y + height > box[4]) {
          contacts.push(`airport structure ${box.join(':')}`);
        }
      }
    });
    for (const other of this.sceneAircraft) {
      if (other === plane || Math.abs(plane.p[1]-other.p[1]) > 5) continue;
      // Compare fuselage/nacelle proxies instead of using a solid wingspan square.
      for (const point of points) {
        const [x, y, z] = aircraftPoint(point, plane);
        const dx = x - other.p[0], dz = z - other.p[2];
        const cross = dx * Math.cos(other.yaw) - dz * Math.sin(other.yaw);
        const along = dx * Math.sin(other.yaw) + dz * Math.cos(other.yaw);
        if (Math.abs(along) < other.s.L * .47 &&
          ((Math.abs(cross) < other.s.r + .7 && Math.abs(other.p[1] + other.s.y - y) < other.s.r + .8) ||
            (Math.abs(along) < other.s.L * .12 && Math.abs(cross) < other.s.S * .49))) {
          contacts.push(`aircraft ${other.s.id}`); break;
        }
      }
    }
    return contacts;
  }

  update(dt: number, elapsed: number, keys: ReadonlySet<string>, focus: AirportPose, quality: AirportQuality,
    playing: boolean, walker: AirportPose | null, police: readonly PoliceRoadVehicle[] = [],
    traffic: readonly RoadVehicle[] = [], policeOnFoot: readonly AirportPose[] = []): AirportPose | null {
    this.updateLoading(focus);
    if (!this.metadata || !this.navigation) return null;
    const local = tuple(worldToAirport(focus.x, focus.y, focus.z));
    this.renderer.updateStatic(local, quality);
    if (Math.hypot(local[0],local[2]) < 1050) this.renderer.loadEquipment();
    if (!playing) {
      this.renderFlight(local,quality,0);
      return null;
    }
    this.clock += dt;
    const operationFrame = gameplayFrameSeconds(elapsed);
    if (this.airfieldVisible && this.operations && this.operationsRemainder + operationFrame < OPERATIONS_STEP) {
      this.operationsRemainder += operationFrame;
    } else if (this.airfieldVisible && this.operations) {
      const operations = this.operations;
      this.standState.length = 0;
      for (const a of this.fleet) this.standState.push({id:a.id,stand:a.stand,position:a.p,
        door:aircraftPoint(a.s.door,a),cargoDoor:aircraftPoint(a.s.cargoDoor,a),hold:aircraftPoint(a.s.hold,a),
        parked:a.parked,passengerDoorOpen:a.paxOpen,cargoDoorOpen:a.cargoOpen});
      const p = walker ? tuple(worldToAirport(walker.x,walker.y,walker.z)) : null;
      const accessVehicles: AirportAccessVehicle[] = [];
      if (!walker && !this.active) accessVehicles.push({position:local,yaw:focus.yaw-AIRPORT_V27_YAW,speed:focus.speed});
      // Snapshots are supplied by the shared road systems and only used during this operation tick.
      for (const car of police) accessVehicles.push({position:tuple(worldToAirport(car.x,car.y,car.z)),
        yaw:car.yaw-AIRPORT_V27_YAW,speed:car.speed,emergency:car.emergency});
      for (const car of traffic) accessVehicles.push({position:tuple(worldToAirport(car.x,car.y,car.z)),
        yaw:car.yaw-AIRPORT_V27_YAW,speed:car.speed});
      const officers = policeOnFoot.map(({x,y,z}) => tuple(worldToAirport(x,y,z)));
      const heading = walker ? walker.yaw - AIRPORT_V27_YAW - Math.PI : 0;
      this.operationsRemainder = advanceFixedSteps(this.operationsRemainder, operationFrame, OPERATIONS_STEP, 2, step => {
        operations.update(step,p,heading,this.standState,accessVehicles,officers);
        this.airside?.update(step,local);
      }).remainder;
      if (Math.hypot(local[0],local[2]) < 900) this.renderer.updateEquipment(
        [...operations.visuals(), ...(this.airside?.visuals() ?? [])],local,290);
    }
    const turn = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    const glide = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
    const chute = this.chute;
    let landing: AirportPose | null = null;
    if (chute) {
      const pos = airportToWorld(...chute.p);
      this.localObstacles.length = 0;
      if (chute.p[1] - this.ground(chute.p[0],chute.p[2]) < 100) this.crashObstacles(pos.x,pos.z,this.localObstacles);
    }
    const plane = this.plane;
    if (plane && this.mode === 'cabin') {
      const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
      const sideways = Number(keys.has('KeyA')) - Number(keys.has('KeyD'));
      const z = clamp(this.cabin[2] + forward * dt * 1.8, plane.s.cabinStart + .3, plane.s.cockpitZ + .15);
      const x = clamp(this.cabin[0] + sideways * dt * 1.6, -plane.s.r + .24, plane.s.r - .24);
      const clear = (cx: number, cz: number) => !plane.s.cabin21.obstacles.some(([a,b,c,d]) =>
        cx > a - .18 && cx < b + .18 && cz > c - .18 && cz < d + .18);
      if (clear(this.cabin[0], z)) this.cabin[2] = z;
      if (clear(x, this.cabin[2])) this.cabin[0] = x;
    }
    if (plane && this.pendingPushback > 0) {
      this.pendingPushback = Math.max(0,this.pendingPushback-dt);
      if (!this.pendingPushback && (this.operations?.bridgeClear(plane.stand) ?? true)) toggleAirportPushback(plane);
      else this.pendingPushback = Math.max(this.pendingPushback, .001);
    }
    const controls = plane && this.mode === 'pilot' ? readAirportPilotInput(keys, plane) : ZERO_INPUT;
    const frame = advanceFixedSteps(this.flightClock, elapsed, AIRPORT_STEP, 6, step => {
      if (chute && !chute.landed) {
        this.previousChute = { p: [...chute.p], heading: chute.heading, inflate: chute.inflate };
        stepAirportParachute(chute,step,{ turn,forward:glide,deploy:false },{
          ground: (x,z) => Math.max(-AIRPORT_V27_ORIGIN.y,this.ground(x,z)),
          blocked: (x,z,y) => {
            if (this.navigation?.blocked(x,z,y)) return true;
            const p = airportToWorld(x,y,z);
            return this.localObstacles.some(o => (o.minY ?? -Infinity) < p.y+1.6 &&
              (o.maxY ?? Infinity) > p.y+.12 && pointInsideCollider(p.x,p.z,o,.32));
          },
        });
        if (chute.landed) landing = { ...airportToWorld(...chute.p), yaw: AIRPORT_V27_YAW + chute.heading + Math.PI, speed: 0 };
      }
      if (this.circuit) {
        for (const aircraft of this.circuit.aircraft) this.previousAircraft.set(aircraft,copyAircraftPose(aircraft));
        this.circuit.step(step,local,this.fleet);
      }
      for (const aircraft of this.fleet) {
        if (this.wrecks.has(aircraft)) continue;
        this.previousAircraft.set(aircraft,copyAircraftPose(aircraft));
        if (this.abandoned.has(aircraft)) {
          this.updateAbandoned(aircraft,step);
          continue;
        }
        const command = aircraft===plane ? controls : ZERO_INPUT;
        if (aircraft.parked && aircraft !== plane && aircraft.pushRemaining===0) continue;
        stepAirportAircraft(aircraft,step,command, {
          ground: (x,z) => this.ground(x,z),
          collisions: candidate => this.collisions(candidate),
        });
      }
    });
    this.flightClock = frame.remainder;
    this.renderFraction = frame.remainder / AIRPORT_STEP;
    if (landing) {
      this.chute = null;
      this.previousChute = this.renderedChute = null;
    }
    this.renderFlight(local,quality,turn);
    return landing;
  }

  private updateAbandoned(aircraft: AirportAircraft, step: number): void {
    const [x,y,z] = aircraft.p;
    this.wreckObstacles.length = 0;
    if (y-this.ground(x,z) < 100) {
      const p = airportToWorld(x,y,z);
      this.crashObstacles(p.x,p.z,this.wreckObstacles);
    }
    const wreck = stepAbandonedAircraft(aircraft,step,{
      ground: (x,z) => this.ground(x,z),
      collisions: candidate => {
        const hits = this.collisions(candidate);
        visitAirportAircraftProxies(candidate,([x,y,z],radius,height) => {
          const p = airportToWorld(x,y,z);
          for (let i=0;i<this.wreckObstacles.length;i++) {
            const obstacle = this.wreckObstacles[i];
            if ((obstacle.minY ?? -Infinity) < p.y+height && (obstacle.maxY ?? Infinity) > p.y &&
              pointInsideCollider(p.x,p.z,obstacle,radius)) hits.push(`world obstacle ${i}`);
          }
        });
        return hits;
      },
    },-AIRPORT_V27_ORIGIN.y);
    if (!wreck) return;
    this.abandoned.delete(aircraft);
    this.previousAircraft.set(aircraft,copyAircraftPose(aircraft));
    this.wrecks.set(aircraft,{...wreck,at:this.clock});
  }

  private renderFlight(local: AirportPoint, quality: AirportQuality, turn: number): void {
    if (this.chute) {
      const before = this.previousChute ?? this.chute;
      const after = this.chute, t = this.renderFraction;
      this.renderedChute = {
        p: [before.p[0]+(after.p[0]-before.p[0])*t,before.p[1]+(after.p[1]-before.p[1])*t,
          before.p[2]+(after.p[2]-before.p[2])*t],
        heading: interpolateAngle(before.heading,after.heading,t),
        inflate: before.inflate+(after.inflate-before.inflate)*t,
      };
      this.chuteView?.update(this.renderedChute.p,this.renderedChute.heading,this.renderedChute.inflate,turn);
    } else this.chuteView?.update(null);
    if (this.group.visible) this.renderer.updateAircraft(this.sceneAircraft,local,this.plane,quality,this.clock,
      a=>this.displayedAircraft(a),this.circuit?.aircraft);
    for (const wreck of this.wrecks.values()) {
      const age = this.clock-wreck.at;
      if (age < 18 && Math.hypot(wreck.p[0]-local[0],wreck.p[2]-local[2]) < 1600) {
        wreck.smoke ??= new AirportWreckView(this.group,wreck.p);
        wreck.smoke.update(age);
      } else if (wreck.smoke) {
        wreck.smoke.dispose();
        wreck.smoke = undefined;
      }
    }
  }

  appendWorldColliders(x: number, z: number, out: WorldCollider[]): void {
    if (!this.navigation || Math.abs(x - AIRPORT_V27_ORIGIN.x) > 1630 || Math.abs(z - AIRPORT_V27_ORIGIN.z) > 790) return;
    const local = worldToAirport(x, 0, z);
    for (const box of this.navigation.nearbyColliders(local.x, local.z, 30)) {
      const center = airportToWorld((box[0]+box[2])*.5, 0, (box[1]+box[3])*.5);
      out.push({ x: center.x, z: center.z, yaw: AIRPORT_V27_YAW, halfWidth: (box[2]-box[0])*.5,
        halfDepth: (box[3]-box[1])*.5, minY: AIRPORT_V27_ORIGIN.y+box[4], maxY: AIRPORT_V27_ORIGIN.y+box[5] });
    }
    this.operations?.appendDynamicWorldColliders(x, z, out);
    for (const plane of this.sceneAircraft) {
      if (!plane.grounded || plane === this.plane) continue;
      const p = airportToWorld(...plane.p);
      if (Math.hypot(x - p.x, z - p.z) > 78) continue;
      out.push({ x: p.x, z: p.z, yaw: AIRPORT_V27_YAW + plane.yaw, halfWidth: plane.s.r, halfDepth: plane.s.L * .46,
        minY: p.y + 1, maxY: p.y + plane.s.y + plane.s.r });
    }
  }

  onBoardingBridge(x: number, y: number, z: number): boolean {
    if (!this.operations || Math.abs(x - AIRPORT_V27_ORIGIN.x) > 260 || Math.abs(z - AIRPORT_V27_ORIGIN.z) > 150) return false;
    const p = worldToAirport(x, y, z);
    const deck = this.operations.bridgeFloor(p.x, p.z);
    return deck != null && Math.abs(p.y - deck) < .45;
  }

  walkSurface(x: number, z: number, previousY: number, obstacles: readonly WorldCollider[]): number | undefined | null {
    if (!this.navigation || Math.abs(x - AIRPORT_V27_ORIGIN.x) > 1570 || Math.abs(z - AIRPORT_V27_ORIGIN.z) > 710) return undefined;
    const p = worldToAirport(x, previousY, z);
    const y = this.navigation.floorHeight(p.x,p.z,p.y,.42,this.operations?.bridgeFloor(p.x,p.z));
    if (y === null) return undefined;
    if (Math.abs(y-p.y) > .62 || this.navigation.blocked(p.x,p.z,y) || this.operations?.blocksDynamic(p.x,p.z,y)) return null;
    return AIRPORT_V27_ORIGIN.y + y;
  }

  dispose(): void {
    this.closed = true;
    this.chuteView?.dispose();
    for (const wreck of this.wrecks.values()) wreck.smoke?.dispose();
    this.renderer.dispose();
  }
}
