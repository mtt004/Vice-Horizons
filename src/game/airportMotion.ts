import { aircraftPoint, stepAirportAircraft, type AirportAircraft, type AirportFlightEnvironment,
  type AirportVec3 } from './airportFlight';
import { clamp, lerp } from './geoMath';

export type AircraftPose = Pick<AirportAircraft, 'p' | 'yaw' | 'pitch' | 'roll'>;

export function copyAircraftPose(a: AircraftPose): AircraftPose {
  return { p: [...a.p], yaw: a.yaw, pitch: a.pitch, roll: a.roll };
}

export function interpolateAngle(a: number, b: number, fraction: number): number {
  return a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * fraction;
}

/** The cockpit and all aircraft LODs consume this same fixed-step sample. */
export function interpolateAircraftPose(previous: AircraftPose, current: AircraftPose, fraction: number): AircraftPose {
  const t = clamp(fraction, 0, 1);
  return {
    p: [lerp(previous.p[0], current.p[0], t), lerp(previous.p[1], current.p[1], t), lerp(previous.p[2], current.p[2], t)],
    yaw: interpolateAngle(previous.yaw, current.yaw, t),
    pitch: interpolateAngle(previous.pitch, current.pitch, t),
    roll: interpolateAngle(previous.roll, current.roll, t),
  };
}

export interface AirportWreck {
  p: AirportVec3;
  cause: 'ground' | 'water' | 'collision';
  speed: number;
}

export function stepAbandonedAircraft(a: AirportAircraft, dt: number, environment: AirportFlightEnvironment,
  waterLevel: number): AirportWreck | null {
  const lastContact = a.lastCollision;
  const beforeSpeed = Math.hypot(a.v, a.vy);
  // Keep inherited momentum and engine spool. The empty cockpit never applies
  // take-off power or the player attitude assist.
  stepAirportAircraft(a, dt, { throttle: -1, pitch: -.18, turn: 0, brake: false }, {
    ...environment, assist: false,
    ground: (x, z) => Math.max(waterLevel, environment.ground(x, z)),
  });
  const strike = a.lastCollision !== lastContact;
  const [x, , z] = a.p;
  const ground = environment.ground(x, z);
  const water = ground < waterLevel - .05;
  const surface = Math.max(ground, waterLevel);
  const nose = aircraftPoint([0, a.s.y - a.s.r, a.s.L * .42], a);
  // Belly contact or a nose strike can precede contact at the reference point.
  if (!a.grounded && !strike && nose[1] > Math.max(waterLevel, environment.ground(nose[0], nose[2]))) return null;
  a.p = [x, surface + (water ? -.55 : .08), z];
  a.v = a.vy = a.throttle = a.engine = 0;
  a.body = null;
  a.grounded = true;
  a.brake = true;
  a.parked = false;
  a.paxOpen = a.cargoOpen = false;
  a.damage = 100;
  a.pitch = -.035;
  a.roll = water ? .18 : -.08;
  return { p: [...a.p], cause: strike ? 'collision' : water ? 'water' : 'ground', speed: beforeSpeed };
}
