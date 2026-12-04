import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYER_SPAWN } from './worldData';
import { getDriveSurfaceHeight } from './terrain';
import { canStandAt, stepWalking, type WalkPose } from './walking';
import { vehicleConfig } from './vehicleStyles';

function spawnPose(): WalkPose {
  const { x, z } = PLAYER_SPAWN;
  return { x, y: getDriveSurfaceHeight(x, z).height, z, yaw: 0, speed: 0 };
}

test('walking follows the camera, normalizes diagonal movement and turns the avatar', () => {
  const straight = spawnPose();
  const diagonal = spawnPose();
  const sideways = spawnPose();
  const a = stepWalking(straight, { forward: 1, sideways: 0, sprint: false }, 0, 0.05, []);
  const b = stepWalking(diagonal, { forward: 1, sideways: 1, sprint: false }, 0, 0.05, []);
  stepWalking(sideways, { forward: 1, sideways: 0, sprint: false }, Math.PI / 2, 0.05, []);
  assert.ok(a > 0 && straight.z < PLAYER_SPAWN.z);
  assert.ok(diagonal.x > PLAYER_SPAWN.x && diagonal.yaw < 0);
  assert.ok(sideways.x < PLAYER_SPAWN.x);
  assert.ok(Math.abs(a - b) < 1e-8);
});

test('walking cannot move into a building footprint on the same deck', () => {
  const pose = spawnPose();
  const wall = { x: pose.x, z: pose.z - 0.63, yaw: 0, halfWidth: 3, halfDepth: 0.26,
    minY: pose.y - 1, maxY: pose.y + 4 };
  const z = pose.z;
  pose.speed = 3;
  const moved = stepWalking(pose, { forward: 1, sideways: 0, sprint: false }, 0, 0.05, [wall]);
  assert.equal(moved, 0);
  assert.equal(pose.z, z);
  assert.equal(canStandAt(pose.x, pose.z, pose.y, [{ ...wall, z, minY: pose.y + 3 }]), pose.y);
});

test('car styles change performance while keeping the selected driving assist profile', () => {
  const gt = vehicleConfig('simulation', 'gt');
  const saloon = vehicleConfig('simulation', 'saloon');
  const estate = vehicleConfig('simulation', 'estate');
  assert.ok(gt.engineAccel > saloon.engineAccel && saloon.engineAccel > estate.engineAccel);
  assert.ok(estate.massKg > saloon.massKg && saloon.massKg > gt.massKg);
  assert.equal(estate.stabilityGain, gt.stabilityGain);
});
