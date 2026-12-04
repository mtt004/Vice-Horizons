import { getVehicleCollision, pointInsideCollider, type WorldCollider } from './collisions';
import { getDriveSurfaceHeight } from './terrain';

export interface PursuitPoint { x: number; y: number; z: number }
export interface PursuitFootprint { width: number; length: number }

/** A local terrain route. The road graph still handles long-distance dispatch. */
export function findPursuitRoute(start: PursuitPoint, goal: PursuitPoint, obstacles: readonly WorldCollider[],
  footprint?: PursuitFootprint, surface = getDriveSurfaceHeight): PursuitPoint[] {
  const size = footprint ? 3 : 1.8;
  const range = footprint ? 66 : 48;
  if (Math.hypot(goal.x - start.x, goal.z - start.z) > range) return [];
  const occupied = obstacles.filter(obstacle => Math.hypot(obstacle.x - start.x, obstacle.z - start.z) < range + 40);
  function traverse(from: PursuitPoint, x: number, z: number): PursuitPoint | null {
    const yaw = Math.atan2(from.x - x, from.z - z);
    const distance = Math.hypot(from.x - x, from.z - z);
    const steps = Math.max(1, Math.ceil(distance / (footprint ? 1.15 : 0.65)));
    let height = from.y;
    for (let i = 1; i <= steps; i++) {
      const px = from.x + (x - from.x) * i / steps;
      const pz = from.z + (z - from.z) * i / steps;
      const next = surface(px, pz, height);
      if (next.height < -0.10 || Math.abs(next.height - height) > Math.max(0.22, distance / steps * 0.33)) return null;
      height = next.height;
      if (occupied.some(obstacle => (obstacle.minY ?? -Infinity) < height + 1.8 &&
        (obstacle.maxY ?? Infinity) > height + 0.22 && (footprint
        ? getVehicleCollision(px, pz, yaw, footprint.width * 0.5 + 0.15, footprint.length * 0.5 + 0.18, obstacle)
        : pointInsideCollider(px, pz, obstacle, 0.42)))) return null;
    }
    return { x, y: height, z };
  }
  const direct = traverse(start, goal.x, goal.z);
  if (direct && Math.abs(direct.y - goal.y) < 1.7) return [direct];
  type Node = { point: PursuitPoint; ix: number; iz: number; cost: number; score: number; previous?: Node };
  const distanceToGoal = (x: number, z: number) => Math.hypot(x - goal.x, z - goal.z);
  const open: Node[] = [{ point: start, ix: 0, iz: 0, cost: 0, score: distanceToGoal(start.x, start.z) }];
  const best = new Map<string, number>([['0,0', 0]]);
  const directions = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]];
  for (let visit = 0; open.length && visit < 250; visit++) {
    let index = 0;
    for (let i = 1; i < open.length; i++) if (open[i].score < open[index].score) index = i;
    const [node] = open.splice(index, 1);
    if (node.cost > (best.get(`${node.ix},${node.iz}`) ?? Infinity)) continue;
    if (distanceToGoal(node.point.x, node.point.z) <= size * 2.2) {
      const finish = traverse(node.point, goal.x, goal.z);
      if (finish && Math.abs(finish.y - goal.y) < 1.7) {
        const route = [finish];
        for (let at: Node | undefined = node; at?.previous; at = at.previous) route.push(at.point);
        return route.reverse();
      }
    }
    for (const [dx, dz] of directions) {
      const ix = node.ix + dx, iz = node.iz + dz;
      if (Math.hypot(ix, iz) * size > range) continue;
      const cost = node.cost + Math.hypot(dx, dz) * size;
      const key = `${ix},${iz}`;
      if (cost >= (best.get(key) ?? Infinity)) continue;
      const point = traverse(node.point, start.x + ix * size, start.z + iz * size);
      if (!point) continue;
      best.set(key, cost);
      open.push({ point, ix, iz, cost, score: cost + distanceToGoal(point.x, point.z) * 1.08, previous: node });
    }
  }
  return [];
}
