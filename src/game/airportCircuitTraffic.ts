import { clamp } from './geoMath';
import { createAirportAircraft, type AirportAircraft, type AirportAircraftSpec } from './airportFlight';
import type { AirportPoint } from './airportNavigation';

type Knot = { position: AirportPoint; velocity: AirportPoint };
type Route = readonly Knot[];
const RUNWAY_Z = -470;
const DEPARTURE_INTERVAL = 116;
const HOLD = 4;
const LIFTOFF = 6;
const FINAL = 22;
const TOUCHDOWN = 24;
const RUNWAY_EXIT = 26;
const LINEUP_END = 5;

function knot(x: number, y: number, z: number, vx: number, vz: number, vy = 0): Knot {
  return { position: [x, y, z], velocity: [vx, vy, vz] };
}

// The route uses V27 metres. Follow the west/north/east slopes of Monte Horizon,
// then return westbound to the same runway. Ground turns follow the supplied links.
const circuit: Route = [
  knot(-620, .03, -363, 0, 11),
  knot(-665, .03, -315, -15, 0),
  knot(-1140, .03, -315, -11, 0),
  knot(-1190, .03, -385, 0, -9),
  knot(-1190, .03, -414, 0, -9),
  knot(-1134, .03, RUNWAY_Z, 15, 0),
  knot(30, .03, RUNWAY_Z, 74, 0),
  knot(2273, 330, RUNWAY_Z, 108, 0, 16),
  knot(3944, 540, -938, 82, -81, 13),
  knot(4915, 690, -2811, 9, -143, 14),
  knot(4692, 985, -6003, -31, -147, 9),
  knot(3612, 1140, -8534, -67, -139, 5),
  knot(2867, 1230, -10586, 0, -154),
  knot(3390, 1230, -13129, 121, -96),
  knot(5877, 1230, -13404, 153, -15),
  knot(8275, 1230, -13522, 105, 114),
  knot(8817, 1230, -11505, 12, 155),
  knot(8672, 1230, -9289, -18, 154),
  knot(8241, 1060, -6853, -34, 146, -8),
  knot(7528, 840, -4147, -69, 124, -10),
  knot(4956, 560, -809, -103, 53, -9),
  knot(4080, 475, RUNWAY_Z, -106, 0, -8),
  knot(2290, 185, RUNWAY_Z, -89, 0, -9),
  knot(1300, 48, RUNWAY_Z, -72, 0, -5),
  knot(590, .03, RUNWAY_Z, -65, 0),
  knot(-535, .03, RUNWAY_Z, -10, 0),
  knot(-620, .03, -390, 0, 11),
  knot(-620, .03, -363, 0, 11),
].map((point, index) => {
  if (index < 9 || index > 20) return point;
  const [x, y, z] = point.velocity;
  return { ...point, velocity: [x * .73, y * .73, z * .73] as AirportPoint };
});

const missedApproach: Route = [
  circuit[FINAL],
  knot(1360, 430, -1600, 29, -119, 11),
  knot(3200, 580, -3260, 121, 0),
  knot(5250, 600, -2200, 28, 121),
  knot(4880, 555, -835, -101, 61, -8),
  circuit[FINAL - 1],
  circuit[FINAL],
];

function timeline(route: Route): number[] {
  const times = [0];
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    const distance = Math.hypot(b.position[0] - a.position[0], b.position[2] - a.position[2]);
    const averageSpeed = (Math.hypot(a.velocity[0], a.velocity[2]) + Math.hypot(b.velocity[0], b.velocity[2])) / 2;
    const turn = (a.velocity[0] * b.velocity[0] + a.velocity[2] * b.velocity[2]) / (averageSpeed ** 2);
    times.push(times[i - 1] + distance / averageSpeed * (turn < .2 ? 1.12 : 1));
  }
  return times;
}

