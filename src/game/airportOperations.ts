import { clamp } from './geoMath';
import { airportToWorld, worldToAirport, AIRPORT_V27_YAW } from './airportV27Placement';
import type { WorldCollider } from './collisions';
import { AirportNavigation, airportCapsuleBox, airportDistance, type AirportNavigationData, type AirportPoint, type AirportBox } from './airportNavigation';
import { AirportCrowd, type AirportPassengerPaths } from './airportCrowd';

type Clearance = 'checkedIn' | 'security' | 'passport' | 'boarded';
type Checkpoint = 'security' | 'passport';
type GateState = 'idle' | 'entering' | 'sealing' | 'scanning' | 'collection' | 'verified' | 'exiting' | 'cancelled';
interface LaneDefinition {
  id: string; kind: Checkpoint; x: number; entry: number; exit: number; wall: number;
}
export interface AirportCheckpoint extends LaneDefinition {
  state: GateState; occupant: string | null; entryOpen: number; exitOpen: number; elapsed: number; hasTray: boolean;
}
interface Counter { approach: AirportPoint; points?: readonly AirportPoint[] }
interface ObjectDefinition {
  id: string; type: string; asset: string; position: AirportPoint; direction?: AirportPoint; travel?: number;
  halfBounds?: AirportPoint; center?: AirportPoint; autoRadius?: number; group?: string; floor?: number; phase?: number;
}
interface LiveObject extends ObjectDefinition { amount: number; target: number; current: AirportPoint; yaw: number; holdUntil: number }
interface Bridge { id: string; pivot: AirportPoint; stow: AirportPoint; cab: AirportPoint; target: 'dock' | 'retract'; docked: boolean }
interface Belt { points: readonly AirportPoint[]; speedMps: number }
export interface AirportOperationsData extends AirportNavigationData {
  checkpointV14: { lanes: readonly LaneDefinition[] };
  interactiveObjects: readonly ObjectDefinition[];
  jetBridges: readonly { id: string; pivot: AirportPoint }[];
  passengerV5: AirportNavigationData['passengerV5'] & {
    checkIn: AirportPoint; assignedGate: string; flight: string; destination: string;
    checkpoints: readonly { id: string; position: AirportPoint; waitSeconds: number }[];
  };
  v15: { checkinSpurs: readonly Counter[] };
  baggageNetwork: {
    stand: string; outbound: Belt; inbound: Belt;
    carousel: { center: AirportPoint; radius: readonly [number, number]; speedRadiansPerSecond: number };
  };
}
export interface AirportAircraftAtStand {
  id: string; stand: string; position: AirportPoint; door: AirportPoint; cargoDoor: AirportPoint; hold: AirportPoint;
  parked: boolean; passengerDoorOpen: boolean; cargoDoorOpen: boolean;
}
export interface AirportAccessVehicle {
  position: AirportPoint; yaw: number; speed: number; emergency?: boolean;
}
export interface AirportRuntimeObject {
  id: string; asset: string; position: AirportPoint; yaw: number; pitch?: number; roll?: number; scale?: AirportPoint;
}
export type AirportAction = { kind: 'notice'; message: string } | { kind: 'board'; stand: string; aircraftId: string };
export interface AirportBag {
  id: string; state: 'ground' | 'carried' | 'outbound' | 'waiting' | 'loading' | 'loaded' | 'unloading' | 'inbound' | 'carousel';
  owner: string; position: AirportPoint; yaw: number;
}

function checkpointLeaves(lane: AirportCheckpoint, z: number, openness: number) {
  const angle=openness*Math.PI*.5*(z===lane.exit?-1:1);
  return [{x:lane.x-.795,yaw:angle},{x:lane.x+.795,yaw:Math.PI-angle}];
}

