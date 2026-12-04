import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { type WorldCollider } from './collisions';
import { lanePoint, type LaneRef } from './laneGraph';
import { PoliceSystem } from './policeSystem';
import { getRoadNetwork } from './roadNetwork';
import { createInitialVehicleState } from './vehiclePhysics';

const net = getRoadNetwork();
const edgeIndex = net.edges.findIndex(edge => edge.def.id === 'hwy-south-west-to-center-part-1');
const lane: LaneRef = { edgeIndex, dir: 1, lane: 0 };
const roadPose = (s: number) => {
  const point = lanePoint(net, lane, s);
  return { x: point.x, y: point.y - .8, z: point.z, yaw: Math.atan2(-point.tx, -point.tz) };
};
const crash = (s: number) => Object.assign(createInitialVehicleState(), roadPose(s), { onRoad: true });
const patrol = (s: number) => ({
  ...roadPose(s), id: -20, kind: 'patrol', lane, s, laneBias: 0, speed: 0,
  turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null,
  model: { root: new Group(), update() {}, setDoor() {}, dispose() {} },
});
const obstacleAt = (s: number): WorldCollider => {
  const point = roadPose(s);
  return { x: point.x, z: point.z, radius: 12, minY: point.y - 2, maxY: point.y + 12 };
};
const step = 1 / 60;

test('crash response checks access to the scene and leaves emergency mode after arrival', () => {
  const unit = patrol(125);
  const player = crash(150);
  const police = new PoliceSystem();
  try {
    police.reportImpact(undefined, 10, player);
    Object.assign(police, { units: [unit], nextDispatch: Infinity });
    police.update(step, player, [obstacleAt(138)], 0);
    assert.equal(police.diagnostics.responding, true);
    assert.equal(police.diagnostics.responseSeconds, null);

    const before: Parameters<PoliceSystem['appendRoadVehicles']>[0] = [];
    police.appendRoadVehicles(before);
    assert.equal(before[0].emergency, true);

    police.update(step, player, [], 0);
    assert.equal(police.diagnostics.responding, false);
    assert.ok(police.diagnostics.responseSeconds !== null);
    const after: Parameters<PoliceSystem['appendRoadVehicles']>[0] = [];
    police.appendRoadVehicles(after);
    assert.equal(after[0].emergency, false);
    assert.equal(police.nearestSiren, Infinity);
  } finally { police.dispose(); }
});

test('a blocked crash responder hands off the call in time for another cruiser to attend', () => {
  const unit = patrol(74);
  const player = crash(150);
  const police = new PoliceSystem();
  try {
    police.reportImpact(undefined, 10, player);
    Object.assign(police, { units: [unit], nextDispatch: Infinity });
    for (let i = 0; i < 20 * 60 && police.diagnostics.responding; i++) {
      police.update(step, player, [obstacleAt(74)], 0);
    }
    assert.equal(unit.s, 74);
    assert.equal(police.diagnostics.units, 2);
    assert.equal(police.diagnostics.responding, false);
    assert.ok(police.diagnostics.responseSeconds !== null && police.diagnostics.responseSeconds < 20);
  } finally { police.dispose(); }
});

test('a separate crash can be reported while the previous scene is unresolved', () => {
  const first = crash(150);
  const second = crash(280);
  const police = new PoliceSystem();
  try {
    police.reportImpact(undefined, 10, first);
    Object.assign(police, { nextDispatch: Infinity });
    police.update(step, first, [], 0);
    assert.equal(police.diagnostics.responding, true);

    police.reportImpact(undefined, 10, second);
    Object.assign(police, { units: [patrol(255)], nextDispatch: Infinity });
    police.update(step, second, [], 0);
    assert.equal(police.diagnostics.responding, false);
    assert.ok(Math.abs((police.diagnostics.responseSeconds ?? Infinity) - step) < 1e-6);
  } finally { police.dispose(); }
});

test('regional patrol coverage rotates into the road ahead without adding fleet capacity', () => {
  const police = new PoliceSystem();
  const player = crash(48);
  const dt = 1 / 20;
  const speed = 29;
  const edge = net.edges[edgeIndex];
  let emptyAhead = 0;
  let longestGap = 0;
  let vehiclesAhead = 0;
  const units: Parameters<PoliceSystem['appendRoadVehicles']>[0] = [];
  try {
    for (let i = 0; i < 160; i++) police.update(dt, player, [], 0);
    for (let s = 48; s < edge.totalLength - 55; s += speed * dt) {
      Object.assign(player, roadPose(s), { speed, speedKmh: speed * 3.6 });
      police.update(dt, player, [], 0);
      units.length = 0;
      police.appendRoadVehicles(units);
      assert.ok(units.length <= 6);
      assert.ok(units.every(unit => !unit.emergency));
      const ahead = units.some(unit => unit.lane.edgeIndex === lane.edgeIndex && unit.s >= s && unit.s - s < 330);
      emptyAhead = ahead ? 0 : emptyAhead + dt;
      longestGap = Math.max(longestGap, emptyAhead);
      if (ahead) vehiclesAhead++;
    }
    assert.ok(vehiclesAhead > 200);
    assert.ok(longestGap < 12, 'same-road patrol gap: ' + longestGap);
  } finally { police.dispose(); }
});
