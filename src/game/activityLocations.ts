import type { DeliveryStop, RoadsideEventPoint } from './activitySystem';
import type { WorldCollider } from './collisions';
import type { RoadNetworkData } from './roadNetwork';
import { getDriveSurfaceHeight } from './terrain';
import { canStandAt } from './walking';

const dropOffs = [
  { id: 'N_MARINA_E', label: 'Marina del Sol reception' },
  { id: 'porto-node-98', label: 'Porto Ventura Old Town reception' },
  { id: 'porto-node-105', label: 'Porto Ventura fish market' },
  { id: 'porto-node-42', label: 'Viale Regina loading point' },
  { id: 'N_PORT_N', label: 'Seaport gates' },
  { id: 'N_WEST_MARKET', label: 'Western Market loading point' },
  { id: 'N_HILL_SUBURB', label: 'Hillside reception' },
];

export function planLocalDelivery(net: RoadNetworkData, kind: 'market' | 'bakery' | 'parcel',
  origin: { x: number; z: number }): DeliveryStop[] {
  const stops: DeliveryStop[] = [];
  for (const { id, label } of dropOffs) {
    const junction = net.nodes[id];
    if (!junction) continue;
    const edge = net.edges.find(({ def, totalLength }) =>
      (def.from === id || def.to === id) && totalLength > 60 &&
      (def.class === 'urban' || def.class === 'arterial') && !def.isBridge && def.speedLimit <= 65);
    if (!edge) continue;
    const road = net.sampleAt(edge, edge.def.from === id ? 42 : edge.totalLength - 42);
    if (!road.isBridge && road.y > 0.5 && Math.hypot(origin.x - road.x, origin.z - road.z) >= 160) {
      stops.push({ id, label: `Deliver to ${label}`, x: road.x, y: road.y, z: road.z });
    }
  }
  stops.sort((a, b) => Math.hypot(a.x - origin.x, a.z - origin.z) - Math.hypot(b.x - origin.x, b.z - origin.z));
  return stops.slice(0, kind === 'market' ? 2 : 1);
}

export function findRoadsideEventPoint(net: RoadNetworkData, car: { x: number; z: number; yaw: number },
  colliders: readonly WorldCollider[]): RoadsideEventPoint | null {
  for (const distance of [46, 32, 57]) {
    const hit = net.queryNearest(car.x - Math.sin(car.yaw) * distance, car.z - Math.cos(car.yaw) * distance, 18);
    if (!hit || hit.isBridge || hit.edge.def.class === 'highway' || hit.edge.def.speedLimit > 75) continue;
    for (const side of [1, -1]) {
      const across = (hit.halfWidth + 3.4) * side;
      const x = hit.projX - hit.tangentZ * across;
      const z = hit.projZ + hit.tangentX * across;
      if (Math.hypot(x - car.x, z - car.z) > 67 || getDriveSurfaceHeight(x, z, hit.projY).onRoad) continue;
      const y = canStandAt(x, z, hit.projY, colliders, 0.75);
      const approachX = hit.projX - hit.tangentZ * (across - side * 1.45);
      const approachZ = hit.projZ + hit.tangentX * (across - side * 1.45);
      if (y !== null && y > 0.6 && canStandAt(approachX, approachZ, y, colliders) !== null) {
        return { x, y, z, yaw: Math.atan2(x - hit.projX, z - hit.projZ) };
      }
    }
  }
  return null;
}