const times = timeline(circuit);
const missedTimes = timeline(missedApproach);
const holdTime = times[HOLD];
const takeoffTime = times[LIFTOFF];
const finalTime = times[FINAL];
const touchdownTime = times[TOUCHDOWN];
const exitTime = times[RUNWAY_EXIT];
const lineupTime = times[LINEUP_END];
const departureWindow = takeoffTime + 8 - holdTime + 2;
const missedDuration = missedTimes[missedTimes.length - 1];

function sample(route: Route, clock: readonly number[], time: number, plane: AirportAircraft): void {
  let i = 1;
  while (i < clock.length - 1 && time >= clock[i]) i++;
  const a = route[i - 1], b = route[i];
  const duration = clock[i] - clock[i - 1];
  const t = clamp((time - clock[i - 1]) / duration, 0, 1);
  const t2 = t * t, t3 = t2 * t;
  const position = plane.p;
  const velocity = [0, 0, 0];
  const acceleration = [0, 0, 0];
  for (let axis = 0; axis < 3; axis++) {
    const start = a.position[axis], end = b.position[axis];
    const u = a.velocity[axis], v = b.velocity[axis];
    position[axis] = start + (end - start) * (3 * t2 - 2 * t3)
      + duration * (u * (t3 - 2 * t2 + t) + v * (t3 - t2));
    velocity[axis] = (end - start) * (6 * t - 6 * t2) / duration + u * (3 * t2 - 4 * t + 1) + v * (3 * t2 - 2 * t);
    acceleration[axis] = (end - start) * (6 - 12 * t) / duration ** 2 + (u * (6 * t - 4) + v * (6 * t - 2)) / duration;
  }
  const [vx, vy, vz] = velocity;
  plane.v = Math.hypot(vx, vz);
  plane.vy = vy;
  plane.yaw = Math.atan2(vx, vz);
  plane.pitch = Math.atan2(vy, plane.v);
  const lateral = (vz * acceleration[0] - vx * acceleration[2]) / Math.max(1, plane.v);
  // Fade banking after liftoff and before touchdown, keeping the wings level on pavement.
  const bankWeight = plane.grounded ? 0 : clamp((position[1] - 12) / 110, 0, 1);
  plane.roll = clamp(-Math.atan(lateral / 9.81), -.48, .48) * bankWeight;
}

type Flight = { plane: AirportAircraft; time: number; missed: number | null; pace: number };
type TrafficEvent = { aircraft: string; seconds: number; position: AirportPoint };
const withinRunway = ([x, y, z]: AirportPoint) => Math.abs(x) < 1360 && y < 23 && Math.abs(z - RUNWAY_Z) < 42;

export class AirportCircuitTraffic {
  readonly aircraft: AirportAircraft[];
  readonly departures: TrafficEvent[] = [];
  readonly arrivals: TrafficEvent[] = [];
  private readonly flights: Flight[];
  private clock = 0;
  private nextDeparture = 10;
  private runway: Flight | null = null;

  constructor(specs: readonly AirportAircraftSpec[]) {
    // The pool stays in the world and taxis back into the queue after each landing.
    this.flights = specs.slice(0, 5).map((spec, index) => {
      const plane = { ...createAirportAircraft(spec, [0, .03, 0]), id: 'circuit-' + (index + 1),
        parked: false, paxOpen: false, cargoOpen: false };
      const time = holdTime - index * 6 - 1;
      sample(circuit, times, time, plane);
      plane.v = 0;
      return { plane, time, missed: null, pace: 0 };
    });
    this.aircraft = this.flights.map(flight => flight.plane);
  }

  private runwayClear(focus: AirportPoint, other: readonly AirportAircraft[]): boolean {
    return !this.runway && !withinRunway(focus) && !other.some(a => withinRunway(a.p));
  }

  private arrivalDue(): boolean {
    return this.flights.some(flight => flight.missed !== null
      ? missedDuration - flight.missed <= departureWindow
      : flight.time >= takeoffTime && flight.time < finalTime && finalTime - flight.time <= departureWindow);
  }

