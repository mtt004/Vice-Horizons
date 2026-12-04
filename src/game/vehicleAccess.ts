import { getVehicleCollision, isBox, type WorldCollider } from './collisions';
import { clamp } from './geoMath';
import { canStandAt, type WalkPose } from './walking';
import { getVehicleLayout } from './vehicleStyles';

export type DoorSide = -1 | 1;
export type AccessDirection = 'enter' | 'exit';
interface Position { x: number; y: number; z: number }
interface CarPose extends Position { yaw: number }
export interface DoorApproach { side: DoorSide; stand: WalkPose }

export const DOOR_HINGE = { x: 0.965, y: 0.48, z: -0.71 };
export const DOOR_LENGTH = 1.30;
export const DOOR_OPEN_ANGLE = 1.03;
export const VEHICLE_ACCESS_SECONDS = 0.95;
type DoorLayout = ReturnType<typeof getVehicleLayout>;
const defaultLayout = getVehicleLayout('gt');

export function carLocalPosition(car: CarPose, x: number, y: number, z: number): Position {
  const cos = Math.cos(car.yaw), sin = Math.sin(car.yaw);
  return { x: car.x + cos * x + sin * z, y: car.y + y, z: car.z - sin * x + cos * z };
}

export function doorSweepClear(car: CarPose, side: DoorSide, obstacles: readonly WorldCollider[],
  layout: DoorLayout = defaultLayout): boolean {
  const hinge = carLocalPosition(car, DOOR_HINGE.x * side * layout.scaleX, 0,
    (DOOR_HINGE.z + layout.doorShift) * layout.scaleZ);
  const doorLength = DOOR_LENGTH * layout.scaleZ;
  for (let sample = 1; sample <= 12; sample++) {
    const phase = sample / 12;
    const angle = car.yaw + side * DOOR_OPEN_ANGLE * phase;
    const x = hinge.x + Math.sin(angle) * doorLength / 2;
    const z = hinge.z + Math.cos(angle) * doorLength / 2;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    if (obstacles.some(obstacle => {
      if ((obstacle.maxY ?? Infinity) <= car.y + 0.43 * layout.scaleY
        || (obstacle.minY ?? -Infinity) >= car.y + 1.20 * layout.scaleY) return false;
      const halfLength = doorLength / 2 + 0.06;
      if (isBox(obstacle)) return !!getVehicleCollision(x, z, angle, 0.09, halfLength, obstacle);
      const dx = obstacle.x - x, dz = obstacle.z - z;
      const across = Math.max(0, Math.abs(dx * cos - dz * sin) - 0.09);
      const along = Math.max(0, Math.abs(dx * sin + dz * cos) - halfLength);
      return across ** 2 + along ** 2 < obstacle.radius ** 2;
    })) return false;
  }
  return true;
}

export function planVehicleAccess(car: CarPose, obstacles: readonly WorldCollider[], walker?: Position,
  layout: DoorLayout = defaultLayout): DoorApproach | null {
  const sides: DoorSide[] = walker
    ? [(walker.x - car.x) * Math.cos(car.yaw) - (walker.z - car.z) * Math.sin(car.yaw) < 0 ? -1 : 1]
    : [-1, 1];
  for (const side of sides) {
    if (!doorSweepClear(car, side, obstacles, layout)) continue;
    const sideShift = (layout.width - defaultLayout.width) * 0.5;
    const end = carLocalPosition(car, side * (1.86 + sideShift), 0, (0.26 + layout.doorShift) * layout.scaleZ);
    const y = canStandAt(end.x, end.z, car.y, obstacles, 0.43);
    if (y === null) continue;
    const sill = carLocalPosition(car, side * (1.40 + sideShift), 0, (0.23 + layout.doorShift) * layout.scaleZ);
    if (canStandAt(sill.x, sill.z, car.y, obstacles, 0.43) === null) continue;
    if (walker) {
      if (Math.hypot(walker.x - end.x, walker.z - end.z) > 2.6) continue;
      const strideObstacles: WorldCollider[] = [...obstacles, {
        x: car.x, z: car.z, yaw: car.yaw, halfWidth: layout.width * 0.5 - 0.07,
        halfDepth: layout.length * 0.5 - 0.22, minY: car.y, maxY: car.y + layout.height,
      }];
      const blocked = [0.20, 0.40, 0.60, 0.80].some(t => canStandAt(
        walker.x + (end.x - walker.x) * t, walker.z + (end.z - walker.z) * t, y, strideObstacles, 0.43,
      ) === null);
      if (blocked) continue;
    }
    return { side, stand: { ...end, y, yaw: car.yaw, speed: 0 } };
  }
  return null;
}

function smooth(value: number): number {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

export function vehicleAccessFrame(progress: number, direction: AccessDirection) {
  const approach = direction === 'enter' ? smooth(progress / 0.24) : smooth(progress / 0.22);
  const step = smooth((progress - 0.27) / 0.45);
  const door = smooth((progress - (direction === 'enter' ? 0.10 : 0)) / 0.22)
    * (1 - smooth((progress - 0.75) / 0.25));
  return { door, boarding: direction === 'enter' ? step : 1 - step, approach };
}
