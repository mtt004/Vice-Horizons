import { clamp } from './geoMath';
import { pointInsideCollider, type WorldCollider } from './collisions';
import { getDriveSurfaceHeight } from './terrain';

export interface WalkPose { x: number; y: number; z: number; yaw: number; speed: number }
export interface WalkInput { forward: number; sideways: number; sprint: boolean }
export const WALK_RADIUS = 0.34;

export function canStandAt(x: number, z: number, previousY: number, colliders: readonly WorldCollider[],
  maxStep = 0.55): number | null {
  const surface = getDriveSurfaceHeight(x, z, previousY);
  if (surface.height < -0.15 || Math.abs(surface.height - previousY) > maxStep) return null;
  for (const obstacle of colliders) {
    if ((obstacle.maxY ?? Infinity) <= surface.height + 0.10 ||
        (obstacle.minY ?? -Infinity) >= surface.height + 1.65) continue;
    if (pointInsideCollider(x, z, obstacle, WALK_RADIUS)) return null;
  }
  return surface.height;
}

export function stepWalking(pose: WalkPose, input: WalkInput, cameraYaw: number, delta: number,
  colliders: readonly WorldCollider[], sprintPace = 5.15,
  sampleGround = canStandAt): number {
  const dt = clamp(delta, 0, 0.05);
  if (!dt) return 0;
  const magnitude = Math.hypot(input.forward, input.sideways);
  const pace = magnitude > 0 ? (input.sprint ? sprintPace : 2.25) : 0;
  const speed = pose.speed + clamp(pace - pose.speed, -14 * dt, 10 * dt);
  if (magnitude === 0) {
    pose.speed = speed;
    return 0;
  }
  const dx = (-Math.sin(cameraYaw) * input.forward + Math.cos(cameraYaw) * input.sideways) / magnitude;
  const dz = (-Math.cos(cameraYaw) * input.forward - Math.sin(cameraYaw) * input.sideways) / magnitude;
  const distance = speed * dt;
  const x = pose.x + dx * distance;
  const z = pose.z + dz * distance;
  const y = sampleGround(x, z, pose.y, colliders);
  const aim = Math.atan2(-dx, -dz);
  const turn = Math.atan2(Math.sin(aim - pose.yaw), Math.cos(aim - pose.yaw));
  pose.yaw += clamp(turn, -10 * dt, 10 * dt);
  if (y !== null) {
    Object.assign(pose, { x, y, z, speed });
    return distance;
  }

  // Test independent components to let the player carry momentum along a wall.
  const xOnly = sampleGround(x, pose.z, pose.y, colliders);
  const zOnly = sampleGround(pose.x, z, pose.y, colliders);
  if (xOnly !== null && (zOnly === null || Math.abs(dx) >= Math.abs(dz))) {
    Object.assign(pose, { x, y: xOnly, speed });
    return Math.abs(dx * distance);
  }
  if (zOnly !== null) {
    Object.assign(pose, { z, y: zOnly, speed });
    return Math.abs(dz * distance);
  }
  pose.speed = Math.min(speed, 1);
  return 0;
}
