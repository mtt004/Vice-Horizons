import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialVehicleState, stepVehiclePhysics } from './vehiclePhysics';
import { PLAYER_SPAWN } from './worldData';

test('an airborne car can steer its wheels without driving or braking its flight path', () => {
  const state = createInitialVehicleState(PLAYER_SPAWN.x, PLAYER_SPAWN.z, 0);
  Object.assign(state, { y: state.y + 4, grounded: false, speed: 15, lateralSpeed: 1.2, yawRate: 0.4 });
  const throttle = structuredClone(state);
  const brake = structuredClone(state);
  stepVehiclePhysics(throttle, { throttle: true, brake: false, left: true, right: false, handbrake: false }, 1 / 60);
  stepVehiclePhysics(brake, { throttle: false, brake: true, left: false, right: true, handbrake: true }, 1 / 60);
  assert.equal(throttle.grounded, false);
  assert.ok(throttle.steerAngle > 0 && brake.steerAngle < 0);
  assert.equal(throttle.yawRate, state.yawRate);
  assert.equal(brake.yawRate, state.yawRate);
  assert.deepEqual([throttle.x, throttle.z, throttle.speed], [brake.x, brake.z, brake.speed]);
  assert.equal(throttle.tractionControlActive, false);
  assert.equal(brake.absActive, false);
});
