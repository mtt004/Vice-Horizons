import { clamp } from './geoMath';

export interface VehicleDamage {
  readonly frontLeft: number;
  readonly frontRight: number;
  readonly rearLeft: number;
  readonly rearRight: number;
}

export const UNDAMAGED_VEHICLE: VehicleDamage = Object.freeze({
  frontLeft: 0, frontRight: 0, rearLeft: 0, rearRight: 0,
});

/** Impact coordinates are normalized to the body: negative X is left, negative Z is front. */
export function applyVehicleImpact(damage: VehicleDamage, impactSpeed: number, x: number, z: number): VehicleDamage {
  if (impactSpeed <= 3 || !Number.isFinite(impactSpeed + x + z)) return damage;
  const strength = Math.min(0.88, 0.76 * ((impactSpeed - 3) / 18) ** 1.65);
  const left = 0.5 - 0.5 * clamp(x, -1, 1);
  const front = 0.5 - 0.5 * clamp(z, -1, 1);
  const dent = (previous: number, weight: number) => previous + (1 - previous) * Math.sqrt(weight) * strength;
  return {
    frontLeft: dent(damage.frontLeft, left * front),
    frontRight: dent(damage.frontRight, (1 - left) * front),
    rearLeft: dent(damage.rearLeft, left * (1 - front)),
    rearRight: dent(damage.rearRight, (1 - left) * (1 - front)),
  };
}

export function damageHandling(damage: VehicleDamage): { power: number; steerBias: number } {
  const { frontLeft, frontRight, rearLeft, rearRight } = damage;
  const front = Math.max(frontLeft, frontRight);
  const rear = (rearLeft + rearRight) * 0.5;
  return { power: 1 - front * 0.39 - rear * 0.12, steerBias: (frontLeft - frontRight) * 0.14 };
}

export function damagedHeadlamp(severity: number): boolean {
  return severity >= 0.48;
}

export function damageMessage(damage: VehicleDamage): string {
  const worst = Math.max(damage.frontLeft, damage.frontRight, damage.rearLeft, damage.rearRight);
  if (damageHandling(damage).power < 0.81) return 'Reduced engine power';
  if (worst >= 0.62) return 'Heavy body damage';
  if (worst >= 0.16) return 'Body damage';
  return '';
}

/** Deform shell and attachments in the same vehicle-local frame. */
export function bodyDent(damage: VehicleDamage, x: number, y: number, z: number) {
  const left = clamp(0.5 - x / 1.75, 0, 1);
  const front = clamp(0.5 - z / 2.3, 0, 1);
  const side = clamp((Math.abs(x) - 0.33) / 0.63, 0, 1);
  const end = clamp((Math.abs(z) - 0.65) / 1.6, 0, 1) ** 1.35;
  const frontDent = damage.frontLeft * left + damage.frontRight * (1 - left);
  const rearDent = damage.rearLeft * left + damage.rearRight * (1 - left);
  const strength = frontDent * front + rearDent * (1 - front);
  const panel = strength * (end + side * (1 - end) * 0.42);
  return {
    x: x - Math.sign(x) * side * panel * 0.24,
    y: y - panel * (y > 0.58 ? 0.17 : 0.08),
    z: z - Math.sign(z) * end * strength * 0.46,
    shade: 1 - panel * 0.53,
  };
}