const distance3 = (a: AirportPoint, b: AirportPoint) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mix = (a: AirportPoint, b: AirportPoint, t: number): AirportPoint =>
  [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const ease = (a: number, b: number, step: number) => a + clamp(b - a, -step, step);
const near = (a: AirportPoint, b: AirportPoint, radius: number, vertical = 1.1) =>
  Math.abs(a[1] - b[1]) < vertical && airportDistance(a, b) < radius;

const PARKING_ARM_LENGTH = 4;
const PARKING_ARM_HALF_DEPTH = .055;
const PARKING_ARM_HEIGHT = .15;

export class AirportOperations {
  readonly navigation: AirportNavigation;
  readonly lanes: AirportCheckpoint[];
  readonly crowd: AirportCrowd;
  readonly clearance: Record<Clearance, boolean> = { checkedIn: false, security: false, passport: false, boarded: false };
  readonly bag: AirportBag;
  readonly suitcaseEnabled: boolean;
  private readonly objects: LiveObject[];
  private readonly parkingArms: LiveObject[];
  private readonly bridges: Bridge[];
  private readonly boxes: AirportBox[] = [];
  private readonly counters: readonly Counter[];
  private readonly lift?: LiveObject;
  private planes: readonly AirportAircraftAtStand[] = [];
  private feet: AirportPoint | null = null;
  private pending = 0;
  private selectedGate: string;
  private now = 0;
  private notice = '';
  private noticeUntil = 0;
  private belt: Belt | null = null;
  private beltIndex = 0;
  private beltProgress = 0;

  constructor(private readonly data: AirportOperationsData, paths: AirportPassengerPaths, config: { suitcase?: boolean } = {}) {
    this.selectedGate = data.passengerV5.assignedGate;
    this.navigation = new AirportNavigation(data);
    this.lanes = data.checkpointV14.lanes.map(l => ({ ...l, state: 'idle', occupant: null, entryOpen: 0,
      exitOpen: 0, elapsed: 0, hasTray: false }));
    this.objects = data.interactiveObjects.map(o => ({ ...o, amount: 0, target: 0, current: o.position, yaw: 0, holdUntil: 0 }));
    this.parkingArms = this.objects.filter(o => o.type === 'parkingArm');
    this.lift = this.objects.find(o => o.type === 'lift');
    this.bridges = data.jetBridges.map(b => {
      const stow: AirportPoint = [b.pivot[0], b.pivot[1], -103];
      return { ...b, cab: stow, stow, target: 'dock', docked: false };
    });
    this.counters = [{ approach: data.passengerV5.checkIn, points: data.baggageNetwork.outbound.points }, ...data.v15.checkinSpurs];
    this.bag = { id: data.passengerV5.flight + '-001', state: 'ground', owner: 'player', position: [1.2, .12, 95], yaw: 0 };
    this.suitcaseEnabled = config.suitcase ?? true;
    this.crowd = new AirportCrowd(paths, this.lanes, this.navigation,
      (p, radius, height) => this.blocksDynamic(p[0], p[2], p[1], radius, height));
    this.updateObjects(0, null, [], []);
  }

  get assignedGate(): string { return this.selectedGate; }

  get status(): string { return this.now < this.noticeUntil ? this.notice : ''; }
  get journey(): string {
    const step = this.clearance.boarded ? 'Walk down the jet bridge to the aircraft door'
      : this.clearance.passport ? 'Follow signs to your boarding gate'
      : this.clearance.security ? 'Continue to passport control'
      : this.clearance.checkedIn ? 'Follow signs to security'
      : 'Go to a check-in counter for your boarding pass';
    const { flight, destination } = this.data.passengerV5;
    const assignedGate = this.selectedGate;
    return [step, flight + ' ' + destination, assignedGate].join(' · ');
  }

  private tell(message: string): AirportAction {
    this.notice = message;
    this.noticeUntil = this.now + 5;
    return { kind: 'notice', message };
  }

  private laneNear(p: AirportPoint): AirportCheckpoint | undefined {
    return this.lanes.find(l => Math.abs(p[0] - l.x) < 1.05 && Math.abs(p[1] - .12) < .7 &&
      p[2] > l.exit - 1.8 && p[2] < l.entry + 1.8);
  }

  private counter(p: AirportPoint): Counter | null {
    if (Math.abs(p[1] - .12) > 1.1) return null;
    const best = this.counters.reduce((a, b) => airportDistance(p, b.approach) < airportDistance(p, a.approach) ? b : a);
    if (airportDistance(p, best.approach) < 3.2) return best;
    return Math.abs(p[0]) <= 20.5 && p[2] >= 46.3 && p[2] <= 51.2 ? { approach: p } : null;
  }

  private gateNear(p: AirportPoint) {
    return this.data.passengerV5.checkpoints.find(c => c.id.startsWith('boarding_') && near(p, c.position, 3.8));
  }

  boardAt(p: AirportPoint): AirportAircraftAtStand | undefined {
    return this.planes.find(a => a.parked && a.passengerDoorOpen && this.clearance.boarded &&
      a.stand === this.selectedGate && this.bridgeReady(a.stand) &&
      // The player approaches along the cab centre, 1.7 m from the door.
      near(p, [a.door[0] + .85, a.door[1], a.door[2]], 2, .55));
  }

  prompt(p: AirportPoint): string {
    if (this.boardAt(p)) return 'E · Enter aircraft cabin';
    const lane = this.laneNear(p);
    if (lane) {
      if (lane.occupant && lane.occupant !== 'player') return 'Checkpoint occupied. Choose another lane.';
      if (lane.state === 'idle') return lane.kind === 'security'
        ? 'E · Start screening (no bag required)' : 'E · Submit boarding pass and passport';
      if (lane.state === 'collection') return 'E · Collect belongings';
      if (lane.state === 'verified') return 'Proceed through the exit';
      if (lane.state === 'cancelled') return 'Leave via the entrance to retry';
      if (lane.state === 'scanning' && lane.kind === 'security' && p[2] >= lane.wall - .4) return 'Walk through the detector';
      return lane.state === 'entering' ? 'Enter when the barrier opens' : 'Verification in progress';
    }
    const counter = this.counter(p);
    if (counter) {
      if (!this.clearance.checkedIn) return 'E · Get boarding pass';
      if (this.bag.state === 'carried' && counter.points) return 'K · Check optional suitcase';
      return 'Boarding pass issued. Proceed to security.';
    }
    const gate = this.gateNear(p);
    if (gate) {
      if (gate.id !== 'boarding_' + this.selectedGate) return 'E · Choose flight at gate ' + gate.id.slice('boarding_'.length);
      if (this.pending) return 'Checking boarding pass';
      return this.clearance.boarded ? 'Proceed towards the boarding bridge' : 'E · Scan boarding pass';
    }
    if (this.bagNear(p)) return 'E · Pick up suitcase';
    if (this.unloadNear(p)) return 'E · Unload suitcase to reclaim';
    if (this.lift?.center && near(p, this.lift.center, 2.2, 4)) return 'E · Operate lift';
    if (this.hangarNear(p)) return 'E · Toggle hangar door';
    return '';
  }

  interact(p: AirportPoint): AirportAction | null {
    const aircraft = this.boardAt(p);
    if (aircraft) return { kind: 'board', stand: aircraft.stand, aircraftId: aircraft.id };
    const lane = this.laneNear(p);
    if (lane) {
      if (lane.occupant && lane.occupant !== 'player') return this.tell('Checkpoint occupied.');
      if (lane.state === 'idle') {
        if (!(lane.kind === 'security' ? this.clearance.checkedIn : this.clearance.security)) {
          return this.tell(lane.kind === 'security' ? 'Check in before security.' : 'Complete security screening first.');
        }
        if (p[2] < lane.entry + .08) return this.tell('Use the reader on the entrance side.');
        lane.occupant = 'player';
        lane.state = 'entering';
        lane.elapsed = 0;
        lane.hasTray = lane.kind === 'security' && this.bag.state === 'carried';
        return this.tell('Enter when the barrier opens.');
      }
      if (lane.state === 'collection' && p[2] < lane.wall - .45 && p[2] > lane.exit + .08) {
        lane.state = 'verified';
        return this.tell('Belongings collected. Exit barrier opening.');
      }
      return this.tell('Follow the checkpoint instructions.');
    }
    if (this.counter(p)) {
      this.clearance.checkedIn = true;
      return this.tell('Boarding pass issued · ' + this.data.passengerV5.flight + ' · Gate ' + this.selectedGate);
    }
    const gate = this.gateNear(p);
    if (gate) {
      if (!this.clearance.passport) return this.tell('Complete passport control first.');
      const stand = gate.id.slice('boarding_'.length);
      const plane = this.planes.find(a => a.stand === stand && a.parked && a.passengerDoorOpen);
      if (!plane) return this.tell('Aircraft unavailable at this gate.');
      if (this.selectedGate !== stand) {
        this.selectedGate = stand;
        this.clearance.boarded = false;
        this.pending = 0;
      }
      if (this.clearance.boarded) return this.tell('Proceed towards the boarding bridge.');
      if (!this.pending) this.pending = gate.waitSeconds;
      return this.tell('Checking boarding pass…');
    }
    if (this.bagNear(p)) {
      this.bag.state = 'carried';
      this.bag.owner = 'player';
      return this.tell('Carrying ' + this.bag.id);
    }
    const cargo = this.unloadNear(p);
    if (cargo) {
      this.startBelt('unloading', { points: [cargo.hold, cargo.cargoDoor, [cargo.cargoDoor[0] + 5.2, .68, cargo.cargoDoor[2]],
        this.data.baggageNetwork.inbound.points[0]], speedMps: 1.15 });
      return this.tell('Suitcase unloading for reclaim.');
    }
    if (this.lift?.center && near(p, this.lift.center, 2.2, 4)) {
      this.lift.target = 1 - this.lift.target;
      return this.tell('Lift called.');
    }
    const hangar = this.hangarNear(p);
    if (hangar) {
      const target = 1 - hangar.target;
      for (const panel of this.objects) if (panel.group === hangar.group) panel.target = target;
      return this.tell(target ? 'Opening hangar.' : 'Closing hangar.');
    }
    return null;
  }

  bagAction(p: AirportPoint, heading: number): AirportAction | null {
    if (!this.suitcaseEnabled) return null;
    const counter = this.counter(p);
    if (counter) {
      if (!counter.points) return this.tell('Use a counter with a connected weighing belt.');
      if (this.bag.state !== 'carried') return this.tell('Suitcase optional. Your boarding pass is unaffected.');
      this.clearance.checkedIn = true;
      this.bag.owner = 'airport';
      this.startBelt('outbound', { points: counter.points, speedMps: this.data.baggageNetwork.outbound.speedMps });
      return this.tell('Checked suitcase ' + this.bag.id);
    }
    if (this.bag.state !== 'carried') return null;
    this.bag.state = 'ground';
    this.bag.position = [p[0] + Math.sin(heading) * .65, p[1] + .06, p[2] + Math.cos(heading) * .65];
    this.bag.yaw = heading;
    return this.tell('Suitcase placed on the ground.');
  }

  cancelScreening(p: AirportPoint): void {
    const lane = this.laneNear(p);
    if (lane?.occupant === 'player' && lane.state !== 'exiting') {
      lane.state = 'cancelled';
      lane.elapsed = 0;
    }
  }

  private hangarNear(p: AirportPoint) {
    return this.objects.find(o => o.type === 'hangarDoor' && o.center && near(p, o.center, 8));
  }
  private bagNear(p: AirportPoint) {
    return this.suitcaseEnabled && (this.bag.state === 'ground' || this.bag.state === 'carousel') && near(p, this.bag.position, 2);
  }
  private unloadNear(p: AirportPoint) {
    const cargo = this.cargoAircraft();
    return this.bag.state === 'loaded' && cargo?.parked && cargo.cargoDoorOpen && near(p, cargo.cargoDoor, 8, 5) ? cargo : null;
  }
  private cargoAircraft() { return this.planes.find(a => a.stand === this.data.baggageNetwork.stand); }

  baggageInTransfer(id: string): boolean {
    return this.suitcaseEnabled && this.cargoAircraft()?.id === id &&
      ['outbound', 'waiting', 'loading', 'unloading'].includes(this.bag.state);
  }

  private startBelt(state: AirportBag['state'], belt: Belt): void {
    this.bag.state = state;
    this.bag.position = belt.points[0];
    this.belt = belt;
    this.beltIndex = 0;
    this.beltProgress = 0;
  }

  private moveBag(dt: number, p: AirportPoint | null, heading: number): void {
    if (!this.suitcaseEnabled) return;
    if (this.bag.state === 'carried' && p) {
      this.bag.position = [p[0] + .5 * Math.cos(heading), p[1] + .34, p[2] - .5 * Math.sin(heading)];
      this.bag.yaw = heading;
    }
    const plane = this.cargoAircraft();
    if (this.bag.state === 'loaded' && plane?.id === this.bag.owner) this.bag.position = plane.hold;
    if (this.bag.state === 'waiting' && plane?.parked && plane.cargoDoorOpen) {
      const d = plane.cargoDoor;
      this.startBelt('loading', { points: [this.bag.position, [25, .68, -148], [d[0] + 6.5, .68, d[2]],
        [d[0] + 5.2, .68, d[2]], d, plane.hold], speedMps: 1.15 });
    }
    if (this.bag.state === 'carousel') {
      const { center, radius, speedRadiansPerSecond } = this.data.baggageNetwork.carousel;
      const angle = this.now * speedRadiansPerSecond;
      this.bag.position = [center[0] + radius[0] * Math.cos(angle), center[1], center[2] + radius[1] * Math.sin(angle)];
      this.bag.yaw = -angle;
    }
    if (!this.belt || (['loading', 'unloading'].includes(this.bag.state) && (!plane?.parked || !plane.cargoDoorOpen))) return;
    const points = this.belt.points;
    let remaining = dt * this.belt.speedMps;
    while (this.beltIndex + 1 < points.length) {
      const a = points[this.beltIndex], b = points[this.beltIndex + 1];
      const span = distance3(a, b), left = span - this.beltProgress;
      if (span > 1e-5 && remaining < left) {
        this.beltProgress += remaining;
        this.bag.position = mix(a, b, this.beltProgress / span);
        this.bag.yaw = Math.atan2(b[0] - a[0], b[2] - a[2]);
        return;
      }
      remaining -= left;
      this.beltIndex++;
      this.beltProgress = 0;
    }
    this.belt = null;
    this.bag.position = points.at(-1)!;
    if (this.bag.state === 'outbound') this.bag.state = 'waiting';
    else if (this.bag.state === 'loading' && plane) {
      this.bag.state = 'loaded';
      this.bag.owner = plane.id;
    } else if (this.bag.state === 'unloading') {
      this.bag.owner = 'airport';
      this.startBelt('inbound', this.data.baggageNetwork.inbound);
    } else if (this.bag.state === 'inbound') this.bag.state = 'carousel';
  }

  private updateLane(lane: AirportCheckpoint, dt: number, feet: AirportPoint | null): void {
    lane.elapsed += dt;
    const present = feet && Math.abs(feet[0] - lane.x) < 1.1 && Math.abs(feet[1] - .12) < .8;
    const z = present ? feet[2] : Infinity;
    const change = (state: GateState) => { lane.state = state; lane.elapsed = 0; };
    if (lane.occupant === 'player') {
      if (lane.state === 'entering' && z < lane.entry - .5) change('sealing');
      if (lane.state === 'sealing' && lane.entryOpen <= .01) change('scanning');
      if (lane.state === 'scanning' && lane.elapsed >= (lane.kind === 'passport' ? 2.8 : 1.8) &&
        (lane.kind === 'passport' || z <= lane.wall - .42)) change(lane.hasTray ? 'collection' : 'verified');
      if (lane.state === 'verified' && z < lane.exit - .5) {
        this.clearance[lane.kind] = true;
        change('exiting');
      }
      if ((lane.state === 'entering' || lane.state === 'scanning' || lane.state === 'collection') &&
        (lane.elapsed > 24 || (!present && lane.elapsed > 1.2))) change('cancelled');
      if ((lane.state === 'exiting' && lane.elapsed > .6) ||
        (lane.state === 'cancelled' && (z > lane.entry + .65 || lane.elapsed > 12))) {
        change('idle'); lane.occupant = null; lane.hasTray = false;
      }
    }
    lane.entryOpen = ease(lane.entryOpen, lane.state === 'entering' || lane.state === 'cancelled' ? 1 : 0, 2.45 * dt);
    lane.exitOpen = ease(lane.exitOpen, lane.state === 'verified' || lane.state === 'exiting' ? 1 : 0, 2.45 * dt);
  }

  private updateParkingArm(arm: LiveObject, dt: number, feet: AirportPoint | null, vehicles: readonly AirportAccessVehicle[]): void {
    const center: AirportPoint = arm.center ?? [arm.position[0]+PARKING_ARM_LENGTH*.5, arm.position[1]-.78, arm.position[2]];
    const approaching = vehicles.some(({ position, yaw, speed, emergency }) => {
      const dx = center[0]-position[0], dz = center[2]-position[2];
      if (Math.abs(position[1]-center[1]) > 1.35 || Math.abs(dx) > 7) return false;
      if (Math.abs(dz) < 7) return true;
      const lookahead = Math.min(52, 7 + Math.abs(speed) * (emergency ? 1.25 : .95));
      if (Math.abs(dz) > lookahead) return false;
      const direction = speed < 0 ? -1 : 1;
      const fx = -Math.sin(yaw)*direction, fz = -Math.cos(yaw)*direction;
      const ahead = dx*fx + dz*fz;
      return ahead > 0 && ahead <= lookahead && Math.abs(dx*fz-dz*fx) < 7;
    });
    if (approaching || (feet && near(feet,center,7))) arm.holdUntil = this.now + 1;
    const open = this.now < arm.holdUntil;
    arm.amount = ease(arm.amount, open ? 1 : 0, dt * (open ? 2 : 1));
    arm.yaw = arm.amount * Math.PI * .5;
  }

  private updateObjects(dt: number, feet: AirportPoint | null, vehicles: readonly AirportAccessVehicle[],
    police: readonly AirportPoint[]): void {
    this.boxes.length = 0;
    for (const o of this.objects) {
      if (o.type === 'parkingArm') {
        this.updateParkingArm(o,dt,feet,vehicles);
        continue;
      }
      if (o.type === 'slideDoor') {
        const center = o.center;
        const range = o.autoRadius ?? 4;
        o.target = center && ((feet && near(feet, center, range, 2)) ||
          police.some(pose => near(pose, center, range, 2))) ? 1 : 0;
      }
      if (o.group?.startsWith('boarding_')) o.target = this.clearance.boarded &&
        o.group === 'boarding_' + this.selectedGate ? 1 : 0;
      const lane = this.lanes.find(l => o.group === l.id || o.id.startsWith(l.id));
      if (lane) {
        const entry = Math.abs(o.position[2] - lane.entry) < Math.abs(o.position[2] - lane.exit);
        o.target = entry ? lane.entryOpen : lane.exitOpen;
      }
      o.amount = dt ? ease(o.amount, o.target, dt * (o.type === 'lift' ? .35 : 2.4)) : o.amount;
      const t = lane ? o.target : o.amount;
      const direction = o.direction ?? [0, 0, 0];
      const distance = t * (o.travel ?? 0);
      o.current = [o.position[0] + direction[0] * distance, o.position[1] + direction[1] * distance,
        o.position[2] + direction[2] * distance];
      if (o.halfBounds && t < .93) {
        const [x, y, z] = o.current, [w, h, d] = o.halfBounds;
        this.boxes.push([x-w,z-d,x+w,z+d,y,y+Math.max(h * 2, .12)]);
      }
    }
    // The visible leaf and each narrow collision segment use the same swing.
    for (const lane of this.lanes) {
      for (const [z, open] of [[lane.entry, lane.entryOpen], [lane.exit, lane.exitOpen]]) {
        for (const { x, yaw } of checkpointLeaves(lane,z,open)) {
          const dx=Math.cos(yaw)*.795/8, dz=-Math.sin(yaw)*.795/8;
          for (let i=0;i<8;i++) {
            const ax=x+dx*i, az=z+dz*i, bx=ax+dx, bz=az+dz;
            this.boxes.push([Math.min(ax,bx)-.045,Math.min(az,bz)-.045,
              Math.max(ax,bx)+.045,Math.max(az,bz)+.045,.48,1.55]);
          }
        }
      }
    }
  }

  private updateBridges(dt: number): void {
    for (const bridge of this.bridges) {
      const a = this.planes.find(p => p.stand === bridge.id);
      const target = a?.parked && a.passengerDoorOpen && bridge.target === 'dock'
        ? [a.door[0]+1.7,a.door[1],a.door[2]] as const : bridge.stow;
      const distance = distance3(bridge.cab,target);
      const occupied = this.feet && this.feet[2] < bridge.pivot[2]+.15 && this.feet[2] > bridge.cab[2]-.25 &&
        Math.abs(this.feet[0]-bridge.pivot[0]) < 2.5 && Math.abs(this.feet[1]-bridge.pivot[1]) < .55;
      if (distance > 1e-5 && !occupied) bridge.cab = mix(bridge.cab,target,Math.min(1,dt * 2.8 / distance));
      bridge.docked = !!a?.parked && bridge.target === 'dock' && distance3(bridge.cab,target)<.08;
    }
  }

  commandBridge(id: string, dock: boolean): void {
    const bridge = this.bridges.find(b => b.id === id);
    if (bridge) bridge.target = dock ? 'dock' : 'retract';
  }

  bridgeReady(id: string): boolean {
    return this.bridges.some(b => b.id === id && b.docked);
  }

  bridgeClear(id: string): boolean {
    const bridge = this.bridges.find(b => b.id === id);
    return !bridge || distance3(bridge.cab, bridge.stow) < .08;
  }

  bridgeFloor(x: number,z: number): number | null {
    for (const b of this.bridges) {
      if (z > b.pivot[2] + .35 || z < b.cab[2] - .7) continue;
      const t = clamp((z - b.pivot[2]) / (b.cab[2] - b.pivot[2]),0,1);
      const cx = b.pivot[0] + (b.cab[0]-b.pivot[0])*t;
      if (Math.abs(x-cx) <= (t>.82 ? 2.65 : 1.55)) return b.pivot[1]+(b.cab[1]-b.pivot[1])*t;
    }
    return null;
  }

  update(dt: number, feet: AirportPoint | null, heading: number, aircraft: readonly AirportAircraftAtStand[],
    vehicles: readonly AirportAccessVehicle[] = [], police: readonly AirportPoint[] = []): void {
    this.now += dt;
    this.feet = feet;
    this.planes = aircraft;
    for (const lane of this.lanes) this.updateLane(lane,dt,feet);
    if (this.pending > 0) {
      this.pending = Math.max(0,this.pending-dt);
      if (!this.pending && feet && this.gateNear(feet)?.id === 'boarding_' + this.selectedGate) {
        this.clearance.boarded = true;
        this.tell('Boarding approved. Walk to the end of the jet bridge.');
      }
    }
    this.updateBridges(dt);
    this.updateObjects(dt,feet,vehicles,police);
    this.moveBag(dt,feet,heading);
    this.crowd.update(dt, feet);
  }

  blocksDynamic(x: number, z: number, feetY: number, radius = .32, height = 1.78): boolean {
    if (this.boxes.some(box => airportCapsuleBox(x,z,feetY,radius,height,box))) return true;
    return this.parkingArms.some(({position: [px,py,pz],yaw}) => {
      const dx = x-px, dz = z-pz;
      if (Math.abs(dx)>PARKING_ARM_LENGTH+radius || Math.abs(dz)>PARKING_ARM_LENGTH+radius) return false;
      const cos = Math.cos(yaw), sin = Math.sin(yaw);
      return airportCapsuleBox(dx*cos-dz*sin,dx*sin+dz*cos,feetY,radius,height,
        [0,-PARKING_ARM_HALF_DEPTH,PARKING_ARM_LENGTH,PARKING_ARM_HALF_DEPTH,py,py+PARKING_ARM_HEIGHT]);
    });
  }

  appendDynamicWorldColliders(x: number, z: number, out: WorldCollider[]): void {
    const p = worldToAirport(x,0,z);
    for (const [a,b,c,d,low,high] of this.boxes) {
      if (Math.max(a-p.x, p.x-c, b-p.z, p.z-d) > 25) continue;
      const center = airportToWorld((a+c)*.5,0,(b+d)*.5);
      const y = airportToWorld(0,low,0).y;
      out.push({x:center.x,z:center.z,yaw:AIRPORT_V27_YAW,halfWidth:(c-a)*.5,halfDepth:(d-b)*.5,
        minY:y,maxY:y+high-low});
    }
    const half = PARKING_ARM_LENGTH*.5;
    for (const {position: [px,py,pz],yaw} of this.parkingArms) {
      if (Math.abs(px-p.x)>25+half || Math.abs(pz-p.z)>25+half) continue;
      const center = airportToWorld(px+Math.cos(yaw)*half,py,pz-Math.sin(yaw)*half);
      out.push({x:center.x,z:center.z,yaw:AIRPORT_V27_YAW+yaw,halfWidth:half,halfDepth:PARKING_ARM_HALF_DEPTH,
        minY:center.y,maxY:center.y+PARKING_ARM_HEIGHT});
    }
  }

  visuals(): AirportRuntimeObject[] {
    const out: AirportRuntimeObject[] = [];
    for (const object of this.objects) {
      out.push({id:object.id,asset:object.asset,position:object.current,yaw:object.yaw});
    }
    for (const lane of this.lanes) {
      for (const [end,z,open] of [['entry',lane.entry,lane.entryOpen],['exit',lane.exit,lane.exitOpen]] as const) {
        for (const [side, leaf] of checkpointLeaves(lane,z,open).entries()) {
          for (const asset of ['checkpoint15_swing','checkpoint15_swing_glass']) {
            out.push({ id:`${lane.id} ${end} ${side} ${asset}`, asset, position:[leaf.x,.12,z], yaw:leaf.yaw });
          }
        }
        out.push({ id:`${lane.id} ${end} signal`,asset:open>.97?'gate_green':lane.state==='idle'?'gate_red':'gate_amber',
          position:[lane.x+.88,1.72,z+.17],yaw:0 });
      }
    }
    if (this.suitcaseEnabled) out.push({id:this.bag.id,asset:'suitcase',position:this.bag.position,yaw:this.bag.yaw});
    for (const b of this.bridges) {
      const end: AirportPoint = [b.cab[0],b.cab[1],b.cab[2]+1.58];
      const dx=end[0]-b.pivot[0], dz=end[2]-b.pivot[2], dy=end[1]-b.pivot[1];
      const horizontal=Math.hypot(dx,dz), length=Math.hypot(horizontal,dy);
      const yaw=Math.atan2(-dx,-dz), pitch=-Math.atan2(dy,horizontal);
      const add=(part: string, position: AirportPoint, scale?: AirportPoint, suffix = '', aligned = true) => out.push({
        id:b.id+' '+part+suffix, asset:'bridge13_'+part, position, yaw:aligned?yaw:0, pitch:aligned?pitch:0, scale,
      });
      const outer=Math.min(21,length*.65), innerStart=Math.max(0,length-21);
      add('rotunda',b.pivot,undefined,'',false);
      for (const part of ['outer','outer_glass']) add(part,b.pivot,[1,1,outer]);
      const inner=mix(b.pivot,end,innerStart/Math.max(1,length));
      for (const part of ['inner','inner_glass']) add(part,inner,[1,1,length-innerStart]);
      for (let s=1.6;s<length-.5;s+=2.5) add('frame',mix(b.pivot,end,s/length),[s<outer?1:.91,1,1],String(s));
      add('cab',b.cab,undefined,'',false);
      add('cab_glass',b.cab,undefined,'',false);
      const bogie=mix(b.pivot,end,.82);
      add('bogie',[bogie[0],0,bogie[2]]);
      add('lift',[bogie[0],.65,bogie[2]],[1,Math.max(.1,bogie[1]-.65),1]);
    }
    out.push(...this.crowd.visuals());
    return out;
  }
}
