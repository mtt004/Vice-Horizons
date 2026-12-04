import { clamp } from './geoMath';

export type AirportVec3 = [number, number, number];
type ReadonlyVec3 = readonly [number, number, number];

export interface AirportAircraftJoint {
  pivot: AirportVec3;
  axis: AirportVec3;
  kind: string;
  side: number;
}

/** Geometry and aerodynamic metadata from the aircraft model.json files. */
export interface AirportAircraftSpec {
  id: string;
  name: string;
  L: number;
  S: number;
  H: number;
  r: number;
  y: number;
  floor: number;
  area: number;
  mass: number;
  thrust: number;
  eng: number;
  ex: number;
  el: number;
  aisle: number;
  door: AirportVec3;
  cargoDoor: AirportVec3;
  hold: AirportVec3;
  park: AirportVec3;
  paxZ: number;
  cockpitZ: number;
  cabinStart: number;
  cabinEnd: number;
  articulations: Record<string, AirportAircraftJoint>;
  cockpit16: { eye: AirportVec3; lookPitch: number };
  cabin21?: { aisles: number[]; aisleWidth: number; bounds: [number, number]; obstacles: [number, number, number, number][] };
  aero16?: Partial<{
    cl0: number;
    liftSlope: number;
    maxCleanCL: number;
    maxFlapCL: number;
    cd0: number;
    inducedDrag: number;
    spoolUp: number;
    spoolDown: number;
  }>;
}

export interface AirportFlightInput {
  /** Throttle lever movement and pitch/turn commands are in [-1, 1]. */
  throttle: number;
  pitch: number;
  turn: number;
  brake: boolean;
  reverseTaxi?: boolean;
}

export const idleAirportFlightInput: Readonly<AirportFlightInput> = Object.freeze({
  throttle: 0, pitch: 0, turn: 0, brake: false,
});

export interface AirportFlightEnvironment {
  /** Local ground elevation. The host returns its terrain beyond the airport. */
  ground(x: number, z: number): number;
  wind?: ReadonlyVec3;
  payloadKg?: number;
  assist?: boolean;
  /** Stable keys allow aircraft to leave an existing overlap without repeatedly taking damage. */
  collisions?(aircraft: AirportAircraft): readonly string[];
}

interface Actuators { elev: number; ail: number; rud: number }
interface FlightBody {
  vel: AirportVec3;
  omega: AirportVec3;
  act: Actuators;
  flap: number;
  gear: number;
  spoiler: number;
  trim: number;
  landed: boolean;
  contactTime: number;
}

export interface AirportTouchdown {
  p: AirportVec3;
  sink: number;
  runway: boolean;
  partialGear?: number;
}

export interface AirportFlightForces {
  mass: number;
  lift: number;
  drag: number;
  thrust: number;
  weight: number;
  aoa: number;
  beta: number;
  stall: boolean;
  airspeed: number;
  rolling: number;
  brakeForce: number;
  normal: number;
}

export interface AirportAircraft {
  readonly id: string;
  readonly s: AirportAircraftSpec;
  p: AirportVec3;
  yaw: number;
  pitch: number;
  roll: number;
  /** Horizontal and vertical speed, m/s. Use body.vel for world-local velocity components. */
  v: number;
  vy: number;
  throttle: number;
  engine: number;
  flaps: number;
  gear: boolean;
  brake: boolean;
  reverse: boolean;
  grounded: boolean;
  parked: boolean;
  damage: number;
  landings: number;
  maxAltitude: number;
  flightSeconds: number;
  pushRemaining: number;
  paxOpen: boolean;
  cargoOpen: boolean;
  fan: number;
  body: FlightBody | null;
  forces?: AirportFlightForces;
  touchdown?: AirportTouchdown;
  lastCollision?: { keys: readonly string[]; speed: number };
  accumulated: number;
}

const TICK = 1 / 60;
const GRAVITY = 9.81;
const RAD = Math.PI / 180;
const STILL_AIR: ReadonlyVec3 = [0, 0, 0];
const WING_FRACTIONS = [0.30, 0.27, 0.23, 0.20];
const WING_STATIONS = [0.13, 0.27, 0.39, 0.47];
const WING_MEAN = WING_FRACTIONS.reduce((sum, weight, i) => sum + weight * WING_STATIONS[i], 0);
type Attitude = Pick<AirportAircraft, 'yaw' | 'pitch' | 'roll'>;
type Basis = [AirportVec3, AirportVec3, AirportVec3];

