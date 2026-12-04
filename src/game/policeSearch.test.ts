import test from 'node:test';
import assert from 'node:assert/strict';
import { Group } from 'three';
import { hasPoliceSight, makePoliceSearchArea, policeSearchJunctions } from './policeSearch';
import { getRoadNetwork } from './roadNetwork';
import { PoliceSystem } from './policeSystem';
import { createInitialVehicleState } from './vehiclePhysics';
import { lanePoint } from './laneGraph';
import type { RoadVehicle } from './trafficRules';
import type { WorldCollider } from './collisions';

const officer = { x: 0, y: 0, z: 0, yaw: 0 };
const suspect = { x: 0, y: 0, z: -40, onFoot: true };

test('a thin angled wall breaks police sight even between old sample positions', () => {
  const wall = { x: 0, z: -17, yaw: 0.2, halfWidth: 3, halfDepth: 0.09, minY: 0, maxY: 5 };
  assert.equal(hasPoliceSight(officer, suspect, [], false), true);
  assert.equal(hasPoliceSight(officer, suspect, [wall], true), false);
  assert.equal(hasPoliceSight(officer, suspect, [{ ...wall, maxY: 0.65 }], true), true);
  assert.equal(hasPoliceSight(officer, suspect, [{ ...wall, minY: 3 }], true), true);
  const column = { x: 0, z: -11, radius: 0.22, minY: 0, maxY: 3 };
  assert.equal(hasPoliceSight(officer, suspect, [column], true), false);
});

test('officers do not see far behind their heading or through an elevated deck', () => {
  assert.equal(hasPoliceSight(officer, { ...suspect, z: 30 }, [], false), false);
  assert.equal(hasPoliceSight(officer, { ...suspect, z: 5 }, [], true), true);
  assert.equal(hasPoliceSight(officer, { ...suspect, y: 7, z: -10 }, [], true), false);
  assert.equal(hasPoliceSight(officer, { ...suspect, x: 26, z: -11 }, [], true), true);
});

test('extended road sight checks a locally streamed wall near either end of the ray', () => {
  const net = getRoadNetwork();
  const edgeIndex = net.edges.findIndex(edge => edge.def.id === 'hwy-south-west-to-center-part-1');
  assert.ok(edgeIndex >= 0);
  const lane = { edgeIndex, dir: 1, lane: 0 } as const;
  const place = (s: number) => {
    const q = lanePoint(net, lane, s);
    return { x: q.x, y: q.y - .8, z: q.z, yaw: Math.atan2(-q.tx, -q.tz) };
  };
  for (const wallAt of [null, 71, 199]) {
    const police = new PoliceSystem();
    const unit = { ...place(45), id: -1, kind: 'interceptor', lane, s: 45, laneBias: 0, speed: 0,
      turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null,
      model: { root: new Group(), update() {}, setDoor() {}, dispose() {} } };
    Object.assign(police, { units: [unit], nextDispatch: Infinity });
    const player = Object.assign(createInitialVehicleState(), place(230), { onRoad: true, speed: 24, speedKmh: 86.4 });
    const wall = wallAt === null ? null : place(wallAt);
    police.setWorldColliderQuery((x, z, colliders) => {
      if (wall && Math.hypot(x - wall.x, z - wall.z) < 30) {
        colliders.push({ ...wall, halfWidth: 6, halfDepth: .12, minY: wall.y, maxY: wall.y + 5 });
      }
    });
    try {
      police.reportVehicleTheft(player);
      police.update(1 / 60, player, [], 0);
      assert.equal((police as unknown as { seesPlayer: boolean }).seesPlayer, wallAt === null, 'wall at ' + wallAt);
    } finally { police.dispose(); }
  }
});

test('the search area stays centered on the report and grows with the wanted tier', () => {
  const report = { x: 120, z: 75 };
  const local = makePoliceSearchArea(report, 1);
  const regional = makePoliceSearchArea(report, 6);
  assert.deepEqual({ x: regional.x, z: regional.z }, report);
  assert.ok(local.radius >= 90 && regional.radius > local.radius);
});

