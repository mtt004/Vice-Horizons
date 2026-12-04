import test from 'node:test';
import assert from 'node:assert/strict';
import { doorSweepClear, planVehicleAccess, vehicleAccessFrame } from './vehicleAccess';
import { createInitialVehicleState } from './vehiclePhysics';

test('a wall can obstruct the swing even when the standing point is clear', () => {
  const car = createInitialVehicleState();
  car.yaw = 0;
  const wall = { x: car.x - 1.22, z: car.z - 0.12, yaw: 0,
    halfWidth: 0.11, halfDepth: 0.82, minY: car.y, maxY: car.y + 2 };
  assert.equal(doorSweepClear(car, -1, [wall]), false);
  assert.equal(doorSweepClear(car, 1, [wall]), true);
  assert.equal(doorSweepClear(car, -1, [{ ...wall, minY: car.y + 2, maxY: car.y + 4 }]), true);
  const post = { x: car.x - 1.87, z: car.z + 0.16, radius: 0.12, minY: car.y, maxY: car.y + 1.35 };
  assert.equal(doorSweepClear(car, -1, [post]), false);
  assert.equal(doorSweepClear(car, 1, [post]), true);
  const exit = planVehicleAccess(car, [wall]);
  assert.equal(exit?.side, 1);
  const both = [wall, { ...wall, x: car.x + 1.22 }];
  assert.equal(planVehicleAccess(car, both), null);
  assert.equal(planVehicleAccess(car, [wall], { x: car.x - 1.92, y: car.y, z: car.z }), null);
});

test('boarding and exiting open before crossing the sill and close at completion', () => {
  assert.deepEqual(vehicleAccessFrame(0, 'enter'), { door: 0, boarding: 0, approach: 0 });
  assert.deepEqual(vehicleAccessFrame(1, 'enter'), { door: 0, boarding: 1, approach: 1 });
  assert.deepEqual(vehicleAccessFrame(1, 'exit'), { door: 0, boarding: 0, approach: 1 });
  const middle = vehicleAccessFrame(0.49, 'enter');
  assert.ok(middle.door > 0.9 && middle.boarding > 0.3 && middle.boarding < 0.8);
});
