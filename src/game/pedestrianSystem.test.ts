import test from 'node:test';
import assert from 'node:assert/strict';
import { PedestrianSystem, pedestrianMotion } from './pedestrianSystem';
import { canStartCrossing, streetCrosswalks, type StreetCrosswalk } from './crosswalks';
import { getRoadNetwork } from './roadNetwork';
import type { RoadVehicle } from './trafficRules';

test('pedestrians slow down, stand still and turn before walking back', () => {
  const justBefore = pedestrianMotion(10, 1, 0, 20, 30);
  const atRest = pedestrianMotion(11, 1, 0, 20, 30);
  const stillResting = pedestrianMotion(12, 1, 0, 20, 30);
  const turning = pedestrianMotion(13.7, 1, 0, 20, 30);
  const returning = pedestrianMotion(16, 1, 0, 20, 30);
  assert.ok(justBefore.speed > 0 && justBefore.speed < 1);
  assert.equal(atRest.s, 30);
  assert.equal(atRest.speed, 0);
  assert.deepEqual(atRest, stillResting);
  assert.ok(turning.turn > 0 && turning.turn < Math.PI);
  assert.equal(turning.speed, 0);
  assert.ok(returning.s < 30 && returning.speed > 0);
  assert.equal(returning.turn, Math.PI);
});

test('pedestrians wait for an approaching car but can cross when it stops short', () => {
  const site: StreetCrosswalk = { edgeIndex: 0, s: 36, centre: { x: 0, y: 0, z: 0 },
    tx: 0, tz: -1, halfWidth: 3.3, sidewalkOffset: 4.2 };
  const moving = { x: -1.6, y: 0, z: 16, yaw: 0, speed: 11, length: 4.5 };
  assert.equal(canStartCrossing(site, [moving], 6), false);
  assert.equal(canStartCrossing(site, [{ ...moving, z: 84 }], 6), true);
  assert.equal(canStartCrossing(site, [{ ...moving, speed: 0, z: 4.5 }], 6), true);
  assert.equal(canStartCrossing(site, [{ ...moving, speed: 0, z: 1.1 }], 6), false);
  assert.equal(canStartCrossing(site, [{ ...moving, y: 7 }], 6), true);
  assert.equal(canStartCrossing(site, [{ ...moving, yaw: Math.PI }], 6), true);
});

test('a real pedestrian holds at a blocked crossing and leaves the carriageway after traffic gives way', () => {
  const pedestrian = new PedestrianSystem('medium');
  const site = streetCrosswalks(getRoadNetwork())[0];
  assert.ok(site);
  const { x, y, z } = site.centre;
  const blocker: RoadVehicle = { x, y, z, yaw: 0, speed: 0, width: 1.9, length: 4.5 };
  const fixture = pedestrian as unknown as { crossing: { progress: number } };
  try {
    for (let i = 0; i < 180; i++) pedestrian.update(0.05, x, z, [blocker]);
    assert.equal(pedestrian.getActiveCrosswalk(), site);
    assert.equal(fixture.crossing.progress, 0);
    for (let i = 0; i < 30; i++) pedestrian.update(0.05, x, z);
    assert.ok(fixture.crossing.progress > 1);
    for (let i = 0; i < 200; i++) pedestrian.update(0.05, x, z);
    assert.equal(pedestrian.getActiveCrosswalk(), undefined);
  } finally {
    pedestrian.dispose();
  }
});