const add = (a: ReadonlyVec3, b: ReadonlyVec3): AirportVec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const subtract = (a: ReadonlyVec3, b: ReadonlyVec3): AirportVec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (v: ReadonlyVec3, k: number): AirportVec3 => [v[0] * k, v[1] * k, v[2] * k];
const dot = (a: ReadonlyVec3, b: ReadonlyVec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: ReadonlyVec3, b: ReadonlyVec3): AirportVec3 =>
  [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const magnitude = (a: ReadonlyVec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: ReadonlyVec3): AirportVec3 => scale(a, 1 / Math.max(1e-9, magnitude(a)));
const moveToward = (now: number, goal: number, limit: number): number => now + clamp(goal - now, -limit, limit);
const densityAt = (y: number): number => 1.225 * Math.exp(-Math.max(0, y) / 8500);

function aircraftBasis({ yaw, pitch, roll }: Attitude): Basis {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  return [
    [cr * cy - sr * sp * sy, sr * cp, -cr * sy - sr * sp * cy],
    [-sr * cy - cr * sp * sy, cr * cp, sr * sy - cr * sp * cy],
    [cp * sy, sp, cp * cy],
  ];
}

function rotate(basis: Basis, vector: ReadonlyVec3): AirportVec3 {
  return add(add(scale(basis[0], vector[0]), scale(basis[1], vector[1])), scale(basis[2], vector[2]));
}

function project(basis: Basis, vector: ReadonlyVec3): AirportVec3 {
  return [dot(basis[0], vector), dot(basis[1], vector), dot(basis[2], vector)];
}

/** Same transform as V27 rotatePlane/planeWorld. Heading in metadata is a separate convention. */
export function aircraftPoint(point: ReadonlyVec3, a: Pick<AirportAircraft, 'p' | 'yaw' | 'pitch' | 'roll'>): AirportVec3 {
  return add(a.p, rotate(aircraftBasis(a), point));
}

export function aircraftLocal(point: ReadonlyVec3, a: Pick<AirportAircraft, 'p' | 'yaw' | 'pitch' | 'roll'>): AirportVec3 {
  return project(aircraftBasis(a), subtract(point, a.p));
}

export function createAirportAircraft(
  spec: AirportAircraftSpec, position: ReadonlyVec3, yaw = 0, parked = true,
): AirportAircraft {
  return {
    id: spec.id, s: spec, p: [...position], yaw, pitch: 0, roll: 0, v: 0, vy: 0,
    throttle: 0, engine: 0, flaps: 1, gear: true, brake: true, reverse: false,
    grounded: true, parked, paxOpen: parked, cargoOpen: parked, damage: 0,
    landings: 0, maxAltitude: Math.max(0, position[1]), flightSeconds: 0, pushRemaining: 0,
    fan: 0, accumulated: 0, body: null,
  };
}

/** Vice Horizons controls. S reduces throttle in flight and backs up at taxi pace once stopped. */
export function readAirportPilotInput(keys: ReadonlySet<string>, aircraft: AirportAircraft): AirportFlightInput {
  const forward = keys.has('KeyW'), back = keys.has('KeyS') && !forward;
  const velocity = aircraft.body?.vel;
  const forwardSpeed = velocity
    ? velocity[0] * Math.sin(aircraft.yaw) + velocity[2] * Math.cos(aircraft.yaw)
    : aircraft.v;
  const reverseTaxi = back && aircraft.grounded && !aircraft.brake && forwardSpeed <= .5 && aircraft.throttle < .28;
  return {
    throttle: reverseTaxi ? (forwardSpeed > -3 ? 1 : -.5) : Number(forward) - Number(back),
    pitch: Number(keys.has('ArrowDown')) - Number(keys.has('ArrowUp')),
    turn: Number(keys.has('ArrowRight') || keys.has('KeyD')) - Number(keys.has('ArrowLeft') || keys.has('KeyA')),
    brake: keys.has('Space') || (back && aircraft.grounded && !reverseTaxi && !aircraft.reverse),
    reverseTaxi,
  };
}

function initialBody(a: AirportAircraft): FlightBody {
  const { s } = a;
  const q = 0.5 * densityAt(a.p[1]) * Math.hypot(a.v, a.vy) ** 2;
  const cl = s.mass * GRAVITY / Math.max(q * s.area, s.mass * GRAVITY * 0.35);
  const alpha = clamp((cl - (s.aero16?.cl0 ?? 0.25) - a.flaps * 0.27) / (s.aero16?.liftSlope ?? 4.9), -0.07, 0.16);
  const trim = clamp(0.018 * cl / (0.41 * 0.19 * 3.65) - 0.65 * alpha, -0.16, 0.13);
  return {
    vel: [Math.sin(a.yaw) * a.v, a.vy, Math.cos(a.yaw) * a.v], omega: [0, 0, 0], act: { elev: 0, ail: 0, rud: 0 },
    flap: a.flaps, gear: a.gear ? 1 : 0, spoiler: 0, trim, landed: false, contactTime: 1,
  };
}

/** Use when an operator sets a pose directly, for example while a tug owns the aircraft. */
export function resetAirportFlightBody(a: AirportAircraft, velocity?: ReadonlyVec3): void {
  if (velocity) {
    a.v = Math.hypot(velocity[0], velocity[2]);
    a.vy = velocity[1];
  }
  a.body = initialBody(a);
  if (velocity) a.body.vel = [...velocity];
}

function polar(alpha: number, zero: number, slope: number, maximum: number, cd0: number, k: number) {
  const raw = zero + slope * alpha;
  const peak = raw >= 0 ? maximum : 1;
  const separated = 1 - Math.exp(-Math.max(0, Math.abs(raw) - peak) * 0.75);
  const cl = Math.sign(raw) * Math.min(Math.abs(raw), peak) * (1 - 0.72 * separated);
  const cd = cd0 + k * cl * cl + 0.85 * separated * Math.abs(Math.sin(alpha)) + 0.075 * separated;
  return { cl, cd, separated };
}

/**
 * Reduced-order surface-based rigid body dynamics ported from the V27 viewer
 * (FlightDynamics17 with the V18 lateral and partial-gear touchdown changes).
 * Body axes are +X left, +Y up, +Z forward. All quantities are SI.
 */
function integrate(a: AirportAircraft, input: AirportFlightInput, env: AirportFlightEnvironment): void {
  const dt = TICK;
  const { s } = a;
  const old = a.body ?? initialBody(a);
  const cfg = s.aero16;
  const mass = s.mass + Math.max(0, env.payloadKg ?? 0);
  const weight = mass * GRAVITY;
  const rho = densityAt(a.p[1]);
  const basis = aircraftBasis(a);
  const wind = env.wind ?? STILL_AIR;
  let { vel, omega } = old;
  const air = subtract(vel, wind);
  const body = project(basis, air);
  const speed = magnitude(air);
  const q = 0.5 * rho * speed ** 2;
  const alpha = Math.atan2(-body[1], Math.max(0.5, body[2]));
  const beta = Math.atan2(body[0], Math.max(0.5, body[2]));
  const flap = old.flap + (a.flaps - old.flap) * (1 - Math.exp(-dt));
  const gear = moveToward(old.gear, Number(a.gear), dt * 0.32);
  const spoiler = moveToward(old.spoiler, Number(a.grounded && (input.brake || (old.landed && a.throttle < 0.8)) && a.v > 5), dt * 3.5);
  const cl0 = (cfg?.cl0 ?? 0.25) + flap * 0.27;
  const slope = cfg?.liftSlope ?? 4.9;
  const cleanCL = cfg?.maxCleanCL ?? 1.48;
  const maxCL = cleanCL + ((cfg?.maxFlapCL ?? 2.05) - cleanCL) * flap / 3;

  const trimCL = weight / Math.max(0.35 * weight, q * s.area * Math.max(0.55, Math.cos(a.roll)));
  const trimAlpha = clamp((trimCL - cl0) / slope, -0.07, 0.16);
  const tailArea = 0.19 * s.area, tailZ = -0.41 * s.L, wingZ = 0.018 * s.L, tailSlope = 3.65;
  const trimWanted = clamp((wingZ * trimCL * s.area / (-tailZ * tailArea)) / tailSlope - 0.65 * trimAlpha, -0.16, 0.13);
  const trim = moveToward(old.trim, trimWanted, dt * 0.10);

  let elevator = input.pitch, aileron = input.turn, rudder = input.turn * 0.32;
  if (a.grounded) {
    aileron = 0;
    rudder = 0;
  } else if (env.assist !== false) {
    const desired = trimAlpha + input.pitch * 0.085;
    elevator = clamp(input.pitch * 0.48 + (desired - alpha) * 5.8 + omega[0] * 3.8
      - Math.max(0, a.pitch - 18 * RAD) * 6 + Math.max(0, -a.pitch - 18 * RAD) * 6, -1, 1);
    if (input.turn * a.roll > 48 * RAD) aileron *= clamp((65 * RAD - Math.abs(a.roll)) / (17 * RAD), 0, 1);
    aileron = clamp(aileron - omega[2] * 0.85, -1, 1);
    rudder = clamp(input.turn * 0.22 - beta + omega[1] * 0.9, -0.65, 0.65);
  }
  const act = {
    elev: moveToward(old.act.elev, elevator, dt * 2),
    ail: moveToward(old.act.ail, aileron, dt * 2.4),
    rud: moveToward(old.act.rud, rudder, dt * 1.6),
  };

  let force: AirportVec3 = [0, 0, 0], moment: AirportVec3 = [0, 0, 0];
  let lift = 0, drag = 0, stall = 0;
  function apply(f: ReadonlyVec3, point: ReadonlyVec3) {
    force = add(force, f);
    moment = add(moment, cross(point, f));
  }
  function surface(point: ReadonlyVec3, area: number, normal: ReadonlyVec3, incidence: number, zero: number,
    liftSlope: number, peak: number, drag0: number, inducedDrag: number, remainingLift: number): void {
    const u = add(body, cross(omega, point));
    const pace = magnitude(u);
    if (pace < 0.05) return;
    const direction = scale(u, 1 / pace);
    const aoa = Math.atan2(-dot(u, normal), Math.max(0.2, u[2])) + incidence;
    const pol = polar(aoa, zero, liftSlope, peak, drag0, inducedDrag);
    const pressure = 0.5 * rho * pace ** 2 * area;
    const up = unit(add(normal, scale(direction, -dot(normal, direction))));
    const resistance = pressure * pol.cd;
    const f = add(scale(up, pressure * pol.cl * remainingLift), scale(direction, -resistance));
    apply(f, point);
    lift += f[1];
    drag += resistance;
    stall = Math.max(stall, pol.separated);
  }
  const groundEffect = 1 - 0.27 * Math.exp(-Math.max(0, a.p[1]) / (s.S * 0.15));
  const rollingDrag = (cfg?.cd0 ?? 0.022) + flap * 0.014 + gear * 0.015 + spoiler * 0.055;
  const induced = (cfg?.inducedDrag ?? 0.05) * groundEffect;
  for (const side of [-1, 1]) {
    for (let i = 0; i < WING_STATIONS.length; i++) {
      const x = side * s.S * WING_STATIONS[i];
      const z = wingZ - (WING_STATIONS[i] - WING_MEAN) * s.S * 0.47;
      const normal: AirportVec3 = [-side * Math.sin(5 * RAD), Math.cos(5 * RAD), 0];
      const deflection = i >= 2 ? side * act.ail * 0.085 : 0;
      surface([x, -0.35, z], s.area * 0.5 * WING_FRACTIONS[i], normal, deflection,
        cl0, slope, maxCL, rollingDrag, induced, 1 - spoiler * 0.90);
    }
  }
  surface([0, 0.65, tailZ], tailArea, [0, 1, 0], trim - 0.35 * alpha - act.elev * 0.25, 0, tailSlope, 1.20, 0.014, 0.055, 1);
  surface([0, s.H * 0.30, tailZ], s.area * 0.095, [1, 0, 0], act.rud * 0.22, 0, 3.1, 1.15, 0.012, 0.06, 1);
  apply([-q * s.area * 0.18 * Math.sin(beta), 0, 0], [0, 0, -s.L * 0.035]);
  const thrust = a.engine * s.thrust * Math.max(0.65, 1 - 0.0009 * speed) * (rho / 1.225) ** 0.35
    * (input.reverseTaxi && a.grounded ? (body[2] > -3.5 ? -0.55 : 0) : a.reverse && a.grounded ? -0.55 : 1);
  apply([0, 0, thrust], [0, -0.35, 0]);

  const worldForce = rotate(basis, force);
  const acceleration = scale(add(worldForce, [0, -weight, 0]), 1 / mass);
  const inertia: AirportVec3 = [mass * (0.27 * s.L) ** 2,
    mass * ((0.25 * s.L) ** 2 + (0.13 * s.S) ** 2), mass * (0.23 * s.S) ** 2];
  const gyro = cross(omega, [omega[0] * inertia[0], omega[1] * inertia[1], omega[2] * inertia[2]]);
  const angularAcceleration: AirportVec3 = [
    (moment[0] - gyro[0]) / inertia[0], (moment[1] - gyro[1]) / inertia[1], (moment[2] - gyro[2]) / inertia[2],
  ];

  const normal = Math.max(0, weight - worldForce[1]);
  let rolling = 0, brakeForce = 0;
  let contactTime = a.grounded ? old.contactTime + dt : 0;
  if (a.grounded) {
    const horizontalSpeed = Math.hypot(vel[0], vel[2]);
    const wheelbase = s.L * (s.S > 40 ? 0.40 : 0.335);
    const steeringLimit = 0.035 + 0.92 * Math.exp(-(horizontalSpeed ** 2) / 180);
    const yawRate = -input.turn * Math.min(0.42, horizontalSpeed * Math.tan(steeringLimit) / wheelbase);
    a.yaw += yawRate * dt;
    const forward: AirportVec3 = [Math.sin(a.yaw), 0, Math.cos(a.yaw)];
    const sideways: AirportVec3 = [forward[2], 0, -forward[0]];
    rolling = 0.023 * normal;
    brakeForce = input.brake || a.brake ? Math.min(mass * 6.4, normal * 0.80) : 0;

    // Separate longitudinal tyre friction and lateral scrub. Re-projecting all
    // speed onto the nose direction here deletes crosswind landing momentum.
    const resist = rolling + brakeForce + (1 - gear) * normal * 0.35;
    let along = dot(vel, forward) + dot(worldForce, forward) / mass * dt;
    along = moveToward(along, 0, resist / mass * dt);
    if (a.brake && Math.abs(along) < 0.08) along = 0;
    const across = moveToward(dot(vel, sideways) + dot(worldForce, sideways) / mass * dt, 0, normal / mass * 0.72 * dt);
    vel = add(scale(forward, along), scale(sideways, across));

    const pitchTorque = -moment[0] - normal * s.L * 0.045;
    let pitchRate = 0;
    if (a.pitch > 0 || pitchTorque > 0) {
      pitchRate = (-omega[0] + pitchTorque / inertia[0] * dt) * Math.exp(-dt * 2);
      a.pitch += pitchRate * dt;
      if (a.pitch < 0 || a.pitch > 13 * RAD) {
        a.pitch = clamp(a.pitch, 0, 13 * RAD);
        pitchRate = 0;
      }
    } else a.pitch = 0;
    a.roll = 0;
    omega = [-pitchRate, yawRate, 0];
    if (worldForce[1] > weight && a.gear && magnitude(vel) > 1 && (!old.landed || contactTime > 0.35)) {
      a.grounded = false;
      vel[1] = Math.max(0, acceleration[1] * dt);
      a.flightSeconds = 0;
    }
  } else {
    omega = add(omega, scale(angularAcceleration, dt));
    const cr = Math.cos(a.roll), sr = Math.sin(a.roll), cp = Math.cos(a.pitch), sp = Math.sin(a.pitch);
    const yawRate = (omega[0] * sr + omega[1] * cr) / (Math.abs(cp) < 0.05 ? Math.sign(cp || 1) * 0.05 : cp);
    a.yaw += yawRate * dt;
    a.pitch += (-omega[0] * cr + omega[1] * sr) * dt;
    a.roll += (omega[2] - yawRate * sp) * dt;
    if (a.pitch > Math.PI / 2 || a.pitch < -Math.PI / 2) {
      a.pitch = Math.sign(a.pitch) * Math.PI - a.pitch;
      a.yaw += Math.PI;
      a.roll += Math.PI;
    }
    a.roll = Math.atan2(Math.sin(a.roll), Math.cos(a.roll));
    vel = add(vel, scale(acceleration, dt));
    a.flightSeconds += dt;
  }

  const next = add(a.p, scale(vel, dt));
  const ground = env.ground(next[0], next[2]);
  let landed = old.landed && a.grounded;
  if (a.grounded) next[1] = ground + 0.02;
  else if (next[1] <= ground + 0.025 && vel[1] <= 0) {
    const sink = vel[1];
    a.landings++;
    a.grounded = landed = true;
    contactTime = 0;
    next[1] = ground + 0.02;
    a.touchdown = { p: [...next], sink, runway: Math.abs(next[0]) <= 1250 && Math.abs(next[2] + 470) <= 22.5 };
    vel[1] = 0;
    if (gear < 0.90) {
      a.damage = Math.min(100, a.damage + Math.max(0, 0.9 - gear) * 45 + Math.max(0, -sink - 4.5) * 3);
      a.gear = true;
      a.brake = false;
      const remainingMomentum = 1 - Math.min(0.15, (0.9 - gear) * 0.15);
      vel[0] *= remainingMomentum;
      vel[2] *= remainingMomentum;
      a.touchdown.partialGear = gear;
    } else if (sink < -4.5 || Math.abs(a.roll) > 0.18) {
      a.damage = Math.min(100, a.damage + Math.max(0, -sink - 4.5) * 3 + Math.max(0, Math.abs(a.roll) - 0.18) * 30);
    }
    a.roll = 0;
    omega = [0, 0, 0];
  }

  a.p = next;
  a.v = Math.hypot(vel[0], vel[2]);
  a.vy = vel[1];
  a.maxAltitude = Math.max(a.maxAltitude, a.p[1]);
  a.forces = { mass, lift, drag, thrust, weight, aoa: alpha, beta, stall: stall > 0.20, airspeed: speed, rolling, brakeForce, normal };
  a.body = { vel, omega, act, flap, gear, spoiler, trim, landed, contactTime };
}


/** Call only after the host has cleared the stand and retracted its bridge. */
export function toggleAirportPushback(a: AirportAircraft, distance = 65): boolean {
  if (a.pushRemaining > 0) {
    a.pushRemaining = 0;
    a.v = a.vy = 0;
    a.body = null;
    a.brake = true;
    return true;
  }
  if (!a.grounded || a.v > 2 || a.damage >= 100 || distance <= 0) return false;
  a.pushRemaining = distance;
  a.parked = a.paxOpen = a.cargoOpen = false;
  a.brake = false;
  a.throttle = a.engine = a.v = a.vy = 0;
  a.body = null;
  return true;
}

function stepOnce(a: AirportAircraft, input: AirportFlightInput, env: AirportFlightEnvironment): void {
  if (a.damage >= 100 && a.grounded && a.v < 0.08) {
    a.throttle = a.v = 0;
    a.engine *= Math.exp(-TICK * 0.8);
    a.brake = true;
    return;
  }
  const snapshot = env.collisions ? { ...a } : null;
  const existing = env.collisions?.(a);
  if (a.pushRemaining > 0) {
    const distance = Math.min(a.pushRemaining, 2.5 * TICK);
    const x = a.p[0] - Math.sin(a.yaw) * distance;
    const z = a.p[2] - Math.cos(a.yaw) * distance;
    a.p = [x, env.ground(x, z) + 0.02, z];
    a.pushRemaining = Math.max(0, a.pushRemaining - distance);
    a.v = a.pushRemaining <= 0.001 ? 0 : distance / TICK;
    if (a.pushRemaining <= 0.001) {
      a.pushRemaining = 0;
      a.brake = true;
    }
  } else {
    a.throttle = a.damage >= 100 ? 0 : clamp(a.throttle + clamp(input.throttle, -1, 1) * TICK * 0.38, 0, input.reverseTaxi ? .26 : 1);
    if (a.damage >= 100 && a.grounded) a.brake = true;
    const spool = a.throttle > a.engine ? a.s.aero16?.spoolUp ?? 1.6 : a.s.aero16?.spoolDown ?? 2.4;
    a.engine += (a.throttle - a.engine) * (1 - Math.exp(-TICK / spool));
    integrate(a, input, env);
  }
  if (snapshot && (magnitude(subtract(a.p, snapshot.p)) > 0.001 ||
    Math.abs(a.yaw - snapshot.yaw) + Math.abs(a.pitch - snapshot.pitch) + Math.abs(a.roll - snapshot.roll) > 0.0001)) {
    const strikes = env.collisions!(a).filter(key => !existing?.includes(key));
    if (strikes.length) {
      const { throttle, engine } = a;
      Object.assign(a, snapshot, {
        throttle, engine, body: null, pushRemaining: 0, v: snapshot.v * 0.65, vy: snapshot.vy * 0.65,
        damage: Math.min(100, snapshot.damage + Math.max(0, snapshot.v - 1) * 0.35),
        lastCollision: { keys: strikes, speed: snapshot.v },
      });
    }
  }
  a.fan = (a.fan + (21 + a.engine * 130) * a.engine * TICK) % (Math.PI * 2);
}

/** A host can pass variable frame time without changing the fixed 60 Hz physics. */
export function stepAirportAircraft(a: AirportAircraft, elapsed: number,
  input: AirportFlightInput, env: AirportFlightEnvironment): void {
  if (a.parked || !Number.isFinite(elapsed)) return;
  a.accumulated += clamp(elapsed, 0, 0.5);
  let count = 0;
  while (a.accumulated >= TICK - 1e-9 && count++ < 30) {
    a.accumulated -= TICK;
    stepOnce(a, input, env);
  }
}

export function getAirportFlightReadings(a: AirportAircraft) {
  const altitude = Math.max(0, a.p[1]);
  const speed = a.forces?.airspeed ?? Math.hypot(a.v, a.vy);
  return {
    ias: speed * Math.sqrt(densityAt(altitude) / 1.225) * 1.943844,
    tas: speed * 1.943844,
    altitude: altitude * 3.28084,
    verticalSpeed: a.vy * 196.8504,
    heading: ((180 - a.yaw / RAD) % 360 + 360) % 360,
    pitch: a.pitch / RAD,
    bank: a.roll / RAD,
    engine: a.engine * 100,
    throttle: a.throttle * 100,
    flaps: a.flaps,
    gear: a.gear,
    brake: a.brake,
    grounded: a.grounded,
    stall: !!a.forces?.stall,
    damage: a.damage,
  };
}

export function getAirportAircraftJoint(a: AirportAircraft, name: string) {
  const joint = a.s.articulations[name];
  if (!joint) return null;
  const body = (!a.parked && !a.pushRemaining) ? a.body : null;
  const flap = (body?.flap ?? a.flaps) / 3;
  const retracted = 1 - (body?.gear ?? Number(a.gear));
  let angle = 0;
  let slide: AirportVec3 = [0, 0, 0];
  switch (joint.kind) {
    case 'flap': angle = -joint.side * flap * 0.68; break;
    case 'slat':
      angle = joint.side * flap * 0.17;
      slide = [0, -flap * 0.055, flap * 0.17];
      break;
    case 'aileron': angle = -(body?.act.ail ?? 0) * 0.29; break;
    case 'elevator': angle = joint.side * (body?.act.elev ?? 0) * 0.30; break;
    case 'rudder': angle = (body?.act.rud ?? 0) * 0.32; break;
    case 'spoiler': angle = joint.side * (body?.spoiler ?? 0) * 0.85; break;
    case 'gear': angle = name === 'nosegear' ? retracted * 1.42 : -joint.side * retracted * 1.55; break;
    case 'geardoor': angle = joint.side * (1 - retracted) * 0.85; break;
    case 'fan': angle = a.fan; break;
  }
  return { pivot: joint.pivot, axis: joint.axis, angle, slide };
}

/** V27 collision witnesses from dimensions and hardpoints, independent of visual LOD. */
export function visitAirportAircraftProxies(a: AirportAircraft,
  visit: (p: AirportVec3, radius: number, height: number) => void): void {
  const { s } = a;
  const basis = aircraftBasis(a);
  function part(x: number, y: number, z: number, radius: number, height: number): void {
    visit(add(a.p, rotate(basis, [x, y, z])), radius, height);
  }
  for (let section = -4; section <= 4; section++) {
    part(0, s.y - s.r * 0.76, section * 0.1 * s.L, s.r * 0.83, s.r * 1.6);
  }
  for (const side of [-1, 1]) {
    for (const x of [0.24, 0.42, 0.61, 0.79, 0.96]) {
      part(side * s.S * 0.5 * x, s.y - s.r * 0.85, -s.L * (0.04 + 0.26 * x),
        Math.max(0.65, s.L * 0.029 * (1 - x * 0.55)), 0.75);
    }
    const fan = s.articulations.fanR?.pivot;
    if (fan) part(side * s.ex, fan[1] - s.eng * 0.85, fan[2] - s.el * 0.45, s.eng * 0.9, s.eng * 1.7);
  }
  part(0, s.y, -s.L * 0.42, s.r * 0.72, s.H - s.y);
}

export interface AirportParachute {
  p: AirportVec3;
  vel: AirportVec3;
  heading: number;
  opened: boolean;
  inflate: number;
  landed: boolean;
  accumulated: number;
}

export function createAirportParachute(a: AirportAircraft): AirportParachute {
  return {
    p: aircraftPoint([a.s.r + 2, a.s.floor, a.s.paxZ], a),
    vel: a.body ? [...a.body.vel] : rotate(aircraftBasis(a), [0, a.vy, a.v]),
    heading: a.yaw, opened: false, inflate: 0, landed: false, accumulated: 0,
  };
}

/** A separate fixed-step actor, preserving aircraft momentum when bailing out. */
export function stepAirportParachute(q: AirportParachute, elapsed: number,
  input: { turn: number; forward: number; deploy: boolean },
  env: Pick<AirportFlightEnvironment, 'ground' | 'wind'> &
    { blocked?(x: number, z: number, y: number): boolean },
): void {
  if (q.landed || !Number.isFinite(elapsed)) return;
  const wind = env.wind ?? STILL_AIR;
  q.opened ||= input.deploy;
  q.accumulated += clamp(elapsed, 0, 0.5);
  let count = 0;
  while (q.accumulated >= TICK - 1e-9 && count++ < 30 && !q.landed) {
    q.accumulated -= TICK;
    if (q.opened) q.inflate = Math.min(1, q.inflate + TICK / 1.1);
    q.heading -= clamp(input.turn, -1, 1) * TICK * (0.55 + 0.35 * q.inflate);
    const air = subtract(q.vel, wind);
    const resistance = -(0.014 * (1 - q.inflate) + 0.09 * q.inflate) * magnitude(air);
    const glide = 7 + 3 * clamp(input.forward, -1, 1);
    const target = add([Math.sin(q.heading) * glide, -5.2, Math.cos(q.heading) * glide], wind);
    const free = add(q.vel, scale(add(scale(air, resistance), [0, -GRAVITY, 0]), TICK));
    const controlled = add(q.vel, scale(subtract(target, q.vel), 1 - Math.exp(-TICK * 1.4)));
    q.vel = add(scale(free, 1 - q.inflate), scale(controlled, q.inflate));
    const next = add(q.p, scale(q.vel, TICK));
    const floor = env.ground(next[0], next[2]);
    if (q.vel[1] <= 0 && next[1] <= floor) {
      if (!env.blocked?.(next[0], next[2], floor)) q.p = [next[0], floor, next[2]];
      else {
        const safe = safeLanding(q.p, env);
        if (safe) q.p = safe;
        else {
          q.vel = [0, 0, 0];
          continue;
        }
      }
      q.vel = [0, 0, 0];
      q.landed = true;
    } else if (env.blocked?.(next[0], next[2], next[1])) {
      q.vel = [q.vel[0] * 0.4, q.vel[1], q.vel[2] * 0.4];
      q.p[1] = next[1];
    } else q.p = next;
  }
}

function safeLanding(position: ReadonlyVec3, env: { ground(x: number, z: number): number;
  blocked?(x: number, z: number, y: number): boolean }): AirportVec3 | null {
  for (const distance of [1, 2, 4, 8, 16, 32]) {
    for (let step = 0; step < 12; step++) {
      const angle = step * Math.PI / 6;
      const x = position[0] + distance * Math.cos(angle), z = position[2] + distance * Math.sin(angle);
      const y = env.ground(x, z);
      if (!env.blocked?.(x, z, y)) return [x, y, z];
    }
  }
  return null;
}
