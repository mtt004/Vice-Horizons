import { clamp } from './geoMath';
import { laneCount, lanePoint, sampleTurnPath, type LanePoint, type LaneRef, type TurnPath } from './laneGraph';
import type { RoadNetworkData } from './roadNetwork';
import { speedBehindVehicle, type RoadVehicle } from './trafficRules';

interface PassingSpace {
  point: LanePoint;
  observer: RoadVehicle;
  remaining: number;
  pace: number;
  traffic: readonly RoadVehicle[];
  allowPass: boolean;
  blockedAt(point: LanePoint): boolean;
}

export const POLICE_LATERAL_RATE = 2.6;

export function offsetPoliceLane(point: LanePoint, offset: number): LanePoint {
  return { ...point, x: point.x + point.tz * offset, z: point.z - point.tx * offset };
}

/** Use the authored carriageway and check the full move, including traffic approaching from behind. */
export function choosePolicePass(net: RoadNetworkData, lane: LaneRef, s: number, bias: number,
  previous: number, space: PassingSpace, wetness: number): number {
  const { point, observer, remaining, pace, traffic, blockedAt } = space;
  const edge = net.edges[lane.edgeIndex];
  const count = laneCount(edge);
  const lateralOf = (p: LanePoint) => (p.x - point.x) * point.tz - (p.z - point.z) * point.tx;
  const speedAt = (offset: number) => {
    const { x, z } = offsetPoliceLane(point, offset);
    const line = { ...observer, x, z };
    return traffic.reduce((cap, car) => Math.min(cap, speedBehindVehicle(line, car, wetness)), Infinity);
  };
  const clear = (offset: number, opposing = false) => {
    const seconds = Math.max(0.35, Math.abs(offset - bias) / POLICE_LATERAL_RATE);
    const travel = Math.max(7, observer.speed * seconds);
    // Check the swept move and the first few metres beyond it for parked cars or world geometry.
    for (const progress of [0.25, 0.5, 0.75, 1, 1.3]) {
      const distance = Math.min(remaining, travel * progress);
      const road = net.sampleAt(edge, s + distance * lane.dir);
      if (opposing && road.isBridge) return false;
      const base = lanePoint(net, lane, road.s);
      const lateral = bias + (offset - bias) * Math.min(1, progress);
      if (blockedAt(offsetPoliceLane(base, lateral))) return false;
    }
    for (const car of traffic) {
      const dx = car.x - point.x, dz = car.z - point.z;
      const along = dx * point.tx + dz * point.tz;
      const across = dx * point.tz - dz * point.tx;
      // Compare heights at the traffic vehicle's position along this grade, not at the cruiser.
      const roadHeight = net.sampleAt(edge, s + along * lane.dir).y;
      if (Math.abs(car.y - roadHeight) > 2.4) continue;
      const fx = -Math.sin(car.yaw), fz = -Math.cos(car.yaw);
      const forward = fx * point.tx + fz * point.tz;
      const sideways = fx * point.tz - fz * point.tx;
      const width = (observer.width + car.width * Math.abs(forward) + car.length * Math.abs(sideways)) * .5 + .25;
      const length = (observer.length + car.length) * .5 + 1.5;
      if (opposing && forward < -.45 && along > 0 && Math.abs(across - offset) < width &&
        along < Math.max(65, (observer.speed + car.speed) * (seconds + 2.8) + length)) return false;
      for (const fraction of [0.35, 0.7, 1, 1.35]) {
        const t = seconds * fraction;
        const futureLateral = bias + (offset - bias) * Math.min(fraction, 1);
        const relative = along + (car.speed * forward - observer.speed) * t;
        if (Math.abs(relative) < length && Math.abs(across + car.speed * sideways * t - futureLateral) < width) return false;
      }
      // Stay out until there is headway to the vehicle just passed, or one closing from behind.
      if (Math.abs(across - offset) < width && along <= 0 &&
        along + Math.max(0, car.speed * forward - observer.speed) * (seconds + 0.8) > -length - 3) return false;
    }
    return true;
  };
  const homeSpeed = speedAt(0);
  const mergeDistance = Math.max(18, observer.speed * (Math.abs(bias) / POLICE_LATERAL_RATE + .45));
  const mustMerge = !space.allowPass || remaining < mergeDistance + 6;
  if (previous !== 0) {
    if ((mustMerge || homeSpeed >= pace - 2.5 || !clear(previous, count === 1)) && clear(0)) return 0;
    return previous;
  }
  if (mustMerge || homeSpeed >= pace - 2.5) return 0;

  // On a multilane road, an adjacent same-direction lane is the first usable alternative.
  const candidateLanes: LaneRef[] = count > 1
    ? [lane.lane - 1, lane.lane + 1].filter(index => index >= 0 && index < count).map(index => ({ ...lane, lane: index }))
    : edge.def.width >= 6.4 && !edge.def.isBridge && edge.def.class !== 'highway'
      ? [{ ...lane, dir: lane.dir === 1 ? -1 : 1 }] : [];
  let best = 0;
  let bestSpeed = Math.min(pace, homeSpeed) + 2.5;
  for (const candidate of candidateLanes) {
    const offset = lateralOf(lanePoint(net, candidate, s));
    if (Math.abs(offset) < observer.width || remaining < Math.max(40, observer.speed * (2.1 + Math.abs(offset) / POLICE_LATERAL_RATE))) continue;
    const speed = Math.min(pace, speedAt(offset));
    if (speed > bestSpeed && clear(offset, candidate.dir !== lane.dir)) {
      best = offset;
      bestSpeed = speed;
    }
  }
  return best;
}

const turnLimits = new WeakMap<TurnPath, number>();

/** A through connector can be straight even though the road graph records it as a turn. */
export function policeTurnSpeed(path: TurnPath, wetness: number): number {
  let dryLimit = turnLimits.get(path);
  if (dryLimit === undefined) {
    dryLimit = Infinity;
    let previous = sampleTurnPath(path, 0);
    for (let step = 1; step <= 12; step++) {
      const next = sampleTurnPath(path, step / 12);
      const angle = Math.abs(Math.atan2(previous.tx * next.tz - previous.tz * next.tx,
        previous.tx * next.tx + previous.tz * next.tz));
      const span = Math.hypot(next.x - previous.x, next.z - previous.z);
      if (angle > 0.01) dryLimit = Math.min(dryLimit, Math.sqrt(5.6 * span / angle));
      previous = next;
    }
    turnLimits.set(path, dryLimit);
  }
  return Math.max(3, dryLimit * Math.sqrt(1 - clamp(wetness, 0, 1) * .42));
}