test('a cruiser beyond the player collision radius checks a newly arrived vehicle before moving', () => {
  const net = getRoadNetwork();
  const edgeIndex = net.edges.findIndex(edge => edge.def.id === 'hwy-south-west-to-center-part-1');
  assert.ok(edgeIndex >= 0);
  const lane = { edgeIndex, dir: 1, lane: 0 } as const;
  const police = new PoliceSystem();
  const p = lanePoint(net, lane, 45);
  const unit = { x: p.x, y: p.y - .8, z: p.z, yaw: Math.atan2(-p.tx, -p.tz),
    id: -1, kind: 'interceptor', lane, s: 45, laneBias: 0, speed: 14,
    turn: null, plannedTurn: null, turnMetres: 0, searchIndex: null,
    model: { root: new Group(), update() {}, setDoor() {}, dispose() {} } };
  Object.assign(police, { units: [unit], nextDispatch: Infinity });
  const player = createInitialVehicleState(p.x + 99, p.z + 40);
  let obstacle: WorldCollider | undefined;
  let worldQueries = 0;
  police.setWorldColliderQuery(() => { worldQueries++; }, (_x, _z, colliders) => {
    if (obstacle) colliders.push(obstacle);
  });
  try {
    police.update(.04, player, [], 0);
    const before = unit.s;
    assert.ok(before > 45);
    const car = lanePoint(net, lane, before + 4.75);
    obstacle = { x: car.x, z: car.z, minY: car.y - .8, maxY: car.y + .7, yaw: unit.yaw,
      kind: 'civilian', halfWidth: .97, halfDepth: 2.25 };
    const previousQueries = worldQueries;
    police.update(.04, player, [], 0);
    assert.equal(unit.s, before);
    assert.equal(worldQueries, previousQueries, 'vehicle query should leave the static cache intact');
  } finally { police.dispose(); }
});

test('search assignments use distinct real junctions on the same part of the city', () => {
  const net = getRoadNetwork();
  const centre = net.junctions.find(junction => junction.id === 'porto-node-98');
  assert.ok(centre);
  const area = makePoliceSearchArea(centre, 6);
  const streets = policeSearchJunctions(net, area, centre.y);
  assert.ok(streets.length >= 2 && streets.length <= 10);
  assert.equal(streets[0], centre.id);
  assert.equal(new Set(streets).size, streets.length);
  for (const id of streets) {
    const stop = net.junctions.find(node => node.id === id)!;
    assert.ok(Math.hypot(stop.x - area.x, stop.z - area.z) <= area.radius);
    assert.ok(Math.abs(stop.y - centre.y) < 12);
  }
});

test('a hidden move neither redirects dispatch nor moves the search overlay', () => {
  const police = new PoliceSystem();
  const player = createInitialVehicleState(-801, 2600, 0);
  const dispatch: { x: number; z: number }[] = [];
  const fixture = police as unknown as {
    spawn(kind: string, destination: typeof player, traffic: readonly RoadVehicle[], actual: typeof player): void;
  };
  fixture.spawn = (_kind, destination) => {
    dispatch.push({ x: destination.x, z: destination.z });
  };
  police.reportImpact('civilian', 13, player);
  const reported = { x: player.x, z: player.z };
  player.x += 65;
  police.update(4.5, player, [], 0);
  const area = police.getSearchArea();
  assert.ok(area);
  assert.deepEqual(dispatch, [reported]);
  assert.deepEqual({ x: area.x, z: area.z }, reported);
  player.x += 210;
  police.update(4, player, [], 0);
  assert.equal(police.wanted.level, 0);
  assert.equal(police.getSearchArea(), null);
  assert.deepEqual(dispatch, [reported, reported]);
  police.dispose();
});
