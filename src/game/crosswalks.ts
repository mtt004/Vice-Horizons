import { getRoadCorridorProfile } from './roadCorridor';
import type { RoadNetworkData } from './roadNetwork';

export interface CrossingPoint { x: number; y: number; z: number }

export interface StreetCrosswalk {
  edgeIndex: number;
  s: number;
  centre: CrossingPoint;
  tx: number;
  tz: number;
  halfWidth: number;
  sidewalkOffset: number;
}

const cached = new WeakMap<RoadNetworkData, StreetCrosswalk[]>();

/** Marked crossings on single-carriageway streets with raised footways on both sides. */
export function streetCrosswalks(net: RoadNetworkData): readonly StreetCrosswalk[] {
  const prior = cached.get(net);
  if (prior) return prior;
  const degree = new Map<string, number>();
  for (const { def } of net.edges) {
    degree.set(def.from, (degree.get(def.from) ?? 0) + 1);
    degree.set(def.to, (degree.get(def.to) ?? 0) + 1);
  }
  const result: StreetCrosswalk[] = [];
  net.edges.forEach((edge, edgeIndex) => {
    const { def, totalLength } = edge;
    if (def.porto || def.class !== 'urban' || totalLength < 75 || def.width > 11 ||
      def.isBridge || getRoadCorridorProfile(def).sidewalk < 1.5) return;
    const fromDegree = degree.get(def.from) ?? 0;
    const toDegree = degree.get(def.to) ?? 0;
    if (Math.max(fromDegree, toDegree) < 3) return;
    const s = fromDegree >= toDegree ? 36 : totalLength - 36;
    const p = net.sampleAt(edge, s);
    const before = net.sampleAt(edge, s - 7), after = net.sampleAt(edge, s + 7);
    if (p.isBridge || before.isBridge || after.isBridge || Math.abs(after.y - before.y) > 1.8) return;
    const halfWidth = def.width * 0.5;
    result.push({ edgeIndex, s, centre: { x: p.x, y: p.y, z: p.z }, tx: p.tx, tz: p.tz, halfWidth,
      sidewalkOffset: halfWidth + getRoadCorridorProfile(def).sidewalk * 0.5 + 0.08 });
  });
  cached.set(net, result);
  return result;
}

/** A car that has stopped short of the crossing gives way. Moving cars must leave time to clear it. */
export function canStartCrossing(site: StreetCrosswalk, vehicles: readonly {
  x: number; y: number; z: number; yaw: number; speed: number; length: number;
}[], crossingSeconds: number): boolean {
  for (const car of vehicles) {
    const dx = car.x - site.centre.x, dz = car.z - site.centre.z;
    if (Math.abs(car.y - site.centre.y) > 2.5 || Math.abs(dx * -site.tz + dz * site.tx) > site.halfWidth + 1.2) continue;
    const longitudinal = dx * site.tx + dz * site.tz;
    const bumperGap = Math.abs(longitudinal) - car.length * 0.5 - 1.3;
    if (bumperGap <= 0) return false;
    const velocityAlong = car.speed * (-Math.sin(car.yaw) * site.tx - Math.cos(car.yaw) * site.tz);
    const approachSpeed = -Math.sign(longitudinal) * velocityAlong;
    if (approachSpeed > 0.3 && bumperGap / approachSpeed < crossingSeconds + 1.1) return false;
  }
  return true;
}