  private groundClear(flight: Flight, focus: AirportPoint, other: readonly AirportAircraft[]): boolean {
    const a = flight.plane;
    const forwardX = Math.sin(a.yaw), forwardZ = Math.cos(a.yaw);
    const blocked = (p: AirportPoint, width: number, length: number) => {
      const dx = p[0] - a.p[0], dz = p[2] - a.p[2];
      const along = dx * forwardX + dz * forwardZ;
      return p[1] < 8 && along > -8 && along < length && Math.abs(dx * forwardZ - dz * forwardX) < width;
    };
    return !blocked(focus, 16, 39) &&
      !other.some(b => blocked(b.p, 22, 61)) &&
      !this.aircraft.some(b => b !== a && blocked(b.p, 22, 57));
  }

  private record(events: TrafficEvent[], plane: AirportAircraft): void {
    events.push({ aircraft: plane.id, seconds: this.clock, position: [...plane.p] });
    if (events.length > 32) events.shift();
  }

  step(dt: number, focus: AirportPoint, other: readonly AirportAircraft[]): void {
    this.clock += dt;
    for (const flight of this.flights) {
      const { plane } = flight;
      if (flight.missed !== null) {
        flight.missed = Math.min(missedDuration, flight.missed + dt);
        sample(missedApproach, missedTimes, flight.missed, plane);
        if (flight.missed === missedDuration) flight.missed = null;
        continue;
      }
      const before = flight.time;
      const inQueue = before <= holdTime;
      const taxi = inQueue || before >= exitTime;
      const waiting = inQueue && before === holdTime;
      const canLaunch = waiting && this.clock >= this.nextDeparture &&
        this.runwayClear(focus, other) && !this.arrivalDue() && this.groundClear(flight, focus, other);
      if (canLaunch) {
        this.runway = flight;
        this.nextDeparture = this.clock + DEPARTURE_INTERVAL;
      }
      if (waiting && !canLaunch) {
        flight.pace = 0;
        plane.v = 0;
        continue;
      }
      const lineup = before > holdTime && before < lineupTime;
      if (taxi || lineup) {
        const target = this.groundClear(flight, focus, other) &&
          (!lineup || (!withinRunway(focus) && !other.some(a => withinRunway(a.p)))) ? 1 : 0;
        flight.pace += clamp(target - flight.pace, -dt * 1.8, dt * .65);
      } else flight.pace = 1;
      flight.time += dt * flight.pace;
      if (inQueue && !canLaunch) flight.time = Math.min(holdTime, flight.time);
      if ((before < finalTime && flight.time >= finalTime) || (before === finalTime && this.runway !== flight)) {
        if (!this.runwayClear(focus, other)) {
          flight.missed = 0;
          flight.time = finalTime;
          plane.gear = false;
          sample(missedApproach, missedTimes, 0, plane);
          continue;
        }
        this.runway = flight;
      }
      if (before < takeoffTime + 8 && flight.time >= takeoffTime + 8 && this.runway === flight) this.runway = null;
      if (before < exitTime && flight.time >= exitTime && this.runway === flight) this.runway = null;
      if (flight.time >= times[times.length - 1]) flight.time -= times[times.length - 1];
      plane.grounded = flight.time < takeoffTime || flight.time >= touchdownTime;
      plane.gear = flight.time < takeoffTime + 9 || flight.time >= finalTime;
      plane.flaps = plane.gear ? 2 : 0;
      sample(circuit, times, flight.time, plane);
      plane.v *= flight.pace;
      plane.vy *= flight.pace;
      if (before < takeoffTime && flight.time >= takeoffTime) this.record(this.departures, plane);
      if (before < touchdownTime && flight.time >= touchdownTime) this.record(this.arrivals, plane);
    }
  }
}

